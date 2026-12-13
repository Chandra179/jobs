-- +goose Up
CREATE TABLE company_industries (
  company_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  industry TEXT NOT NULL,
  method TEXT NOT NULL,
  priority INTEGER NOT NULL,
  mapping_version INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- +goose Down
DROP TABLE company_industries;
