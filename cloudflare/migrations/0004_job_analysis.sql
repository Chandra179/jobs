CREATE INDEX jobs_by_analysis_version ON jobs(coalesce(json_extract(doc, '$.analysis.version'), 0), id);
