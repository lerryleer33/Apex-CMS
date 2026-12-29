package store

import (
	"context"
	"time"

	"moderncms/internal/auth"
)

// PageView is one recorded view. No raw IP or user agent is stored: the
// visitor hash is sha256(ip + ua + day) truncated, enough to count daily
// uniques and useless for identifying anyone tomorrow.
type PageView struct {
	Path         string
	Collection   string
	ItemSlug     string
	ReferrerHost string
	VisitorHash  string
	CreatedAt    time.Time
}

func (q *Queries) InsertPageView(ctx context.Context, pv PageView) error {
	ws := auth.WorkspaceFromContext(ctx)
	_, err := q.Pool.Exec(ctx,
		`INSERT INTO page_views (workspace_id, path, collection_slug, item_slug, referrer_host, visitor_hash, created_at)
		 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		ws, pv.Path, pv.Collection, pv.ItemSlug, pv.ReferrerHost, pv.VisitorHash, pv.CreatedAt)
	return err
}

type AnalyticsDay struct {
	Day     string `json:"day"`
	Views   int    `json:"views"`
	Uniques int    `json:"uniques"`
}

type AnalyticsPage struct {
	Path       string `json:"path"`
	Collection string `json:"collection,omitempty"`
	ItemSlug   string `json:"itemSlug,omitempty"`
	Views      int    `json:"views"`
}

type AnalyticsReferrer struct {
	Host  string `json:"host"`
	Views int    `json:"views"`
}

type AnalyticsSummary struct {
	Days      int                 `json:"days"`
	Views     int                 `json:"views"`
	Uniques   int                 `json:"uniques"`
	Series    []AnalyticsDay      `json:"series"`
	TopPages  []AnalyticsPage     `json:"topPages"`
	Referrers []AnalyticsReferrer `json:"referrers"`
}

// AnalyticsSummary aggregates the last N days for the workspace. The
// series is dense: days without traffic report zero, so charts do not
// silently skip them.
func (q *Queries) AnalyticsSummary(ctx context.Context, days int) (AnalyticsSummary, error) {
	ws := auth.WorkspaceFromContext(ctx)
	if days <= 0 || days > 365 {
		days = 30
	}
	summary := AnalyticsSummary{Days: days, Series: []AnalyticsDay{}, TopPages: []AnalyticsPage{}, Referrers: []AnalyticsReferrer{}}
	since := time.Now().UTC().AddDate(0, 0, -days+1).Truncate(24 * time.Hour)

	if err := q.Pool.QueryRow(ctx,
		`SELECT count(*), count(DISTINCT visitor_hash) FROM page_views
		 WHERE workspace_id=$1 AND created_at >= $2`, ws, since).
		Scan(&summary.Views, &summary.Uniques); err != nil {
		return summary, err
	}

	rows, err := q.Pool.Query(ctx,
		`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD'), count(*), count(DISTINCT visitor_hash)
		 FROM page_views WHERE workspace_id=$1 AND created_at >= $2
		 GROUP BY 1 ORDER BY 1`, ws, since)
	if err != nil {
		return summary, err
	}
	byDay := map[string]AnalyticsDay{}
	for rows.Next() {
		var d AnalyticsDay
		if err := rows.Scan(&d.Day, &d.Views, &d.Uniques); err != nil {
			rows.Close()
			return summary, err
		}
		byDay[d.Day] = d
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return summary, err
	}
	for i := 0; i < days; i++ {
		day := since.AddDate(0, 0, i).Format("2006-01-02")
		entry := byDay[day]
		entry.Day = day
		summary.Series = append(summary.Series, entry)
	}

	pageRows, err := q.Pool.Query(ctx,
		`SELECT path, collection_slug, item_slug, count(*) FROM page_views
		 WHERE workspace_id=$1 AND created_at >= $2
		 GROUP BY path, collection_slug, item_slug ORDER BY count(*) DESC LIMIT 20`, ws, since)
	if err != nil {
		return summary, err
	}
	for pageRows.Next() {
		var p AnalyticsPage
		if err := pageRows.Scan(&p.Path, &p.Collection, &p.ItemSlug, &p.Views); err != nil {
			pageRows.Close()
			return summary, err
		}
		summary.TopPages = append(summary.TopPages, p)
	}
	pageRows.Close()
	if err := pageRows.Err(); err != nil {
		return summary, err
	}

	refRows, err := q.Pool.Query(ctx,
		`SELECT referrer_host, count(*) FROM page_views
		 WHERE workspace_id=$1 AND created_at >= $2 AND referrer_host <> ''
		 GROUP BY referrer_host ORDER BY count(*) DESC LIMIT 10`, ws, since)
	if err != nil {
		return summary, err
	}
	for refRows.Next() {
		var r AnalyticsReferrer
		if err := refRows.Scan(&r.Host, &r.Views); err != nil {
			refRows.Close()
			return summary, err
		}
		summary.Referrers = append(summary.Referrers, r)
	}
	refRows.Close()
	return summary, refRows.Err()
}

// PrunePageViews deletes views older than the retention window, across
// all workspaces. Analytics is a trend tool, not an archive.
func (q *Queries) PrunePageViews(ctx context.Context, retentionDays int) (int64, error) {
	if retentionDays <= 0 {
		retentionDays = 365
	}
	tag, err := q.Pool.Exec(ctx,
		`DELETE FROM page_views WHERE created_at < now() - make_interval(days => $1)`, retentionDays)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}
