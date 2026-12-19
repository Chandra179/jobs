package aggregator

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Chandra179/jobs/server/client"
)

func TestCollectSharesRefreshAndKeepsLastGoodSnapshot(t *testing.T) {
	deps, err := NewDependencies(&DependenciesConfig{Sources: "jobicy"})
	if err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	started := make(chan struct{})
	release := make(chan struct{})
	deps.fetch = func(context.Context, string, client.Options) ([]byte, error) {
		calls.Add(1)
		close(started)
		<-release
		return []byte(`{"jobs":[
			{"id":42,"jobTitle":"Backend Engineer","jobDescription":"<p>Go &amp; SQL</p><script>ignored</script>","url":"https://jobicy.com/jobs/42","salaryMin":80000,"salaryCurrency":"USD","salaryPeriod":"annual"},
			{"id":43,"jobTitle":"Expired Engineer","url":"https://jobicy.com/jobs/43","expiryDate":"2020-01-01"}
		]}`), nil
	}

	type result struct {
		err      error
		snapshot Snapshot
	}
	results := make(chan result, 2)
	collect := func() {
		snapshot, collectErr := deps.Collect(t.Context(), "")
		results <- result{snapshot: snapshot, err: collectErr}
	}
	go collect()
	<-started
	go collect()
	close(release)
	for range 2 {
		outcome := <-results
		if outcome.err != nil {
			t.Fatal(outcome.err)
		}
		if len(outcome.snapshot.Jobs) != 1 || outcome.snapshot.Sources[0].Status != "ready" {
			t.Fatalf("unexpected snapshot: %+v", outcome.snapshot)
		}
		job := outcome.snapshot.Jobs[0]
		if job.ID != "jobicy:42" || job.Description != "Go & SQL" ||
			job.Salary == nil || job.Salary.Min == nil || *job.Salary.Min != 80000 {
			t.Fatalf("unexpected normalized job: %+v", job)
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("got %d requests for one refresh", calls.Load())
	}

	retryAt := time.Now().Add(2 * time.Hour)
	deps.fetch = func(context.Context, string, client.Options) ([]byte, error) {
		calls.Add(1)
		return nil, &client.ResponseError{StatusCode: http.StatusTooManyRequests, RetryAt: retryAt}
	}
	feed := deps.feeds[0]
	feed.next = time.Time{}
	stale, err := deps.Collect(t.Context(), "jobicy")
	if err != nil || len(stale.Jobs) != 1 || stale.Sources[0].Status != "stale" {
		t.Fatalf("expected last good snapshot, got %+v and %v", stale, err)
	}
	if !feed.next.Equal(retryAt) {
		t.Fatalf("next refresh at %s, want %s", feed.next, retryAt)
	}

	feed.savedAt = time.Now().Add(-25 * time.Hour)
	unavailable, err := deps.Collect(t.Context(), "")
	if !errors.Is(err, ErrFeedsUnavailable) || len(unavailable.Jobs) != 0 || calls.Load() != 2 {
		t.Fatalf("unexpected result after cached jobs expired: %+v, %v", unavailable, err)
	}
}

func TestSourceConfiguration(t *testing.T) {
	for _, sources := range []string{"greenhouse", "jobicy:demo", "lever:../other", "unknown", "jooble"} {
		if _, err := NewDependencies(&DependenciesConfig{Sources: sources}); err == nil {
			t.Errorf("expected invalid configuration %q to fail", sources)
		}
	}
	deps, err := NewDependencies(&DependenciesConfig{Sources: "lever:demo,lever:demo,jobicy"})
	if err != nil || len(deps.feeds) != 2 {
		t.Fatalf("expected two configured feeds, got %v and %v", deps, err)
	}
	if _, err := deps.Collect(t.Context(), "himalayas"); !errors.Is(err, ErrSourceNotEnabled) {
		t.Fatalf("expected source-not-enabled error, got %v", err)
	}
}

func TestCollectJooble(t *testing.T) {
	deps, err := NewDependencies(&DependenciesConfig{Client: client.Client{JoobleAPIKey: "test-key"}})
	if err != nil {
		t.Fatal(err)
	}
	deps.fetch = func(_ context.Context, source string, _ client.Options) ([]byte, error) {
		if source != "jooble" {
			return nil, errors.New("unexpected source")
		}
		return []byte(`{"jobs":[{"id":42,"title":"Software Engineer","company":"Example","location":"Jakarta","snippet":"Build <b>Go</b> services","type":"Full-time","link":"https://id.jooble.org/jdp/42","salary":"Rp10.000.000","updated":"2026-12-10T10:00:00Z"}]}`), nil
	}
	snapshot, err := deps.Collect(t.Context(), "jooble")
	if err != nil || len(snapshot.Jobs) != 1 {
		t.Fatalf("expected a Jooble job, got %+v and %v", snapshot, err)
	}
	job := snapshot.Jobs[0]
	if job.ID != "jooble:42" || job.Description != "Build Go services" || job.Location != "Jakarta" ||
		job.URL != "https://id.jooble.org/jdp/42" || job.PublishedAt != nil || job.Salary == nil || job.Salary.Text != "Rp10.000.000" {
		t.Fatalf("unexpected normalized Jooble job: %+v", job)
	}
}

func TestCollectSelectedPlatforms(t *testing.T) {
	deps, err := NewDependencies(&DependenciesConfig{Sources: "jobicy,himalayas,lever:one,lever:two"})
	if err != nil {
		t.Fatal(err)
	}
	wantPlatforms := []Platform{{ID: "jobicy", Name: "Jobicy"}, {ID: "himalayas", Name: "Himalayas"}, {ID: "lever", Name: "Lever"}}
	if got := deps.Platforms(); !slices.Equal(got, wantPlatforms) {
		t.Fatalf("got platforms %v, want %v", got, wantPlatforms)
	}
	var calls atomic.Int32
	deps.fetch = func(_ context.Context, source string, _ client.Options) ([]byte, error) {
		calls.Add(1)
		if source == "lever" {
			return []byte("[]"), nil
		}
		return []byte(`{"jobs":[]}`), nil
	}
	if _, collectErr := deps.Collect(t.Context(), "jobicy", "disabled"); !errors.Is(collectErr, ErrSourceNotEnabled) || calls.Load() != 0 {
		t.Fatalf("expected disabled platform to fail before refresh, got %v (%d calls)", collectErr, calls.Load())
	}
	snapshot, err := deps.Collect(t.Context(), "jobicy", "lever", "jobicy")
	if err != nil || len(snapshot.Sources) != 3 || calls.Load() != 3 {
		t.Fatalf("expected three feeds across two selected platforms, got %+v (%d calls), %v", snapshot.Sources, calls.Load(), err)
	}
}
