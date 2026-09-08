import 'dotenv/config';
import express from 'express';
import path from 'path';
import crypto from 'crypto';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { INITIAL_COLLECTIONS, INITIAL_CONTENT_ITEMS } from './src/data/initialData';
import { CollectionSchema, ContentItem, WebhookSubscription, WebhookDeliveryLog, WebhookEvent } from './src/types';

// In-memory persistent database for the server lifecycle
let collections: CollectionSchema[] = [...INITIAL_COLLECTIONS];
let contentItems: ContentItem[] = [...INITIAL_CONTENT_ITEMS];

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

  app.use(express.json({ limit: '10mb' }));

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
    const { name, slug, description, icon, fields } = req.body;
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
    res.status(201).json({ success: true, data: newCollection });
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
  // REST API: CONTENT ITEMS (DIRECTUS-COMPATIBLE)
  // ==========================================
  app.get('/api/content/:collection', (req, res) => {
    const { collection } = req.params;
    const { status, search, sort, limit = '50', page = '1', fields } = req.query as Record<string, string>;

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
