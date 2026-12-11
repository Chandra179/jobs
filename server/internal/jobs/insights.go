package jobs

import (
	"net/http"

	"github.com/gin-gonic/gin"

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
	Pagination pagination                `json:"pagination"`
}

func (d *dependencies) HandleInsights(c *gin.Context) {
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
