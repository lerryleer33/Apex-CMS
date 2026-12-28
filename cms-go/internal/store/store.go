// Package store defines the CMS domain types and the in-memory data store.
//
// Dynamic content fields are kept as json.RawMessage so the Go backend accepts
// exactly the same JSON payloads the React frontend produced for the previous
// Express backend — no client changes required.
package store

import (
	_ "embed"
	"encoding/json"
	"sync"
	"time"
)

// FieldType enumerates the supported content field kinds.
type FieldType string

const (
	FieldText     FieldType = "text"
	FieldTextarea FieldType = "textarea"
	FieldMarkdown FieldType = "markdown"
	FieldNumber   FieldType = "number"
	FieldBoolean  FieldType = "boolean"
	FieldDate     FieldType = "date"
	FieldSelect   FieldType = "select"
	FieldImage    FieldType = "image"
	FieldSlug     FieldType = "slug"
	FieldJSON     FieldType = "json"
)

// FieldDefinition describes one field of a collection schema.
type FieldDefinition struct {
	ID           string          `json:"id"`
	Name         string          `json:"name"`
	Key          string          `json:"key"`
	Type         FieldType       `json:"type"`
	Required     bool            `json:"required,omitempty"`
	DefaultValue json.RawMessage `json:"defaultValue,omitempty"`
	Placeholder  string          `json:"placeholder,omitempty"`
	Options      []string        `json:"options,omitempty"`
	HelpText     string          `json:"helpText,omitempty"`
	IsTitleField bool            `json:"isTitleField,omitempty"`
}

// CollectionSchema is a dynamic content collection definition.
type CollectionSchema struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Slug        string            `json:"slug"`
	Description string            `json:"description"`
	Icon        string            `json:"icon"`
	Fields      []FieldDefinition `json:"fields"`
	CreatedAt   time.Time         `json:"createdAt"`
	UpdatedAt   time.Time         `json:"updatedAt"`
}

// ContentStatus is the publication state of a content item.
type ContentStatus string

const (
	StatusDraft     ContentStatus = "draft"
	StatusPublished ContentStatus = "published"
	StatusArchived  ContentStatus = "archived"
)

// SeoMetadata carries per-item SEO fields.
type SeoMetadata struct {
	MetaTitle       string `json:"metaTitle"`
	MetaDescription string `json:"metaDescription"`
	FocusKeyword    string `json:"focusKeyword"`
	CanonicalURL    string `json:"canonicalUrl,omitempty"`
	OGImage         string `json:"ogImage,omitempty"`
	OGTitle         string `json:"ogTitle,omitempty"`
	OGDescription   string `json:"ogDescription,omitempty"`
	Robots          string `json:"robots,omitempty"`
	SchemaType      string `json:"schemaType,omitempty"`
	SchemaJSONLD    string `json:"schemaJsonLd,omitempty"`
}

// ContentItem is a single document inside a collection.
type ContentItem struct {
	ID             string                     `json:"id"`
	CollectionSlug string                     `json:"collectionSlug"`
	Status         ContentStatus              `json:"status"`
	Slug           string                     `json:"slug"`
	Data           map[string]json.RawMessage `json:"data"`
	SEO            SeoMetadata                `json:"seo"`
	CreatedAt      time.Time                  `json:"createdAt"`
	UpdatedAt      time.Time                  `json:"updatedAt"`
	PublishedAt    *time.Time                 `json:"publishedAt,omitempty"`
	PublishAt      *time.Time                 `json:"publishAt,omitempty"`
	DeletedAt      *time.Time                 `json:"deletedAt,omitempty"`
	DeletedBy      string                     `json:"deletedBy,omitempty"`
}

// ContentRevision is an immutable snapshot of an item's content at save time.
type ContentRevision struct {
	ID        string                     `json:"id"`
	ItemID    string                     `json:"itemId"`
	Version   int                        `json:"version"`
	Data      map[string]json.RawMessage `json:"data"`
	SEO       json.RawMessage            `json:"seo"`
	Slug      string                     `json:"slug"`
	Status    string                     `json:"status"`
	EditedBy  string                     `json:"editedBy"`
	CreatedAt time.Time                  `json:"createdAt"`
}

// WebhookEvent enumerates content lifecycle events.
type WebhookEvent string

const (
	EventCreate  WebhookEvent = "content.create"
	EventUpdate  WebhookEvent = "content.update"
	EventDelete  WebhookEvent = "content.delete"
	EventPing    WebhookEvent = "test.ping"
	EventPublish WebhookEvent = "content.publish"
)

// WebhookSubscription is a registered webhook endpoint.
type WebhookSubscription struct {
	ID                     string         `json:"id"`
	Name                   string         `json:"name"`
	URL                    string         `json:"url"`
	Events                 []WebhookEvent `json:"events"`
	Collections            []string       `json:"collections"`
	Secret                 string         `json:"secret,omitempty"`
	Enabled                bool           `json:"enabled"`
	CreatedAt              time.Time      `json:"createdAt"`
	UpdatedAt              time.Time      `json:"updatedAt"`
	LastDeliveryStatus     string         `json:"lastDeliveryStatus,omitempty"`
	LastDeliveryStatusCode int            `json:"lastDeliveryStatusCode,omitempty"`
	LastDeliveryAt         string         `json:"lastDeliveryAt,omitempty"`
}

// WebhookPayload is the JSON body delivered to webhook endpoints.
type WebhookPayload struct {
	Event      WebhookEvent `json:"event"`
	Timestamp  time.Time    `json:"timestamp"`
	Collection string       `json:"collection"`
	Data       interface{}  `json:"data"`
	Message    string       `json:"message,omitempty"`
}

// WebhookDeliveryLog records one delivery attempt.
type WebhookDeliveryLog struct {
	ID           string         `json:"id"`
	WebhookID    string         `json:"webhookId"`
	WebhookName  string         `json:"webhookName"`
	Event        WebhookEvent   `json:"event"`
	URL          string         `json:"url"`
	Collection   string         `json:"collection"`
	Status       string         `json:"status"`
	StatusCode   int            `json:"statusCode,omitempty"`
	DurationMs   int64          `json:"durationMs"`
	Payload      WebhookPayload `json:"payload"`
	ResponseBody string         `json:"responseBody,omitempty"`
	Error        string         `json:"error,omitempty"`
	Signature    string         `json:"signature,omitempty"`
	Timestamp    time.Time      `json:"timestamp"`
}

// MediaAsset is a DAM entry.
type MediaAsset struct {
	ID              string    `json:"id"`
	Filename        string    `json:"filename"`
	Title           string    `json:"title"`
	AltText         string    `json:"altText"`
	Caption         string    `json:"caption,omitempty"`
	URL             string    `json:"url"`
	ThumbnailURL    string    `json:"thumbnailUrl,omitempty"`
	MimeType        string    `json:"mimeType"`
	Size            int64     `json:"size"`
	Width           int       `json:"width,omitempty"`
	Height          int       `json:"height,omitempty"`
	AspectRatio     string    `json:"aspectRatio,omitempty"`
	Format          string    `json:"format"`
	Folder          string    `json:"folder"`
	Tags            []string  `json:"tags"`
	IsWebPConverted bool      `json:"isWebpConverted,omitempty"`
	UploadedAt      time.Time `json:"uploadedAt"`
	UploadedBy      string    `json:"uploadedBy,omitempty"`
	UsedInCount     int       `json:"usedInCount,omitempty"`
}

// UsageWindow tracks live counters for one API key.
type UsageWindow struct {
	MinuteCount   int       `json:"minuteCount"`
	HourCount     int       `json:"hourCount"`
	DayCount      int       `json:"dayCount"`
	LastRequestAt string    `json:"lastRequestAt,omitempty"`
	ResetMinuteAt time.Time `json:"resetMinuteAt"`
	ResetHourAt   time.Time `json:"resetHourAt"`
	ResetDayAt    time.Time `json:"resetDayAt"`
	BreachCount   int       `json:"breachCount"`
}

// APIKey is an API key with tiered rate limits.
type APIKey struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	KeyPrefix string `json:"keyPrefix"`
	FullKey   string `json:"fullKey,omitempty"`
	// Role is what this key may do: viewer (read), editor (read and write),
	// admin (everything, including schema). It is deliberately the same
	// vocabulary users have, so one role model covers both callers. Existing
	// keys default to viewer.
	Role               string      `json:"role"`
	Environment        string      `json:"environment"`
	AllowedCollections []string    `json:"allowedCollections"`
	RequestsPerMinute  int         `json:"requestsPerMinute"`
	RequestsPerHour    int         `json:"requestsPerHour"`
	RequestsPerDay     int         `json:"requestsPerDay"`
	BurstLimit         int         `json:"burstLimit"`
	Strategy           string      `json:"strategy"`
	ActionOnBreach     string      `json:"actionOnBreach"`
	Enabled            bool        `json:"enabled"`
	CurrentUsage       UsageWindow `json:"currentUsage"`
	CreatedAt          time.Time   `json:"createdAt"`
	UpdatedAt          time.Time   `json:"updatedAt"`
}

// User is an authenticated CMS account. PasswordHash is only populated
// internally and is never serialized to JSON.
type User struct {
	ID            string    `json:"id"`
	Name          string    `json:"name"`
	Email         string    `json:"email"`
	PasswordHash  string    `json:"-"`
	Role          string    `json:"role"`
	WorkspaceID   string    `json:"workspaceId"`
	EmailVerified bool      `json:"emailVerified"`
	Avatar        string    `json:"avatar,omitempty"`
	Title         string    `json:"title,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

// Store is the concurrency-safe in-memory database.
type Store struct {
	mu                sync.RWMutex
	Collections       []CollectionSchema
	ContentItems      []ContentItem
	MediaAssets       []MediaAsset
	APIKeys           []APIKey
	Webhooks          []WebhookSubscription
	WebhookDeliveries []WebhookDeliveryLog
}

// New creates a Store loaded with the embedded seed data.
func New() *Store {
	s := &Store{}

	mustUnmarshal(seedCollectionsJSON, &s.Collections)
	mustUnmarshal(seedContentItemsJSON, &s.ContentItems)
	mustUnmarshal(seedMediaAssetsJSON, &s.MediaAssets)
	mustUnmarshal(seedRateLimitsJSON, &s.APIKeys)

	// Seed webhooks (mirrors the previous Express defaults).
	now := time.Now().UTC()
	s.Webhooks = []WebhookSubscription{
		{
			ID:          "wh_sample_frontend_revalidate",
			Name:        "Frontend On-Demand Revalidate (Next.js / Astro ISR)",
			URL:         "/api/webhooks/mock-receiver",
			Events:      []WebhookEvent{EventCreate, EventUpdate, EventDelete},
			Collections: []string{"*"},
			Secret:      "whsec_prod_99f471cb789b882",
			Enabled:     true,
			CreatedAt:   now, UpdatedAt: now,
			LastDeliveryStatus: "idle",
		},
		{
			ID:          "wh_sample_search_indexer",
			Name:        "Algolia Search Index Synchronizer",
			URL:         "https://api.search-sync.example.com/webhooks/v1/content",
			Events:      []WebhookEvent{EventCreate, EventUpdate, EventDelete},
			Collections: []string{"articles"},
			Secret:      "whsec_algolia_sync_key_4432",
			Enabled:     false,
			CreatedAt:   now, UpdatedAt: now,
			LastDeliveryStatus: "idle",
		},
	}

	return s
}

// Lock exposes the write lock for handlers performing multi-step mutations.
func (s *Store) Lock() { s.mu.Lock() }

// Unlock releases the write lock.
func (s *Store) Unlock() { s.mu.Unlock() }

// RLock exposes the read lock.
func (s *Store) RLock() { s.mu.RLock() }

// RUnlock releases the read lock.
func (s *Store) RUnlock() { s.mu.RUnlock() }

func mustUnmarshal(data []byte, v interface{}) {
	if err := json.Unmarshal(data, v); err != nil {
		panic("store: bad seed JSON: " + err.Error())
	}
}
