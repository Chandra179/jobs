package aggregator

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"go.uber.org/zap"

	"github.com/Chandra179/jobs/server/client"
)

func (d *dependencies) Collect(ctx context.Context, sources ...string) (Snapshot, error) {
	enabled := make(map[string]bool, len(d.feeds))
	for _, feed := range d.feeds {
		enabled[feed.source.ID] = true
	}
	requested := make(map[string]bool, len(sources))
	for _, source := range sources {
		if source = strings.TrimSpace(source); source != "" {
			if !enabled[source] {
				return Snapshot{}, ErrSourceNotEnabled
			}
			requested[source] = true
		}
	}

	type result struct {
		status SourceStatus
		jobs   []Job
	}

	var group sync.WaitGroup
	results := make([]result, len(d.feeds))
	selected := 0
	for i, feed := range d.feeds {
		if len(requested) > 0 && !requested[feed.source.ID] {
			continue
		}
		selected++
		group.Go(func() {
			jobs, status := d.readFeed(ctx, feed)
			results[i] = result{jobs: jobs, status: status}
		})
	}
	group.Wait()

	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	if selected == 0 {
		return Snapshot{}, ErrSourceNotEnabled
	}
	var snapshot Snapshot
	available := false
	now := time.Now()
	seen := make(map[string]bool)
	for _, item := range results {
		if item.status.Source == "" {
			continue
		}
		snapshot.Sources = append(snapshot.Sources, item.status)
		available = available || item.status.Status != "unavailable"
		for _, job := range item.jobs {
			if !seen[job.ID] && (job.ExpiresAt == nil || job.ExpiresAt.After(now)) {
				snapshot.Jobs = append(snapshot.Jobs, job)
				seen[job.ID] = true
			}
		}
	}
	if !available {
		return snapshot, ErrFeedsUnavailable
	}
	return snapshot, nil
}

func (d *dependencies) readFeed(ctx context.Context, feed *feed) ([]Job, SourceStatus) {
	status := SourceStatus{Source: feed.source.ID, Board: feed.board}
	feed.mu.Lock()
	if time.Now().Before(feed.next) {
		jobs, state := feed.cached()
		feed.mu.Unlock()
		status.Status = state
		return jobs, status
	}

	done := feed.refreshing
	if done == nil {
		done = make(chan struct{})
		feed.refreshing = done
		// The refresh is shared across requests and has its own time limit.
		go d.refresh(context.WithoutCancel(ctx), feed)
	}
	feed.mu.Unlock()

	select {
	case <-ctx.Done():
		return nil, status
	case <-done:
		feed.mu.Lock()
		jobs, state := feed.cached()
		feed.mu.Unlock()
		status.Status = state
		return jobs, status
	}
}

func (feed *feed) cached() ([]Job, string) {
	if feed.failed {
		if time.Since(feed.savedAt) < maxStaleAge {
			return feed.jobs, "stale"
		}
		return nil, "unavailable"
	}
	return feed.jobs, "ready"
}

func (d *dependencies) refresh(ctx context.Context, feed *feed) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()

	jobs, err := d.fetchJobs(ctx, feed)
	now := time.Now()
	interval := time.Hour
	if feed.source.ID == "remotive" {
		interval = 6 * time.Hour
	}
	next := now.Add(interval)
	if err != nil && d.logger != nil {
		d.logger.Warn("job source refresh failed", zap.String("source", feed.source.ID), zap.String("board", feed.board), zap.Error(err))
	}
	var responseError *client.ResponseError
	if errors.As(err, &responseError) && responseError.RetryAt.After(next) {
		next = responseError.RetryAt
	}

	feed.mu.Lock()
	defer feed.mu.Unlock()
	feed.next = next
	feed.failed = err != nil
	if err == nil {
		feed.jobs = jobs
		feed.savedAt = now
	}
	close(feed.refreshing)
	feed.refreshing = nil
}
