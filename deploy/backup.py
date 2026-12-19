"""Create a consistent snapshot including committed WAL changes."""
from pathlib import Path
import sqlite3
import sys

source, target = map(Path, sys.argv[1:])
with sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True) as db:
    target.touch(mode=0o600, exist_ok=False)
    with sqlite3.connect(target) as backup:
        db.backup(backup, pages=256)
        if backup.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("Backup integrity check failed")
