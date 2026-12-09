package aggregator

import "context"

// Service provides normalized listings to internal consumers.
type Service interface {
	// Collect returns a cached snapshot for one source, or every enabled source
	// when source is empty.
	Collect(ctx context.Context, source string) (Snapshot, error)
}

var _ Service = (*dependencies)(nil)
