import minimist from 'minimist'
import { buildCompanySummary, formatCompanySummaryText } from '../packages/run-core-of-geek-auto-start-chat-with-boss/reporting.mjs'

const argv = minimist(process.argv.slice(2), {
  boolean: ['json'],
  default: {
    windowMinutes: 5,
    top: 30,
    recent: 20,
  },
})

const windowMinutes = Number(argv.windowMinutes)
const topN = Number(argv.top)
const sampleN = Number(argv.recent)
const windowMs = (Number.isFinite(windowMinutes) ? windowMinutes : 5) * 60 * 1000

const summary = buildCompanySummary({
  windowMs,
  topN: Number.isFinite(topN) ? topN : 30,
  sampleN: Number.isFinite(sampleN) ? sampleN : 20,
})

if (argv.json) {
  // Machine readable (for OpenClaw Cron Jobs, etc.)
  console.log(JSON.stringify(summary))
} else {
  // Human readable (for OpenClaw chat / logs)
  console.log(formatCompanySummaryText(summary))
}

