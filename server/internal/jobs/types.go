package jobs

import "github.com/Chandra179/lux/server/internal/aggregator"

type searchRequest struct {
	Query    string `form:"q" binding:"max=200"`
	Source   string `form:"source" binding:"max=50"`
	Page     int    `form:"page,default=1" binding:"min=1"`
	PageSize int    `form:"page_size,default=20" binding:"min=1,max=100"`
}

type searchResult struct {
	Jobs       []aggregator.Job          `json:"jobs"`
	Sources    []aggregator.SourceStatus `json:"sources"`
	Pagination pagination                `json:"pagination"`
}

type pagination struct {
	Page       int  `json:"page"`
	PageSize   int  `json:"page_size"`
	Total      int  `json:"total"`
	TotalPages int  `json:"total_pages"`
	HasNext    bool `json:"has_next"`
}
