import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

function pad2(n) {
  return String(n).padStart(2, '0')
}

function pad3(n) {
  return String(n).padStart(3, '0')
}

function formatSqliteUtcDate(d) {
  // chat_startup_log.date is stored in UTC string format like: YYYY-MM-DD HH:MM:SS.mmm
  return [
    d.getUTCFullYear(),
    '-',
    pad2(d.getUTCMonth() + 1),
    '-',
    pad2(d.getUTCDate()),
    ' ',
    pad2(d.getUTCHours()),
    ':',
    pad2(d.getUTCMinutes()),
    ':',
    pad2(d.getUTCSeconds()),
    '.',
    pad3(d.getUTCMilliseconds()),
  ].join('')
}

function getDefaultDbPath() {
  return path.join(os.homedir(), '.geekgeekrun', 'storage', 'public.db')
}

export function buildCompanySummary({
  dbPath = getDefaultDbPath(),
  windowMs = 5 * 60 * 1000,
  topN = 30,
  sampleN = 20,
} = {}) {
  const res = {
    ok: false,
    ts: new Date().toISOString(),
    windowMinutes: Math.round(windowMs / 60000),
    dbPath,
    totals: null,
    companies: [],
    recent: [],
    error: null,
  }

  if (!fs.existsSync(dbPath)) {
    res.error = 'public.db not found'
    return res
  }

  // better-sqlite3 is CJS
  const Database = require('better-sqlite3')
  const db = new Database(dbPath, { readonly: true })
  try {
    const since = new Date(Date.now() - windowMs)
    const sinceStr = formatSqliteUtcDate(since)

    // Ensure the tables exist (older schema / partial init should degrade gracefully).
    const tables = new Set(
      db
        .prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%'")
        .all()
        .map((r) => r.name),
    )
    if (!tables.has('chat_startup_log')) {
      res.error = 'missing table chat_startup_log'
      return res
    }

    const hasJobInfo = tables.has('job_info')
    const hasCompanyInfo = tables.has('company_info')

    // Totals and per-company aggregation.
    if (hasJobInfo && hasCompanyInfo) {
      const totals = db
        .prepare(
          `
          select
            count(*) as greetedCount,
            count(distinct j.encryptCompanyId) as companyCount
          from chat_startup_log l
          join job_info j on j.encryptJobId = l.encryptJobId
          where l.date >= ?
        `,
        )
        .get(sinceStr)

      const rows = db
        .prepare(
          `
          select
            coalesce(c.name, '(unknown)') as companyName,
            count(*) as greetedCount
          from chat_startup_log l
          join job_info j on j.encryptJobId = l.encryptJobId
          left join company_info c on c.encryptCompanyId = j.encryptCompanyId
          where l.date >= ?
          group by companyName
          order by greetedCount desc, companyName asc
          limit ?
        `,
        )
        .all(sinceStr, topN)

      const recent = db
        .prepare(
          `
          select
            l.date as utcDate,
            j.positionName as title,
            coalesce(c.name, '(unknown)') as companyName
          from chat_startup_log l
          join job_info j on j.encryptJobId = l.encryptJobId
          left join company_info c on c.encryptCompanyId = j.encryptCompanyId
          where l.date >= ?
          order by l.date desc
          limit ?
        `,
        )
        .all(sinceStr, sampleN)

      res.totals = {
        greetedCount: totals?.greetedCount ?? 0,
        companyCount: totals?.companyCount ?? 0,
      }
      res.companies = rows
      res.recent = recent
      res.ok = true
      return res
    }

    // Fallback: only chat_startup_log is available. Provide counts without company join.
    const totalsFallback = db
      .prepare(
        `
        select count(*) as greetedCount
        from chat_startup_log l
        where l.date >= ?
      `,
      )
      .get(sinceStr)

    res.totals = { greetedCount: totalsFallback?.greetedCount ?? 0, companyCount: null }
    res.ok = true
    return res
  } catch (e) {
    res.error = e?.message ?? String(e)
    return res
  } finally {
    try {
      db.close()
    } catch {}
  }
}

export function formatCompanySummaryText(summary) {
  if (!summary?.ok) {
    return `[Summary ${summary?.ts ?? ''}] ERROR: ${summary?.error ?? 'unknown'}`
  }

  const header = `[Summary ${summary.ts} window=${summary.windowMinutes}m] greeted=${summary.totals?.greetedCount ?? 0} companies=${summary.totals?.companyCount ?? 'n/a'}`
  const lines = [header]

  if (Array.isArray(summary.companies) && summary.companies.length) {
    lines.push('Top companies:')
    for (const row of summary.companies) {
      lines.push(`- ${row.companyName}: ${row.greetedCount}`)
    }
  }

  if (Array.isArray(summary.recent) && summary.recent.length) {
    lines.push('Recent greeted:')
    for (const r of summary.recent) {
      lines.push(`- ${r.utcDate} | ${r.companyName} | ${r.title}`)
    }
  }

  return lines.join('\n')
}

