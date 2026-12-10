// Command job-insights collects postings and refreshes daily SQLite summaries.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/Chandra179/jobs/server/internal/aggregator"
	"github.com/Chandra179/jobs/server/internal/processor"
	"github.com/Chandra179/jobs/server/store"
)

func main() {
	searchKey := flag.String("search-key", processor.SoftwareEngineer, "predefined job insights search key")
	flag.Parse()
	if err := run(*searchKey); err != nil {
		log.Fatal(err)
	}
}

func run(searchKey string) error {
	feeds, err := aggregator.NewDependencies(&aggregator.DependenciesConfig{
		Sources: os.Getenv("JOB_SOURCES"),
	})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	snapshot, err := feeds.Collect(ctx, "")
	if err != nil {
		return fmt.Errorf("collect job postings: %w", err)
	}
	for _, source := range snapshot.Sources {
		if source.Status != "ready" {
			log.Printf("job source %s %s is %s", source.Source, source.Board, source.Status)
		}
	}
	dsn := os.Getenv("SQLITE_DSN")
	if dsn == "" {
		dsn = "jobs.db"
	}
	db, err := store.NewSQLite(ctx, dsn)
	if err != nil {
		return err
	}
	defer func() { _ = db.Close() }()
	if updateErr := processor.UpdateDaily(ctx, db, searchKey, snapshot.Jobs); updateErr != nil {
		return updateErr
	}
	rows, err := processor.ReadDaily(ctx, db, searchKey)
	if err != nil {
		return err
	}
	out := json.NewEncoder(os.Stdout)
	out.SetIndent("", "  ")
	return out.Encode(rows)
}
