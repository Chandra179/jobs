package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/Chandra179/jobs/server/internal/aggregator"
)

func TestSearchJobExperienceAndLocation(t *testing.T) {
	twoYears, threeYears := 24, 36
	jobs := []aggregator.Job{
		{ID: "intern", Title: "Engineering Intern", Location: "Jakarta"},
		{ID: "two", Title: "Engineer", Location: "Indonesia", Experience: &aggregator.Experience{MinimumRequiredMonths: &twoYears}},
		{ID: "eligible", Title: "Engineer", Location: "Remote", EligibleCountries: []string{"ID"}, Experience: &aggregator.Experience{MinimumRequiredMonths: &threeYears}},
		{ID: "europe", Title: "Engineer", Location: "Anywhere in Europe", Experience: &aggregator.Experience{MinimumRequiredMonths: &threeYears}},
	}
	deps := NewDependencies(&DependenciesConfig{Aggregator: testAggregator(func(context.Context, string) (aggregator.Snapshot, error) {
		return aggregator.Snapshot{Jobs: jobs}, nil
	})})
	router := gin.New()
	router.GET("/jobs/search", deps.HandleSearch)

	for _, test := range []struct {
		query, id string
	}{
		{"location=asia&job_experience=internship", "intern"},
		{"location=indonesia&job_experience=over-2", "eligible"},
		{"location=europe&job_experience=over-2", "europe"},
		{"location=worldwide", ""},
	} {
		t.Run(test.query, func(t *testing.T) {
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/jobs/search?"+test.query, nil))
			if response.Code != http.StatusOK {
				t.Fatalf("HTTP %d: %s", response.Code, response.Body)
			}
			var result searchResult
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if test.id == "" && len(result.Jobs) == 0 {
				return
			}
			if len(result.Jobs) != 1 || result.Jobs[0].ID != test.id {
				t.Fatalf("unexpected jobs: %+v", result.Jobs)
			}
		})
	}
}
