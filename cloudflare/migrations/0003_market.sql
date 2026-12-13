CREATE TABLE company_industries (
  company_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  industry TEXT NOT NULL,
  method TEXT NOT NULL,
  priority INTEGER NOT NULL,
  mapping_version INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE job_classifications (
  job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  input_hash TEXT NOT NULL,
  mapping_version INTEGER NOT NULL,
  job_function TEXT NOT NULL,
  company_id TEXT,
  role_signal TEXT
);

CREATE INDEX jobs_by_post_date ON jobs(post_date);
