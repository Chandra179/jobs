package jobs

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"time"

	"github.com/Chandra179/jobs/server/internal/aggregator"
)

func (d *dependencies) search(ctx context.Context, request searchRequest) (searchResult, error) {
	snapshot, err := d.aggregator.Collect(ctx, strings.TrimSpace(request.Source))
	result := searchResult{
		Jobs:    []aggregator.Job{},
		Sources: snapshot.Sources,
		Pagination: pagination{
			Page: request.Page, PageSize: request.PageSize,
		},
	}
	experience := request.experienceFilter
	if experience.CandidateMonths != nil || experience.RequiredMonths != nil {
		result.ExperienceFilter = &experience
	}
	if err != nil {
		return result, err
	}

	terms := searchTokens(request.Query)
	roleTerms := searchTokens(request.Role)
	relevance := len(terms) > 0 && request.Sort != "newest"
	company := strings.ToLower(strings.TrimSpace(request.Company))
	location, filterLocation := locationFilters[request.Location]
	var postedBefore *time.Time
	if request.PostedTo != nil {
		nextDay := request.PostedTo.AddDate(0, 0, 1)
		postedBefore = &nextDay
	}
	type match struct {
		job  *aggregator.Job
		rank keywordRank
	}
	matches := make([]match, 0, len(snapshot.Jobs))
	for i := range snapshot.Jobs {
		job := &snapshot.Jobs[i]
		if !matchesDate(job.PublishedAt, request.PostedFrom, postedBefore) || !experience.matches(job.Experience) {
			continue
		}
		if !matchesJobExperience(request.JobExperience, job) || (filterLocation && !location.matches(job)) {
			continue
		}
		if company != "" && !strings.Contains(strings.ToLower(job.Company), company) {
			continue
		}
		if request.WorkplaceType != "" && job.WorkplaceType != request.WorkplaceType {
			continue
		}
		var title []string
		if len(roleTerms) > 0 || len(terms) > 0 {
			title = searchTokens(job.Title)
		}
		if !containsTerms(title, roleTerms) {
			continue
		}
		if len(terms) == 0 {
			matches = append(matches, match{job: job})
			continue
		}
		if rank, ok := rankKeywords(job, title, terms); ok {
			matches = append(matches, match{job: job, rank: rank})
		}
	}
	slices.SortFunc(matches, func(a, b match) int {
		if relevance {
			if order := compareRelevance(a.rank, b.rank); order != 0 {
				return order
			}
		}
		return compareJobs(a.job, b.job)
	})

	result.Pagination.Total = len(matches)
	result.Pagination.TotalPages = (len(matches) + request.PageSize - 1) / request.PageSize
	result.Pagination.HasNext = request.Page < result.Pagination.TotalPages
	if request.Page <= result.Pagination.TotalPages {
		start := (request.Page - 1) * request.PageSize
		page := matches[start:min(start+request.PageSize, len(matches))]
		result.Jobs = make([]aggregator.Job, 0, len(page))
		for _, item := range page {
			result.Jobs = append(result.Jobs, *item.job)
		}
	}

	return result, nil
}

func matchesDate(published, from, before *time.Time) bool {
	if from == nil && before == nil {
		return true
	}
	return published != nil &&
		(from == nil || !published.Before(*from)) &&
		(before == nil || published.Before(*before))
}

func compareJobs(a, b *aggregator.Job) int {
	switch {
	case a.PublishedAt == nil && b.PublishedAt != nil:
		return 1
	case a.PublishedAt != nil && b.PublishedAt == nil:
		return -1
	case a.PublishedAt != nil && b.PublishedAt != nil:
		if order := b.PublishedAt.Compare(*a.PublishedAt); order != 0 {
			return order
		}
	}
	return cmp.Compare(a.ID, b.ID)
}
