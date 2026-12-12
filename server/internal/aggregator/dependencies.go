package aggregator

import (
	"context"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"go.uber.org/zap"

	"github.com/Chandra179/jobs/server/client"
)

const defaultSources = "jobicy,himalayas,remotive,remote-ok,we-work-remotely,greenhouse:stripe," +
	"arbeitnow,python-jobs,hacker-news,lever:palantir,ashby:ashby,smartrecruiters:BoschGroup," +
	"recruitee:bunq,workable:epignosis,tokyodev,germantechjobs,swissdevjobs,working-nomads," +
	"awesome-jobs-vietnam,taiwan-frontend-jobs"
const maxStaleAge = 24 * time.Hour

var boardID = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

type DependenciesConfig struct {
	Logger  *zap.Logger
	Client  client.Client
	Sources string // Comma-separated source IDs or source:board pairs.
}

type dependencies struct {
	fetch  func(context.Context, string, client.Options) ([]byte, error)
	logger *zap.Logger
	feeds  []*feed
}

type feed struct {
	query      url.Values
	refreshing chan struct{}
	jobs       []Job
	savedAt    time.Time
	next       time.Time
	board      string
	source     client.Source
	failed     bool
	mu         sync.Mutex
}

func NewDependencies(config *DependenciesConfig) (*dependencies, error) {
	sources := config.Sources
	hasJoobleKey := strings.TrimSpace(config.Client.JoobleAPIKey) != ""
	if strings.TrimSpace(sources) == "" {
		sources = defaultSources
		if hasJoobleKey {
			sources += ",jooble"
		}
	}
	available := make(map[string]client.Source)
	for _, source := range client.Sources() {
		available[source.ID] = source
	}

	deps := &dependencies{fetch: config.Client.Fetch, logger: config.Logger}
	seen := make(map[string]bool)
	for setting := range strings.SplitSeq(sources, ",") {
		setting = strings.TrimSpace(setting)
		id, board, hasBoard := strings.Cut(setting, ":")
		source, ok := available[id]
		if !ok {
			return nil, fmt.Errorf("unknown job source %q", id)
		}
		if id == "jooble" && !hasJoobleKey {
			return nil, fmt.Errorf("JOOBLE_API_KEY is required when jooble is enabled")
		}
		if source.RequiresBoard != hasBoard || (hasBoard && !boardID.MatchString(board)) {
			return nil, fmt.Errorf("invalid board for job source %q", id)
		}
		key := id + ":" + strings.ToLower(board)
		if !seen[key] {
			deps.feeds = append(deps.feeds, &feed{source: source, board: board, query: firstBatch(id)})
			seen[key] = true
		}
	}

	return deps, nil
}

func (d *dependencies) Platforms() []Platform {
	seen := make(map[string]bool)
	platforms := make([]Platform, 0, len(d.feeds))
	for _, feed := range d.feeds {
		if !seen[feed.source.ID] {
			seen[feed.source.ID] = true
			platforms = append(platforms, Platform{ID: feed.source.ID, Name: feed.source.Name})
		}
	}
	return platforms
}

func firstBatch(source string) url.Values {
	switch source {
	case "jobicy":
		return url.Values{"count": {"100"}}
	case "lever":
		return url.Values{"limit": {"100"}}
	case "smartrecruiters":
		return url.Values{"limit": {"10"}}
	default:
		return nil
	}
}
