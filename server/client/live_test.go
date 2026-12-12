//go:build live

package client

import (
	"bytes"
	"encoding/json"
	"encoding/xml"
	"net/url"
	"os"
	"strconv"
	"testing"
)

func TestLiveSources(t *testing.T) {
	tests := map[string]struct {
		query      string
		board      string
		collection string
		field      string
	}{
		"jobicy":               {query: "count=1", collection: "jobs", field: "jobDescription"},
		"remotive":             {query: "limit=1", collection: "jobs", field: "description"},
		"himalayas":            {query: "country=ID", collection: "jobs", field: "description"},
		"arbeitnow":            {collection: "data", field: "description"},
		"remote-ok":            {field: "description"},
		"we-work-remotely":     {},
		"python-jobs":          {},
		"hacker-news":          {},
		"greenhouse":           {board: "stripe", collection: "jobs", field: "content"},
		"lever":                {board: "leverdemo", query: "limit=1", field: "description"},
		"ashby":                {board: "ashby", collection: "jobs", field: "descriptionHtml"},
		"smartrecruiters":      {board: "BoschGroup", query: "limit=1", collection: "content", field: "id"},
		"recruitee":            {board: "bunq", collection: "offers", field: "description"},
		"workable":             {board: "epignosis", collection: "jobs", field: "description"},
		"tokyodev":             {},
		"germantechjobs":       {},
		"swissdevjobs":         {},
		"working-nomads":       {field: "description"},
		"awesome-jobs-vietnam": {query: "per_page=5", field: "body"},
		"taiwan-frontend-jobs": {query: "per_page=5", field: "body"},
		"jooble":               {collection: "jobs", field: "snippet"},
	}

	client := Client{JoobleAPIKey: os.Getenv("JOOBLE_API_KEY")}
	for _, source := range Sources() {
		t.Run(source.ID, func(t *testing.T) {
			if source.ID == "jooble" && client.JoobleAPIKey == "" {
				t.Skip("JOOBLE_API_KEY is required for the Jooble live check")
			}
			testCase, ok := tests[source.ID]
			if !ok {
				t.Fatal("missing live test parameters")
			}

			query, err := url.ParseQuery(testCase.query)
			if err != nil {
				t.Fatal(err)
			}
			options := Options{Board: testCase.board, Query: query}
			body, err := client.Fetch(t.Context(), source.ID, options)
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("received %d bytes of %s", len(body), source.Format)
			switch {
			case source.Format != JSON:
				checkLiveFeed(t, body, source.Format)
			case source.ID == "hacker-news":
				var ids []int64
				if err := json.Unmarshal(body, &ids); err != nil || len(ids) == 0 {
					t.Fatalf("expected Hacker News job IDs, got %d entries and error %v", len(ids), err)
				}
				options.JobID = strconv.FormatInt(ids[0], 10)
				checkLiveDetail(t, client, source.ID, options, "title")
			default:
				items := liveItems(t, body, testCase.collection, testCase.field)
				if source.ID == "smartrecruiters" {
					if err := json.Unmarshal(items[0]["id"], &options.JobID); err != nil {
						t.Fatal(err)
					}
					options.Query = nil
					checkLiveDetail(t, client, source.ID, options, "jobAd")
				}
			}
		})
	}
}

func checkLiveFeed(t *testing.T, body []byte, format Format) {
	t.Helper()
	var feed struct {
		Items   []struct{} `xml:"channel>item"`
		Entries []struct{} `xml:"entry"`
	}
	if err := xml.Unmarshal(body, &feed); err != nil {
		t.Fatal(err)
	}
	if format == RSS && len(feed.Items) == 0 || format == Atom && len(feed.Entries) == 0 {
		t.Fatal("feed contained no entries")
	}
}

func liveItems(t *testing.T, body []byte, collection, field string) []map[string]json.RawMessage {
	t.Helper()
	if collection != "" {
		var envelope map[string]json.RawMessage
		if err := json.Unmarshal(body, &envelope); err != nil {
			t.Fatal(err)
		}
		body = envelope[collection]
	}
	var items []map[string]json.RawMessage
	if err := json.Unmarshal(body, &items); err != nil {
		t.Fatal(err)
	}
	for _, item := range items {
		if len(item[field]) > 0 && !bytes.Equal(item[field], []byte(`""`)) && !bytes.Equal(item[field], []byte("null")) {
			return items
		}
	}
	t.Fatalf("no job entry had a non-empty %q field", field)
	return nil
}

func checkLiveDetail(t *testing.T, client Client, sourceID string, options Options, field string) {
	t.Helper()
	body, err := client.Fetch(t.Context(), sourceID, options)
	if err != nil {
		t.Fatal(err)
	}
	var item map[string]json.RawMessage
	if err := json.Unmarshal(body, &item); err != nil {
		t.Fatal(err)
	}
	if len(item[field]) == 0 {
		t.Fatalf("job detail did not include %q", field)
	}
}
