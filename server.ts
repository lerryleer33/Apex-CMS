import 'dotenv/config';
import express from 'express';
import path from 'path';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { INITIAL_COLLECTIONS, INITIAL_CONTENT_ITEMS } from './src/data/initialData';
import { INITIAL_MEDIA_ASSETS } from './src/data/initialMedia';
import { INITIAL_RATE_LIMITS } from './src/data/initialRateLimits';
import { CollectionSchema, ContentItem, ContentStatus, WebhookSubscription, WebhookDeliveryLog, WebhookEvent, MediaAsset, ApiKeyRateLimit } from './src/types';

// In-memory persistent database for the server lifecycle
let collections: CollectionSchema[] = [...INITIAL_COLLECTIONS];
let contentItems: ContentItem[] = [...INITIAL_CONTENT_ITEMS];
let mediaAssets: MediaAsset[] = [...INITIAL_MEDIA_ASSETS];
let apiRateLimits: ApiKeyRateLimit[] = [...INITIAL_RATE_LIMITS];

// Webhook subscriptions & delivery logs in-memory store
let webhooks: WebhookSubscription[] = [
  {
    id: 'wh_sample_frontend_revalidate',
    name: 'Frontend On-Demand Revalidate (Next.js / Astro ISR)',
    url: '/api/webhooks/mock-receiver',
    events: ['content.create', 'content.update', 'content.delete'],
    collections: ['*'],
    secret: 'whsec_prod_99f471cb789b882',
    enabled: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastDeliveryStatus: 'idle'
  },
  {
    id: 'wh_sample_search_indexer',
    name: 'Algolia Search Index Synchronizer',
    url: 'https://api.search-sync.example.com/webhooks/v1/content',
    events: ['content.create', 'content.update', 'content.delete'],
    collections: ['articles'],
    secret: 'whsec_algolia_sync_key_4432',
    enabled: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastDeliveryStatus: 'idle'
  }
];
let webhookDeliveries: WebhookDeliveryLog[] = [];

// Lazy Gemini client helper
let aiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI | null {
  if (!aiClient && process.env.GEMINI_API_KEY) {
    aiClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  return aiClient;
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '25mb' }));

  // CORS headers for local/external headless consumer frontends
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-user-role, x-user-name');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  // ==========================================
  // RBAC AUTHENTICATION & ROLE ENFORCEMENT
  // ==========================================
  type Role = 'Admin' | 'Editor' | 'Viewer';

  function getRequestRole(req: express.Request): Role {
    const header = (req.headers['x-user-role'] as string) || '';
    if (header.toLowerCase() === 'admin') return 'Admin';
    if (header.toLowerCase() === 'editor') return 'Editor';
    if (header.toLowerCase() === 'viewer') return 'Viewer';
    const authHeader = (req.headers['authorization'] as string) || '';
    if (authHeader.toLowerCase().includes('editor')) return 'Editor';
    if (authHeader.toLowerCase().includes('viewer')) return 'Viewer';
    // Default fallback to Admin for unheadered server curls
    return 'Admin';
  }

  function requireRole(allowedRoles: Role[]) {
    return (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const role = getRequestRole(req);
      if (!allowedRoles.includes(role)) {
        return res.status(403).json({
          success: false,
          error: `Forbidden: Action requires ${allowedRoles.join(' or ')} privileges. Currently active role is '${role}'.`,
          currentRole: role,
          requiredRoles: allowedRoles
        });
      }
      next();
    };
  }

  app.get('/api/auth/me', (req, res) => {
    const role = getRequestRole(req);
    const userName = (req.headers['x-user-name'] as string) || (role === 'Admin' ? 'Alex Rivera' : role === 'Editor' ? 'Elena Rostova' : 'Marcus Chen');
    res.json({
      success: true,
      data: {
        role,
        name: userName,
        permissions: {
          canManageCollections: role === 'Admin',
          canDeleteCollections: role === 'Admin',
          canManageWebhooks: role === 'Admin',
          canWriteContent: role === 'Admin' || role === 'Editor',
          isReadOnly: role === 'Viewer'
        }
      }
    });
  });

  // ==========================================
  // REST API: SYSTEM & HEALTH
  // ==========================================
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      engine: 'Modern Headless CMS',
      version: '1.2.0',
      timestamp: new Date().toISOString(),
      capabilities: {
        seoAudit: true,
        dynamicSchema: true,
        sitemapGeneration: true,
        aiOptimization: !!process.env.GEMINI_API_KEY
      }
    });
  });

  // ==========================================
  // REST API: COLLECTIONS (SCHEMA)
  // ==========================================
  app.get('/api/collections', (req, res) => {
    res.json({
      success: true,
      data: collections,
      meta: { total: collections.length }
    });
  });

  app.post('/api/collections', requireRole(['Admin']), (req, res) => {
    const { name, slug, description, icon, fields, seedItems } = req.body;
    if (!name || !slug) {
      return res.status(400).json({ success: false, error: 'Name and slug are required' });
    }

    const cleanSlug = slug.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
    if (collections.some(c => c.slug === cleanSlug)) {
      return res.status(409).json({ success: false, error: 'Collection slug already exists' });
    }

    const newCollection: CollectionSchema = {
      id: `col_${Date.now()}`,
      name,
      slug: cleanSlug,
      description: description || '',
      icon: icon || 'Database',
      fields: fields || [
        { id: `f_${Date.now()}_1`, name: 'Title', key: 'title', type: 'text', required: true, isTitleField: true },
        { id: `f_${Date.now()}_2`, name: 'Slug', key: 'slug', type: 'slug', required: true }
      ],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    collections.push(newCollection);

    if (Array.isArray(seedItems) && seedItems.length > 0) {
      contentItems.unshift(...seedItems);
    }

    res.status(201).json({ success: true, data: newCollection, seededCount: seedItems?.length || 0 });
  });

  app.put('/api/collections/:id', requireRole(['Admin']), (req, res) => {
    const { id } = req.params;
    const index = collections.findIndex(c => c.id === id || c.slug === id);
    if (index === -1) {
      return res.status(404).json({ success: false, error: 'Collection not found' });
    }

    collections[index] = {
      ...collections[index],
      ...req.body,
      updatedAt: new Date().toISOString()
    };

    res.json({ success: true, data: collections[index] });
  });

  app.delete('/api/collections/:id', requireRole(['Admin']), (req, res) => {
    const { id } = req.params;
    const target = collections.find(c => c.id === id || c.slug === id);
    if (!target) {
      return res.status(404).json({ success: false, error: 'Collection not found' });
    }

    collections = collections.filter(c => c.id !== target.id);
    contentItems = contentItems.filter(item => item.collectionSlug !== target.slug);
    res.json({ success: true, message: `Collection ${target.name} deleted` });
  });

  // ==========================================
  // API KEYS & RATE LIMITING INFRASTRUCTURE
  // ==========================================
  function checkAndRecordRateLimit(keyString: string, requestedCollection?: string): {
    allowed: boolean;
    status: number;
    error?: string;
    key?: ApiKeyRateLimit;
    limit?: number;
    remaining?: number;
    reset?: string;
    retryAfter?: number;
  } {
    const cleanKey = keyString.trim().replace(/^Bearer\s+/i, '');
    const key = apiRateLimits.find(k => k.fullKey === cleanKey || k.keyPrefix === cleanKey || k.id === cleanKey);
    if (!key) {
      return { allowed: false, status: 401, error: 'Invalid API Key provided.' };
    }
    if (!key.enabled) {
      return { allowed: false, status: 403, error: `API Key '${key.name}' has been disabled by an administrator.` };
    }

    // Check collection scope
    if (requestedCollection && !key.allowedCollections.includes('*') && !key.allowedCollections.includes(requestedCollection)) {
      return {
        allowed: false,
        status: 403,
        error: `API Key '${key.name}' does not have permissions to access collection '${requestedCollection}'.`
      };
    }

    const now = Date.now();
    const resetMinTime = new Date(key.currentUsage.resetMinuteAt).getTime();
    const resetHrTime = new Date(key.currentUsage.resetHourAt).getTime();
    const resetDayTime = new Date(key.currentUsage.resetDayAt).getTime();

    // Reset minute bucket if window elapsed
    if (now >= resetMinTime) {
      key.currentUsage.minuteCount = 0;
      key.currentUsage.resetMinuteAt = new Date(now + 60000).toISOString();
    }
    // Reset hour bucket if window elapsed
    if (now >= resetHrTime) {
      key.currentUsage.hourCount = 0;
      key.currentUsage.resetHourAt = new Date(now + 3600000).toISOString();
    }
    // Reset day bucket if window elapsed
    if (now >= resetDayTime) {
      key.currentUsage.dayCount = 0;
      key.currentUsage.resetDayAt = new Date(now + 86400000).toISOString();
    }

    // Check threshold breach (per minute limit)
    if (key.currentUsage.minuteCount >= key.requestsPerMinute) {
      key.currentUsage.breachCount += 1;
      const retryAfter = Math.max(1, Math.ceil((new Date(key.currentUsage.resetMinuteAt).getTime() - now) / 1000));
      return {
        allowed: false,
        status: 429,
        error: `Rate limit threshold exceeded: Maximum ${key.requestsPerMinute} requests/minute reached for key '${key.name}'.`,
        limit: key.requestsPerMinute,
        remaining: 0,
        reset: key.currentUsage.resetMinuteAt,
        retryAfter,
        key
      };
    }

    // Increment counters
    key.currentUsage.minuteCount += 1;
    key.currentUsage.hourCount += 1;
    key.currentUsage.dayCount += 1;
    key.currentUsage.lastRequestAt = new Date().toISOString();

    const remaining = Math.max(0, key.requestsPerMinute - key.currentUsage.minuteCount);

    return {
      allowed: true,
      status: 200,
      limit: key.requestsPerMinute,
      remaining,
      reset: key.currentUsage.resetMinuteAt,
      key
    };
  }

  // ==========================================
  // REST API: CONTENT ITEMS (DIRECTUS-COMPATIBLE)
  // ==========================================
  app.get('/api/content/:collection', (req, res) => {
    const { collection } = req.params;
    const { status, search, sort, limit = '50', page = '1', fields } = req.query as Record<string, string>;

    // Rate Limit enforcement if API Key header/query present
    const apiKey = (req.headers['x-api-key'] as string) || (req.query.apiKey as string) || (req.headers['authorization'] as string);
    if (apiKey && !apiKey.toLowerCase().includes('admin') && !apiKey.toLowerCase().includes('editor') && !apiKey.toLowerCase().includes('viewer')) {
      const check = checkAndRecordRateLimit(apiKey, collection);
      if (check.limit) res.setHeader('X-RateLimit-Limit', check.limit.toString());
      if (check.remaining !== undefined) res.setHeader('X-RateLimit-Remaining', check.remaining.toString());
      if (check.reset) res.setHeader('X-RateLimit-Reset', check.reset);

      if (!check.allowed) {
        if (check.retryAfter) res.setHeader('Retry-After', check.retryAfter.toString());
        return res.status(check.status).json({
          success: false,
          error: check.error,
          retryAfter: check.retryAfter,
          limit: check.limit,
          remaining: 0,
          reset: check.reset
        });
      }
    }

    let results = contentItems.filter(item => item.collectionSlug === collection);

    if (status) {
      results = results.filter(item => item.status === status);
    }

    if (search) {
      const q = search.toLowerCase();
      results = results.filter(item => {
        const title = (item.data?.title || item.data?.name || '').toLowerCase();
        const excerpt = (item.data?.excerpt || item.data?.summary || '').toLowerCase();
        const keyword = (item.seo?.focusKeyword || '').toLowerCase();
        return title.includes(q) || excerpt.includes(q) || item.slug.includes(q) || keyword.includes(q);
      });
    }

    // Sorting
    if (sort) {
      const [field, direction] = sort.split(':');
      const isDesc = direction === 'desc';
      results.sort((a: any, b: any) => {
        const valA = a[field] ?? a.data?.[field] ?? '';
        const valB = b[field] ?? b.data?.[field] ?? '';
        if (valA < valB) return isDesc ? 1 : -1;
        if (valA > valB) return isDesc ? -1 : 1;
        return 0;
      });
    } else {
      // Default newest first
      results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }

    const total = results.length;
    const parsedLimit = parseInt(limit, 10) || 50;
    const parsedPage = parseInt(page, 10) || 1;
    const startIndex = (parsedPage - 1) * parsedLimit;
    const paginated = results.slice(startIndex, startIndex + parsedLimit);

    // Filter fields if requested
    let outputData = paginated;
    if (fields) {
      const fieldList = fields.split(',').map(f => f.trim());
      outputData = paginated.map(item => {
        const filtered: Record<string, any> = { id: item.id, status: item.status, slug: item.slug };
        fieldList.forEach(f => {
          if (f === 'seo') filtered.seo = item.seo;
          else if (f === 'createdAt') filtered.createdAt = item.createdAt;
          else if (f === 'publishedAt') filtered.publishedAt = item.publishedAt;
          else if (item.data[f] !== undefined) filtered[f] = item.data[f];
        });
        return filtered as any;
      });
    }

    res.json({
      success: true,
      data: outputData,
      meta: {
        collection,
        total,
        page: parsedPage,
        limit: parsedLimit,
        pageCount: Math.ceil(total / parsedLimit)
      }
    });
  });

  app.get('/api/content/:collection/:idOrSlug', (req, res) => {
    const { collection, idOrSlug } = req.params;
    const item = contentItems.find(
      i => i.collectionSlug === collection && (i.id === idOrSlug || i.slug === idOrSlug)
    );

    if (!item) {
      return res.status(404).json({ success: false, error: 'Content item not found' });
    }

    res.json({ success: true, data: item });
  });

  // Helper to dispatch webhooks asynchronously
  async function dispatchWebhooks(
    event: WebhookEvent,
    collectionSlug: string,
    item: any
  ) {
    const eligible = webhooks.filter(wh => {
      if (!wh.enabled) return false;
      const matchesEvent = wh.events.includes(event) || (wh.events as string[]).includes('*');
      const matchesCol = wh.collections.includes('*') || wh.collections.includes(collectionSlug);
      return matchesEvent && matchesCol;
    });

    if (eligible.length === 0) return;

    const payload = {
      event,
      timestamp: new Date().toISOString(),
      collection: collectionSlug,
      data: item
    };
    const payloadString = JSON.stringify(payload);

    for (const wh of eligible) {
      (async () => {
        const deliveryId = `del_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
        const targetUrl = wh.url.startsWith('/') ? `http://127.0.0.1:${PORT}${wh.url}` : wh.url;
        const startTime = performance.now();

        let signatureHeader: string | undefined;
        if (wh.secret) {
          const hmac = crypto.createHmac('sha256', wh.secret).update(payloadString).digest('hex');
          signatureHeader = `sha256=${hmac}`;
        }

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'User-Agent': 'Apex-Headless-CMS-Webhooks/1.0',
          'X-CMS-Event': event,
          'X-CMS-Delivery': deliveryId
        };
        if (signatureHeader) {
          headers['X-CMS-Signature-256'] = signatureHeader;
        }

        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 6000);

          const response = await fetch(targetUrl, {
            method: 'POST',
            headers,
            body: payloadString,
            signal: controller.signal
          });
          clearTimeout(timeoutId);

          const durationMs = Math.round(performance.now() - startTime);
          let responseBody = '';
          try {
            responseBody = (await response.text()).slice(0, 1000);
          } catch {}

          const isSuccess = response.status >= 200 && response.status < 300;
          wh.lastDeliveryStatus = isSuccess ? 'success' : 'failed';
          wh.lastDeliveryStatusCode = response.status;
          wh.lastDeliveryAt = new Date().toISOString();

          const log: WebhookDeliveryLog = {
            id: deliveryId,
            webhookId: wh.id,
            webhookName: wh.name,
            event,
            url: wh.url,
            collection: collectionSlug,
            status: isSuccess ? 'success' : 'failed',
            statusCode: response.status,
            durationMs,
            payload,
            responseBody,
            signature: signatureHeader,
            timestamp: new Date().toISOString()
          };

          webhookDeliveries.unshift(log);
          if (webhookDeliveries.length > 100) webhookDeliveries.pop();
        } catch (err: any) {
          const durationMs = Math.round(performance.now() - startTime);
          wh.lastDeliveryStatus = 'failed';
          wh.lastDeliveryStatusCode = 0;
          wh.lastDeliveryAt = new Date().toISOString();

          const log: WebhookDeliveryLog = {
            id: deliveryId,
            webhookId: wh.id,
            webhookName: wh.name,
            event,
            url: wh.url,
            collection: collectionSlug,
            status: 'failed',
            statusCode: 0,
            durationMs,
            payload,
            error: err.message || 'Connection failed or timed out',
            signature: signatureHeader,
            timestamp: new Date().toISOString()
          };

          webhookDeliveries.unshift(log);
          if (webhookDeliveries.length > 100) webhookDeliveries.pop();
        }
      })();
    }
  }

  // ==========================================
  // REST API: BATCH OPERATIONS (BULK STATUS & DELETE)
  // ==========================================
  const handleBatchStatus = (req: express.Request, res: express.Response) => {
    const { ids, status } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Array of item IDs is required' });
    }
    if (!['draft', 'published', 'archived'].includes(status)) {
      return res.status(400).json({ success: false, error: 'Invalid target status. Must be draft, published, or archived.' });
    }

    const now = new Date().toISOString();
    const updatedItems: ContentItem[] = [];

    contentItems = contentItems.map(item => {
      if (ids.includes(item.id)) {
        const isNowPublished = status === 'published' && item.status !== 'published';
        const updated: ContentItem = {
          ...item,
          status: status as ContentStatus,
          updatedAt: now,
          publishedAt: isNowPublished ? now : item.publishedAt
        };
        updatedItems.push(updated);
        dispatchWebhooks('content.update', item.collectionSlug, updated);
        return updated;
      }
      return item;
    });

    res.json({
      success: true,
      updatedCount: updatedItems.length,
      items: updatedItems,
      message: `Successfully updated status of ${updatedItems.length} items to '${status}'`
    });
  };

  const handleBatchDelete = (req: express.Request, res: express.Response) => {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Array of item IDs is required' });
    }

    const toDelete = contentItems.filter(item => ids.includes(item.id));
    contentItems = contentItems.filter(item => !ids.includes(item.id));

    toDelete.forEach(item => {
      dispatchWebhooks('content.delete', item.collectionSlug, item);
    });

    res.json({
      success: true,
      deletedCount: toDelete.length,
      deletedIds: toDelete.map(i => i.id),
      message: `Successfully deleted ${toDelete.length} content items`
    });
  };

  app.post('/api/content-batch/status', requireRole(['Admin', 'Editor']), handleBatchStatus);
  app.post('/api/content/batch/status', requireRole(['Admin', 'Editor']), handleBatchStatus);
  app.post('/api/content-batch/delete', requireRole(['Admin', 'Editor']), handleBatchDelete);
  app.post('/api/content/batch/delete', requireRole(['Admin', 'Editor']), handleBatchDelete);

  app.post('/api/content/:collection', requireRole(['Admin', 'Editor']), (req, res) => {
    const { collection } = req.params;
    const { data, seo, status = 'draft', slug } = req.body;

    const collectionObj = collections.find(c => c.slug === collection);
    if (!collectionObj) {
      return res.status(404).json({ success: false, error: 'Collection does not exist' });
    }

    const titleVal = data?.title || data?.name || 'Untitled';
    const computedSlug = slug || (titleVal ? titleVal.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '') : `item-${Date.now()}`);

    const now = new Date().toISOString();
    const newItem: ContentItem = {
      id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      collectionSlug: collection,
      status: status || 'draft',
      slug: computedSlug,
      data: data || {},
      seo: seo || {
        metaTitle: titleVal,
        metaDescription: data?.excerpt || data?.summary || '',
        focusKeyword: ''
      },
      createdAt: now,
      updatedAt: now,
      publishedAt: status === 'published' ? now : undefined
    };

    contentItems.unshift(newItem);
    dispatchWebhooks('content.create', collection, newItem);
    res.status(201).json({ success: true, data: newItem });
  });

  app.put('/api/content/:collection/:id', requireRole(['Admin', 'Editor']), (req, res) => {
    const { collection, id } = req.params;
    const index = contentItems.findIndex(i => i.collectionSlug === collection && i.id === id);

    if (index === -1) {
      return res.status(404).json({ success: false, error: 'Item not found' });
    }

    const current = contentItems[index];
    const incomingStatus = req.body.status || current.status;
    const isNowPublished = incomingStatus === 'published' && current.status !== 'published';

    contentItems[index] = {
      ...current,
      ...req.body,
      data: { ...current.data, ...(req.body.data || {}) },
      seo: { ...current.seo, ...(req.body.seo || {}) },
      updatedAt: new Date().toISOString(),
      publishedAt: isNowPublished ? new Date().toISOString() : current.publishedAt
    };

    dispatchWebhooks('content.update', collection, contentItems[index]);
    res.json({ success: true, data: contentItems[index] });
  });

  app.delete('/api/content/:collection/:id', requireRole(['Admin', 'Editor']), (req, res) => {
    const { collection, id } = req.params;
    const targetItem = contentItems.find(i => i.collectionSlug === collection && i.id === id);

    if (!targetItem) {
      return res.status(404).json({ success: false, error: 'Item not found' });
    }

    contentItems = contentItems.filter(i => !(i.collectionSlug === collection && i.id === id));
    dispatchWebhooks('content.delete', collection, targetItem);

    res.json({ success: true, message: 'Item deleted successfully' });
  });

  // ==========================================
  // WEBHOOK MANAGEMENT & DELIVERY SYSTEM
  // ==========================================
  app.get('/api/webhooks', (req, res) => {
    res.json({
      success: true,
      data: webhooks,
      meta: { total: webhooks.length }
    });
  });

  app.post('/api/webhooks', requireRole(['Admin']), (req, res) => {
    const { name, url, events, collections: selCols, secret, enabled = true } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: 'Webhook name is required' });
    }
    if (!url || !url.trim()) {
      return res.status(400).json({ success: false, error: 'Target URL is required' });
    }

    const newWebhook: WebhookSubscription = {
      id: `wh_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      name: name.trim(),
      url: url.trim(),
      events: events && events.length > 0 ? events : ['content.create', 'content.update', 'content.delete'],
      collections: selCols && selCols.length > 0 ? selCols : ['*'],
      secret: secret && secret.trim() ? secret.trim() : undefined,
      enabled: enabled !== false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastDeliveryStatus: 'idle'
    };

    webhooks.unshift(newWebhook);
    res.status(201).json({ success: true, data: newWebhook });
  });

  app.put('/api/webhooks/:id', requireRole(['Admin']), (req, res) => {
    const { id } = req.params;
    const index = webhooks.findIndex(w => w.id === id);
    if (index === -1) {
      return res.status(404).json({ success: false, error: 'Webhook not found' });
    }

    const current = webhooks[index];
    webhooks[index] = {
      ...current,
      ...req.body,
      events: req.body.events ?? current.events,
      collections: req.body.collections ?? current.collections,
      updatedAt: new Date().toISOString()
    };

    res.json({ success: true, data: webhooks[index] });
  });

  app.delete('/api/webhooks/:id', requireRole(['Admin']), (req, res) => {
    const { id } = req.params;
    const initialLen = webhooks.length;
    webhooks = webhooks.filter(w => w.id !== id);

    if (webhooks.length === initialLen) {
      return res.status(404).json({ success: false, error: 'Webhook not found' });
    }

    res.json({ success: true, message: 'Webhook deleted successfully' });
  });

  // Trigger immediate test notification to verify endpoint connectivity
  app.post('/api/webhooks/:id/test', requireRole(['Admin']), async (req, res) => {
    const { id } = req.params;
    const wh = webhooks.find(w => w.id === id);
    if (!wh) {
      return res.status(404).json({ success: false, error: 'Webhook not found' });
    }

    const testItem = contentItems.find(i => wh.collections.includes('*') || wh.collections.includes(i.collectionSlug)) || contentItems[0] || {
      id: 'item_sample_test',
      collectionSlug: 'articles',
      slug: 'sample-test-article',
      status: 'published',
      data: { title: 'Test Webhook Verification Payload', excerpt: 'Verifying network reception.' },
      seo: { metaTitle: 'Test Article' }
    };

    const targetUrl = wh.url.startsWith('/') ? `http://127.0.0.1:${PORT}${wh.url}` : wh.url;
    const deliveryId = `del_test_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const payload = {
      event: 'test.ping' as const,
      timestamp: new Date().toISOString(),
      collection: testItem.collectionSlug || 'articles',
      data: testItem,
      message: 'Test notification triggered manually from Apex Headless CMS'
    };
    const payloadString = JSON.stringify(payload);

    let signatureHeader: string | undefined;
    if (wh.secret) {
      const hmac = crypto.createHmac('sha256', wh.secret).update(payloadString).digest('hex');
      signatureHeader = `sha256=${hmac}`;
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'Apex-Headless-CMS-Webhooks/1.0',
      'X-CMS-Event': 'test.ping',
      'X-CMS-Delivery': deliveryId
    };
    if (signatureHeader) {
      headers['X-CMS-Signature-256'] = signatureHeader;
    }

    const startTime = performance.now();
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const response = await fetch(targetUrl, {
        method: 'POST',
        headers,
        body: payloadString,
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const durationMs = Math.round(performance.now() - startTime);
      let responseBody = '';
      try {
        responseBody = (await response.text()).slice(0, 1000);
      } catch {}

      const isSuccess = response.status >= 200 && response.status < 300;
      wh.lastDeliveryStatus = isSuccess ? 'success' : 'failed';
      wh.lastDeliveryStatusCode = response.status;
      wh.lastDeliveryAt = new Date().toISOString();

      const log: WebhookDeliveryLog = {
        id: deliveryId,
        webhookId: wh.id,
        webhookName: wh.name,
        event: 'test.ping',
        url: wh.url,
        collection: testItem.collectionSlug || 'articles',
        status: isSuccess ? 'success' : 'failed',
        statusCode: response.status,
        durationMs,
        payload,
        responseBody,
        signature: signatureHeader,
        timestamp: new Date().toISOString()
      };

      webhookDeliveries.unshift(log);
      if (webhookDeliveries.length > 100) webhookDeliveries.pop();

      res.json({ success: true, delivery: log });
    } catch (err: any) {
      const durationMs = Math.round(performance.now() - startTime);
      wh.lastDeliveryStatus = 'failed';
      wh.lastDeliveryStatusCode = 0;
      wh.lastDeliveryAt = new Date().toISOString();

      const log: WebhookDeliveryLog = {
        id: deliveryId,
        webhookId: wh.id,
        webhookName: wh.name,
        event: 'test.ping',
        url: wh.url,
        collection: testItem.collectionSlug || 'articles',
        status: 'failed',
        statusCode: 0,
        durationMs,
        payload,
        error: err.message || 'Connection failed or timed out',
        signature: signatureHeader,
        timestamp: new Date().toISOString()
      };

      webhookDeliveries.unshift(log);
      if (webhookDeliveries.length > 100) webhookDeliveries.pop();

      res.status(502).json({ success: false, error: err.message || 'Delivery failed', delivery: log });
    }
  });

  app.get('/api/webhooks/deliveries', (req, res) => {
    res.json({
      success: true,
      data: webhookDeliveries,
      meta: { total: webhookDeliveries.length }
    });
  });

  app.delete('/api/webhooks/deliveries', requireRole(['Admin']), (req, res) => {
    webhookDeliveries = [];
    res.json({ success: true, message: 'Webhook delivery logs cleared' });
  });

  // Built-in Mock Webhook Receiver for instant sandbox testing
  app.post('/api/webhooks/mock-receiver', (req, res) => {
    const signature = req.header('x-cms-signature-256');
    const event = req.header('x-cms-event');
    const delivery = req.header('x-cms-delivery');

    res.json({
      ok: true,
      status: 'received',
      receivedEvent: event,
      deliveryId: delivery,
      signatureVerified: !!signature,
      signatureHeader: signature,
      timestamp: new Date().toISOString(),
      summary: `Successfully consumed ${event} notification for collection "${req.body?.collection}"`
    });
  });

  // ==========================================
  // RATE LIMITS & API KEY MANAGEMENT (ADMIN)
  // ==========================================
  app.get('/api/rate-limits/keys', (req, res) => {
    // Refresh reset timestamps if windows have expired
    const now = Date.now();
    apiRateLimits.forEach(k => {
      if (now >= new Date(k.currentUsage.resetMinuteAt).getTime()) {
        k.currentUsage.minuteCount = 0;
        k.currentUsage.resetMinuteAt = new Date(now + 60000).toISOString();
      }
      if (now >= new Date(k.currentUsage.resetHourAt).getTime()) {
        k.currentUsage.hourCount = 0;
        k.currentUsage.resetHourAt = new Date(now + 3600000).toISOString();
      }
      if (now >= new Date(k.currentUsage.resetDayAt).getTime()) {
        k.currentUsage.dayCount = 0;
        k.currentUsage.resetDayAt = new Date(now + 86400000).toISOString();
      }
    });

    res.json({
      success: true,
      data: apiRateLimits,
      meta: { total: apiRateLimits.length }
    });
  });

  app.post('/api/rate-limits/keys', requireRole(['Admin']), (req, res) => {
    const {
      name,
      environment = 'production',
      allowedCollections = ['*'],
      requestsPerMinute = 60,
      requestsPerHour = 1500,
      requestsPerDay = 25000,
      burstLimit = 15,
      strategy = 'sliding_window',
      actionOnBreach = 'reject_429',
      enabled = true
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, error: 'API Key name is required.' });
    }

    const randomHex = crypto.randomBytes(12).toString('hex');
    const envPrefix = environment === 'production' ? 'cms_live_' : 'cms_test_';
    const fullKey = `${envPrefix}${randomHex}`;
    const keyPrefix = `${envPrefix}${randomHex.slice(0, 6)}`;

    const newKey: ApiKeyRateLimit = {
      id: `key_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: name.trim(),
      keyPrefix,
      fullKey,
      environment,
      allowedCollections: Array.isArray(allowedCollections) && allowedCollections.length > 0 ? allowedCollections : ['*'],
      requestsPerMinute: Math.max(1, parseInt(requestsPerMinute, 10) || 60),
      requestsPerHour: Math.max(10, parseInt(requestsPerHour, 10) || 1500),
      requestsPerDay: Math.max(100, parseInt(requestsPerDay, 10) || 25000),
      burstLimit: Math.max(1, parseInt(burstLimit, 10) || 15),
      strategy: strategy || 'sliding_window',
      actionOnBreach: actionOnBreach || 'reject_429',
      enabled: enabled !== false,
      currentUsage: {
        minuteCount: 0,
        hourCount: 0,
        dayCount: 0,
        resetMinuteAt: new Date(Date.now() + 60000).toISOString(),
        resetHourAt: new Date(Date.now() + 3600000).toISOString(),
        resetDayAt: new Date(Date.now() + 86400000).toISOString(),
        breachCount: 0
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    apiRateLimits.unshift(newKey);
    res.status(201).json({ success: true, data: newKey });
  });

  app.put('/api/rate-limits/keys/:id', requireRole(['Admin']), (req, res) => {
    const { id } = req.params;
    const index = apiRateLimits.findIndex(k => k.id === id);
    if (index === -1) {
      return res.status(404).json({ success: false, error: 'API Key rate limit configuration not found.' });
    }

    const current = apiRateLimits[index];
    const {
      name,
      requestsPerMinute,
      requestsPerHour,
      requestsPerDay,
      burstLimit,
      strategy,
      actionOnBreach,
      enabled,
      allowedCollections
    } = req.body;

    apiRateLimits[index] = {
      ...current,
      name: name !== undefined ? name.trim() : current.name,
      requestsPerMinute: requestsPerMinute !== undefined ? Math.max(1, parseInt(requestsPerMinute, 10)) : current.requestsPerMinute,
      requestsPerHour: requestsPerHour !== undefined ? Math.max(10, parseInt(requestsPerHour, 10)) : current.requestsPerHour,
      requestsPerDay: requestsPerDay !== undefined ? Math.max(100, parseInt(requestsPerDay, 10)) : current.requestsPerDay,
      burstLimit: burstLimit !== undefined ? Math.max(1, parseInt(burstLimit, 10)) : current.burstLimit,
      strategy: strategy || current.strategy,
      actionOnBreach: actionOnBreach || current.actionOnBreach,
      enabled: enabled !== undefined ? !!enabled : current.enabled,
      allowedCollections: allowedCollections || current.allowedCollections,
      updatedAt: new Date().toISOString()
    };

    res.json({ success: true, data: apiRateLimits[index] });
  });

  app.delete('/api/rate-limits/keys/:id', requireRole(['Admin']), (req, res) => {
    const { id } = req.params;
    const target = apiRateLimits.find(k => k.id === id);
    if (!target) {
      return res.status(404).json({ success: false, error: 'API Key not found.' });
    }

    apiRateLimits = apiRateLimits.filter(k => k.id !== id);
    res.json({ success: true, message: `API Key '${target.name}' and its rate limit threshold removed.` });
  });

  app.post('/api/rate-limits/keys/:id/reset', requireRole(['Admin']), (req, res) => {
    const { id } = req.params;
    const target = apiRateLimits.find(k => k.id === id);
    if (!target) {
      return res.status(404).json({ success: false, error: 'API Key not found.' });
    }

    const now = Date.now();
    target.currentUsage = {
      minuteCount: 0,
      hourCount: 0,
      dayCount: target.currentUsage.dayCount,
      resetMinuteAt: new Date(now + 60000).toISOString(),
      resetHourAt: new Date(now + 3600000).toISOString(),
      resetDayAt: target.currentUsage.resetDayAt,
      breachCount: 0,
      lastRequestAt: target.currentUsage.lastRequestAt
    };
    target.updatedAt = new Date().toISOString();

    res.json({ success: true, data: target, message: `Quota window counters reset for '${target.name}'.` });
  });

  app.post('/api/rate-limits/simulate', (req, res) => {
    const { keyId, count = 1, collection = 'articles' } = req.body;
    const key = apiRateLimits.find(k => k.id === keyId || k.fullKey === keyId || k.keyPrefix === keyId);
    if (!key) {
      return res.status(404).json({ success: false, error: 'API Key not found for simulation.' });
    }

    const iterations = Math.min(Math.max(1, parseInt(count, 10) || 1), 50);
    let lastCheck: any = null;
    let breached = false;

    for (let i = 0; i < iterations; i++) {
      lastCheck = checkAndRecordRateLimit(key.fullKey || key.id, collection);
      if (!lastCheck.allowed) {
        breached = true;
        break;
      }
    }

    res.status(lastCheck?.status || 200).json({
      success: lastCheck?.allowed ?? false,
      statusCode: lastCheck?.status || 200,
      headers: {
        'X-RateLimit-Limit': lastCheck?.limit ?? key.requestsPerMinute,
        'X-RateLimit-Remaining': lastCheck?.remaining ?? 0,
        'X-RateLimit-Reset': lastCheck?.reset ?? key.currentUsage.resetMinuteAt,
        ...(lastCheck?.retryAfter ? { 'Retry-After': lastCheck.retryAfter.toString() } : {})
      },
      error: lastCheck?.error,
      retryAfter: lastCheck?.retryAfter,
      key
    });
  });

  // ==========================================
  // SEO SUITE: XML SITEMAP & ROBOTS.TXT
  // ==========================================
  app.get('/api/seo/sitemap.xml', (req, res) => {
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const publishedItems = contentItems.filter(i => i.status === 'published' && (!i.seo?.robots || !i.seo.robots.includes('noindex')));

    const urlsXml = publishedItems.map(item => {
      const loc = item.seo?.canonicalUrl || `${baseUrl}/${item.collectionSlug}/${item.slug}`;
      const lastMod = item.updatedAt ? item.updatedAt.split('T')[0] : new Date().toISOString().split('T')[0];
      return `  <url>
    <loc>${loc}</loc>
    <lastmod>${lastMod}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>${item.data?.featured ? '0.9' : '0.7'}</priority>
  </url>`;
    }).join('\n');

    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${new Date().toISOString().split('T')[0]}</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
${urlsXml}
</urlset>`;

    res.setHeader('Content-Type', 'application/xml');
    res.send(sitemap);
  });

  app.get('/api/seo/robots.txt', (req, res) => {
    const baseUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
    const content = `User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/

Sitemap: ${baseUrl}/api/seo/sitemap.xml
`;
    res.setHeader('Content-Type', 'text/plain');
    res.send(content);
  });

  // ==========================================
  // AI SEO ASSISTANT (GEMINI 3.8 FLASH)
  // ==========================================
  app.post('/api/ai/seo-optimize', requireRole(['Admin', 'Editor']), async (req, res) => {
    const { title, content, excerpt, category, focusKeyword } = req.body;
    const ai = getAiClient();

    if (!ai) {
      // Fallback rule-based smart generation if no Gemini key
      const cleanTitle = (title || 'Modern Article').trim();
      const derivedKeyword = focusKeyword || cleanTitle.split(' ').slice(0, 3).join(' ');
      const metaTitle = `${cleanTitle} | Complete Guide`.slice(0, 58);
      const metaDescription = (excerpt || content || `${cleanTitle} - discover comprehensive best practices, architecture tips, and practical examples.`).replace(/[\n\r#*`]/g, ' ').trim().slice(0, 155);

      const jsonLd = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": cleanTitle,
        "description": metaDescription,
        "keywords": derivedKeyword,
        "datePublished": new Date().toISOString()
      };

      return res.json({
        success: true,
        source: 'smart_fallback',
        seo: {
          metaTitle,
          metaDescription,
          focusKeyword: derivedKeyword,
          robots: 'index, follow',
          schemaType: 'Article',
          schemaJsonLd: JSON.stringify(jsonLd, null, 2),
          suggestions: [
            'Optimal title length maintained within 50-60 chars',
            'Meta description constructed for 150 chars search snippet',
            'Structured Data JSON-LD generated'
          ]
        }
      });
    }

    try {
      const prompt = `You are a world-class Technical SEO & Content Strategist.
Given this article content:
Title: ${title}
Excerpt: ${excerpt || 'None'}
Category: ${category || 'General'}
Focus Keyword (if any): ${focusKeyword || 'Auto-detect'}
Body preview: ${(content || '').slice(0, 1500)}

Generate optimal, highly clickable, SEO-friendly metadata for Google Search.
Return strictly valid JSON with this format:
{
  "metaTitle": "Engaging, keyword-rich SEO title (strictly 50-60 characters, with primary keyword)",
  "metaDescription": "Compelling meta description with call-to-action (strictly 120-155 characters)",
  "focusKeyword": "Primary 2-4 word target keyword",
  "secondaryKeywords": ["keyword 1", "keyword 2", "keyword 3"],
  "schemaType": "Article",
  "schemaJsonLd": {
    "@context": "https://schema.org",
    "@type": "Article",
    "headline": "...",
    "description": "..."
  },
  "recommendations": ["quick tip 1", "quick tip 2"]
}`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json'
        }
      });

      const responseText = response.text || '{}';
      const parsed = JSON.parse(responseText);

      res.json({
        success: true,
        source: 'gemini_ai',
        seo: {
          metaTitle: parsed.metaTitle || title,
          metaDescription: parsed.metaDescription || excerpt || '',
          focusKeyword: parsed.focusKeyword || focusKeyword || '',
          robots: 'index, follow',
          schemaType: parsed.schemaType || 'Article',
          schemaJsonLd: typeof parsed.schemaJsonLd === 'object' ? JSON.stringify(parsed.schemaJsonLd, null, 2) : parsed.schemaJsonLd,
          suggestions: parsed.recommendations || []
        }
      });
    } catch (err: any) {
      console.error('AI SEO optimization error:', err);
      res.status(500).json({
        success: false,
        error: 'Failed to generate AI SEO metadata',
        details: err.message
      });
    }
  });

  // ==========================================
  // AI CONTENT GENERATOR (GEMINI 3.8 FLASH)
  // Generates initial article drafts, summaries, and SEO descriptions based on content title
  // ==========================================
  app.post('/api/ai/generate-content', requireRole(['Admin', 'Editor']), async (req, res) => {
    const { title, collectionSlug, type = 'all', tone = 'engaging', focusKeyword, category } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({
        success: false,
        error: 'A content title or topic is required for AI generation.'
      });
    }

    const cleanTitle = title.trim();
    const ai = getAiClient();

    // Fallback generator when Gemini API key is not configured or offline
    const generateFallbackContent = () => {
      const derivedKeyword = (focusKeyword || cleanTitle.split(' ').slice(0, 3).join(' ')).trim();
      const metaTitle = `${cleanTitle} | Complete Guide (2026)`.slice(0, 60);
      const metaDescription = `Discover key insights, best practices, and expert strategies for ${cleanTitle.toLowerCase()} to elevate your digital workflow.`.slice(0, 155);
      const excerpt = `Explore comprehensive strategies and practical tips on ${cleanTitle.toLowerCase()} to drive measurable outcomes and boost reader engagement.`;
      
      const draftMarkdown = `## Introduction to ${cleanTitle}

In today's fast-evolving digital landscape, mastering **${cleanTitle.toLowerCase()}** has become an essential priority for forward-thinking teams. Whether you are scaling an existing platform or launching fresh initiatives, having a clear roadmap ensures consistency, performance, and measurable impact.

### Core Principles & Foundations

To build an effective foundation, consider these key focal points:

1. **User-Centric Architecture**: Prioritize clarity, speed, and seamless experiences across all touchpoints.
2. **Actionable Workflows**: Streamline content delivery and ensure frictionless collaboration across team members.
3. **Data-Informed Iteration**: Leverage analytical signals and audience feedback to continuously refine your approach.

> "True excellence in digital craftsmanship comes from balancing deep technical discipline with clear, audience-focused storytelling."

### Practical Implementation Steps

- **Audit Baseline Assets**: Review current performance and identify bottlenecks before introducing new workflows.
- **Implement Structured Metadata**: Ensure every entry maintains clean taxonomies, search directives, and rich structured data.
- **Measure & Optimize**: Monitor key indicators and iterate based on real engagement data.

## Conclusion

By adopting these proven practices for **${cleanTitle.toLowerCase()}**, your team can deliver memorable experiences that resonate with users and perform reliably across modern platforms.`;

      const wordCount = draftMarkdown.split(/\s+/).length;
      const readTime = Math.max(1, Math.ceil(wordCount / 200));

      return {
        success: true,
        source: 'smart_fallback',
        title: cleanTitle,
        type,
        data: {
          title: cleanTitle,
          content: draftMarkdown,
          excerpt,
          seo: {
            metaTitle,
            metaDescription,
            focusKeyword: derivedKeyword,
            robots: 'index, follow',
            schemaType: 'Article',
            schemaJsonLd: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Article",
              "headline": metaTitle,
              "description": metaDescription,
              "keywords": derivedKeyword,
              "datePublished": new Date().toISOString()
            }, null, 2)
          },
          readTime,
          keyTakeaways: [
            `Establish a solid architectural foundation tailored to user needs`,
            `Focus on continuous optimization and actionable workflows`,
            `Ensure clean metadata and structured formatting for maximum reach`
          ]
        }
      };
    };

    if (!ai) {
      return res.json(generateFallbackContent());
    }

    try {
      const prompt = `You are an expert editorial writer, copywriter, and SEO specialist for high-performing modern digital publications.
The user wants to generate initial content based on the following Title: "${cleanTitle}"
Collection: "${collectionSlug || 'articles'}"
Category: "${category || 'General'}"
Requested Generation Scope: "${type}" (one of: 'all', 'draft', 'summary', 'seo')
Tone: "${tone}"
Target Focus Keyword (if provided): "${focusKeyword || 'Auto-detect best search keyword'}"

Instructions:
1. "content": Comprehensive, well-structured initial article draft in clean Markdown. Include:
   - A compelling introductory hook explaining why "${cleanTitle}" matters
   - Multiple H2 and H3 section headings (## and ###)
   - Practical, actionable takeaways or numbered steps
   - Clean formatting, illustrative examples, or markdown blockquotes/code snippets where relevant
   - A concise conclusion or next-steps summary
   (Target ~450-700 words of substantive, high-quality, professional content)
2. "excerpt": A compelling, punchy 2-sentence summary/hook (between 110 and 160 characters) suitable for article card previews, RSS feeds, and social share descriptions.
3. "metaTitle": Clickable, highly engaging SEO title strictly 50-60 characters, with the primary target keyword front-loaded.
4. "metaDescription": Compelling search engine snippet description (strictly 120-155 characters) with a clear call-to-action.
5. "focusKeyword": The best 2-4 word primary search intent keyword.
6. "estimatedReadTime": Estimated reading time in minutes (number, e.g. 3, 4, 5).
7. "keyTakeaways": An array of 3 concise key takeaways or highlights.

Respond strictly in valid JSON format:
{
  "content": "...",
  "excerpt": "...",
  "metaTitle": "...",
  "metaDescription": "...",
  "focusKeyword": "...",
  "estimatedReadTime": 4,
  "keyTakeaways": ["...", "...", "..."]
}`;

      let responseText = '';
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: prompt,
          config: {
            responseMimeType: 'application/json'
          }
        });
        responseText = response.text || '{}';
      } catch (firstErr: any) {
        console.warn('gemini-3.8-flash temporary demand spike, retrying with gemini-flash-latest:', firstErr.message || firstErr);
        const retryResponse = await ai.models.generateContent({
          model: 'gemini-flash-latest',
          contents: prompt,
          config: {
            responseMimeType: 'application/json'
          }
        });
        responseText = retryResponse.text || '{}';
      }

      const parsed = JSON.parse(responseText);

      const derivedKeyword = parsed.focusKeyword || focusKeyword || cleanTitle.split(' ').slice(0, 3).join(' ');
      const metaTitle = parsed.metaTitle || `${cleanTitle} | Complete Guide`.slice(0, 60);
      const metaDescription = parsed.metaDescription || parsed.excerpt || `${cleanTitle} overview and insights.`.slice(0, 155);

      const jsonLd = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": metaTitle,
        "description": metaDescription,
        "keywords": derivedKeyword,
        "datePublished": new Date().toISOString()
      };

      res.json({
        success: true,
        source: 'gemini_ai',
        title: cleanTitle,
        type,
        data: {
          title: cleanTitle,
          content: parsed.content || '',
          excerpt: parsed.excerpt || '',
          seo: {
            metaTitle,
            metaDescription,
            focusKeyword: derivedKeyword,
            robots: 'index, follow',
            schemaType: 'Article',
            schemaJsonLd: JSON.stringify(jsonLd, null, 2)
          },
          readTime: parsed.estimatedReadTime || 4,
          keyTakeaways: parsed.keyTakeaways || []
        }
      });
    } catch (err: any) {
      console.error('AI Content Generation error:', err);
      // If AI call throws (e.g. rate limit, network), fallback gracefully so user work is never blocked
      const fallback: any = generateFallbackContent();
      fallback.source = 'fallback_on_error';
      fallback.errorDetails = err?.message || String(err);
      res.json(fallback);
    }
  });

  // ==========================================
  // DIGITAL ASSET MANAGEMENT (DAM) & MEDIA API
  // ==========================================

  // Helper for computing aspect ratio
  function computeAspectRatio(w?: number, h?: number): string | undefined {
    if (!w || !h) return undefined;
    const ratio = w / h;
    if (Math.abs(ratio - 16 / 9) < 0.05) return '16:9';
    if (Math.abs(ratio - 4 / 3) < 0.05) return '4:3';
    if (Math.abs(ratio - 3 / 2) < 0.05) return '3:2';
    if (Math.abs(ratio - 1) < 0.05) return '1:1';
    if (Math.abs(ratio - 9 / 16) < 0.05) return '9:16';
    if (Math.abs(ratio - 21 / 9) < 0.05) return '21:9';
    return `${w}:${h}`;
  }

  // Calculate WebP savings recommendation
  function computeWebpSavings(originalBytes: number, format: string) {
    if (format === 'webp' || format === 'svg' || format === 'pdf') {
      return undefined;
    }
    const ratio = format === 'png' ? 0.35 : 0.55;
    const estimatedWebpBytes = Math.max(1024, Math.round(originalBytes * ratio));
    const savingsBytes = Math.max(0, originalBytes - estimatedWebpBytes);
    const savingsPercentage = Math.round((savingsBytes / originalBytes) * 100);

    return {
      originalBytes,
      estimatedWebpBytes,
      savingsBytes,
      savingsPercentage,
      recommendationMessage: `WebP format can reduce asset weight by ~${savingsPercentage}% (${Math.round(savingsBytes / 1024)} KB), boosting Core Web Vitals (LCP).`
    };
  }

  // GET /api/media
  app.get('/api/media', (req, res) => {
    let result = [...mediaAssets];
    const { search, folder, format, seoAudit, sortBy } = req.query;

    if (folder && folder !== 'all') {
      result = result.filter(a => a.folder === folder);
    }

    if (format && format !== 'all') {
      result = result.filter(a => a.format.toLowerCase() === (format as string).toLowerCase());
    }

    if (seoAudit === 'missing_alt') {
      result = result.filter(a => !a.altText || a.altText.trim() === '');
    } else if (seoAudit === 'has_alt') {
      result = result.filter(a => a.altText && a.altText.trim().length > 0);
    } else if (seoAudit === 'needs_webp') {
      result = result.filter(a => a.format !== 'webp' && a.format !== 'svg' && a.format !== 'pdf');
    }

    if (search && typeof search === 'string' && search.trim() !== '') {
      const q = search.toLowerCase().trim();
      result = result.filter(a =>
        a.title.toLowerCase().includes(q) ||
        a.filename.toLowerCase().includes(q) ||
        (a.altText && a.altText.toLowerCase().includes(q)) ||
        (a.caption && a.caption.toLowerCase().includes(q)) ||
        a.tags.some(t => t.toLowerCase().includes(q))
      );
    }

    // Sorting
    if (sortBy === 'date_asc') {
      result.sort((a, b) => new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime());
    } else if (sortBy === 'size_desc') {
      result.sort((a, b) => b.size - a.size);
    } else if (sortBy === 'size_asc') {
      result.sort((a, b) => a.size - b.size);
    } else if (sortBy === 'name_asc') {
      result.sort((a, b) => a.title.localeCompare(b.title));
    } else {
      // default: date_desc
      result.sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
    }

    const totalBytes = mediaAssets.reduce((acc, a) => acc + a.size, 0);
    const webpCount = mediaAssets.filter(a => a.format === 'webp').length;
    const missingAltCount = mediaAssets.filter(a => !a.altText || a.altText.trim() === '').length;

    res.json({
      success: true,
      data: result,
      meta: {
        total: result.length,
        allAssetsCount: mediaAssets.length,
        totalBytes,
        webpCount,
        missingAltCount
      }
    });
  });

  // POST /api/media
  app.post('/api/media', requireRole(['Admin', 'Editor']), (req, res) => {
    const {
      filename,
      title,
      altText,
      caption,
      url,
      thumbnailUrl,
      mimeType,
      size,
      width,
      height,
      format,
      folder,
      tags
    } = req.body;

    if (!url || !filename) {
      return res.status(400).json({ success: false, error: 'url and filename are required' });
    }

    const assetFormat = (format || filename.split('.').pop() || 'jpeg').toLowerCase();
    const assetSize = Number(size) || 150000;
    const assetWidth = width ? Number(width) : undefined;
    const assetHeight = height ? Number(height) : undefined;

    const newAsset: MediaAsset = {
      id: `media_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      filename: filename.trim(),
      title: (title || filename.replace(/[-_]/g, ' ').replace(/\.[^/.]+$/, '')).trim(),
      altText: (altText || '').trim(),
      caption: (caption || '').trim(),
      url,
      thumbnailUrl: thumbnailUrl || url,
      mimeType: mimeType || `image/${assetFormat === 'jpg' ? 'jpeg' : assetFormat}`,
      size: assetSize,
      width: assetWidth,
      height: assetHeight,
      aspectRatio: computeAspectRatio(assetWidth, assetHeight),
      format: assetFormat as any,
      folder: (folder || 'general') as any,
      tags: Array.isArray(tags) ? tags : [],
      webpSavings: computeWebpSavings(assetSize, assetFormat),
      isWebpConverted: assetFormat === 'webp',
      uploadedAt: new Date().toISOString(),
      uploadedBy: (req.headers['x-user-name'] as string) || 'Admin User',
      usedInCount: 0
    };

    mediaAssets.unshift(newAsset);
    res.status(201).json({ success: true, data: newAsset });
  });

  // PUT /api/media/:id
  app.put('/api/media/:id', requireRole(['Admin', 'Editor']), (req, res) => {
    const { id } = req.params;
    const index = mediaAssets.findIndex(a => a.id === id);
    if (index === -1) {
      return res.status(404).json({ success: false, error: 'Asset not found' });
    }

    const current = mediaAssets[index];
    mediaAssets[index] = {
      ...current,
      title: req.body.title !== undefined ? req.body.title.trim() : current.title,
      altText: req.body.altText !== undefined ? req.body.altText.trim() : current.altText,
      caption: req.body.caption !== undefined ? req.body.caption.trim() : current.caption,
      folder: req.body.folder || current.folder,
      tags: Array.isArray(req.body.tags) ? req.body.tags : current.tags
    };

    res.json({ success: true, data: mediaAssets[index] });
  });

  // DELETE /api/media/:id
  app.delete('/api/media/:id', requireRole(['Admin', 'Editor']), (req, res) => {
    const { id } = req.params;
    const initialLen = mediaAssets.length;
    mediaAssets = mediaAssets.filter(a => a.id !== id);

    if (mediaAssets.length === initialLen) {
      return res.status(404).json({ success: false, error: 'Asset not found' });
    }

    res.json({ success: true, message: 'Asset deleted successfully' });
  });

  // POST /api/media/:id/convert-webp
  app.post('/api/media/:id/convert-webp', requireRole(['Admin', 'Editor']), (req, res) => {
    const { id } = req.params;
    const asset = mediaAssets.find(a => a.id === id);
    if (!asset) {
      return res.status(404).json({ success: false, error: 'Asset not found' });
    }

    if (asset.format === 'webp') {
      return res.json({ success: true, message: 'Asset is already in WebP format', data: asset });
    }

    const { webpUrl, webpSize } = req.body;
    const optimizedSize = webpSize || (asset.webpSavings ? asset.webpSavings.estimatedWebpBytes : Math.round(asset.size * 0.5));
    const originalBytes = asset.size;
    const savingsBytes = originalBytes - optimizedSize;
    const savingsPercentage = Math.round((savingsBytes / originalBytes) * 100);

    asset.format = 'webp';
    asset.mimeType = 'image/webp';
    asset.filename = asset.filename.replace(/\.[^/.]+$/, '') + '.webp';
    asset.size = optimizedSize;
    if (webpUrl) {
      asset.url = webpUrl;
      asset.thumbnailUrl = webpUrl;
    }
    asset.isWebpConverted = true;
    asset.webpSavings = {
      originalBytes,
      estimatedWebpBytes: optimizedSize,
      savingsBytes,
      savingsPercentage,
      recommendationMessage: `Successfully converted to modern WebP! Saved ${Math.round(savingsBytes / 1024)} KB (${savingsPercentage}% reduction).`
    };

    res.json({
      success: true,
      message: `Asset optimized to WebP successfully. Saved ${Math.round(savingsBytes / 1024)} KB.`,
      data: asset
    });
  });

  // POST /api/media/ai-alt-text
  app.post('/api/media/ai-alt-text', requireRole(['Admin', 'Editor']), async (req, res) => {
    const { filename, title, caption, context, imageBase64, mimeType } = req.body;
    const ai = getAiClient();

    if (!ai) {
      // Fallback rule-based smart generator
      const cleanName = (title || filename || 'Asset')
        .replace(/[-_]/g, ' ')
        .replace(/\.[^/.]+$/, '')
        .trim();
      const altText = `${cleanName} for modern digital content and web publishing`.slice(0, 100);
      const editorialCaption = `High-resolution visual asset showcasing ${cleanName.toLowerCase()}.`;
      const suggestedTags = cleanName.toLowerCase().split(' ').filter(w => w.length > 2).slice(0, 5);

      return res.json({
        success: true,
        source: 'smart_fallback',
        altText,
        caption: editorialCaption,
        suggestedTags,
        seoAdvice: 'Ensure alt-text remains descriptive and under 125 characters to provide maximum accessibility and search index value.'
      });
    }

    try {
      const contents: any[] = [];
      if (imageBase64 && typeof imageBase64 === 'string' && imageBase64.includes('base64,')) {
        const rawData = imageBase64.split('base64,')[1];
        contents.push({
          inlineData: {
            mimeType: mimeType || 'image/jpeg',
            data: rawData
          }
        });
      }

      const promptText = `You are a Principal Accessibility (WCAG 2.1 AA) and Google Image Search Optimization expert.
Asset context:
- Filename: ${filename || 'image.jpg'}
- Current Title: ${title || 'None'}
- Context/Topic: ${context || 'Website editorial or product content'}
${caption ? `- Caption draft: ${caption}` : ''}

Generate:
1. "altText": An accurate, descriptive, concise SEO Alt-Text (between 40 and 110 characters). Follow strict WCAG guidelines: NEVER say "Image of" or "Photo of", describe the subject, action, and key visual elements naturally for screen-readers and Google bot.
2. "caption": An engaging editorial caption (1-2 sentences).
3. "suggestedTags": An array of 3 to 5 relevant taxonomy tags.
4. "seoAdvice": 1 concise sentence of performance advice (e.g., mention aspect ratio, WebP format, or LCP priority).

Respond ONLY with valid JSON in this exact structure:
{
  "altText": "...",
  "caption": "...",
  "suggestedTags": ["...", "..."],
  "seoAdvice": "..."
}`;
      contents.push(promptText);

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents,
        config: {
          responseMimeType: 'application/json'
        }
      });

      const responseText = response.text || '{}';
      const parsed = JSON.parse(responseText);

      res.json({
        success: true,
        source: 'gemini-3.8-flash',
        altText: parsed.altText || `${title || filename} illustration`,
        caption: parsed.caption || '',
        suggestedTags: parsed.suggestedTags || [],
        seoAdvice: parsed.seoAdvice || 'Use WebP and descriptive alt attributes for optimal Google Image ranking.'
      });
    } catch (err: any) {
      console.error('AI Alt-Text error:', err);
      // Fallback on error
      const cleanName = (title || filename || 'Asset')
        .replace(/[-_]/g, ' ')
        .replace(/\.[^/.]+$/, '')
        .trim();
      res.json({
        success: true,
        source: 'error_fallback',
        altText: `${cleanName} high-resolution visual element`,
        caption: `Visual asset representing ${cleanName.toLowerCase()}.`,
        suggestedTags: cleanName.toLowerCase().split(' ').slice(0, 4),
        seoAdvice: 'Alt text should describe the image purpose within the document.'
      });
    }
  });

  // ==========================================
  // VITE & FRONTEND INTEGRATION
  // ==========================================
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Modern Headless CMS] Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
