package client

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestFetchJooble(t *testing.T) {
	const key = "test-key"
	const body = `{"jobs":[]}`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.Method != http.MethodPost || req.URL.RequestURI() != "/api/"+key || req.Header.Get("Content-Type") != "application/json" {
			t.Error("expected a JSON POST to the keyed endpoint")
		}
		var search map[string]string
		if err := json.NewDecoder(req.Body).Decode(&search); err != nil || search["keywords"] != "software engineer" {
			t.Errorf("unexpected search payload: %v (%v)", search, err)
		}
		switch search["location"] {
		case "Indonesia":
			_, _ = io.WriteString(w, body)
		case "Jakarta":
			http.Redirect(w, req, "/redirect", http.StatusTemporaryRedirect)
		default:
			t.Errorf("unexpected search location or redirect: %q", search["location"])
		}
	}))
	t.Cleanup(server.Close)
	client := Client{httpClient: server.Client(), JoobleAPIKey: key}
	source := endpoint{source: Source{ID: "jooble", Format: JSON}, listURL: server.URL + "/api/"}
	if result, err := client.fetch(t.Context(), source, Options{}); err != nil || string(result) != body {
		t.Fatalf("got body %q and error %v", result, err)
	}
	if _, err := client.fetch(t.Context(), source, Options{Query: url.Values{"location": {"Jakarta"}}}); err == nil || !strings.Contains(err.Error(), "HTTP 307") {
		t.Fatalf("expected the redirect to be returned as a vendor error, got %v", err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := client.fetch(ctx, source, Options{}); err == nil || strings.Contains(err.Error(), key) {
		t.Fatalf("expected a transport error with the key omitted, got %v", err)
	}
}

func TestRequestURL(t *testing.T) {
	greenhouse := endpoint{
		source:    Source{RequiresBoard: true, SupportsDetail: true},
		listURL:   "https://boards-api.greenhouse.io/v1/boards/{board}/jobs?content=true",
		detailURL: "https://boards-api.greenhouse.io/v1/boards/{board}/jobs/{job}?pay_transparency=true",
	}

	query := url.Values{"locale": {"en GB"}}
	target, err := greenhouse.requestURL(Options{Board: "example-board", JobID: "123", Query: query})
	if err != nil {
		t.Fatal(err)
	}
	want := "https://boards-api.greenhouse.io/v1/boards/example-board/jobs/123?locale=en+GB&pay_transparency=true"
	if target != want {
		t.Fatalf("got %q, want %q", target, want)
	}
	if len(query) != 1 {
		t.Fatalf("request altered the caller's query: %v", query)
	}

	for _, options := range []Options{{}, {Board: "../other"}, {Board: "example-board", JobID: "../123"}} {
		if _, err := greenhouse.requestURL(options); err == nil {
			t.Errorf("expected invalid request options to fail: %+v", options)
		}
	}
	if _, err := (Client{}).Fetch(t.Context(), "unknown", Options{}); err == nil {
		t.Error("expected an unknown source to fail")
	}
}

func TestFetchValidatesVendorResponse(t *testing.T) {
	for _, testCase := range []struct {
		name   string
		body   string
		err    string
		format Format
		status int
	}{
		{name: "json", body: `{"jobs":[]}`, format: JSON, status: http.StatusOK},
		{name: "rss", body: `<rss><channel/></rss>`, format: RSS, status: http.StatusOK},
		{name: "atom", body: `<feed xmlns="http://www.w3.org/2005/Atom"/>`, format: Atom, status: http.StatusOK},
		{name: "login page", body: `<html>Sign in</html>`, format: RSS, status: http.StatusOK, err: "not valid rss"},
		{name: "rate limit", format: JSON, status: http.StatusTooManyRequests, err: "HTTP 429"},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
				if req.Method != http.MethodGet || req.Header.Get("Authorization") != "" || req.Header.Get("Cookie") != "" {
					t.Errorf("expected a credential-free GET request")
				}
				w.WriteHeader(testCase.status)
				_, _ = io.WriteString(w, testCase.body)
			}))
			t.Cleanup(server.Close)

			client := Client{httpClient: server.Client()}
			source := endpoint{source: Source{Format: testCase.format}, listURL: server.URL}
			body, err := client.fetch(t.Context(), source, Options{})
			if testCase.err != "" {
				if err == nil || !strings.Contains(err.Error(), testCase.err) {
					t.Fatalf("got error %v, want %q", err, testCase.err)
				}
				return
			}
			if err != nil || string(body) != testCase.body {
				t.Fatalf("got body %q and error %v", body, err)
			}
		})
	}

	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err := (Client{}).Fetch(ctx, "jobicy", Options{})
	if err == nil {
		t.Fatal("expected a canceled request to fail")
	}
}
