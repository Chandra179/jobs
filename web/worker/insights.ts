// Only dates marked by the ingestion triggers are scanned. Historical observations
// continue counting after a job leaves its feed's current search snapshot.
export const updateDaily = `
WITH relevant AS MATERIALIZED (
  SELECT id, insight_date AS day, observation
  FROM dirty_insight_days JOIN jobs ON insight_date = dirty_insight_days.post_date
  WHERE observation IS NOT NULL
), daily AS (
  SELECT day, count(*) AS total,
    sum(json_extract(observation, '$.has_description')) AS descriptions,
    sum(json_extract(observation, '$.has_responsibility_candidates')) AS candidates,
    sum(json_extract(observation, '$.responsibilities') <> '{}') AS matches
  FROM relevant GROUP BY day
), skill_counts AS (
  SELECT day, value AS skill, count(*) AS posts
  FROM relevant, json_each(observation, '$.skills') GROUP BY day, skill
), skill_objects AS (
  SELECT day, json_group_object(skill, posts) AS skills FROM skill_counts GROUP BY day
), mentions AS (
  SELECT day, relevant.id, key AS theme, value AS excerpt,
    json_extract(observation, '$.source_url') AS source_url,
    row_number() OVER (PARTITION BY day, key ORDER BY relevant.id) AS position
  FROM relevant, json_each(observation, '$.responsibilities')
), theme_counts AS (
  SELECT day, theme, count(*) AS posts,
    json_group_array(json_object('posting_id', id, 'excerpt', excerpt, 'source_url', source_url)
      ORDER BY id) FILTER (WHERE position <= 2) AS examples
  FROM mentions GROUP BY day, theme
), theme_objects AS (
  SELECT day, json_group_object(theme, json_object('posts', posts, 'examples', json(examples))) AS themes
  FROM theme_counts GROUP BY day
)
INSERT INTO job_insights_daily(search_key, post_date, payload)
SELECT 'software-engineer', daily.day, json_object(
  'skill_counts', json(coalesce(skills, '{}')),
  'responsibilities', json(coalesce(themes, '{}')),
  'total_posts', total, 'posts_with_description', descriptions,
  'posts_with_responsibility_candidates', candidates, 'posts_matching_tracked_themes', matches
)
FROM daily LEFT JOIN skill_objects USING(day) LEFT JOIN theme_objects USING(day)
WHERE true
ON CONFLICT(search_key, post_date) DO UPDATE SET
  payload = excluded.payload, updated_at = excluded.updated_at
WHERE job_insights_daily.payload <> excluded.payload`

export const deleteEmptyDays = `
DELETE FROM job_insights_daily WHERE search_key = 'software-engineer'
  AND post_date IN (SELECT post_date FROM dirty_insight_days)
  AND NOT EXISTS (SELECT 1 FROM jobs WHERE insight_date = job_insights_daily.post_date AND observation IS NOT NULL)`
