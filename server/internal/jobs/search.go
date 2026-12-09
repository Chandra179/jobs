package jobs

import (
	"cmp"
	"context"
	"slices"
	"strings"

	"github.com/Chandra179/lux/server/internal/aggregator"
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
	if err != nil {
		return result, err
	}

	terms := strings.Fields(strings.ToLower(request.Query))
	matches := make([]aggregator.Job, 0, len(snapshot.Jobs))
	for _, job := range snapshot.Jobs {
		if len(terms) == 0 || matchesTerms(job, terms) {
			matches = append(matches, job)
		}
	}
	slices.SortFunc(matches, compareJobs)

	result.Pagination.Total = len(matches)
	result.Pagination.TotalPages = (len(matches) + request.PageSize - 1) / request.PageSize
	result.Pagination.HasNext = request.Page < result.Pagination.TotalPages
	if request.Page <= result.Pagination.TotalPages {
		start := (request.Page - 1) * request.PageSize
		result.Jobs = matches[start:min(start+request.PageSize, len(matches))]
	}

	return result, nil
}

func matchesTerms(job aggregator.Job, terms []string) bool {
	text := strings.ToLower(strings.Join([]string{
		job.Title, job.Company, job.Location, job.WorkplaceType, job.EmploymentType,
		job.Description, strings.Join(job.Tags, " "),
	}, " "))
	for _, term := range terms {
		if !strings.Contains(text, term) {
			return false
		}
	}
	return true
}

func compareJobs(a, b aggregator.Job) int {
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
