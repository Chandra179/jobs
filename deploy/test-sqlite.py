import runpy
import sqlite3
import tempfile
import unittest
from pathlib import Path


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


if __name__ == "__main__":
    unittest.main()
