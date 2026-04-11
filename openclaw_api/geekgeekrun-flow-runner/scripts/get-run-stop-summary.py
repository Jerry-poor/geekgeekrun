import argparse
import json
import os
import sqlite3
import sys


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--run-record-id", dest="run_record_id", type=int, default=None)
    parser.add_argument("--flow", dest="flow", default="")
    return parser.parse_args()


def empty_summary(run_record_id=None, flow=""):
    return {
        "success": True,
        "flow": flow,
        "runRecordId": run_record_id,
        "summaryStats": {
            "viewedTotal": 0,
            "greetedTotal": 0,
            "skippedOnlyTotal": 0,
            "greetedAndSkippedTotal": 0,
            "greetRate": 0,
            "uniqueViewedCompanies": 0,
            "uniqueGreetedCompanies": 0,
            "uniqueGreetedBosses": 0,
            "latestViewedAt": None,
            "latestGreetedAt": None,
        },
        "summaryPreview": {
            "greetedJobsTop": [],
            "skippedJobsTop": [],
        },
        "viewedJobs": {"total": 0, "items": []},
        "greetedJobs": {"total": 0, "items": []},
    }


def base_item(row):
    return {
        "encryptJobId": row["encryptJobId"],
        "jobName": row["jobName"] or "",
        "positionName": row["positionName"] or "",
        "bossName": row["bossName"] or "",
        "companyName": row["companyName"] or "",
        "latestActionAt": None,
        "greetedCount": 0,
        "skippedCount": 0,
        "actions": [],
    }


def greeted_item(row):
    return {
        "encryptJobId": row["encryptJobId"],
        "jobName": row["jobName"] or "",
        "positionName": row["positionName"] or "",
        "bossName": row["bossName"] or "",
        "companyName": row["companyName"] or "",
        "latestActionAt": None,
        "greetCount": 0,
        "actions": ["已打招呼"],
    }


def update_latest(target, action_at):
    if action_at and (not target["latestActionAt"] or action_at > target["latestActionAt"]):
        target["latestActionAt"] = action_at


def compact_job_preview(items, limit=5):
    preview = []
    for item in items[:limit]:
        preview.append(
            {
                "encryptJobId": item["encryptJobId"],
                "jobName": item["jobName"],
                "positionName": item["positionName"],
                "bossName": item["bossName"],
                "companyName": item["companyName"],
                "latestActionAt": item["latestActionAt"],
            }
        )
    return preview


def count_non_empty_unique(items, field_name):
    values = set()
    for item in items:
        value = (item.get(field_name) or "").strip()
        if value:
            values.add(value)
    return len(values)


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    args = parse_args()
    if not args.run_record_id:
        print(json.dumps(empty_summary(None, args.flow), ensure_ascii=False, indent=2))
        return

    db_path = os.path.join(os.path.expanduser("~"), ".geekgeekrun", "storage", "public.db")
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()

    greeted_rows = cursor.execute(
        """
        SELECT
          csl.encryptJobId AS encryptJobId,
          csl.date AS actionAt,
          ji.jobName AS jobName,
          ji.positionName AS positionName,
          bi.name AS bossName,
          COALESCE(ci.name, ci.brandName, '') AS companyName
        FROM chat_startup_log csl
        LEFT JOIN job_info ji ON ji.encryptJobId = csl.encryptJobId
        LEFT JOIN boss_info bi ON bi.encryptBossId = ji.encryptBossId
        LEFT JOIN company_info ci ON ci.encryptCompanyId = ji.encryptCompanyId
        WHERE csl.autoStartupChatRecordId = ?
        ORDER BY csl.date DESC
        """,
        (args.run_record_id,),
    ).fetchall()

    viewed_skipped_rows = cursor.execute(
        """
        SELECT
          msl.encryptJobId AS encryptJobId,
          msl.date AS actionAt,
          ji.jobName AS jobName,
          ji.positionName AS positionName,
          bi.name AS bossName,
          COALESCE(ci.name, ci.brandName, '') AS companyName,
          msl.markReason AS markReason
        FROM mark_as_not_suit_log msl
        LEFT JOIN job_info ji ON ji.encryptJobId = msl.encryptJobId
        LEFT JOIN boss_info bi ON bi.encryptBossId = ji.encryptBossId
        LEFT JOIN company_info ci ON ci.encryptCompanyId = ji.encryptCompanyId
        WHERE msl.autoStartupChatRecordId = ?
        ORDER BY msl.date DESC
        """,
        (args.run_record_id,),
    ).fetchall()

    viewed_job_map = {}
    for row in greeted_rows:
        item = viewed_job_map.get(row["encryptJobId"]) or base_item(row)
        item["greetedCount"] += 1
        if "已打招呼" not in item["actions"]:
            item["actions"].append("已打招呼")
        update_latest(item, row["actionAt"])
        viewed_job_map[row["encryptJobId"]] = item

    for row in viewed_skipped_rows:
        item = viewed_job_map.get(row["encryptJobId"]) or base_item(row)
        item["skippedCount"] += 1
        if "已查看并跳过" not in item["actions"]:
            item["actions"].append("已查看并跳过")
        update_latest(item, row["actionAt"])
        viewed_job_map[row["encryptJobId"]] = item

    greeted_job_map = {}
    for row in greeted_rows:
        item = greeted_job_map.get(row["encryptJobId"]) or greeted_item(row)
        item["greetCount"] += 1
        update_latest(item, row["actionAt"])
        greeted_job_map[row["encryptJobId"]] = item

    viewed_items = sorted(
        viewed_job_map.values(),
        key=lambda item: item["latestActionAt"] or "",
        reverse=True,
    )
    greeted_items = sorted(
        greeted_job_map.values(),
        key=lambda item: item["latestActionAt"] or "",
        reverse=True,
    )
    skipped_only_total = sum(
        1 for item in viewed_items if item["skippedCount"] > 0 and item["greetedCount"] == 0
    )
    greeted_and_skipped_total = sum(
        1 for item in viewed_items if item["skippedCount"] > 0 and item["greetedCount"] > 0
    )
    viewed_total = len(viewed_items)
    greeted_total = len(greeted_items)
    summary = {
        "success": True,
        "flow": args.flow,
        "runRecordId": args.run_record_id,
        "summaryStats": {
            "viewedTotal": viewed_total,
            "greetedTotal": greeted_total,
            "skippedOnlyTotal": skipped_only_total,
            "greetedAndSkippedTotal": greeted_and_skipped_total,
            "greetRate": round((greeted_total / viewed_total), 4) if viewed_total else 0,
            "uniqueViewedCompanies": count_non_empty_unique(viewed_items, "companyName"),
            "uniqueGreetedCompanies": count_non_empty_unique(greeted_items, "companyName"),
            "uniqueGreetedBosses": count_non_empty_unique(greeted_items, "bossName"),
            "latestViewedAt": viewed_items[0]["latestActionAt"] if viewed_items else None,
            "latestGreetedAt": greeted_items[0]["latestActionAt"] if greeted_items else None,
        },
        "summaryPreview": {
            "greetedJobsTop": compact_job_preview(greeted_items),
            "skippedJobsTop": compact_job_preview(
                [item for item in viewed_items if item["skippedCount"] > 0 and item["greetedCount"] == 0]
            ),
        },
        "viewedJobs": {
            "total": viewed_total,
            "items": viewed_items,
        },
        "greetedJobs": {
            "total": greeted_total,
            "items": greeted_items,
        },
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    conn.close()


if __name__ == "__main__":
    main()
