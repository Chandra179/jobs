package processor

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
)

type DailyPageQuery struct {
	PostedFrom string // Inclusive UTC date in YYYY-MM-DD format or empty.
	PostedTo   string // Inclusive UTC date in YYYY-MM-DD format or empty.
	SearchKey  string
	Page       int
	PageSize   int
}

type DatedDailyRow struct {
	PostDate  string          `json:"post_date"`
	UpdatedAt string          `json:"updated_at,omitempty"`
	Payload   json.RawMessage `json:"payload"`
}

// ReadDailyPage reads dated summaries from one SQLite snapshot so the rows and
// total agree even if the processor commits a refresh during the request.
func ReadDailyPage(ctx context.Context, db *sql.DB, query DailyPageQuery) ([]DatedDailyRow, int, error) {
	if query.Page < 1 || query.PageSize < 1 {
		return nil, 0, fmt.Errorf("page and page size must be positive")
	}
	where := " FROM job_insights_daily WHERE search_key = ? AND post_date <> ?"
	args := []any{query.SearchKey, unknownDate}
	if query.PostedFrom != "" {
		where += " AND post_date >= ?"
		args = append(args, query.PostedFrom)
	}
	if query.PostedTo != "" {
		where += " AND post_date <= ?"
		args = append(args, query.PostedTo)
	}

	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, 0, fmt.Errorf("begin job insights read: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var total int
	if countErr := tx.QueryRowContext(ctx, "SELECT COUNT(*)"+where, args...).Scan(&total); countErr != nil {
		return nil, 0, fmt.Errorf("count dated job insights: %w", countErr)
	}
	if total == 0 || query.Page-1 > (total-1)/query.PageSize {
		return []DatedDailyRow{}, total, nil
	}
	offset := (query.Page - 1) * query.PageSize
	args = append(args, query.PageSize, offset)
	rows, err := tx.QueryContext(ctx,
		"SELECT post_date, updated_at, payload"+where+" ORDER BY post_date DESC LIMIT ? OFFSET ?", args...)
	if err != nil {
		return nil, 0, fmt.Errorf("read dated job insights: %w", err)
	}
	defer func() { _ = rows.Close() }()

	days := make([]DatedDailyRow, 0, min(query.PageSize, total-offset))
	for rows.Next() {
		var day DatedDailyRow
		var payload string
		if scanErr := rows.Scan(&day.PostDate, &day.UpdatedAt, &payload); scanErr != nil {
			return nil, 0, fmt.Errorf("scan dated job insights: %w", scanErr)
		}
		day.Payload = json.RawMessage(payload)
		days = append(days, day)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("iterate dated job insights: %w", err)
	}
	return days, total, nil
}
