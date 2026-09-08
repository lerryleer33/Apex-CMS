import React, { useState, useEffect } from 'react';
import {
  Code,
  Send,
  Copy,
  Check,
  ExternalLink,
  Terminal,
  Layers,
  Sparkles,
  RefreshCw
} from 'lucide-react';
import { CollectionSchema } from '../types';

interface ApiExplorerProps {
  collections: CollectionSchema[];
}

export const ApiExplorer: React.FC<ApiExplorerProps> = ({ collections }) => {
  const [selectedCol, setSelectedCol] = useState<string>(collections[0]?.slug || 'articles');
  const [statusParam, setStatusParam] = useState<string>('published');
  const [limitParam, setLimitParam] = useState<string>('10');
  const [sortParam, setSortParam] = useState<string>('createdAt:desc');
  const [searchParam, setSearchParam] = useState<string>('');
  const [fieldsParam, setFieldsParam] = useState<string>('');

  const [responseJson, setResponseJson] = useState<string>('Click "Send Request" to fetch live JSON.');
  const [responseStatus, setResponseStatus] = useState<number | null>(null);
  const [responseTime, setResponseTime] = useState<number | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [codeLang, setCodeLang] = useState<'curl' | 'js' | 'nextjs' | 'python'>('curl');
  const [copied, setCopied] = useState<boolean>(false);

  // Build the relative and full URL
  const queryParams = new URLSearchParams();
  if (statusParam) queryParams.set('status', statusParam);
  if (limitParam) queryParams.set('limit', limitParam);
  if (sortParam) queryParams.set('sort', sortParam);
  if (searchParam) queryParams.set('search', searchParam);
  if (fieldsParam) queryParams.set('fields', fieldsParam);

  const queryString = queryParams.toString() ? `?${queryParams.toString()}` : '';
  const apiPath = `/api/content/${selectedCol}${queryString}`;
  const fullUrl = `${window.location.origin}${apiPath}`;

  const sendRequest = async () => {
    setLoading(true);
    const start = performance.now();
    try {
      const res = await fetch(apiPath);
      const data = await res.json();
      const end = performance.now();
      setResponseStatus(res.status);
      setResponseTime(Math.round(end - start));
      setResponseJson(JSON.stringify(data, null, 2));
    } catch (err: any) {
      setResponseStatus(500);
      setResponseJson(JSON.stringify({ error: err.message }, null, 2));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    sendRequest();
  }, [selectedCol, statusParam, limitParam]);

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getCodeSnippet = () => {
    switch (codeLang) {
      case 'curl':
        return `curl -X GET "${fullUrl}" \\
  -H "Accept: application/json"`;
      case 'js':
        return `// Fetch published documents
const response = await fetch("${fullUrl}");
const { data, meta } = await response.json();
console.log(data);`;
      case 'nextjs':
        return `// Next.js App Router (Server Component)
export default async function Page() {
  const res = await fetch("${fullUrl}", {
    next: { revalidate: 60 } // Incremental Static Regeneration (ISR)
  });
  const { data } = await res.json();

  return (
    <div>
      {data.map(item => (
        <article key={item.id}>
          <h1>{item.data.title}</h1>
          <p>{item.seo.metaDescription}</p>
        </article>
      ))}
    </div>
  );
}`;
      case 'python':
        return `import requests

url = "${fullUrl}"
response = requests.get(url)
content = response.json()
print(content["data"])`;
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header */}
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-bold text-slate-900">REST API Explorer & SDK Delivery</h1>
          <span className="text-xs bg-amber-50 text-amber-700 px-2 py-0.5 rounded-full font-semibold border border-amber-200">
            Headless Endpoints
          </span>
        </div>
        <p className="text-xs text-slate-500 mt-1">
          Directly consume your SEO-optimized content in Next.js, Astro, Remix, mobile apps, or static site generators.
        </p>
      </div>

      {/* Interactive Request Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 font-mono text-xs font-bold border border-emerald-200">
            GET
          </span>

          <div className="flex-1 min-w-[280px] bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-800 truncate">
            {apiPath}
          </div>

          <button
            onClick={sendRequest}
            disabled={loading}
            className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
          >
            {loading ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>Send Request</span>
          </button>
        </div>

        {/* Query Parameter Controls */}
        <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="text-[11px] font-semibold text-slate-500 block mb-1">Collection</label>
            <select
              value={selectedCol}
              onChange={(e) => setSelectedCol(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
            >
              {collections.map(c => (
                <option key={c.id} value={c.slug}>{c.name} (/{c.slug})</option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-500 block mb-1">Status Filter</label>
            <select
              value={statusParam}
              onChange={(e) => setStatusParam(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
            >
              <option value="">Any Status</option>
              <option value="published">published (Recommended)</option>
              <option value="draft">draft</option>
              <option value="archived">archived</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-500 block mb-1">Limit</label>
            <input
              type="number"
              value={limitParam}
              onChange={(e) => setLimitParam(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-500 block mb-1">Search Query</label>
            <input
              type="text"
              value={searchParam}
              onChange={(e) => setSearchParam(e.target.value)}
              placeholder="e.g. headless"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-500 block mb-1">Field Projection</label>
            <input
              type="text"
              value={fieldsParam}
              onChange={(e) => setFieldsParam(e.target.value)}
              placeholder="title,slug,seo"
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900"
            />
          </div>
        </div>
      </div>

      {/* Bottom Grid: Live JSON Response & Code Generator */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left: Live JSON Response */}
        <div className="bg-slate-900 rounded-xl border border-slate-800 overflow-hidden shadow-xs flex flex-col">
          <div className="bg-slate-950 px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-300">Live API Response</span>
              {responseStatus && (
                <span className={`px-2 py-0.5 rounded font-mono font-bold ${
                  responseStatus === 200 ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
                }`}>
                  {responseStatus} OK
                </span>
              )}
              {responseTime !== null && (
                <span className="text-slate-500 font-mono text-[11px]">{responseTime}ms</span>
              )}
            </div>
            <button
              onClick={() => handleCopy(responseJson)}
              className="text-slate-400 hover:text-white flex items-center gap-1 text-xs transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy JSON'}</span>
            </button>
          </div>

          <pre className="p-4 text-xs font-mono text-emerald-400 overflow-auto max-h-[420px] leading-relaxed flex-1">
            {responseJson}
          </pre>
        </div>

        {/* Right: Consumer Code Generator */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs flex flex-col">
          <div className="bg-slate-50 px-4 py-2.5 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-1 text-xs">
              {(['curl', 'js', 'nextjs', 'python'] as const).map((lang) => (
                <button
                  key={lang}
                  onClick={() => setCodeLang(lang)}
                  className={`px-2.5 py-1 rounded-md uppercase font-bold text-[10px] tracking-wider transition-colors ${
                    codeLang === lang ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-200/60'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>

            <button
              onClick={() => handleCopy(getCodeSnippet())}
              className="text-slate-500 hover:text-slate-900 flex items-center gap-1 text-xs transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>Copy Code</span>
            </button>
          </div>

          <pre className="p-4 bg-slate-950 text-indigo-300 font-mono text-xs overflow-auto max-h-[420px] leading-relaxed flex-1">
            {getCodeSnippet()}
          </pre>
        </div>
      </div>

      {/* Batch Operations REST Endpoints Reference */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-indigo-600" />
            <h3 className="text-sm font-bold text-slate-900">Batch Operations REST Endpoints</h3>
          </div>
          <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
            Bulk API v1.2
          </span>
        </div>
        <p className="text-xs text-slate-500">
          Execute multi-item status updates or atomic deletions programmatically across any collection. All batch actions trigger corresponding webhook dispatches.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
          {/* Batch Status */}
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-indigo-100 text-indigo-800 font-bold uppercase">POST</span>
                <span>/api/content-batch/status</span>
              </span>
              <span className="text-[10px] text-slate-400 font-mono">Roles: Admin, Editor</span>
            </div>
            <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-mono overflow-x-auto">
{`// Request Body:
{
  "ids": ["item_1", "item_2", "item_3"],
  "status": "published" // "draft" | "published" | "archived"
}`}
            </pre>
          </div>

          {/* Batch Delete */}
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-rose-100 text-rose-800 font-bold uppercase">POST</span>
                <span>/api/content-batch/delete</span>
              </span>
              <span className="text-[10px] text-slate-400 font-mono">Roles: Admin, Editor</span>
            </div>
            <pre className="p-2.5 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-mono overflow-x-auto">
{`// Request Body:
{
  "ids": ["item_1", "item_2", "item_3"]
}`}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
