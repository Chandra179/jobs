import runpy
import sqlite3
import tempfile
import unittest
from pathlib import Path

module = runpy.run_path(str(Path(__file__).with_name("import-d1.py")))


class FreshDatabase(unittest.TestCase):
    def test_initialize(self):
        initialize = runpy.run_path(str(Path(__file__).with_name("init-sqlite.py")))["initialize"]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "data/jobs.db"
            initialize(path)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            db = sqlite3.connect(path)
            try:
                self.assertEqual(db.execute("SELECT count(*) FROM jobs").fetchone()[0], 0)
                with db:
                    db.execute("""INSERT INTO jobs(id,source,input_hash,doc,title_terms,metadata_terms,description_terms)
                        VALUES ('a','greenhouse','hash','{}','engineer','','')""")
                with self.assertRaises(FileExistsError):
                    initialize(path)
                self.assertEqual(db.execute("SELECT count(*) FROM job_search WHERE job_search MATCH 'engineer'").fetchone()[0], 1)
            finally:
                db.close()


class Migration(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "jobs.db"
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        for migration in sorted((module["ROOT"] / "cloudflare/migrations").glob("*.sql")):
            self.db.executescript(migration.read_text())
        self.db.executemany("""INSERT INTO jobs
          (id,source,active,input_hash,doc,title_terms,metadata_terms,description_terms,insight_date,observation)
          VALUES (?,'greenhouse',?,'hash','{}','engineer','','','2026-01-01','{}')""",
                            [(str(i), i % 2) for i in range(112)])
        self.db.execute("DELETE FROM dirty_insight_days")
        self.db.execute("INSERT INTO job_insights_daily(search_key,post_date,payload) VALUES('all','2026-01-01','{}')")
        self.db.execute("INSERT INTO job_classifications VALUES('5','hash',1,'Engineering',NULL,NULL)")

    def query(self, sql, params=()):
        return [dict(row) for row in self.db.execute(sql, params)]

    def test_copy(self):
        module["migrate"](self.path, self.query)
        result = sqlite3.connect(self.path)
        self.addCleanup(result.close)
        for table in module["TABLES"]:
            self.assertCountEqual(result.execute(f"SELECT * FROM {table}").fetchall(),
                                  [tuple(row) for row in self.db.execute(f"SELECT * FROM {table}")])
        self.assertEqual(result.execute("SELECT count(*) FROM job_search WHERE job_search MATCH 'engineer'").fetchone()[0], 112)
        with self.assertRaises(FileExistsError):
            module["migrate"](self.path, self.query)

    def test_interrupted(self):
        def fail(sql, params=()):
            if "FROM jobs " in sql:
                raise RuntimeError("D1 unavailable")
            return self.query(sql, params)
        with self.assertRaises(RuntimeError):
            module["migrate"](self.path, fail)
        self.assertFalse(self.path.exists())


if __name__ == "__main__":
    unittest.main()
