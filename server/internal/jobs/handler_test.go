package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/Chandra179/lux/server/internal/aggregator"
)

type testAggregator func(context.Context, string) (aggregator.Snapshot, error)

func (stub testAggregator) Collect(ctx context.Context, source string) (aggregator.Snapshot, error) {
	return stub(ctx, source)
}

func TestJobSearchHandler(t *testing.T) {
	published := time.Date(2026, time.December, 1, 0, 0, 0, 0, time.UTC)
	router := gin.New()
	deps := NewDependencies(&DependenciesConfig{Aggregator: testAggregator(func(_ context.Context, source string) (aggregator.Snapshot, error) {
		if source == "disabled" {
			return aggregator.Snapshot{}, aggregator.ErrSourceNotEnabled
		}
		if source == "offline" {
			return aggregator.Snapshot{Sources: []aggregator.SourceStatus{{Source: source, Status: "unavailable"}}}, aggregator.ErrFeedsUnavailable
		}
		return aggregator.Snapshot{
			Jobs: []aggregator.Job{
				{ID: "2", Title: "Senior Engineer", Description: "Build with Go", PublishedAt: &published},
				{ID: "3", Title: "Engineer", Description: "Build with Go"},
				{ID: "1", Title: "Engineer", Description: "Build with Go", PublishedAt: &published},
				{ID: "4", Title: "Designer"},
			},
			Sources: []aggregator.SourceStatus{{Source: source, Status: "ready"}},
		}, nil
	})})
	router.GET("/jobs/search", deps.HandleSearch)

	for _, testCase := range []struct {
		query     string
		wantID    string
		status    int
		wantPage  int
		wantTotal int
		wantNext  bool
	}{
		{query: "?q=ENGINEER+GO&source=jobicy&page_size=1", status: http.StatusOK, wantPage: 1, wantID: "1", wantTotal: 3, wantNext: true},
		{query: "?q=engineer+go&page=2&page_size=1", status: http.StatusOK, wantPage: 2, wantID: "2", wantTotal: 3, wantNext: true},
		{query: "?q=engineer+go&page=3&page_size=1", status: http.StatusOK, wantPage: 3, wantID: "3", wantTotal: 3},
		{query: "?page=2147483647&page_size=1", status: http.StatusOK, wantPage: 2147483647, wantTotal: 4},
		{query: "?page=0", status: http.StatusBadRequest},
		{query: "?page_size=101", status: http.StatusBadRequest},
		{query: "?sort=unknown", status: http.StatusBadRequest},
		{query: "?source=disabled", status: http.StatusBadRequest},
		{query: "?source=offline", status: http.StatusBadGateway},
	} {
		t.Run(testCase.query, func(t *testing.T) {
			response := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, "/jobs/search"+testCase.query, nil)
			router.ServeHTTP(response, request)
			if response.Code != testCase.status {
				t.Fatalf("got HTTP %d, want %d: %s", response.Code, testCase.status, response.Body)
			}
			if response.Code != http.StatusOK {
				return
			}
			var result searchResult
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if result.Pagination.Page != testCase.wantPage || result.Pagination.Total != testCase.wantTotal ||
				result.Pagination.HasNext != testCase.wantNext {
				t.Fatalf("unexpected pagination: %+v", result.Pagination)
			}
			if testCase.wantID != "" && (len(result.Jobs) != 1 || result.Jobs[0].ID != testCase.wantID) {
				t.Fatalf("unexpected page of jobs: %+v", result.Jobs)
			}
			if testCase.wantID == "" && (result.Jobs == nil || len(result.Jobs) != 0) {
				t.Fatalf("expected an empty array beyond the last page, got %+v", result.Jobs)
			}
		})
	}
}

func TestJobSearchFilters(t *testing.T) {
	start := time.Date(2026, time.December, 1, 0, 0, 0, 0, time.UTC)
	before := start.Add(-time.Nanosecond)
	next := start.AddDate(0, 0, 1)
	end := next.Add(-time.Nanosecond).In(time.FixedZone("WIB", 7*60*60))
	calls := 0
	deps := NewDependencies(&DependenciesConfig{Aggregator: testAggregator(func(_ context.Context, _ string) (aggregator.Snapshot, error) {
		calls++
		return aggregator.Snapshot{Jobs: []aggregator.Job{
			{ID: "start", Title: "Software Engineer", Company: "Stripe, Inc.", PublishedAt: &start},
			{ID: "end", Title: "Senior SWE", Company: "Stripe", PublishedAt: &end},
			{ID: "before", Title: "Software Engineer", Company: "Stripe", PublishedAt: &before},
			{ID: "next", Title: "Software Engineer", Company: "Stripe", PublishedAt: &next},
			{ID: "undated", Title: "Software Engineer", Company: "Stripe"},
			{ID: "wrong-company", Title: "Software Engineer", Company: "Other Co", Description: "Build with Stripe", PublishedAt: &end},
			{ID: "wrong-role", Title: "Designer", Company: "Stripe", Description: "Work with a software engineer", PublishedAt: &end},
			{ID: "fullstack", Title: "Full-Stack Developer", Company: "Stripe", PublishedAt: &end},
		}}, nil
	})})
	router := gin.New()
	router.GET("/jobs/search", deps.HandleSearch)

	for _, testCase := range []struct {
		query  string
		wantID string
		total  int
		status int
	}{
		{query: "?role=swe&company=%20sTriPe%20&posted_from=2026-12-01&posted_to=2026-12-01&page=2&page_size=1", wantID: "start", total: 2, status: http.StatusOK},
		{query: "?role=software+engineer&company=Stripe&posted_to=2026-12-01", wantID: "end", total: 3, status: http.StatusOK},
		{query: "?role=swe&company=Stripe&posted_from=2026-12-02", wantID: "next", total: 1, status: http.StatusOK},
		{query: "?role=swe&company=Stripe", wantID: "next", total: 5, status: http.StatusOK},
		{query: "?role=fullstack&company=Stripe", wantID: "fullstack", total: 1, status: http.StatusOK},
		{query: "?role=full+stack&company=Stripe", wantID: "fullstack", total: 1, status: http.StatusOK},
		{query: "?posted_from=2026-02-30", status: http.StatusBadRequest},
		{query: "?posted_to=2026-12-01T00:00:00Z", status: http.StatusBadRequest},
		{query: "?posted_from=2026-12-02&posted_to=2026-12-01", status: http.StatusBadRequest},
	} {
		t.Run(testCase.query, func(t *testing.T) {
			beforeRequest := calls
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/jobs/search"+testCase.query, nil))
			if response.Code != testCase.status {
				t.Fatalf("got HTTP %d, want %d: %s", response.Code, testCase.status, response.Body)
			}
			if response.Code == http.StatusBadRequest {
				if calls != beforeRequest {
					t.Fatal("invalid dates triggered aggregation")
				}
				return
			}
			var result searchResult
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if result.Pagination.Total != testCase.total || len(result.Jobs) == 0 || result.Jobs[0].ID != testCase.wantID {
				t.Fatalf("unexpected filtered results: %+v", result)
			}
		})
	}
}

func TestJobSearchRelevance(t *testing.T) {
	older := time.Date(2026, time.December, 1, 0, 0, 0, 0, time.UTC)
	newer := older.AddDate(0, 0, 1)
	deps := NewDependencies(&DependenciesConfig{Aggregator: testAggregator(func(_ context.Context, _ string) (aggregator.Snapshot, error) {
		return aggregator.Snapshot{Jobs: []aggregator.Job{
			{ID: "description", Title: "Product Manager", Description: "Work with a software engineer.", PublishedAt: &newer},
			{ID: "metadata", Title: "Project Manager", Tags: []string{"software engineer"}, PublishedAt: &older},
			{ID: "partial-title", Title: "Systems Engineer", Description: "Write software.", PublishedAt: &newer},
			{ID: "separated-title", Title: "Engineer, Software Systems", PublishedAt: &newer},
			{ID: "phrase-title", Title: "Senior Software Engineer", PublishedAt: &older},
			{ID: "alias-title", Title: "Senior SWE", PublishedAt: &older},
			{ID: "go-title", Title: "Golang Developer", PublishedAt: &older},
			{ID: "go-description", Title: "Backend Developer", Description: "Build APIs with Go.", PublishedAt: &newer},
			{ID: "substring", Title: "Google Cloud Consultant", Description: "MongoDB and data governance.", PublishedAt: &newer},
			{ID: "marketing", Title: "Go-to-Market Manager", PublishedAt: &newer},
			{ID: "cpp", Title: "C++ Developer", PublishedAt: &older},
			{ID: "csharp", Title: "C# Programmer", PublishedAt: &older},
			{ID: "net", Title: "ASP.NET Developer", PublishedAt: &older},
			{ID: "network", Title: "Network Specialist", PublishedAt: &older},
			{ID: "fullstack", Title: "Full-Stack Developer", PublishedAt: &older},
		}}, nil
	})})
	router := gin.New()
	router.GET("/jobs/search", deps.HandleSearch)

	for _, testCase := range []struct {
		query   string
		wantIDs []string
		total   int
	}{
		{query: "q=software+engineer&page_size=3", total: 6, wantIDs: []string{"alias-title", "phrase-title", "separated-title"}},
		{query: "q=SWE&sort=relevance&page_size=3&page=2", total: 6, wantIDs: []string{"partial-title", "metadata", "description"}},
		{query: "q=SWE&sort=newest&page_size=1", total: 6, wantIDs: []string{"description"}},
		{query: "page_size=1", total: 15, wantIDs: []string{"description"}},
		{query: "q=Go", total: 2, wantIDs: []string{"go-title", "go-description"}},
		{query: "q=Golang", total: 2, wantIDs: []string{"go-title", "go-description"}},
		{query: "q=go+to+market", total: 1, wantIDs: []string{"marketing"}},
		{query: "q=C%2B%2B", total: 1, wantIDs: []string{"cpp"}},
		{query: "role=C%23", total: 1, wantIDs: []string{"csharp"}},
		{query: "q=.NET", total: 1, wantIDs: []string{"net"}},
		{query: "q=fullstack", total: 1, wantIDs: []string{"fullstack"}},
	} {
		t.Run(testCase.query, func(t *testing.T) {
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/jobs/search?"+testCase.query, nil))
			if response.Code != http.StatusOK {
				t.Fatalf("got HTTP %d: %s", response.Code, response.Body)
			}
			var result searchResult
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			var ids []string
			for _, job := range result.Jobs {
				ids = append(ids, job.ID)
			}
			if result.Pagination.Total != testCase.total || !slices.Equal(ids, testCase.wantIDs) {
				t.Fatalf("got total %d and jobs %v, want total %d and jobs %v", result.Pagination.Total, ids, testCase.total, testCase.wantIDs)
			}
		})
	}
}
