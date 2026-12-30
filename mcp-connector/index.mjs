#!/usr/bin/env node
// Apex CMS MCP connector: stdio <-> Streamable HTTP bridge.
// Any MCP agent that speaks stdio can use an Apex CMS instance:
//   APEX_BASE_URL=https://apexcms.id APEX_API_KEY=cms_... npx @apex-cms/mcp
import readline from 'node:readline';

const base = (process.env.APEX_BASE_URL || process.argv[2] || '').replace(/\/$/, '');
const key = process.env.APEX_API_KEY || process.argv[3] || '';
if (!base || !key) {
  console.error('Usage: APEX_BASE_URL=https://your-cms APEX_API_KEY=cms_... apex-cms-mcp');
  process.exit(1);
}

let sessionId = null;

async function forward(message) {
  const res = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-api-key': key,
      'user-agent': 'apex-cms-mcp-connector/1.0',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {}),
    },
    body: JSON.stringify(message),
  });
  sessionId = res.headers.get('mcp-session-id') || sessionId;
  const text = await res.text();
  if (!text) return null;
  // Streamable HTTP may answer JSON or SSE; normalize to JSON-RPC lines.
  if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
    return text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
  }
  return [text];
}

const rl = readline.createInterface({ input: process.stdin });
for await (const line of rl) {
  if (!line.trim()) continue;
  let message;
  try { message = JSON.parse(line); } catch { continue; }
  try {
    const replies = await forward(message);
    for (const reply of replies || []) process.stdout.write(reply + '\n');
  } catch (err) {
    if (message.id !== undefined) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0', id: message.id,
        error: { code: -32603, message: `Apex CMS connector: ${err.message}` },
      }) + '\n');
    }
  }
}
