import { test } from 'node:test';
import assert from 'node:assert';
import { createClient, ApexError } from '../dist/index.js';

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const { status = 200, body } = handler(url, init);
    return { ok: status < 300, status, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

test('list builds query and sends api key', async () => {
  const fetchMock = mockFetch(() => ({
    body: { success: true, data: [{ id: '1', slug: 'a', data: {} }], meta: { total: 1, page: 1, limit: 10, pageCount: 1 } },
  }));
  const cms = createClient({ baseUrl: 'https://cms.example/', apiKey: 'cms_live_x', fetch: fetchMock });
  const res = await cms.content('posts').list({ limit: 10, populate: ['author'] });
  assert.equal(res.total, 1);
  assert.match(fetchMock.calls[0].url, /\/api\/content\/posts\?limit=10&populate=author/);
  assert.equal(fetchMock.calls[0].init.headers['x-api-key'], 'cms_live_x');
});

test('errors surface as ApexError', async () => {
  const fetchMock = mockFetch(() => ({ status: 403, body: { success: false, error: 'nope' } }));
  const cms = createClient({ baseUrl: 'https://cms.example', fetch: fetchMock });
  await assert.rejects(() => cms.collections(), (e) => e instanceof ApexError && e.status === 403);
});

test('transformUrl', () => {
  const cms = createClient({ baseUrl: 'https://cms.example' });
  assert.equal(
    cms.media.transformUrl('m1', { w: 800, h: 600, fit: 'cover' }),
    'https://cms.example/api/media/transform?id=m1&w=800&h=600&fit=cover',
  );
});
