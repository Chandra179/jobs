package aggregator

import "context"

// Service provides normalized listings to internal consumers.
type Service interface {
	// Collect returns a cached snapshot for the requested sources, or all enabled sources.
	Collect(ctx context.Context, sources ...string) (Snapshot, error)
	Platforms() []Platform
}

var _ Service = (*dependencies)(nil)
