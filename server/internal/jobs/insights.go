package jobs

import (
	"errors"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/Chandra179/jobs/server/internal/aggregator"
	"github.com/Chandra179/jobs/server/internal/processor"
)

type insightsRequest struct {
	PostedFrom string `form:"posted_from" binding:"omitempty,datetime=2006-01-02"`
	PostedTo   string `form:"posted_to" binding:"omitempty,datetime=2006-01-02"`
	SearchKey  string `form:"search_key" binding:"required,max=64"`
	Page       int    `form:"page,default=1" binding:"min=1"`
	PageSize   int    `form:"page_size,default=30" binding:"min=1,max=100"`
}

type insightsResult struct {
	SearchKey  string                    `json:"search_key"`
	Days       []processor.DatedDailyRow `json:"days"`
	Sources    []aggregator.SourceStatus `json:"sources,omitempty"`
	Pagination pagination                `json:"pagination"`
}

func (d *dependencies) HandleInsights(c *gin.Context) {
	if c.Query("search_key") == "search" {
		d.handleSearchInsights(c)
		return
	}
	var request insightsRequest
	if err := c.ShouldBindQuery(&request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "search_key is required. Use YYYY-MM-DD for dates, a positive page, and page_size from 1 to 100."})
		return
	}
	if request.SearchKey != processor.SoftwareEngineer && request.SearchKey != processor.AllJobs {
		c.JSON(http.StatusBadRequest, gin.H{"error": "unknown job insights search key"})
		return
	}
	if request.PostedTo != "" && request.PostedFrom > request.PostedTo {
		c.JSON(http.StatusBadRequest, gin.H{"error": "posted_from must be on or before posted_to"})
		return
	}

	ctx := c.Request.Context()
	days, total, err := processor.ReadDailyPage(ctx, d.db, processor.DailyPageQuery{
		SearchKey: request.SearchKey, PostedFrom: request.PostedFrom, PostedTo: request.PostedTo,
		Page: request.Page, PageSize: request.PageSize,
	})
	if err != nil {
		if ctx.Err() == nil {
			_ = c.Error(err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "could not read job insights"})
		}
		return
	}
	totalPages := total / request.PageSize
	if total%request.PageSize != 0 {
		totalPages++
	}
	c.JSON(http.StatusOK, insightsResult{
		SearchKey: request.SearchKey,
		Days:      days,
		Pagination: pagination{
			Page: request.Page, PageSize: request.PageSize, Total: total,
			TotalPages: totalPages, HasNext: request.Page < totalPages,
		},
	})
}

func (d *dependencies) handleSearchInsights(c *gin.Context) {
	var request searchRequest
	if err := c.ShouldBindQuery(&request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid search insights query"})
		return
	}
	if c.Query("page_size") == "" {
		request.PageSize = 30
	}
	if _, ok := locationFilters[request.Location]; request.Location != "" && !ok {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid location"})
		return
	}
	if err := request.parseExperienceQuery(); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	now := time.Now().UTC()
	end := now.Truncate(24 * time.Hour)
	if request.PostedTo != nil {
		end = *request.PostedTo
	}
	if request.PostedFrom != nil && request.PostedFrom.After(end) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "posted_from must be on or before posted_to"})
		return
	}
	start := end.AddDate(0, 0, -29)
	if request.PostedFrom == nil || request.PostedFrom.Before(start) {
		request.PostedFrom = &start
	}
	request.PostedTo = &end
	ctx := c.Request.Context()
	snapshot, err := d.aggregator.Collect(ctx, request.Source...)
	switch {
	case errors.Is(err, aggregator.ErrSourceNotEnabled):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	case errors.Is(err, aggregator.ErrFeedsUnavailable):
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error(), "sources": snapshot.Sources})
		return
	case ctx.Err() != nil:
		return
	case err != nil:
		_ = c.Error(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not read search insights"})
		return
	}

	activityDays := request.Recency != ""
	matches := matchingJobs(snapshot.Jobs, request, now, activityDays)
	jobs := make([]*aggregator.Job, 0, len(matches))
	for _, match := range matches {
		jobs = append(jobs, match.job)
	}
	days, err := processor.SummarizeSearch(ctx, d.db, jobs, activityDays)
	if err != nil {
		if ctx.Err() == nil {
			_ = c.Error(err)
			c.JSON(http.StatusInternalServerError, gin.H{"error": "could not read search insights"})
		}
		return
	}
	total := len(days)
	totalPages := (total + request.PageSize - 1) / request.PageSize
	page := days[:0]
	if request.Page <= totalPages {
		offset := (request.Page - 1) * request.PageSize
		page = days[offset:min(offset+request.PageSize, total)]
	}
	c.JSON(http.StatusOK, insightsResult{
		SearchKey: "search", Days: page, Sources: snapshot.Sources,
		Pagination: pagination{Page: request.Page, PageSize: request.PageSize, Total: total, TotalPages: totalPages, HasNext: request.Page < totalPages},
	})
}
