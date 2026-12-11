CREATE TABLE feed_state (
  source TEXT PRIMARY KEY,
  last_success INTEGER NOT NULL DEFAULT 0,
  next_attempt INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  lock_token TEXT NOT NULL DEFAULT '',
  feed_hash TEXT
);

INSERT INTO feed_state(source) VALUES ('greenhouse'), ('himalayas');

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL REFERENCES feed_state(source),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  input_hash TEXT NOT NULL,
  doc TEXT NOT NULL CHECK (json_valid(doc)),
  published_ms INTEGER,
  expires_ms INTEGER,
  post_date TEXT,
  company TEXT,
  workplace TEXT,
  minimum_months INTEGER,
  title_terms TEXT NOT NULL,
  metadata_terms TEXT NOT NULL,
  description_terms TEXT NOT NULL,
  insight_date TEXT,
  observation TEXT
);
CREATE INDEX jobs_by_source ON jobs(source, active);
CREATE INDEX jobs_by_date ON jobs(active, published_ms DESC, id);
CREATE INDEX jobs_by_insight_date ON jobs(insight_date) WHERE observation IS NOT NULL;

CREATE VIRTUAL TABLE job_search USING fts5(title_terms, metadata_terms, description_terms, content='jobs', content_rowid='rowid');

CREATE TRIGGER jobs_search_insert AFTER INSERT ON jobs BEGIN
  INSERT INTO job_search(rowid, title_terms, metadata_terms, description_terms)
  VALUES (new.rowid, new.title_terms, new.metadata_terms, new.description_terms);
END;

CREATE TRIGGER jobs_search_update AFTER UPDATE OF title_terms, metadata_terms, description_terms ON jobs
WHEN new.title_terms <> old.title_terms OR new.metadata_terms <> old.metadata_terms OR new.description_terms <> old.description_terms BEGIN
  INSERT INTO job_search(job_search, rowid, title_terms, metadata_terms, description_terms)
  VALUES ('delete', old.rowid, old.title_terms, old.metadata_terms, old.description_terms);
  INSERT INTO job_search(rowid, title_terms, metadata_terms, description_terms)
  VALUES (new.rowid, new.title_terms, new.metadata_terms, new.description_terms);
END;

CREATE TABLE dirty_insight_days (post_date TEXT PRIMARY KEY);
CREATE TRIGGER insights_dirty_insert AFTER INSERT ON jobs WHEN new.observation IS NOT NULL BEGIN
  INSERT OR IGNORE INTO dirty_insight_days VALUES (new.insight_date);
END;
CREATE TRIGGER insights_dirty_update AFTER UPDATE OF insight_date, observation ON jobs
WHEN new.insight_date IS NOT old.insight_date OR new.observation IS NOT old.observation BEGIN
  INSERT OR IGNORE INTO dirty_insight_days SELECT old.insight_date WHERE old.observation IS NOT NULL;
  INSERT OR IGNORE INTO dirty_insight_days SELECT new.insight_date WHERE new.observation IS NOT NULL;
END;

CREATE TABLE job_insights_daily (
  search_key TEXT NOT NULL,
  post_date TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (search_key, post_date)
);
