import { marketVersion } from "./market.ts"

// Both scopes start with one row per posting in the selected population.
const marketRollups = (ready: boolean) => `classified AS MATERIALIZED (
  ${ready ? `
  SELECT p.day, c.job_function, c.role_signal, coalesce(i.industry, 'Unknown') AS industry
  FROM population p JOIN job_classifications c ON c.job_id=p.id
    AND c.input_hash=p.input_hash AND c.mapping_version=${marketVersion}
  LEFT JOIN company_industries i ON i.company_id=c.company_id AND i.mapping_version=c.mapping_version` : `
  SELECT p.day, NULL AS job_function, json_extract(j.doc, '$.roleSignals') AS role_signal, NULL AS industry
  FROM population p JOIN jobs j ON j.id=p.id`}
), functions AS (
  SELECT day, json_group_object(job_function, n) AS function_counts, sum(n) AS processed
  FROM (SELECT day, job_function, count(*) n FROM classified WHERE job_function IS NOT NULL GROUP BY day, job_function) GROUP BY day
), industries AS (
  SELECT day, json_group_object(industry, n) AS industry_counts
  FROM (SELECT day, industry, count(*) n FROM classified WHERE job_function IS NOT NULL GROUP BY day, industry) GROUP BY day
)`
const marketFields = `'function_counts', json(coalesce(function_counts,'{}')),
  'industry_counts', json(coalesce(industry_counts,'{}')), 'classified_posts', coalesce(processed,0)`

const dailyRollups = `daily AS (
  SELECT day, count(*) AS total,
    coalesce(sum(json_extract(observation, '$.has_description')), 0) AS descriptions,
    coalesce(sum(json_extract(observation, '$.has_responsibility_candidates')), 0) AS candidates,
    coalesce(sum(json_extract(observation, '$.responsibilities') <> '{}'), 0) AS matches
  FROM relevant GROUP BY day
), skill_counts AS (
  SELECT day, value AS skill, count(*) AS posts
  FROM relevant, json_each(observation, '$.skills') GROUP BY day, skill
), skill_objects AS (
  SELECT day, json_group_object(skill, posts) AS skills FROM skill_counts GROUP BY day
), theme_groups(kind, path) AS (
  VALUES ('responsibilities', '$.responsibilities'),
    ('required_qualifications', '$.required_qualifications'),
    ('experience', '$.experience'),
    ('required_education', '$.required_education'),
    ('preferred_education', '$.preferred_education'),
    ('preferred_qualifications', '$.preferred_qualifications')
), mentions AS (
  SELECT day, kind, relevant.id, key AS theme, value AS excerpt,
    json_extract(observation, '$.source_url') AS source_url,
    row_number() OVER (PARTITION BY day, kind, key ORDER BY relevant.id) AS position
  FROM relevant CROSS JOIN theme_groups, json_each(observation, theme_groups.path)
), theme_counts AS (
  SELECT day, kind, theme, count(*) AS posts,
    json_group_array(json_object('posting_id', id, 'excerpt', excerpt, 'source_url', source_url)
      ORDER BY id) FILTER (WHERE position <= 2) AS examples
  FROM mentions GROUP BY day, kind, theme
), theme_group_objects AS (
  SELECT day, kind, json_group_object(theme, json_object('posts', posts, 'examples', json(examples))) AS group_themes
  FROM theme_counts GROUP BY day, kind
), theme_objects AS (
  SELECT day, json_group_object(kind, json(group_themes)) AS themes FROM theme_group_objects GROUP BY day
)`

const dailyPayload = `json_object(
  'skill_counts', json(coalesce(skills, '{}')),
  'responsibilities', json(coalesce(json_extract(themes, '$.responsibilities'), '{}')),
  'experience', json(coalesce(json_extract(themes, '$.experience'), '{}')),
  'required_education', json(coalesce(json_extract(themes, '$.required_education'), '{}')),
  'preferred_education', json(coalesce(json_extract(themes, '$.preferred_education'), '{}')),
  'required_qualifications', json(coalesce(json_extract(themes, '$.required_qualifications'), '{}')),
  'preferred_qualifications', json(coalesce(json_extract(themes, '$.preferred_qualifications'), '{}')),
  'total_posts', total, 'posts_with_description', descriptions,
  'posts_with_responsibility_candidates', candidates, 'posts_matching_tracked_themes', matches
)`
const joinedDays = "FROM daily LEFT JOIN skill_objects USING(day) LEFT JOIN theme_objects USING(day)"
// Earlier observations existed only for titles in the legacy report.
const legacyScope = "coalesce(json_extract(observation, '$.legacy_software_engineer'), 1) = 1"

// Scheduled rollups include historical observations on dates flagged by ingestion.
export const updateDaily = `
WITH relevant AS MATERIALIZED (
  SELECT id, insight_date AS day, observation
  FROM dirty_insight_days JOIN jobs ON insight_date = dirty_insight_days.post_date
  WHERE observation IS NOT NULL AND ${legacyScope}
), ${dailyRollups}
INSERT INTO job_insights_daily(search_key, post_date, payload)
SELECT 'software-engineer', daily.day, ${dailyPayload}
${joinedDays}
WHERE true
ON CONFLICT(search_key, post_date) DO UPDATE SET
  payload = excluded.payload, updated_at = excluded.updated_at
WHERE job_insights_daily.payload <> excluded.payload`

export function searchDaily(matched: string, ready: boolean, day: string) {
  return `
WITH population AS MATERIALIZED (
  SELECT j.id, j.input_hash, ${day} AS day, j.observation ${matched}
), relevant AS (SELECT * FROM population), ${dailyRollups}, ${marketRollups(ready)}
SELECT day AS post_date, json_patch(${dailyPayload}, json_object(${marketFields})) AS payload
${joinedDays} LEFT JOIN functions USING(day) LEFT JOIN industries USING(day) ORDER BY day DESC`
}

export const deleteEmptyDays = `
DELETE FROM job_insights_daily WHERE search_key = 'software-engineer'
  AND post_date IN (SELECT post_date FROM dirty_insight_days)
  AND NOT EXISTS (SELECT 1 FROM jobs WHERE insight_date = job_insights_daily.post_date
    AND observation IS NOT NULL AND ${legacyScope})`

// Only read the compact role observations for the requested page of dates.
export function allJobsDaily(filters: string, ready: boolean) {
  return `WITH dates AS (
    SELECT post_date, count(*) AS total,
      strftime('%Y-%m-%dT%H:%M:%fZ', max(last_success) / 1000.0, 'unixepoch') AS updated_at
    ${filters} GROUP BY post_date ORDER BY post_date DESC LIMIT ? OFFSET ?
  ), population AS MATERIALIZED (
    SELECT post_date AS day, jobs.id, jobs.input_hash
    FROM jobs JOIN dates USING(post_date) JOIN feed_state USING(source)
  ), ${marketRollups(ready)}, signals AS (
    SELECT day AS post_date, role_signal AS signal FROM classified
  ), relevant AS MATERIALIZED (
    SELECT post_date, json_extract(signal, '$.name') AS role, signal AS observation
    FROM signals WHERE signal IS NOT NULL
  ), totals AS (
    SELECT post_date, role, count(*) AS posts, sum(json_extract(observation, '$.analyzed')) AS analyzed
    FROM relevant GROUP BY post_date, role
  ), counts AS (
    SELECT post_date, role, value AS skill, count(*) AS mentions
    FROM relevant, json_each(observation, '$.skills')
    WHERE value <> 'Recruitment' OR json_extract(observation, '$.recruitment_checked') = 1
    GROUP BY post_date, role, skill
  ), skills AS (
    SELECT post_date, role, json_group_object(skill, mentions) AS items FROM counts GROUP BY post_date, role
  ), roles AS (
    SELECT post_date, json_group_object(role, json_object('posts', posts, 'analyzed', analyzed,
      'skill_counts', json(coalesce(items, '{}')))) AS data
    FROM totals LEFT JOIN skills USING(post_date, role) GROUP BY post_date
  )
  SELECT post_date, updated_at, json_object(${marketFields}, 'total_posts', total, 'roles', json(coalesce(data, '{}')),
    'skill_counts', json('{}'), 'responsibilities', json('{}'), 'posts_matching_tracked_themes', 0) AS payload
  FROM dates LEFT JOIN roles USING(post_date)
  LEFT JOIN functions ON functions.day=dates.post_date LEFT JOIN industries ON industries.day=dates.post_date
  ORDER BY dates.post_date DESC`
}
