/**
 * Apex CMS client. Zero dependencies; uses global fetch
 * (Node 18+, browsers, Bun, Deno, edge runtimes).
 *
 * const cms = createClient({ baseUrl: 'https://apexcms.id', apiKey: 'cms_live_…' });
 * const posts = await cms.content('posts').list({ populate: ['author'] });
 */

export interface ClientOptions {
  /** CMS origin, e.g. https://apexcms.id */
  baseUrl: string;
  /** API key (Viewer for public reads, Editor for writes). Omit for anonymous published reads. */
  apiKey?: string;
  /** Custom fetch implementation (tests, SSR frameworks). */
  fetch?: typeof fetch;
}

export type ContentStatus = 'draft' | 'published' | 'archived';

export interface ContentItem<T = Record<string, unknown>> {
  id: string;
  collectionSlug: string;
  status: ContentStatus;
  slug: string;
  data: T;
  seo: Record<string, string>;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  publishAt?: string;
}

export interface CollectionSchema {
  id: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  fields: Array<{
    id: string; name: string; key: string; type: string;
    required?: boolean; options?: string[]; helpText?: string;
    relation?: { collection: string; many?: boolean };
  }>;
}

export interface MediaAsset {
  id: string;
  filename: string;
  title: string;
  altText: string;
  caption: string;
  url: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  folder?: string;
  tags?: string[];
}

export interface ListOptions {
  status?: ContentStatus;
  search?: string;
  /** e.g. 'createdAt:desc' or a data field key */
  sort?: string;
  limit?: number;
  page?: number;
  /** Relation fields to embed, or ['*'] for all. */
  populate?: string[];
  locale?: string;
  /** Project only these data fields. */
  fields?: string[];
}

export interface ListResult<T> {
  items: ContentItem<T>[];
  total: number;
  page: number;
  limit: number;
  pageCount: number;
}

export class ApexError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ApexError';
  }
}

interface Envelope<T> { success: boolean; data: T; error?: string; meta?: Record<string, number> }

export function createClient(options: ClientOptions) {
  const base = options.baseUrl.replace(/\/$/, '');
  const doFetch = options.fetch ?? fetch;

  async function request<T>(method: string, path: string, body?: unknown): Promise<Envelope<T>> {
    const res = await doFetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(options.apiKey ? { 'x-api-key': options.apiKey } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await res.json().catch(() => ({}))) as Envelope<T>;
    if (!res.ok || json.success === false) {
      throw new ApexError(res.status, json.error || `Apex CMS request failed (${res.status})`);
    }
    return json;
  }

  const qs = (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
    const s = q.toString();
    return s ? `?${s}` : '';
  };

  return {
    /** All collection schemas in the workspace. */
    async collections(): Promise<CollectionSchema[]> {
      return (await request<CollectionSchema[]>('GET', '/api/collections')).data;
    },

    content<T = Record<string, unknown>>(collection: string) {
      const root = `/api/content/${encodeURIComponent(collection)}`;
      return {
        async list(opts: ListOptions = {}): Promise<ListResult<T>> {
          const env = await request<ContentItem<T>[]>('GET', root + qs({
            status: opts.status, search: opts.search, sort: opts.sort,
            limit: opts.limit, page: opts.page,
            populate: opts.populate?.join(','),
            fields: opts.fields?.join(','),
            locale: opts.locale,
          }));
          return {
            items: env.data,
            total: env.meta?.total ?? env.data.length,
            page: env.meta?.page ?? 1,
            limit: env.meta?.limit ?? env.data.length,
            pageCount: env.meta?.pageCount ?? 1,
          };
        },
        async get(idOrSlug: string, opts: { populate?: string[]; locale?: string } = {}): Promise<ContentItem<T>> {
          const env = await request<ContentItem<T>>('GET',
            `${root}/${encodeURIComponent(idOrSlug)}` + qs({ populate: opts.populate?.join(','), locale: opts.locale }));
          return env.data;
        },
        async create(data: T, opts: { status?: ContentStatus; slug?: string; publishAt?: string } = {}): Promise<ContentItem<T>> {
          return (await request<ContentItem<T>>('POST', root, { data, ...opts })).data;
        },
        async update(id: string, patch: { data?: Partial<T>; status?: ContentStatus; slug?: string; publishAt?: string | null }): Promise<ContentItem<T>> {
          return (await request<ContentItem<T>>('PUT', `${root}/${encodeURIComponent(id)}`, patch)).data;
        },
        async publish(id: string): Promise<ContentItem<T>> {
          return this.update(id, { status: 'published' });
        },
        async remove(id: string): Promise<void> {
          await request('DELETE', `${root}/${encodeURIComponent(id)}`);
        },
      };
    },

    media: {
      async list(): Promise<MediaAsset[]> {
        return (await request<MediaAsset[]>('GET', '/api/media')).data;
      },
      /** Import from a public URL or base64; AI alt text fills blanks by default. */
      async import(input: { url?: string; dataBase64?: string; filename?: string; title?: string; altText?: string; folder?: string; tags?: string[]; aiAltText?: boolean }): Promise<MediaAsset> {
        return (await request<MediaAsset>('POST', '/api/media/import', input)).data;
      },
      /** On-the-fly resized image URL (contain/cover, jpeg/png, quality). */
      transformUrl(id: string, opts: { w?: number; h?: number; fit?: 'contain' | 'cover'; q?: number; format?: 'auto' | 'jpeg' | 'png' }): string {
        return base + '/api/media/transform' + qs({ id, ...opts });
      },
    },

    /** GraphQL read query (collections/content/item). */
    async graphql<T = unknown>(query: string, variables?: Record<string, unknown>): Promise<T> {
      const res = await doFetch(base + '/api/graphql', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(options.apiKey ? { 'x-api-key': options.apiKey } : {}),
        },
        body: JSON.stringify({ query, variables }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.errors?.length) {
        throw new ApexError(res.status, json.errors?.[0]?.message || 'GraphQL request failed');
      }
      return json.data as T;
    },

    /** Submit a public form (lands in the studio Inbox). */
    async submitForm(form: string, data: Record<string, unknown>): Promise<{ id: string }> {
      return (await request<{ id: string }>('POST', `/api/forms/${encodeURIComponent(form)}`, data)).data;
    },

    comments: {
      async list(collection: string, slug: string): Promise<Array<{ id: string; authorName: string; body: string; createdAt: string }>> {
        return (await request('GET', `/api/comments/${encodeURIComponent(collection)}/${encodeURIComponent(slug)}`)).data as never;
      },
      async post(collection: string, slug: string, input: { authorName: string; authorEmail?: string; body: string; parentId?: string }): Promise<unknown> {
        return (await request('POST', `/api/comments/${encodeURIComponent(collection)}/${encodeURIComponent(slug)}`, input)).data;
      },
    },

    /** Privacy-friendly pageview beacon (no cookies). */
    async trackView(path: string, opts: { collectionSlug?: string; itemSlug?: string } = {}): Promise<void> {
      await request('POST', '/api/analytics/view', { path, ...opts });
    },

    /** Translate field texts ID<->EN with the workspace AI provider. */
    async translate(texts: Record<string, string>, targetLang: 'en' | 'id'): Promise<Record<string, string>> {
      const env = await request<{ texts: Record<string, string> }>('POST', '/api/ai/translate', { texts, targetLang });
      return env.data.texts;
    },
  };
}

export type ApexClient = ReturnType<typeof createClient>;
