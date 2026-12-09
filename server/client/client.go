// Package client fetches public job postings and feeds from supported vendors.
package client

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// The GermanTechJobs feed exceeded 14 MiB during research.
const maxResponseBytes = 32 << 20

var identifier = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

var defaultHTTPClient = &http.Client{Timeout: 30 * time.Second}

// Client reads vendor responses. Its zero value is ready to use.
type Client struct {
	httpClient *http.Client
}

// Options select an employer board, a posting detail, or vendor query parameters.
// Omit JobID for the source's listing endpoint.
type Options struct {
	Query url.Values
	Board string
	JobID string
}

// Fetch returns the vendor's raw JSON, RSS, or Atom response.
// For sources with multiple pages, pass the vendor's pagination parameters in Query.
func (client Client) Fetch(ctx context.Context, sourceID string, options Options) ([]byte, error) {
	for _, endpoint := range endpoints {
		if endpoint.source.ID == sourceID {
			body, err := client.fetch(ctx, endpoint, options)
			if err != nil {
				return nil, fmt.Errorf("%s: %w", sourceID, err)
			}
			return body, nil
		}
	}
	return nil, fmt.Errorf("unknown job source %q", sourceID)
}

func (endpoint endpoint) requestURL(options Options) (string, error) {
	if endpoint.source.RequiresBoard && !identifier.MatchString(options.Board) {
		return "", fmt.Errorf("board is required and must contain only letters, digits, hyphens, or underscores")
	}
	if !endpoint.source.RequiresBoard && options.Board != "" {
		return "", fmt.Errorf("source does not accept a board")
	}
	template := endpoint.listURL
	if options.JobID != "" {
		if !endpoint.source.SupportsDetail {
			return "", fmt.Errorf("source has no supported detail endpoint")
		}
		if !identifier.MatchString(options.JobID) {
			return "", fmt.Errorf("job ID must contain only letters, digits, hyphens, or underscores")
		}
		template = endpoint.detailURL
	}
	urlString := strings.NewReplacer("{board}", options.Board, "{job}", options.JobID).Replace(template)
	target, err := url.Parse(urlString)
	if err != nil {
		return "", fmt.Errorf("parse vendor URL: %w", err)
	}
	query := target.Query()
	for key, values := range options.Query {
		query[key] = values
	}
	target.RawQuery = query.Encode()
	return target.String(), nil
}

func (client Client) fetch(ctx context.Context, endpoint endpoint, options Options) ([]byte, error) {
	target, err := endpoint.requestURL(options)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, fmt.Errorf("create request: %w", err)
	}
	req.Header.Set("User-Agent", "Lux-Job-Client/1.0")
	if endpoint.source.Format == JSON {
		req.Header.Set("Accept", "application/json")
	} else {
		req.Header.Set("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml")
	}

	httpClient := client.httpClient
	if httpClient == nil {
		httpClient = defaultHTTPClient
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("send request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("vendor returned HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read response: %w", err)
	}
	if len(body) > maxResponseBytes {
		return nil, fmt.Errorf("vendor response exceeds %d bytes", maxResponseBytes)
	}
	if !validResponse(body, endpoint.source.Format) {
		return nil, fmt.Errorf("vendor response is not valid %s", endpoint.source.Format)
	}
	return body, nil
}

func validResponse(body []byte, format Format) bool {
	if format == JSON {
		return json.Valid(body)
	}

	var document struct{ XMLName xml.Name }
	if err := xml.Unmarshal(body, &document); err != nil {
		return false
	}
	return (format == RSS && document.XMLName.Local == "rss") ||
		(format == Atom && document.XMLName.Local == "feed")
}
