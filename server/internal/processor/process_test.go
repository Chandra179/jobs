package processor

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Chandra179/jobs/server/internal/aggregator"
	"github.com/Chandra179/jobs/server/store"
)

func TestProcess(t *testing.T) {
	result := Process(aggregator.Job{
		Description: "Fallback text includes Kafka.",
		DescriptionSections: `<h2>Responsibilities</h2>
<ul><li>Design APIs backed by PostgreSQL.</li><li>Build and maintain backend services.</li></ul>
<h2>Minimum requirements</h2><p>Experience with Postgres and Python. Mentor engineers during the interview.</p>
<script>Java</script>`,
	})
	if !result.HasDescription || !result.HasResponsibilityCandidates ||
		!slices.Equal(result.Skills, []string{"postgresql", "python"}) {
		t.Fatalf("unexpected posting signals: %+v", result)
	}
	if len(result.Responsibilities) != 1 ||
		!strings.HasPrefix(result.Responsibilities["build-and-operate-services"], "Design APIs") {
		t.Fatalf("unexpected responsibilities: %+v", result.Responsibilities)
	}

	withoutHeading := Process(aggregator.Job{
		Description: "We're a team that builds APIs. You’ll mentor engineers and collaborate with designers.",
	})
	if len(withoutHeading.Responsibilities) != 2 ||
		withoutHeading.Responsibilities["mentor-and-lead-engineers"] == "" ||
		withoutHeading.Responsibilities["collaborate-across-teams"] == "" {
		t.Fatalf("expected two themes from the role action: %+v", withoutHeading)
	}
}

func TestUpdateAndReadDaily(t *testing.T) {
	ctx := t.Context()
	db, err := store.NewSQLite(ctx, t.TempDir()+"/insights.db")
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

	// This timestamp falls on December 8 in UTC.
	dated := time.Date(2026, time.December, 9, 1, 0, 0, 0, time.FixedZone("WIB", 7*60*60))
	entry := aggregator.Job{
		ID: "1", Company: "PT Bank Central Asia Tbk.", Title: "Senior Software Engineer", PublishedAt: &dated, URL: "https://example.com/jobs/1",
		Description: "Responsibilities: Design APIs with PostgreSQL. Build services with Postgres. Requirements: Python.",
	}
	undated := aggregator.Job{ID: "2", Title: "SWE", Description: "Use K8s and PostgreSQL."}
	unrelated := aggregator.Job{ID: "3", Title: "IT Support @ SWE Digital", Description: "PostgreSQL."}

	alias := aggregator.Job{ID: "4", Company: "BCA", Title: "SWE II", PublishedAt: &dated, Description: "Python, Python"}
	analyst := aggregator.Job{ID: "5", Company: "Sample Ltd", CompanyIndustry: "Software", Title: "Data Analyst", PublishedAt: &dated, Description: "Excel and SQL"}
	for range 2 {
		if updateErr := UpdateDaily(ctx, db, AllJobs, []aggregator.Job{entry, entry, alias, analyst}); updateErr != nil {
			t.Fatal(updateErr)
		}
	}
	all, err := ReadDaily(ctx, db, AllJobs)
	if err != nil || len(all) != 1 {
		t.Fatalf("all jobs: %v %v", all, err)
	}
	var summary dailyPayload
	if decodeErr := json.Unmarshal(all[0].Payload, &summary); decodeErr != nil {
		t.Fatal(decodeErr)
	}
	if summary.ClassifiedPosts != 3 || summary.FunctionCounts["Technology"] != 2 || summary.FunctionCounts["Data & AI"] != 1 || summary.IndustryCounts["Banking"] != 2 || summary.IndustryCounts["Software"] != 1 {
		t.Fatalf("unexpected market coverage: %s", all[0].Payload)
	}
	analyst.CompanyIndustry = ""
	filtered, err := SummarizeSearch(ctx, db, []*aggregator.Job{&analyst}, false)
	if err != nil || len(filtered) != 1 || !strings.Contains(string(filtered[0].Payload), `"Software":1`) {
		t.Fatalf("search did not reuse industry: %v %v", filtered, err)
	}
	engineer := summary.Roles["Software Engineer"]
	analystStats := summary.Roles["Data Analyst"]
	if summary.TotalPosts != 3 || len(summary.Roles) != 2 || engineer == nil || analystStats == nil || engineer.Posts != 2 || engineer.Skills["python"] != 2 || analystStats.Skills["Excel"] != 1 || analystStats.Skills["python"] != 0 {
		t.Fatalf("unexpected role counts: %s", all[0].Payload)
	}

	for range 2 {
		if updateErr := UpdateDaily(ctx, db, SoftwareEngineer, []aggregator.Job{entry, entry, undated, unrelated}); updateErr != nil {
			t.Fatal(updateErr)
		}
	}
	rows, err := ReadDaily(ctx, db, SoftwareEngineer)
	if err != nil || len(rows) != 2 || rows[0].PostDate != "2026-12-08" || rows[1].PostDate != "unknown" {
		t.Fatalf("unexpected saved rows: %+v (%v)", rows, err)
	}
	var data dailyPayload
	if decodeErr := json.Unmarshal(rows[0].Payload, &data); decodeErr != nil {
		t.Fatal(decodeErr)
	}
	if count := data.Responsibilities["build-and-operate-services"]; data.TotalPosts != 1 ||
		data.SkillCounts["postgresql"] != 1 || count.Posts != 1 || len(count.Examples) != 1 || count.Examples[0].SourceURL != entry.URL {
		t.Fatalf("unexpected saved payload: %s", rows[0].Payload)
	}

	// A later observation supplies a date for the second listing. Its old
	// unknown bucket disappears and the first listing stays in the report.
	undated.PublishedAt = &dated
	if updateErr := UpdateDaily(ctx, db, SoftwareEngineer, []aggregator.Job{undated}); updateErr != nil {
		t.Fatal(updateErr)
	}
	rows, err = ReadDaily(ctx, db, SoftwareEngineer)
	if err != nil || len(rows) != 1 || rows[0].PostDate != "2026-12-08" {
		t.Fatalf("unexpected rows after date correction: %+v (%v)", rows, err)
	}
	data = dailyPayload{}
	if err := json.Unmarshal(rows[0].Payload, &data); err != nil {
		t.Fatal(err)
	}
	if data.TotalPosts != 2 || data.SkillCounts["postgresql"] != 2 || data.SkillCounts["kubernetes"] != 1 {
		t.Fatalf("unexpected payload after date correction: %s", rows[0].Payload)
	}
}

func TestBackgroundAndNormalizedThemes(t *testing.T) {
	minimum := 36
	result := Process(aggregator.Job{
		Experience:  &aggregator.Experience{MinimumRequiredMonths: &minimum},
		Description: "Your impact\nReview pull requests. Perform code reviews. Create RESTful endpoints.\nRequirements\nBachelor’s degree. Experience with PGSQL and Postgres.\nPreferred\nMaster's degree. React JS.",
	})
	if len(result.Responsibilities) != 2 || result.Responsibilities["code-review"] != "Review pull requests." ||
		result.Responsibilities["build-and-operate-services"] == "" || !slices.Equal(result.Skills, []string{"postgresql", "react"}) ||
		len(result.RequiredEducation) != 1 || result.RequiredEducation["bachelor"] == "" || result.PreferredEducation["master"] == "" ||
		result.Experience["three"] == "" {
		t.Fatalf("unexpected signals: %+v", result)
	}
}
