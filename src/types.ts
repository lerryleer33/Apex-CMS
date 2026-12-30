export type FieldType =
  | 'text'
  | 'textarea'
  | 'markdown'
  | 'number'
  | 'boolean'
  | 'date'
  | 'select'
  | 'image'
  | 'slug'
  | 'json'
  | 'relation';

/**
 * Runtime value of a content field. Mirrors the FieldType options:
 * text/textarea/markdown/slug -> string, number -> number,
 * boolean -> boolean, select -> string, date -> string (ISO),
 * image -> string (URL), json -> arbitrary JSON structure.
 */
export type FieldValue = string | number | boolean | FieldValue[] | { [key: string]: FieldValue };

export interface FieldDefinition {
  id: string;
  name: string;
  key: string;
  type: FieldType;
  required?: boolean;
  defaultValue?: FieldValue;
  placeholder?: string;
  options?: string[]; // for select
  helpText?: string;
  isTitleField?: boolean;
  /** For type 'relation': target collection slug; value stores slug(s). */
  relation?: { collection: string; many?: boolean };
}

export interface CollectionSchema {
  id: string;
  name: string;
  slug: string; // e.g. "articles", "products"
  description: string;
  icon: string;
  fields: FieldDefinition[];
  requireApproval?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ContentStatus = 'draft' | 'published' | 'archived';

export interface SeoMetadata {
  metaTitle: string;
  metaDescription: string;
  focusKeyword: string;
  canonicalUrl?: string;
  ogImage?: string;
  ogTitle?: string;
  ogDescription?: string;
  robots?: string; // e.g. "index, follow" | "noindex, follow"
  schemaType?: 'Article' | 'BlogPosting' | 'Product' | 'WebPage' | 'FAQPage';
  schemaJsonLd?: string;
}

export interface ContentItem {
  id: string;
  collectionSlug: string;
  status: ContentStatus;
  slug: string;
  data: Record<string, FieldValue>;
  seo: SeoMetadata;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  publishAt?: string;
  deletedAt?: string;
  deletedBy?: string;
  reviewStatus?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  translations?: Record<string, Record<string, FieldValue>>;
  locale?: string;
}

export interface ContentRevision {
  id: string;
  itemId: string;
  version: number;
  data: Record<string, FieldValue>;
  seo: SeoMetadata;
  slug: string;
  status: string;
  editedBy: string;
  createdAt: string;
}

export interface SeoAuditResult {
  score: number; // 0 - 100
  checks: {
    id: string;
    label: string;
    passed: boolean;
    status: 'good' | 'warning' | 'bad';
    message: string;
  }[];
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  meta?: {
    total?: number;
    limit?: number;
    page?: number;
    collection?: string;
  };
  error?: string;
}

export type WebhookEvent = 'content.create' | 'content.update' | 'content.delete' | 'form.submit' | 'comment.create';

export interface WebhookSubscription {
  id: string;
  name: string;
  url: string;
  events: WebhookEvent[];
  collections: string[]; // ['*'] for all, or specific slugs ['articles', 'products']
  secret?: string; // Optional HMAC-SHA256 signing secret
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastDeliveryStatus?: 'success' | 'failed' | 'idle';
  lastDeliveryStatusCode?: number;
  lastDeliveryAt?: string;
}

export interface WebhookDeliveryLog {
  id: string;
  webhookId: string;
  webhookName: string;
  event: WebhookEvent | 'test.ping';
  url: string;
  collection: string;
  status: 'success' | 'failed';
  statusCode?: number;
  durationMs: number;
  payload: WebhookPayload;
  responseBody?: string;
  error?: string;
  signature?: string;
  timestamp: string;
}

export type UserRole = 'Admin' | 'Editor' | 'Viewer';

export type ApiKeyEnvironment = 'production' | 'staging' | 'development';

/** Standard JSON body delivered to webhook endpoints. */
export interface WebhookPayload {
  event: WebhookEvent | 'test.ping';
  timestamp: string;
  collection: string;
  data: ContentItem | null;
  message?: string;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar: string;
  title: string;
  bio?: string;
  workspaceId?: string;
  mfaEnabled?: boolean;
}

export interface RolePermissions {
  canManageCollections: boolean;
  canDeleteCollections: boolean;
  canManageWebhooks: boolean;
  canWriteContent: boolean;
  canDeleteContent: boolean;
  canUseAiOptimization: boolean;
  isReadOnly: boolean;
}

export type MediaFormat = 'jpeg' | 'jpg' | 'png' | 'webp' | 'svg' | 'gif' | 'pdf';

export interface WebpSavingsEstimate {
  originalBytes: number;
  estimatedWebpBytes: number;
  savingsBytes: number;
  savingsPercentage: number;
  recommendationMessage: string;
}

export interface MediaAsset {
  id: string;
  filename: string;
  title: string;
  altText: string;
  caption?: string;
  url: string;
  thumbnailUrl?: string;
  mimeType: string;
  size: number; // in bytes
  width?: number; // in pixels
  height?: number; // in pixels
  aspectRatio?: string; // e.g. "16:9", "1:1", "4:3"
  format: MediaFormat;
  folder: 'articles' | 'products' | 'banners' | 'general';
  tags: string[];
  webpSavings?: WebpSavingsEstimate;
  isWebpConverted?: boolean;
  uploadedAt: string;
  uploadedBy?: string;
  usedInCount?: number;
}

export interface BatchOperationRecord {
  id: string;
  action: 'status_update' | 'delete';
  targetStatus?: ContentStatus;
  affectedCount: number;
  itemIds: string[];
  timestamp: string;
  summary: string;
}

export type RateLimitStrategy = 'sliding_window' | 'fixed_window' | 'token_bucket';

export type RateLimitActionOnBreach = 'reject_429' | 'throttle_delay';

/** The roles an API key can carry. */
export type ApiKeyRole = 'viewer' | 'editor' | 'admin';

export interface ApiKeyRateLimit {
  id: string;
  name: string;
  keyPrefix: string;
  fullKey?: string;
  environment: ApiKeyEnvironment;
  /**
   * What this key may do, in the same vocabulary users have: viewer (read),
   * editor (read and write), admin (all). A key is a scoped credential — this
   * is what decides whether the API and the MCP tools accept a write.
   */
  role: ApiKeyRole;
  allowedCollections: string[]; // ['*'] or specific slugs

  // Rate limit thresholds configured by Admin
  requestsPerMinute: number;
  requestsPerHour: number;
  requestsPerDay: number;
  burstLimit: number;

  strategy: RateLimitStrategy;
  actionOnBreach: RateLimitActionOnBreach;
  enabled: boolean;

  // Real-time tracking metrics
  currentUsage: {
    minuteCount: number;
    hourCount: number;
    dayCount: number;
    lastRequestAt?: string;
    resetMinuteAt: string;
    resetHourAt: string;
    resetDayAt: string;
    breachCount: number;
  };

  createdAt: string;
  updatedAt: string;
}

/**
 * A user account as returned by GET /api/auth/users (Admin only).
 * Passwords and hashes never leave the server.
 */
export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar?: string;
  title?: string;
  createdAt: string;
}

/**
 * Schema import (POST /api/introspect/scan).
 *
 * The scanner reads a deployed frontend — its HTML head, JSON-LD, sitemap and
 * app bundle — and answers with a *proposal*. Nothing is created until the user
 * reviews it and posts the accepted parts to /api/collections.
 */
export interface IntrospectField {
  id: string;
  name: string;
  key: string;
  type: FieldType;
  required?: boolean;
  isTitleField?: boolean;
  helpText?: string;
  options?: string[];
  /** How sure the scanner is that this field exists: 0..1. */
  confidence: number;
  /** Why it believes so, as human-readable evidence strings. */
  evidence?: string[];
}

export interface IntrospectSeedItem {
  slug: string;
  status?: ContentStatus;
  data: Record<string, FieldValue>;
  /** The page the sample values were read from. */
  source?: string;
  collectionSlug?: string;
}

export interface IntrospectCollection {
  slug: string;
  name: string;
  description: string;
  icon: string;
  confidence: number;
  evidence?: string[];
  fields: IntrospectField[];
  seedItems?: IntrospectSeedItem[];
}

export interface IntrospectSignal {
  kind: string;
  detail: string;
  source?: string;
  count?: number;
}

export interface IntrospectProposal {
  sourceUrl: string;
  finalUrl?: string;
  fetchedAt: string;
  durationMs: number;
  framework?: string;
  siteTitle?: string;
  /** Which signal groups the proposal was built from. */
  strategy: string;
  collections: IntrospectCollection[];
  signals: IntrospectSignal[];
  warnings: string[];
  aiRefined?: boolean;
  pagesFetched: number;
  bundlesFetched: number;
}
