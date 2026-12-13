package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/Chandra179/jobs/server/internal/aggregator"
	"github.com/Chandra179/jobs/server/internal/processor"
	"github.com/Chandra179/jobs/server/store"
)

func TestJobInsightsHandler(t *testing.T) {
	ctx := t.Context()
	db, err := store.NewSQLite(ctx, t.TempDir()+"/jobs.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	migration, err := os.ReadFile("../../store/migrations/sqlite/00002_create_job_insights.sql")
	if err != nil {
		t.Fatal(err)
	}
	up, _, _ := strings.Cut(string(migration), "-- +goose Down")
	extra, err := os.ReadFile("../../store/migrations/sqlite/00003_company_industries.sql")
	if err != nil {
		t.Fatal(err)
	}
	marketSQL, _, _ := strings.Cut(string(extra), "-- +goose Down")
	up += marketSQL
	if _, migrationErr := db.ExecContext(ctx, up); migrationErr != nil {
		t.Fatal(migrationErr)
	}
	day8 := time.Date(2026, time.December, 8, 0, 0, 0, 0, time.UTC)
	day9 := day8.AddDate(0, 0, 1)
	postings := []aggregator.Job{
		{ID: "a", Title: "Software Engineer", PublishedAt: &day8, Description: "Responsibilities: Build APIs with Postgres."},
		{ID: "b", Title: "Software Engineer", PublishedAt: &day9, Description: "Responsibilities: Build APIs with PostgreSQL."},
		{ID: "c", Title: "Software Engineer", Description: "Postgres"},
		{ID: "d", Title: "Marketing Strategist", PublishedAt: &day9},
	}
	for _, scope := range []string{processor.SoftwareEngineer, processor.AllJobs} {
		if updateErr := processor.UpdateDaily(ctx, db, scope, postings); updateErr != nil {
			t.Fatal(updateErr)
		}
	}
	engine := gin.New()
	engine.GET("/jobs/insights", NewDependencies(&DependenciesConfig{
		DB: db, Aggregator: testAggregator(func(context.Context, string) (aggregator.Snapshot, error) {
			return aggregator.Snapshot{Jobs: postings}, nil
		}),
	}).HandleInsights)

	for _, test := range []struct {
		name     string
		query    string
		dates    []string
		expected pagination
		status   int
	}{
		{"defaults", "?search_key=software-engineer", []string{"2026-12-09", "2026-12-08"}, pagination{Page: 1, PageSize: 30, Total: 2, TotalPages: 1}, 200},
		{"all jobs", "?search_key=all", []string{"2026-12-09", "2026-12-08"}, pagination{Page: 1, PageSize: 30, Total: 2, TotalPages: 1}, 200},
		{"all jobs after date", "?search_key=all&posted_from=2026-12-09&page_size=1", []string{"2026-12-09"}, pagination{Page: 1, PageSize: 1, Total: 1, TotalPages: 1}, 200},
		{"first page in range", "?search_key=software-engineer&posted_from=2026-12-08&posted_to=2026-12-09&page_size=1", []string{"2026-12-09"}, pagination{Page: 1, PageSize: 1, Total: 2, TotalPages: 2, HasNext: true}, 200},
		{"second page", "?search_key=software-engineer&page=2&page_size=1", []string{"2026-12-08"}, pagination{Page: 2, PageSize: 1, Total: 2, TotalPages: 2}, 200},
		{"inclusive upper bound", "?search_key=software-engineer&posted_to=2026-12-08", []string{"2026-12-08"}, pagination{Page: 1, PageSize: 30, Total: 1, TotalPages: 1}, 200},
		{"inclusive lower bound", "?search_key=software-engineer&posted_from=2026-12-09", []string{"2026-12-09"}, pagination{Page: 1, PageSize: 30, Total: 1, TotalPages: 1}, 200},
		{"empty range", "?search_key=software-engineer&posted_from=2026-12-10", nil, pagination{Page: 1, PageSize: 30}, 200},
		{"out of range page", "?search_key=software-engineer&page=2147483647&page_size=100", nil, pagination{Page: 2147483647, PageSize: 100, Total: 2, TotalPages: 1}, 200},
		{"missing key", "", nil, pagination{}, 400},
		{"unsupported key", "?search_key=other", nil, pagination{}, 400},
		{"invalid date", "?search_key=software-engineer&posted_from=2026-02-30", nil, pagination{}, 400},
		{"invalid date format", "?search_key=software-engineer&posted_to=2026-12-8", nil, pagination{}, 400},
		{"reversed range", "?search_key=software-engineer&posted_from=2026-12-09&posted_to=2026-12-08", nil, pagination{}, 400},
		{"invalid page", "?search_key=software-engineer&page=0", nil, pagination{}, 400},
		{"invalid page size", "?search_key=software-engineer&page_size=101", nil, pagination{}, 400},
	} {
		t.Run(test.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/jobs/insights"+test.query, nil))
			if response.Code != test.status {
				t.Fatalf("HTTP %d, expected %d: %s", response.Code, test.status, response.Body)
			}
			if response.Code != http.StatusOK {
				return
			}
			var actual insightsResult
			if err := json.Unmarshal(response.Body.Bytes(), &actual); err != nil {
				t.Fatal(err)
			}
			var dates []string
			scope := processor.SoftwareEngineer
			if strings.HasPrefix(test.query, "?search_key=all") {
				scope = processor.AllJobs
			}
			for _, day := range actual.Days {
				dates = append(dates, day.PostDate)
				var payload struct {
					SkillCounts map[string]int `json:"skill_counts"`
					TotalPosts  int            `json:"total_posts"`
				}
				if err := json.Unmarshal(day.Payload, &payload); err != nil {
					t.Fatal(err)
				}
				wantPosts, wantSkills := 1, 1
				if scope == processor.AllJobs {
					wantSkills = 0
					if day.PostDate == "2026-12-09" {
						wantPosts = 2
					}
				}
				if day.UpdatedAt == "" || payload.TotalPosts != wantPosts || payload.SkillCounts["postgresql"] != wantSkills {
					t.Fatalf("unexpected day: %+v", day)
				}
			}
			if actual.Days == nil || actual.SearchKey != scope ||
				actual.Pagination != test.expected || !slices.Equal(dates, test.dates) {
				t.Fatalf("unexpected response: %s", response.Body)
			}
		})
	}

	t.Run("recent search uses matched postings and saved observations", func(t *testing.T) {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet,
			"/jobs/insights?search_key=search&q=software+engineer&posted_to=2026-12-09&page=2&page_size=1", nil))
		if response.Code != http.StatusOK {
			t.Fatalf("HTTP %d: %s", response.Code, response.Body)
		}
		var result insightsResult
		if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		if result.Pagination.Total != 2 || len(result.Days) != 1 || result.Days[0].PostDate != "2026-12-08" {
			t.Fatalf("unexpected results: %s", response.Body)
		}
		var payload struct {
			Skills map[string]int `json:"skill_counts"`
			Total  int            `json:"total_posts"`
		}
		if err := json.Unmarshal(result.Days[0].Payload, &payload); err != nil {
			t.Fatal(err)
		}
		if payload.Total != 1 || payload.Skills["postgresql"] != 1 {
			t.Fatalf("unexpected counts: %+v", payload)
		}
	})
}
