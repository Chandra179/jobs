package jobs

import "github.com/Chandra179/lux/server/internal/aggregator"

type DependenciesConfig struct {
	Aggregator aggregator.Service
}

type dependencies struct {
	aggregator aggregator.Service
}

func NewDependencies(config *DependenciesConfig) *dependencies {
	return &dependencies{aggregator: config.Aggregator}
}
