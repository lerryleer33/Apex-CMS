/**
 * Proof for the reader that turns a non-JSON reply into a named cause.
 *
 * Run it with the project's own toolchain:
 *
 *   ./node_modules/.bin/tsx src/utils/apiResponse.test.ts
 *
 * (cms-go/e2e/20_web_reader.sh runs this as part of the suite, and says so
 * loudly when node is missing rather than passing silently.)
 */
import assert from 'node:assert/strict';
import { readJsonResponse, readFailure, ApiResponseError } from './apiResponse';

let passed = 0;
const failures: string[] = [];

async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  \u2713 ${name}`);
  } catch (err) {
    failures.push(name);
    console.log(`  \u2717 ${name}`);
    console.log(`      \u2192 ${err instanceof Error ? err.message : String(err)}`);
  }
}

function json(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'application/json' } });
}

function html(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=UTF-8' } });
}

const CLOUDFLARE_524 = `<!DOCTYPE html><html><head><title>cms.bulktube.pro | 524: A timeout occurred</title>`;
const STATIC_404 = `<!DOCTYPE html><html><head><title>Not Found</title></head><body>404</body></html>`;

async function main(): Promise<void> {
  console.log('\napiResponse — reading replies that are not JSON\n');

  await check('a JSON reply is returned unchanged', async () => {
    const body = await readJsonResponse<{ success: boolean }>(json('{"success":true,"data":{"id":7}}'));
    assert.equal(body.success, true);
  });

  await check('a heartbeat-padded reply parses (the server keeps long requests alive this way)', async () => {
    const padded = '\n\n\n' + JSON.stringify({ success: true, source: 'qwen' });
    const body = await readJsonResponse<{ source: string }>(json(padded));
    assert.equal(body.source, 'qwen');
  });

  await check('a 524 HTML page is reported as the edge giving up, not a parser error', async () => {
    await assert.rejects(
      () => readJsonResponse(html(CLOUDFLARE_524, 524)),
      (err: unknown) => {
        const message = readFailure(err);
        assert.match(message, /524/);
        assert.match(message, /100 seconds/);
        assert.match(message, /Cloudflare/);
        assert.doesNotMatch(message, /Unexpected token/);
        return true;
      }
    );
  });

  await check('the first characters of the real reply are kept, so nothing has to be guessed', async () => {
    await assert.rejects(
      () => readJsonResponse(html(CLOUDFLARE_524, 524)),
      (err: unknown) => {
        assert.ok(err instanceof ApiResponseError);
        assert.match(err.snippet, /<!DOCTYPE html>/);
        return true;
      }
    );
  });

  await check('HTML with a 200 is named as a request that never reached the API', async () => {
    await assert.rejects(
      () => readJsonResponse(html(STATIC_404, 200)),
      (err: unknown) => {
        assert.match(readFailure(err), /never reached the API/);
        return true;
      }
    );
  });

  await check('a gateway failure is described as the CMS being unreachable', async () => {
    await assert.rejects(
      () => readJsonResponse(html('<html><body>Bad Gateway</body></html>', 502)),
      (err: unknown) => {
        assert.match(readFailure(err), /gateway/i);
        return true;
      }
    );
  });

  await check('a plain-text refusal still carries its status', async () => {
    const res = new Response('upstream error', { status: 500, headers: { 'content-type': 'text/plain' } });
    await assert.rejects(
      () => readJsonResponse(res),
      (err: unknown) => {
        assert.match(readFailure(err), /HTTP 500/);
        assert.match(readFailure(err), /upstream error/);
        return true;
      }
    );
  });

  await check('an empty reply says so instead of failing as invalid JSON', async () => {
    await assert.rejects(
      () => readJsonResponse(new Response('', { status: 200 })),
      (err: unknown) => {
        assert.match(readFailure(err), /empty reply/);
        return true;
      }
    );
  });

  await check('truncated JSON is reported as a parse problem with its own text', async () => {
    await assert.rejects(
      () => readJsonResponse(json('{"success":true,"data":')),
      (err: unknown) => {
        assert.match(readFailure(err), /could not be parsed/);
        return true;
      }
    );
  });

  console.log(`\n  ${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    console.log(`\nFailed checks:\n${failures.map((f) => `  • ${f}`).join('\n')}\n`);
    process.exit(1);
  }
}

void main();
