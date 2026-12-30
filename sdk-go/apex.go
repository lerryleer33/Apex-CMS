// Package apexcms is the official Go client for Apex CMS (Modern Headless CMS).
//
//	cms := apexcms.New("https://apexcms.id", "cms_...")
//	posts, err := cms.Content("posts").List(ctx, apexcms.ListOptions{Limit: 10})
package apexcms

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// Error is an API error with its HTTP status.
type Error struct {
	Message string
	Status  int
}

func (e *Error) Error() string { return e.Message }

// Client talks to one Apex CMS instance. APIKey may be empty for public reads.
type Client struct {
	BaseURL string
	APIKey  string
	HTTP    *http.Client
	Media   *Media
}

func New(baseURL, apiKey string) *Client {
	c := &Client{
		BaseURL: strings.TrimRight(baseURL, "/"),
		APIKey:  apiKey,
		HTTP:    &http.Client{Timeout: 30 * time.Second},
	}
	c.Media = &Media{client: c}
	return c
}

// Item is one content item; Data holds the collection's fields.
type Item struct {
	ID             string                 `json:"id"`
	Slug           string                 `json:"slug"`
	Status         string                 `json:"status"`
	CollectionSlug string                 `json:"collectionSlug"`
	CreatedAt      string                 `json:"createdAt"`
	UpdatedAt      string                 `json:"updatedAt"`
	PublishedAt    *string                `json:"publishedAt"`
	PublishAt      *string                `json:"publishAt"`
	Data           map[string]interface{} `json:"data"`
	SEO            map[string]interface{} `json:"seo"`
}

type ListOptions struct {
	Status   string
	Search   string
	Sort     string
	Limit    int
	Page     int
	Populate []string
	Fields   []string
	Locale   string
}

type ListResult struct {
	Items     []Item
	Total     int
	Page      int
	Limit     int
	PageCount int
}

// Content returns the content API for one collection.
func (c *Client) Content(slug string) *Content { return &Content{client: c, slug: slug} }

type Content struct {
	client *Client
	slug   string
}

func (ct *Content) List(ctx context.Context, opts ListOptions) (*ListResult, error) {
	q := url.Values{}
	if opts.Status != "" {
		q.Set("status", opts.Status)
	}
	if opts.Search != "" {
		q.Set("search", opts.Search)
	}
	if opts.Sort != "" {
		q.Set("sort", opts.Sort)
	}
	if opts.Limit > 0 {
		q.Set("limit", strconv.Itoa(opts.Limit))
	}
	if opts.Page > 0 {
		q.Set("page", strconv.Itoa(opts.Page))
	}
	if len(opts.Populate) > 0 {
		q.Set("populate", strings.Join(opts.Populate, ","))
	}
	if opts.Locale != "" {
		q.Set("locale", opts.Locale)
	}
	if len(opts.Fields) > 0 {
		q.Set("fields", strings.Join(opts.Fields, ","))
	}
	var body struct {
		Data []Item `json:"data"`
		Meta struct {
			Total     int `json:"total"`
			Page      int `json:"page"`
			Limit     int `json:"limit"`
			PageCount int `json:"pageCount"`
		} `json:"meta"`
	}
	if err := ct.client.request(ctx, "GET", "/api/content/"+ct.slug, q, nil, &body); err != nil {
		return nil, err
	}
	return &ListResult{Items: body.Data, Total: body.Meta.Total, Page: body.Meta.Page,
		Limit: body.Meta.Limit, PageCount: body.Meta.PageCount}, nil
}

func (ct *Content) Get(ctx context.Context, idOrSlug string, populate ...string) (*Item, error) {
	q := url.Values{}
	if len(populate) > 0 {
		q.Set("populate", strings.Join(populate, ","))
	}
	var body struct {
		Data Item `json:"data"`
	}
	if err := ct.client.request(ctx, "GET", "/api/content/"+ct.slug+"/"+idOrSlug, q, nil, &body); err != nil {
		return nil, err
	}
	return &body.Data, nil
}

func (ct *Content) Create(ctx context.Context, data map[string]interface{}, status, slug string) (*Item, error) {
	payload := map[string]interface{}{"data": data}
	if status != "" {
		payload["status"] = status
	}
	if slug != "" {
		payload["slug"] = slug
	}
	var body struct {
		Data Item `json:"data"`
	}
	if err := ct.client.request(ctx, "POST", "/api/content/"+ct.slug, nil, payload, &body); err != nil {
		return nil, err
	}
	return &body.Data, nil
}

func (ct *Content) Update(ctx context.Context, id string, patch map[string]interface{}) (*Item, error) {
	var body struct {
		Data Item `json:"data"`
	}
	if err := ct.client.request(ctx, "PUT", "/api/content/"+ct.slug+"/"+id, nil, patch, &body); err != nil {
		return nil, err
	}
	return &body.Data, nil
}

func (ct *Content) Publish(ctx context.Context, id string) (*Item, error) {
	return ct.Update(ctx, id, map[string]interface{}{"status": "published"})
}

func (ct *Content) Remove(ctx context.Context, id string) error {
	return ct.client.request(ctx, "DELETE", "/api/content/"+ct.slug+"/"+id, nil, nil, nil)
}

// Collections lists collection schemas.
func (c *Client) Collections(ctx context.Context) ([]map[string]interface{}, error) {
	var body struct {
		Data []map[string]interface{} `json:"data"`
	}
	if err := c.request(ctx, "GET", "/api/collections", nil, nil, &body); err != nil {
		return nil, err
	}
	return body.Data, nil
}

// GraphQL runs a read-only GraphQL query.
func (c *Client) GraphQL(ctx context.Context, query string, variables map[string]interface{}) (map[string]interface{}, error) {
	var body struct {
		Data   map[string]interface{} `json:"data"`
		Errors []struct {
			Message string `json:"message"`
		} `json:"errors"`
	}
	payload := map[string]interface{}{"query": query, "variables": variables}
	if err := c.request(ctx, "POST", "/api/graphql", nil, payload, &body); err != nil {
		return nil, err
	}
	if len(body.Errors) > 0 {
		return nil, &Error{Message: body.Errors[0].Message}
	}
	return body.Data, nil
}

// SubmitForm posts a public form submission.
func (c *Client) SubmitForm(ctx context.Context, form string, data map[string]interface{}) error {
	return c.request(ctx, "POST", "/api/forms/"+form, nil, data, nil)
}

// Comments lists approved comments for an item.
func (c *Client) Comments(ctx context.Context, collection, slug string) ([]map[string]interface{}, error) {
	var body struct {
		Data []map[string]interface{} `json:"data"`
	}
	if err := c.request(ctx, "GET", "/api/comments/"+collection+"/"+slug, nil, nil, &body); err != nil {
		return nil, err
	}
	return body.Data, nil
}

// PostComment submits a comment for moderation.
func (c *Client) PostComment(ctx context.Context, collection, slug, name, text, email string) error {
	payload := map[string]interface{}{"authorName": name, "body": text}
	if email != "" {
		payload["authorEmail"] = email
	}
	return c.request(ctx, "POST", "/api/comments/"+collection+"/"+slug, nil, payload, nil)
}

// TrackView records a privacy-friendly page view.
func (c *Client) TrackView(ctx context.Context, path, collectionSlug, itemSlug string) error {
	payload := map[string]interface{}{"path": path}
	if collectionSlug != "" {
		payload["collectionSlug"] = collectionSlug
	}
	if itemSlug != "" {
		payload["itemSlug"] = itemSlug
	}
	return c.request(ctx, "POST", "/api/analytics/view", nil, payload, nil)
}

// Translate translates texts to "en" or "id" with the configured AI provider.
func (c *Client) Translate(ctx context.Context, texts map[string]string, targetLang string) (map[string]string, error) {
	var body struct {
		Data struct {
			Texts map[string]string `json:"texts"`
		} `json:"data"`
	}
	payload := map[string]interface{}{"texts": texts, "targetLang": targetLang}
	if err := c.request(ctx, "POST", "/api/ai/translate", nil, payload, &body); err != nil {
		return nil, err
	}
	return body.Data.Texts, nil
}

// Media is the media library API.
type Media struct{ client *Client }

func (m *Media) List(ctx context.Context) ([]map[string]interface{}, error) {
	var body struct {
		Data []map[string]interface{} `json:"data"`
	}
	if err := m.client.request(ctx, "GET", "/api/media", nil, nil, &body); err != nil {
		return nil, err
	}
	return body.Data, nil
}

// Import stores media from a URL or base64 payload (see docs/media.md).
func (m *Media) Import(ctx context.Context, options map[string]interface{}) (map[string]interface{}, error) {
	var body struct {
		Data map[string]interface{} `json:"data"`
	}
	if err := m.client.request(ctx, "POST", "/api/media/import", nil, options, &body); err != nil {
		return nil, err
	}
	return body.Data, nil
}

// TransformURL builds an on-the-fly image transform URL.
func (m *Media) TransformURL(mediaID string, w, h int, fit string) string {
	q := url.Values{"id": {mediaID}}
	if w > 0 {
		q.Set("w", strconv.Itoa(w))
	}
	if h > 0 {
		q.Set("h", strconv.Itoa(h))
	}
	if fit != "" {
		q.Set("fit", fit)
	}
	return m.client.BaseURL + "/api/media/transform?" + q.Encode()
}

func (c *Client) request(ctx context.Context, method, path string, query url.Values, payload, out interface{}) error {
	u := c.BaseURL + path
	if len(query) > 0 {
		u += "?" + query.Encode()
	}
	var reader io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, u, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "apex-cms-go/1.0.0")
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.APIKey != "" {
		req.Header.Set("x-api-key", c.APIKey)
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if err != nil {
		return err
	}
	var envelope struct {
		Success *bool  `json:"success"`
		Error   string `json:"error"`
	}
	_ = json.Unmarshal(raw, &envelope)
	if resp.StatusCode >= 400 || (envelope.Success != nil && !*envelope.Success) {
		msg := envelope.Error
		if msg == "" {
			msg = fmt.Sprintf("HTTP %d", resp.StatusCode)
		}
		return &Error{Message: msg, Status: resp.StatusCode}
	}
	if out != nil {
		return json.Unmarshal(raw, out)
	}
	return nil
}
