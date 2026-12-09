package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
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
