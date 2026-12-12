package main

import (
	"context"
	"flag"
	"fmt"
	"net/url"
	"os"
	"os/signal"

	"github.com/Chandra179/jobs/server/client"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run() error {
	sourceID := flag.String("source", "", "source ID, or omit to list sources")
	board := flag.String("board", "", "public employer board identifier")
	job := flag.String("job", "", "posting ID for a supported detail endpoint")
	queryString := flag.String("query", "", "source parameters, such as count=1 or keywords=developer&location=Jakarta")
	flag.Parse()

	if *sourceID == "" {
		for _, source := range client.Sources() {
			fmt.Printf("%-21s %-4s %s\n", source.ID, source.Format, source.Name)
		}
		return nil
	}

	query, err := url.ParseQuery(*queryString)
	if err != nil {
		return fmt.Errorf("invalid query: %w", err)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	jobs := client.Client{JoobleAPIKey: os.Getenv("JOOBLE_API_KEY")}
	body, err := jobs.Fetch(ctx, *sourceID, client.Options{
		Board: *board,
		JobID: *job,
		Query: query,
	})
	if err != nil {
		return err
	}
	_, err = os.Stdout.Write(body)
	return err
}
