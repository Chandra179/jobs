"""Copy a quiescent Jobs D1 database to a new SQLite file without exporting virtual tables."""
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
TABLES = ("feed_state", "jobs", "company_industries", "job_classifications",
          "job_insights_daily", "dirty_insight_days")


def remote(sql, params=()):
    database = json.loads((ROOT / "wrangler.jsonc").read_text())["d1_databases"][0]["database_id"]
    account = os.environ["CLOUDFLARE_ACCOUNT_ID"]
    request = urllib.request.Request(
        f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}/query",
        json.dumps({"sql": sql, "params": params}).encode(),
        {"Content-Type": "application/json", "Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]})
    with urllib.request.urlopen(request, timeout=90) as response:
        data = json.load(response)
    if not data["success"] or not data["result"][0]["success"]:
        raise RuntimeError("D1 query failed")
    return data["result"][0]["results"]


def copy_table(db, query, table):
    columns = [row[1] for row in db.execute(f"PRAGMA table_info({table})")]
    sql = f"INSERT INTO {table} VALUES ({','.join('?' for _ in columns)})"
    count = 0
    last = None
    while True:
        where = "" if last is None else " WHERE rowid > ?"
        page = query(f"SELECT rowid AS cursor_id, * FROM {table}{where} ORDER BY rowid LIMIT 50",
                     [] if last is None else [last])
        if not page:
            break
        if any(set(row) != set(columns) | {"cursor_id"} for row in page):
            raise ValueError(f"Unexpected D1 schema for {table}")
        db.executemany(sql, ([row[col] for col in columns] for row in page))
        count += len(page)
        last = page[-1]["cursor_id"]
    if count != query(f"SELECT count(*) AS n FROM {table}")[0]["n"]:
        raise ValueError(f"Row count changed for {table}")
    if table == "jobs" and not count:
        raise ValueError("Refusing to publish an empty jobs database")
    print(table, count)


def migrate(destination, query=remote):
    if destination.exists():
        raise FileExistsError(destination)
    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        staging = Path(folder) / "jobs.db"
        db = sqlite3.connect(staging)
        try:
            db.execute("PRAGMA foreign_keys=ON")
            for migration in sorted((ROOT / "cloudflare/migrations").glob("*.sql")):
                db.executescript(migration.read_text())
            before = query("SELECT * FROM feed_state ORDER BY source")
            with db:
                db.execute("DELETE FROM feed_state")
                for table in TABLES:
                    if table == "dirty_insight_days":
                        # Inserting historical jobs fires the normal insight triggers.
                        db.execute("DELETE FROM dirty_insight_days")
                    copy_table(db, query, table)
                db.execute("INSERT INTO job_search(job_search,rank) VALUES('integrity-check',1)")
                if db.execute("PRAGMA foreign_key_check").fetchone() or db.execute(
                        "PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise ValueError("SQLite integrity check failed")
                if query("SELECT * FROM feed_state ORDER BY source") != before:
                    raise ValueError("Feeds changed during copy. Pause scheduled writes and retry.")
        finally:
            db.close()
        staging.chmod(0o600)
        os.link(staging, destination)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python3 deploy/import-d1.py NEW_DATABASE_PATH")
    migrate(Path(sys.argv[1]))
