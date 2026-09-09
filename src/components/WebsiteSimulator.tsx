import React, { useState } from 'react';
import {
  Globe,
  ArrowLeft,
  Calendar,
  User,
  Clock,
  ExternalLink,
  Code,
  Tag,
  CheckCircle2
} from 'lucide-react';
import { ContentItem } from '../types';
import { fieldText, fieldUrl } from '../utils/fieldValue';

interface WebsiteSimulatorProps {
  items: ContentItem[];
}

export const WebsiteSimulator: React.FC<WebsiteSimulatorProps> = ({ items }) => {
  const publishedArticles = items.filter(i => i.collectionSlug === 'articles' && i.status === 'published');
  const [selectedArticle, setSelectedArticle] = useState<ContentItem | null>(null);
  const [showHtmlHead, setShowHtmlHead] = useState(false);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Banner explaining the Headless decoupled architecture */}
      <div className="bg-slate-900 text-white p-4 sm:p-5 rounded-2xl flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            <Globe className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold">Frontend Website Consumer Simulator</span>
              <span className="text-[10px] uppercase tracking-wider font-bold bg-emerald-500/20 text-emerald-400 px-2 py-0.5 rounded border border-emerald-500/30">
                Live Next.js SSG / Astro Output
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              This preview renders only data received from <code className="text-indigo-300">GET /api/content/articles?status=published</code>.
            </p>
          </div>
        </div>

        <button
          onClick={() => setShowHtmlHead(!showHtmlHead)}
          className="flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg border border-slate-700 transition-colors"
        >
          <Code className="w-3.5 h-3.5 text-emerald-400" />
          <span>{showHtmlHead ? 'Hide HTML <head> Tags' : 'Inspect Injected SEO <head>'}</span>
        </button>
      </div>

      {/* HTML <head> SEO Inspector */}
      {showHtmlHead && selectedArticle && (
        <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 text-xs font-mono text-emerald-400 space-y-1">
          <div className="text-slate-400 mb-2 font-bold flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>Injected SEO & Social Meta tags for "{fieldText(selectedArticle.data?.title)}":</span>
          </div>
          <div>{`<title>${selectedArticle.seo?.metaTitle || fieldText(selectedArticle.data?.title)}</title>`}</div>
          <div>{`<meta name="description" content="${selectedArticle.seo?.metaDescription || fieldText(selectedArticle.data?.excerpt)}" />`}</div>
          <div>{`<link rel="canonical" href="${selectedArticle.seo?.canonicalUrl || `https://mysite.com/articles/${selectedArticle.slug}`}" />`}</div>
          <div>{`<meta name="robots" content="${selectedArticle.seo?.robots || 'index, follow'}" />`}</div>
          <div>{`<meta property="og:title" content="${selectedArticle.seo?.metaTitle}" />`}</div>
          <div>{`<meta property="og:image" content="${selectedArticle.seo?.ogImage || fieldUrl(selectedArticle.data?.coverImage) || ''}" />`}</div>
          {selectedArticle.seo?.schemaJsonLd && (
            <div className="text-indigo-400">{`<script type="application/ld+json">\n${selectedArticle.seo.schemaJsonLd}\n</script>`}</div>
          )}
        </div>
      )}

      {/* Simulated Website Canvas */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        {/* Mock Browser Header */}
        <div className="bg-slate-100 px-4 py-3 border-b border-slate-200 flex items-center gap-2">
          <div className="flex gap-1.5">
            <div className="w-3 h-3 rounded-full bg-rose-400" />
            <div className="w-3 h-3 rounded-full bg-amber-400" />
            <div className="w-3 h-3 rounded-full bg-emerald-400" />
          </div>
          <div className="flex-1 max-w-md mx-auto bg-white rounded-md px-3 py-1 text-xs text-slate-600 font-mono text-center border border-slate-200 flex items-center justify-center gap-1.5 truncate">
            <Globe className="w-3 h-3 text-slate-400" />
            <span>https://mysite.com{selectedArticle ? `/blog/${selectedArticle.slug}` : '/blog'}</span>
          </div>
        </div>

        {/* Website Content */}
        <div className="p-6 sm:p-10 max-w-4xl mx-auto">
          {selectedArticle ? (
            // Article Detail View
            <div className="space-y-8">
              <button
                onClick={() => setSelectedArticle(null)}
                className="flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back to Blog Articles</span>
              </button>

              <header className="space-y-4">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-indigo-600 bg-indigo-50 px-2.5 py-0.5 rounded-full">
                    {fieldText(selectedArticle.data?.category) || 'Article'}
                  </span>
                  <span className="text-xs text-slate-400">•</span>
                  <span className="text-xs text-slate-500">
                    {new Date(selectedArticle.publishedAt || selectedArticle.createdAt).toLocaleDateString()}
                  </span>
                  {selectedArticle.data?.readTime && (
                    <>
                      <span className="text-xs text-slate-400">•</span>
                      <span className="text-xs text-slate-500">{fieldText(selectedArticle.data?.readTime)} min read</span>
                    </>
                  )}
                </div>

                <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-900 tracking-tight leading-tight">
                  {fieldText(selectedArticle.data?.title)}
                </h1>

                {selectedArticle.data?.excerpt && (
                  <p className="text-base text-slate-600 leading-relaxed font-normal">
                    {fieldText(selectedArticle.data?.excerpt)}
                  </p>
                )}

                <div className="flex items-center gap-3 pt-2 border-t border-slate-100">
                  <div className="w-9 h-9 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-700 font-bold text-xs">
                    {fieldText(selectedArticle.data?.author).slice(0, 1) || 'L'}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">{fieldText(selectedArticle.data?.author) || 'Editorial Team'}</div>
                    <div className="text-[11px] text-slate-400">Published Author</div>
                  </div>
                </div>
              </header>

              {fieldUrl(selectedArticle.data?.coverImage) && (
                <div className="rounded-2xl overflow-hidden aspect-video bg-slate-100">
                  <img
                    src={fieldUrl(selectedArticle.data?.coverImage)}
                    alt={fieldText(selectedArticle.data?.title)}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              {/* Body */}
              <div className="prose prose-slate max-w-none text-slate-800 text-sm sm:text-base leading-relaxed whitespace-pre-wrap">
                {fieldText(selectedArticle.data?.content) || fieldText(selectedArticle.data?.excerpt)}
              </div>
            </div>
          ) : (
            // Articles Grid
            <div className="space-y-8">
              <div className="text-center max-w-xl mx-auto space-y-2">
                <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">
                  The Official Publication
                </span>
                <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">
                  Insights, Architecture & Guides
                </h2>
                <p className="text-sm text-slate-500">
                  Delivered in real-time via the Headless REST API with full Core Web Vitals optimization.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {publishedArticles.map((art) => (
                  <article
                    key={art.id}
                    onClick={() => setSelectedArticle(art)}
                    className="bg-white border border-slate-200 rounded-xl overflow-hidden hover:shadow-md transition-all cursor-pointer group flex flex-col"
                  >
                    {fieldUrl(art.data?.coverImage) && (
                      <div className="h-44 bg-slate-100 overflow-hidden">
                        <img
                          src={fieldUrl(art.data?.coverImage)}
                          alt={fieldText(art.data?.title)}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      </div>
                    )}
                    <div className="p-5 flex-1 flex flex-col justify-between space-y-3">
                      <div>
                        <div className="flex items-center gap-2 mb-2">
                          <span className="text-[11px] font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded">
                            {fieldText(art.data?.category) || 'General'}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            {new Date(art.publishedAt || art.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900 group-hover:text-indigo-600 transition-colors leading-snug line-clamp-2">
                          {fieldText(art.data?.title)}
                        </h3>
                        <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                          {fieldText(art.data?.excerpt)}
                        </p>
                      </div>

                      <div className="flex items-center justify-between text-xs text-slate-500 pt-3 border-t border-slate-100">
                        <span>By {fieldText(art.data?.author) || 'Editorial'}</span>
                        <span className="text-indigo-600 font-semibold group-hover:translate-x-1 transition-transform">
                          Read article →
                        </span>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
