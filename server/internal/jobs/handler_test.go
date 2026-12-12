package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/Chandra179/jobs/server/internal/aggregator"
)

func TestJobSearchExperience(t *testing.T) {
	months := func(value int) *int { return &value }
	withMinimum := func(value int) *aggregator.Experience {
		return &aggregator.Experience{MinimumRequiredMonths: months(value)}
	}
	calls := 0
	deps := NewDependencies(&DependenciesConfig{Aggregator: testAggregator(func(_ context.Context, _ string) (aggregator.Snapshot, error) {
		calls++
		return aggregator.Snapshot{Jobs: []aggregator.Job{
			{ID: "zero", Title: "Software Engineer", Company: "Example", Experience: withMinimum(0)},
			{ID: "two", Title: "Software Engineer", Company: "Example", Experience: withMinimum(24)},
			{ID: "three", Title: "Software Engineer", Company: "Example", Experience: withMinimum(36)},
			{ID: "four", Title: "Software Engineer", Company: "Example", Experience: withMinimum(48)},
			{ID: "six", Title: "Software Engineer", Company: "Other", Experience: withMinimum(72)},
			{ID: "unknown", Title: "Software Engineer", Description: "A 3-week onboarding program"},
			{ID: "specialized", Title: "Software Engineer", Experience: &aggregator.Experience{
				Requirements: []aggregator.ExperienceRequirement{{Scope: "specialized", Level: "required", MinMonths: 36}},
			}},
			{ID: "preferred", Title: "Software Engineer", Experience: &aggregator.Experience{
				Requirements: []aggregator.ExperienceRequirement{{Scope: "overall", Level: "preferred", MinMonths: 36}},
			}},
			{ID: "designer", Title: "Designer", Experience: withMinimum(36)},
			{ID: "cpp", Title: "C++ Engineer", Experience: withMinimum(36)},
			{ID: "numeric-title", Title: "Software Engineer 3"},
		}}, nil
	})})
	router := gin.New()
	router.GET("/jobs/search", deps.HandleSearch)

	for _, test := range []struct {
		query, params       string
		candidate, required *int
		ids                 []string
		total               int
		badRequest          bool
	}{
		{query: "software engineer 3 years+", required: months(36), ids: []string{"four", "six", "three"}, total: 3},
		{query: "software engineer 4 exp", candidate: months(48), ids: []string{"four", "three", "two", "zero"}, total: 4},
		{query: "SWE 3+ years", params: "&company=example&page_size=1&page=2", required: months(36), ids: []string{"three"}, total: 2},
		{query: "SWE requiring 36 months of experience", required: months(36), ids: []string{"four", "six", "three"}, total: 3},
		{query: "software engineer with 1.5 yrs", candidate: months(18), ids: []string{"zero"}, total: 1},
		{query: "software engineer", params: "&candidate_experience_months=48&min_required_experience_months=36", candidate: months(48), required: months(36), ids: []string{"four", "three"}, total: 2},
		{query: "software engineer 3 years+", params: "&min_required_experience_months=60", required: months(60), ids: []string{"six"}, total: 1},
		{params: "&candidate_experience_months=0", candidate: months(0), ids: []string{"zero"}, total: 1},
		{query: "C++ Engineer 4 exp", candidate: months(48), ids: []string{"cpp"}, total: 1},
		{query: "software engineer 3", ids: []string{"numeric-title", "unknown"}, total: 2},
		{params: "&candidate_experience_months=24&min_required_experience_months=36", badRequest: true},
		{params: "&candidate_experience_months=-1", badRequest: true},
		{params: "&min_required_experience_months=1201", badRequest: true},
		{params: "&candidate_experience_months=1.5", badRequest: true},
		{query: "software engineer 200 years", badRequest: true},
	} {
		t.Run(test.query+test.params, func(t *testing.T) {
			before := calls
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/jobs/search?q="+url.QueryEscape(test.query)+test.params, nil))
			if test.badRequest {
				if response.Code != http.StatusBadRequest || calls != before {
					t.Fatalf("expected HTTP 400 before aggregation, got %d: %s", response.Code, response.Body)
				}
				return
			}
			if response.Code != http.StatusOK {
				t.Fatalf("expected HTTP 200, got %d: %s", response.Code, response.Body)
			}
			var result searchResult
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			var want *experienceFilter
			if test.candidate != nil || test.required != nil {
				want = &experienceFilter{CandidateMonths: test.candidate, RequiredMonths: test.required}
			}
			var ids []string
			for _, job := range result.Jobs {
				ids = append(ids, job.ID)
			}
			if !reflect.DeepEqual(result.ExperienceFilter, want) || !slices.Equal(ids, test.ids) || result.Pagination.Total != test.total {
				t.Fatalf("unexpected result: %s", response.Body)
			}
		})
	}
}

type testAggregator func(context.Context, string) (aggregator.Snapshot, error)

func (stub testAggregator) Collect(ctx context.Context, sources ...string) (aggregator.Snapshot, error) {
	return stub(ctx, strings.Join(sources, ","))
}

func (testAggregator) Platforms() []aggregator.Platform { return nil }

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
				{ID: "2", Title: "Senior Engineer", Description: "Build with Go", PublishedAt: &published, WorkplaceType: "hybrid"},
				{ID: "3", Title: "Engineer", Description: "Build with Go", WorkplaceType: "remote"},
				{ID: "1", Title: "Engineer", Description: "Build with Go", PublishedAt: &published, WorkplaceType: "remote"},
				{ID: "4", Title: "Designer"},
			},
			Sources: []aggregator.SourceStatus{{Source: source, Status: "ready"}},
		}, nil
	})})
	router.GET("/jobs/search", deps.HandleSearch)

	for _, testCase := range []struct {
		query     string
		wantID    string
		sources   string
		status    int
		wantPage  int
		wantTotal int
		wantNext  bool
	}{
		{query: "?q=ENGINEER+GO&source=jobicy&page_size=1", status: http.StatusOK, wantPage: 1, wantID: "1", wantTotal: 3, wantNext: true},
		{query: "?q=engineer+go&source=jobicy&source=himalayas&page_size=1", status: http.StatusOK, wantPage: 1, wantID: "1", wantTotal: 3, wantNext: true, sources: "jobicy,himalayas"},
		{query: "?q=engineer+go&page=2&page_size=1", status: http.StatusOK, wantPage: 2, wantID: "2", wantTotal: 3, wantNext: true},
		{query: "?q=engineer+go&page=3&page_size=1", status: http.StatusOK, wantPage: 3, wantID: "3", wantTotal: 3},
		{query: "?q=engineer+go&workplace_type=remote&page=2&page_size=1", status: http.StatusOK, wantPage: 2, wantID: "3", wantTotal: 2},
		{query: "?workplace_type=unknown", status: http.StatusBadRequest},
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
			if testCase.sources != "" && (len(result.Sources) != 1 || result.Sources[0].Source != testCase.sources) {
				t.Fatalf("expected the handler to pass all sources, got %+v", result.Sources)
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
