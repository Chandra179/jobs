package jobs

import (
	"database/sql"

	"github.com/Chandra179/jobs/server/internal/aggregator"
)

type DependenciesConfig struct {
	DB         *sql.DB
	Aggregator aggregator.Service
}

type dependencies struct {
	db         *sql.DB
	aggregator aggregator.Service
}

func NewDependencies(config *DependenciesConfig) *dependencies {
	return &dependencies{db: config.DB, aggregator: config.Aggregator}
}
