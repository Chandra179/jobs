package jobs

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/Chandra179/lux/server/internal/aggregator"
)

func (d *dependencies) HandleSearch(c *gin.Context) {
	var request searchRequest
	if err := c.ShouldBindQuery(&request); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid search query; page must be positive and page_size must be between 1 and 100"})
		return
	}

	result, err := d.search(c.Request.Context(), request)
	switch {
	case err == nil:
		c.JSON(http.StatusOK, result)
	case errors.Is(err, aggregator.ErrSourceNotEnabled):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
	case errors.Is(err, aggregator.ErrFeedsUnavailable):
		c.JSON(http.StatusBadGateway, gin.H{"error": err.Error(), "sources": result.Sources})
	case c.Request.Context().Err() != nil:
		return
	default:
		_ = c.Error(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not search jobs"})
	}
}
