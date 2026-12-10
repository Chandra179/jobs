-- +goose Up
CREATE TABLE job_insights_postings (
    search_key text NOT NULL,
    posting_id text NOT NULL,
    post_date text NOT NULL,
    observation text NOT NULL CHECK (json_valid(observation)),
    PRIMARY KEY (search_key, posting_id)
);

CREATE INDEX job_insights_postings_by_date
    ON job_insights_postings (search_key, post_date, posting_id);

CREATE TABLE job_insights_daily (
    search_key text NOT NULL,
    post_date text NOT NULL,
    payload text NOT NULL CHECK (json_valid(payload)),
    updated_at text NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (search_key, post_date)
);

-- +goose Down
DROP TABLE job_insights_daily;
DROP TABLE job_insights_postings;
