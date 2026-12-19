package processor

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/Chandra179/jobs/server/internal/aggregator"
)

const unknownDate = "unknown"
const examplesPerTheme = 2

type DailyRow struct {
	SearchKey string          `json:"search_key"`
	PostDate  string          `json:"post_date"`
	Payload   json.RawMessage `json:"payload"`
}

// SummarizeSearch groups the current search matches and reuses their saved observations.
func SummarizeSearch(ctx context.Context, db *sql.DB, jobs []*aggregator.Job, activityDays bool) ([]DatedDailyRow, error) {
	ids := make([]string, 0, len(jobs))
	for _, job := range jobs {
		ids = append(ids, job.ID)
	}
	days := make(map[string]*dailyPayload)
	if len(ids) == 0 {
		return []DatedDailyRow{}, nil
	}
	companies, err := searchIndustries(ctx, db, jobs)
	if err != nil {
		return nil, err
	}
	keys, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, `
		SELECT posting_id, observation FROM job_insights_postings
		WHERE search_key = ? AND posting_id IN (SELECT value FROM json_each(?))
	`, SoftwareEngineer, string(keys))
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	saved := make(map[string]observation)
	for rows.Next() {
		var id, payload string
		if err := rows.Scan(&id, &payload); err != nil {
			return nil, err
		}
		var item observation
		if err := json.Unmarshal([]byte(payload), &item); err != nil {
			return nil, err
		}
		saved[id] = item
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, job := range jobs {
		date := job.PublishedAt
		if activityDays {
			date = job.ActivityAt()
		}
		if date == nil {
			continue
		}
		day := date.UTC().Format(time.DateOnly)
		if days[day] == nil {
			days[day] = &dailyPayload{SkillCounts: make(map[string]int), Responsibilities: make(map[string]responsibility)}
		}
		item := saved[job.ID]
		if signals := Process(*job); signals.HasDescription {
			item = observation{SourceURL: job.URL, PostingSignals: signals}
		}
		days[day].add(job.ID, item)
		days[day].addMarket(jobFunction(job), companies[employer(job).ID].Industry)
	}
	dates := make([]string, 0, len(days))
	for day := range days {
		dates = append(dates, day)
	}
	slices.Sort(dates)
	slices.Reverse(dates)
	result := make([]DatedDailyRow, 0, len(dates))
	for _, day := range dates {
		payload, err := json.Marshal(days[day])
		if err != nil {
			return nil, err
		}
		result = append(result, DatedDailyRow{PostDate: day, Payload: payload})
	}
	return result, nil
}

type dailyPayload struct {
	FunctionCounts                    map[string]int            `json:"function_counts,omitempty"`
	IndustryCounts                    map[string]int            `json:"industry_counts,omitempty"`
	Roles                             map[string]*roleSummary   `json:"roles,omitempty"`
	SkillCounts                       map[string]int            `json:"skill_counts"`
	Responsibilities                  map[string]responsibility `json:"responsibilities"`
	Experience                        map[string]responsibility `json:"experience,omitempty"`
	RequiredEducation                 map[string]responsibility `json:"required_education,omitempty"`
	PreferredEducation                map[string]responsibility `json:"preferred_education,omitempty"`
	RequiredQualifications            map[string]responsibility `json:"required_qualifications,omitempty"`
	PreferredQualifications           map[string]responsibility `json:"preferred_qualifications,omitempty"`
	ClassifiedPosts                   int                       `json:"classified_posts,omitempty"`
	TotalPosts                        int                       `json:"total_posts"`
	PostsWithDescription              int                       `json:"posts_with_description"`
	PostsWithResponsibilityCandidates int                       `json:"posts_with_responsibility_candidates"`
	PostsMatchingTrackedThemes        int                       `json:"posts_matching_tracked_themes"`
}

type responsibility struct {
	Examples []example `json:"examples"`
	Posts    int       `json:"posts"`
}

type example struct {
	PostingID string `json:"posting_id"`
	Excerpt   string `json:"excerpt"`
	SourceURL string `json:"source_url"`
}

type observation struct {
	Function  string `json:"function,omitempty"`
	CompanyID string `json:"company_id,omitempty"`
	Role      string `json:"role,omitempty"`
	SourceURL string `json:"source_url"`
	PostingSignals
	Version int `json:"mapping_version,omitempty"`
}

// UpdateDaily records new observations and rebuilds daily rollups in one
// transaction. It retains previously observed listings when feeds roll over.
func UpdateDaily(ctx context.Context, db *sql.DB, searchKey string, jobs []aggregator.Job) error {
	if searchKey != SoftwareEngineer && searchKey != AllJobs {
		return fmt.Errorf("unknown job insights search key %q", searchKey)
	}
	type postingRow struct {
		id, date, payload string
		employer          company
	}
	var postings []postingRow
	seen := make(map[string]struct{})
	for _, job := range jobs {
		var signals PostingSignals
		var role string
		if searchKey == SoftwareEngineer {
			// Some feeds append " @ Company" to the role title.
			title, _, _ := strings.Cut(job.Title, " @ ")
			if !softwareEngineerTitle.MatchString(title) {
				continue
			}
			signals = Process(job)
		} else if role = roleName(job.Title); role != "" {
			signals = extract(job, true)
		}
		if job.ID == "" {
			return fmt.Errorf("cannot store job insights for a posting without an ID")
		}
		if _, exists := seen[job.ID]; exists {
			continue
		}
		seen[job.ID] = struct{}{}
		date := unknownDate
		if job.PublishedAt != nil {
			date = job.PublishedAt.UTC().Format(time.DateOnly)
		}
		item := observation{Role: role, SourceURL: job.URL, PostingSignals: signals}
		var c company
		if searchKey == AllJobs {
			c = employer(&job)
			item.Function, item.CompanyID, item.Version = jobFunction(&job), c.ID, market.Version
		}
		payload, err := json.Marshal(item)
		if err != nil {
			return fmt.Errorf("encode posting %q: %w", job.ID, err)
		}
		postings = append(postings, postingRow{job.ID, date, string(payload), c})
	}
	if len(postings) == 0 {
		return nil
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin job insights update: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	for _, posting := range postings {
		if saveErr := saveCompany(ctx, tx, posting.employer); saveErr != nil {
			return saveErr
		}
		if _, execErr := tx.ExecContext(ctx, upsertPosting, searchKey, posting.id, posting.date, posting.payload); execErr != nil {
			return fmt.Errorf("save observation for posting %q: %w", posting.id, execErr)
		}
	}

	days, err := summarizeDays(ctx, tx, searchKey)
	if err != nil {
		return err
	}
	for day, data := range days {
		payload, err := json.Marshal(data)
		if err != nil {
			return fmt.Errorf("encode job insights for %s: %w", day, err)
		}
		if _, err := tx.ExecContext(ctx, upsertDaily, searchKey, day, string(payload)); err != nil {
			return fmt.Errorf("save job insights for %s: %w", day, err)
		}
	}

	// A corrected publication date may leave a previously saved bucket empty.
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM job_insights_daily
		WHERE search_key = ?
		  AND post_date NOT IN (SELECT post_date FROM job_insights_postings WHERE search_key = ?)
	`, searchKey, searchKey); err != nil {
		return fmt.Errorf("remove empty job insights dates: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit job insights: %w", err)
	}
	return nil
}

const upsertPosting = `
	INSERT INTO job_insights_postings (search_key, posting_id, post_date, observation)
	VALUES (?, ?, ?, ?)
	ON CONFLICT (search_key, posting_id) DO UPDATE SET
		post_date = COALESCE(NULLIF(excluded.post_date, 'unknown'), job_insights_postings.post_date),
		observation = CASE WHEN json_extract(excluded.observation, '$.has_description')
			OR excluded.search_key = 'all'
      THEN excluded.observation ELSE job_insights_postings.observation END
`

const upsertDaily = `
	INSERT INTO job_insights_daily (search_key, post_date, payload)
	VALUES (?, ?, ?)
	ON CONFLICT (search_key, post_date) DO UPDATE SET
		payload = excluded.payload,
		updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
	WHERE job_insights_daily.payload <> excluded.payload
`

func summarizeDays(ctx context.Context, tx *sql.Tx, searchKey string) (map[string]*dailyPayload, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT post_date, posting_id, observation, coalesce(i.industry,'Unknown') FROM job_insights_postings
		LEFT JOIN company_industries i ON i.company_id=json_extract(observation,'$.company_id') AND i.mapping_version=?
		WHERE search_key = ? ORDER BY post_date, posting_id
	`, market.Version, searchKey)
	if err != nil {
		return nil, fmt.Errorf("read job insights observations: %w", err)
	}
	defer func() { _ = rows.Close() }()
	days := make(map[string]*dailyPayload)
	for rows.Next() {
		var day, id, data, industry string
		if err := rows.Scan(&day, &id, &data, &industry); err != nil {
			return nil, fmt.Errorf("scan job insights observation: %w", err)
		}
		var item observation
		if err := json.Unmarshal([]byte(data), &item); err != nil {
			return nil, fmt.Errorf("decode observation for posting %q: %w", id, err)
		}
		if days[day] == nil {
			days[day] = &dailyPayload{
				SkillCounts:      make(map[string]int),
				Responsibilities: make(map[string]responsibility),
			}
		}
		days[day].add(id, item)
		if item.Version == market.Version {
			days[day].addMarket(item.Function, industry)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate job insights observations: %w", err)
	}
	return days, nil
}

func (data *dailyPayload) add(id string, item observation) {
	data.TotalPosts++
	if item.Role != "" {
		if data.Roles == nil {
			data.Roles = make(map[string]*roleSummary)
		}
		stat := data.Roles[item.Role]
		if stat == nil {
			stat = &roleSummary{Skills: make(map[string]int)}
			data.Roles[item.Role] = stat
		}
		stat.Posts++
		if item.HasDescription {
			stat.Analyzed++
		}
		for _, skill := range item.Skills {
			if skill == "Recruitment" && !item.RecruitmentChecked {
				continue
			}
			stat.Skills[skill]++
		}
		return
	}
	if item.HasDescription {
		data.PostsWithDescription++
	}
	if item.HasResponsibilityCandidates {
		data.PostsWithResponsibilityCandidates++
	}
	if len(item.Responsibilities) != 0 {
		data.PostsMatchingTrackedThemes++
	}
	for _, skill := range item.Skills {
		data.SkillCounts[skill]++
	}
	data.Responsibilities = addThemes(data.Responsibilities, item.Responsibilities, id, item.SourceURL)
	data.Experience = addThemes(data.Experience, item.Experience, id, item.SourceURL)
	data.RequiredEducation = addThemes(data.RequiredEducation, item.RequiredEducation, id, item.SourceURL)
	data.PreferredEducation = addThemes(data.PreferredEducation, item.PreferredEducation, id, item.SourceURL)
	data.RequiredQualifications = addThemes(data.RequiredQualifications, item.RequiredQualifications, id, item.SourceURL)
	data.PreferredQualifications = addThemes(data.PreferredQualifications, item.PreferredQualifications, id, item.SourceURL)
}

func addThemes(themes map[string]responsibility, quotes map[string]string, id, sourceURL string) map[string]responsibility {
	if themes == nil && len(quotes) > 0 {
		themes = make(map[string]responsibility)
	}
	for theme, excerpt := range quotes {
		stat := themes[theme]
		stat.Posts++
		if len(stat.Examples) < examplesPerTheme {
			stat.Examples = append(stat.Examples, example{PostingID: id, Excerpt: excerpt, SourceURL: sourceURL})
		}
		themes[theme] = stat
	}
	return themes
}

// ReadDaily returns the exact JSON payloads persisted for a search key.
func ReadDaily(ctx context.Context, db *sql.DB, searchKey string) ([]DailyRow, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT post_date, payload FROM job_insights_daily WHERE search_key = ?
		ORDER BY (post_date = 'unknown'), post_date DESC
	`, searchKey)
	if err != nil {
		return nil, fmt.Errorf("read daily job insights: %w", err)
	}
	defer func() { _ = rows.Close() }()
	result := make([]DailyRow, 0)
	for rows.Next() {
		var day, payload string
		if err := rows.Scan(&day, &payload); err != nil {
			return nil, fmt.Errorf("scan daily job insights: %w", err)
		}
		result = append(result, DailyRow{SearchKey: searchKey, PostDate: day, Payload: json.RawMessage(payload)})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate daily job insights: %w", err)
	}
	return result, nil
}
