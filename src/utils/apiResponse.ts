/**
 * Reading an API answer the client cannot assume is JSON.
 *
 * `await res.json()` is right until the reply is not JSON, and then it throws
 * `Unexpected token '<', "<!DOCTYPE "... is not valid JSON` — a message that
 * describes the parser rather than the problem. Production hit exactly that: a
 * generation outlived the edge's patience, Cloudflare answered with its own HTML
 * error page, and the studio could only report a syntax error about a character
 * it never asked for.
 *
 * A reply that is HTML instead of JSON always has a cause worth naming:
 *
 *   - the edge gave up on a slow origin (Cloudflare: HTTP 524 at 100 seconds),
 *   - the API was never reached (a static host, or the SPA shell, answered),
 *   - or a gateway could not reach the CMS at all (502 / 503 / 504).
 *
 * This reader says which one, keeps the first characters of what actually came
 * back so no one has to guess, and puts the actionable part in the message.
 */

export class ApiResponseError extends Error {
  readonly status: number;
  readonly contentType: string;
  readonly snippet: string;

  constructor(status: number, contentType: string, message: string, snippet: string) {
    super(message);
    this.name = 'ApiResponseError';
    this.status = status;
    this.contentType = contentType;
    this.snippet = snippet;
  }
}

/** Collapse whitespace and keep the opening characters, for the error message. */
export function replyPreview(raw: string, limit = 120): string {
  const flat = raw.replace(/\s+/g, ' ').trim();
  if (!flat) return '<empty>';
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

function explainNonJson(status: number, contentType: string, raw: string): string {
  const looksHtml = /^\s*<(!doctype|html)/i.test(raw);
  const got = looksHtml ? 'an HTML page' : `a ${contentType || 'reply'} that is not JSON`;
  const head = `The CMS answered HTTP ${status} with ${got} instead of JSON.`;
  const tail = `First characters: ${replyPreview(raw)}`;

  if (status === 524) {
    return (
      `${head} A 524 is the edge in front of the CMS giving up: Cloudflare stops ` +
      'waiting after 100 seconds and sends its own error page, so the model was ' +
      'still writing while the browser was told the request failed. Retrying ' +
      'usually works; a faster model makes it reliable. ' +
      tail
    );
  }
  if (status === 502 || status === 503 || status === 504) {
    return (
      `${head} The gateway could not get an answer from the CMS, which usually means ` +
      `it is restarting or still booting. ${tail}`
    );
  }
  if (looksHtml) {
    return (
      `${head} That is what a static host — or the studio's own page — returns for a ` +
      'path it does not serve, so this request never reached the API. Check that this ' +
      `origin runs the CMS itself and that /api is not being rewritten. ${tail}`
    );
  }
  return `${head} ${tail}`;
}

/**
 * Read an API reply as JSON, explaining anything else that comes back.
 *
 * Throws ApiResponseError, so `catch` blocks can show `err.message` as-is
 * instead of inventing a cause for a syntax error.
 */
export async function readJsonResponse<T = any>(res: Response): Promise<T> {
  const raw = await res.text();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (!raw.trim()) {
    throw new ApiResponseError(
      res.status,
      contentType,
      `The CMS sent an empty reply (HTTP ${res.status}).`,
      '<empty>'
    );
  }

  // The reply is JSON when it says so, or when it plainly starts as one —
  // a provider or proxy may leave the type header behind.
  const looksJson = contentType.includes('json') || /^\s*[[{]/.test(raw);
  if (looksJson) {
    try {
      return JSON.parse(raw) as T;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new ApiResponseError(
        res.status,
        contentType,
        `The CMS answered with JSON that could not be parsed (HTTP ${res.status}): ${detail}. ` +
          `First characters: ${replyPreview(raw)}`,
        replyPreview(raw)
      );
    }
  }

  const message = explainNonJson(res.status, contentType, raw);
  throw new ApiResponseError(res.status, contentType, message, replyPreview(raw));
}

/** The message to show for a failed call, whatever kind of failure it was. */
export function readFailure(err: unknown): string {
  if (err instanceof ApiResponseError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}
