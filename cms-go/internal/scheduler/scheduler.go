// Package scheduler promotes draft content to published once its scheduled
// publishAt time passes, dispatching content.publish webhooks for each item.
package scheduler

import (
	"context"
	"log"
	"os"
	"strconv"
	"time"

	"moderncms/internal/auth"
	"moderncms/internal/handlers"
	"moderncms/internal/store"
	"moderncms/internal/webhook"
)

// DefaultRetention is the number of revisions kept per item when no explicit
// configuration is provided. Override via RETENTION_REVISIONS.
const DefaultRetention = 20

// Scheduler polls the store on a fixed interval and publishes due drafts.
type Scheduler struct {
	Queries    *store.Queries
	Dispatcher *webhook.Dispatcher
	Interval   time.Duration
}

// New builds a Scheduler with the given poll interval.
func New(q *store.Queries, d *webhook.Dispatcher, interval time.Duration) *Scheduler {
	return &Scheduler{Queries: q, Dispatcher: d, Interval: interval}
}

// Run blocks, ticking every Interval until ctx is cancelled.
func (s *Scheduler) Run(ctx context.Context) {
	ticker := time.NewTicker(s.Interval)
	defer ticker.Stop()
	log.Printf("[scheduler] started (interval %s)", s.Interval)
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.tick(ctx)
		}
	}
}

func (s *Scheduler) tick(ctx context.Context) {
	s.pruneRevisions(ctx)
	s.purgeTrash(ctx)
	s.Dispatcher.RetryDue(ctx)

	due, err := s.Queries.DueScheduledContent(ctx, time.Now().UTC())
	if err != nil {
		log.Printf("[scheduler] query failed: %v", err)
		return
	}
	for _, item := range due {
		// The conditional UPDATE (status='draft' guard) makes this idempotent
		// under races: if a user published or rescheduled it in the meantime,
		// the update matches nothing and returns nil.
		published, err := s.Queries.PublishIfDue(ctx, item.ID, time.Now().UTC())
		if err != nil {
			log.Printf("[scheduler] publish %s failed: %v", item.ID, err)
			continue
		}
		if published == nil {
			continue
		}
		go s.Dispatcher.Dispatch(auth.WithWorkspace(ctx, published.WorkspaceID), store.EventPublish, published.CollectionSlug, *published)
		log.Printf("[scheduler] published %s (%s/%s)", published.ID, published.CollectionSlug, published.Slug)
	}
}

// purgeTrash permanently deletes items whose trash retention window expired
// (TRASH_RETENTION_DAYS, default 30).
func (s *Scheduler) purgeTrash(ctx context.Context) {
	purged, err := s.Queries.PurgeTrashItems(ctx, handlers.TrashRetention())
	if err != nil {
		log.Printf("[scheduler] trash purge failed: %v", err)
		return
	}
	for _, p := range purged {
		go s.Dispatcher.Dispatch(auth.WithWorkspace(ctx, p.WorkspaceID), store.EventDelete, p.CollectionSlug, store.ContentItem{
			ID: p.ID, CollectionSlug: p.CollectionSlug, Slug: p.Slug,
			Status: store.ContentStatus(p.Status),
		})
	}
	if len(purged) > 0 {
		log.Printf("[scheduler] purged %d expired trash items", len(purged))
	}
}

// pruneRevisions trims each item's history to the configured retention window.
func (s *Scheduler) pruneRevisions(ctx context.Context) {
	keep := DefaultRetention
	if v := os.Getenv("RETENTION_REVISIONS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			keep = n
		}
	}
	pruned, err := s.Queries.PruneRevisions(ctx, keep)
	if err != nil {
		log.Printf("[scheduler] revision prune failed: %v", err)
		return
	}
	if pruned > 0 {
		log.Printf("[scheduler] pruned %d revisions (retention %d/item)", pruned, keep)
	}
}
