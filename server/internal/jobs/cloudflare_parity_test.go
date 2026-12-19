package jobs

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"

	"github.com/Chandra179/jobs/server/internal/aggregator"
	"github.com/Chandra179/jobs/server/internal/processor"
	"github.com/Chandra179/jobs/server/store"
)

type fixtureTransport map[string][]byte

func (f fixtureTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	body, ok := f[request.URL.String()]
	if !ok {
		return nil, errors.New("unexpected vendor URL: " + request.URL.String())
	}
	return &http.Response{
		StatusCode: http.StatusOK, Header: http.Header{"Content-Type": {"application/json"}},
		Body: io.NopCloser(bytes.NewReader(body)),
	}, nil
}

// Generate reference API responses from the exact raw feeds consumed by the
// Worker. This test never contacts a vendor or a Cloudflare account.
func TestCloudflareReference(t *testing.T) {
	dir := os.Getenv("JOBS_PARITY_DIR")
	if dir == "" {
		t.Skip("JOBS_PARITY_DIR is required for Worker comparison")
	}
	read := func(name string) []byte {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	old := http.DefaultTransport
	http.DefaultTransport = fixtureTransport{
		"https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true": read("greenhouse.json"),
		"https://himalayas.app/jobs/api/search":                               read("himalayas.json"),
	}
	t.Cleanup(func() { http.DefaultTransport = old })

	db, err := store.NewSQLite(t.Context(), filepath.Join(t.TempDir(), "parity.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = db.Close() }()
	migration := readMigration(t)
	if _, migrationErr := db.ExecContext(t.Context(), migration); migrationErr != nil {
		t.Fatal(migrationErr)
	}

	deps, err := aggregator.NewDependencies(&aggregator.DependenciesConfig{Sources: "greenhouse:stripe,himalayas"})
	if err != nil {
		t.Fatal(err)
	}
	snapshot, err := deps.Collect(t.Context(), "")
	if err != nil {
		t.Fatal(err)
	}
	if updateErr := processor.UpdateDaily(t.Context(), db, processor.SoftwareEngineer, snapshot.Jobs); updateErr != nil {
		t.Fatal(updateErr)
	}
	server := gin.New()
	routes := NewDependencies(&DependenciesConfig{DB: db, Aggregator: deps})
	server.GET("/jobs/search", routes.HandleSearch)
	server.GET("/jobs/insights", routes.HandleInsights)

	var paths []string
	if decodeErr := json.Unmarshal(read("queries.json"), &paths); decodeErr != nil {
		t.Fatal(decodeErr)
	}
	type recorded struct {
		Body   json.RawMessage `json:"body"`
		Status int             `json:"status"`
	}
	result := make(map[string]recorded, len(paths))
	for _, path := range paths {
		response := httptest.NewRecorder()
		server.ServeHTTP(response, httptest.NewRequest("GET", path, nil))
		result[path] = recorded{Status: response.Code, Body: response.Body.Bytes()}
	}
	data, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "go-results.json"), data, 0600); err != nil {
		t.Fatal(err)
	}
}

func readMigration(t *testing.T) string {
	t.Helper()
	data, err := os.ReadFile("../../store/migrations/sqlite/00002_create_job_insights.sql")
	if err != nil {
		t.Fatal(err)
	}
	up, _, _ := bytes.Cut(data, []byte("-- +goose Down"))
	extra, err := os.ReadFile("../../store/migrations/sqlite/00003_company_industries.sql")
	if err != nil {
		t.Fatal(err)
	}
	marketSQL, _, _ := bytes.Cut(extra, []byte("-- +goose Down"))
	return string(up) + string(marketSQL)
}
