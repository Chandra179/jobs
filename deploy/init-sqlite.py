"""Publish a new empty Jobs database after validating its schema and FTS index."""
from pathlib import Path
import os
import sqlite3
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def initialize(destination):
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if destination.exists():
        raise FileExistsError(destination)
    with tempfile.TemporaryDirectory(dir=destination.parent) as folder:
        staging = Path(folder) / "jobs.db"
        db = sqlite3.connect(staging)
        try:
            db.execute("PRAGMA foreign_keys=ON")
            for migration in sorted((ROOT / "cloudflare/migrations").glob("*.sql")):
                db.executescript(migration.read_text())
            with db:
                db.execute("INSERT INTO job_search(job_search, rank) VALUES('integrity-check', 1)")
                if db.execute("PRAGMA foreign_key_check").fetchone() or db.execute(
                        "PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise ValueError("SQLite integrity check failed")
                if not db.execute("SELECT 1 FROM feed_state LIMIT 1").fetchone():
                    raise ValueError("Missing feed configuration")
        finally:
            db.close()
        staging.chmod(0o600)
        os.link(staging, destination)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: python3 deploy/init-sqlite.py NEW_DATABASE_PATH")
    initialize(Path(sys.argv[1]))
