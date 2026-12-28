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
import { Markdown } from './Markdown';

interface WebsiteSimulatorProps {
    items: ContentItem[];
}

export const WebsiteSimulator: React.FC<WebsiteSimulatorProps> = ({ items }) => {
    const publishedArticles = items.filter(i => i.collectionSlug === 'articles' && i.status === 'published');
    const [selectedArticle, setSelectedArticle] = useState<ContentItem | null>(null);
    const [showHtmlHead, setShowHtmlHead] = useState(false);

    return (
        <div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-6">
            {/* Banner explaining the Headless decoupled architecture */}
            <div className="bg-ink text-paper p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 ">
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-accent/10 border border-accent flex items-center justify-center text-accent">
                        <Globe className="w-5 h-5" />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <span className="text-sm font-bold">Frontend Website Consumer Simulator</span>
                            <span className="text-[10px] uppercase tracking-wider font-bold bg-ink text-paper px-2 py-0.5 rounded border border-ink">
                                Live Next.js SSG / Astro Output
                            </span>
                        </div>
                        <p className="text-xs text-ink-faint mt-0.5">
                            This preview renders only data received from <code className="text-accent">GET /api/content/articles?status=published</code>.
                        </p>
                    </div>
                </div>

                <button
                    onClick={() => setShowHtmlHead(!showHtmlHead)}
                    className="flex items-center gap-1.5 text-xs bg-ink hover:bg-accent text-paper px-3 py-1.5 border border-rule transition-colors"
                >
                    <Code className="w-3.5 h-3.5 text-ink" />
                    <span>{showHtmlHead ? 'Hide HTML <head> Tags' : 'Inspect Injected SEO <head>'}</span>
                </button>
            </div>

            {/* HTML <head> SEO Inspector */}
            {showHtmlHead && selectedArticle && (
                <div className="bg-ink p-4 border border-rule text-xs font-mono text-paper space-y-1">
                    <div className="text-ink-faint mb-2 font-bold flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-ink" />
                        <span>Injected SEO & Social Meta tags for "{fieldText(selectedArticle.data?.title)}":</span>
                    </div>
                    <div>{`<title>${selectedArticle.seo?.metaTitle || fieldText(selectedArticle.data?.title)}</title>`}</div>
                    <div>{`<meta name="description" content="${selectedArticle.seo?.metaDescription || fieldText(selectedArticle.data?.excerpt)}" />`}</div>
                    <div>{`<link rel="canonical" href="${selectedArticle.seo?.canonicalUrl || `https://mysite.com/articles/${selectedArticle.slug}`}" />`}</div>
                    <div>{`<meta name="robots" content="${selectedArticle.seo?.robots || 'index, follow'}" />`}</div>
                    <div>{`<meta property="og:title" content="${selectedArticle.seo?.metaTitle}" />`}</div>
                    <div>{`<meta property="og:image" content="${selectedArticle.seo?.ogImage || fieldUrl(selectedArticle.data?.coverImage) || ''}" />`}</div>
                    {selectedArticle.seo?.schemaJsonLd && (
                        <div className="text-accent">{`<script type="application/ld+json">\n${selectedArticle.seo.schemaJsonLd}\n</script>`}</div>
                    )}
                </div>
            )}

            {/* Simulated Website Canvas */}
            <div className="bg-paper border border-rule overflow-hidden ">
                {/* Mock Browser Header */}
                <div className="bg-wash px-4 py-3 border-b border-rule flex items-center gap-2">
                    <div className="flex gap-1.5">
                        <div className="w-3 h-3 bg-accent" />
                        <div className="w-3 h-3 bg-accent" />
                        <div className="w-3 h-3 bg-ink" />
                    </div>
                    <div className="flex-1 max-w-md mx-auto bg-paper px-3 py-1 text-xs text-ink-soft font-mono text-center border border-rule flex items-center justify-center gap-1.5 truncate">
                        <Globe className="w-3 h-3 text-ink-faint" />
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
                                className="flex items-center gap-1 text-xs font-semibold text-accent hover:text-ink"
                            >
                                <ArrowLeft className="w-4 h-4" />
                                <span>Back to Blog Articles</span>
                            </button>

                            <header className="space-y-4">
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-semibold text-accent bg-paper px-2.5 py-0.5 ">
                                        {fieldText(selectedArticle.data?.category) || 'Article'}
                                    </span>
                                    <span className="text-xs text-ink-faint">•</span>
                                    <span className="text-xs text-ink-soft">
                                        {new Date(selectedArticle.publishedAt || selectedArticle.createdAt).toLocaleDateString()}
                                    </span>
                                    {selectedArticle.data?.readTime && (
                                        <>
                                            <span className="text-xs text-ink-faint">•</span>
                                            <span className="text-xs text-ink-soft">{fieldText(selectedArticle.data?.readTime)} min read</span>
                                        </>
                                    )}
                                </div>

                                <h1 className="text-2xl sm:text-4xl font-extrabold text-ink tracking-tight leading-tight">
                                    {fieldText(selectedArticle.data?.title)}
                                </h1>

                                {selectedArticle.data?.excerpt && (
                                    <p className="text-base text-ink-soft leading-relaxed font-normal">
                                        {fieldText(selectedArticle.data?.excerpt)}
                                    </p>
                                )}

                                <div className="flex items-center gap-3 pt-2 border-t border-rule">
                                    <div className="w-9 h-9 bg-wash flex items-center justify-center text-ink font-bold text-xs">
                                        {fieldText(selectedArticle.data?.author).slice(0, 1) || 'L'}
                                    </div>
                                    <div>
                                        <div className="text-xs font-bold text-ink">{fieldText(selectedArticle.data?.author) || 'Editorial Team'}</div>
                                        <div className="text-[11px] text-ink-faint">Published Author</div>
                                    </div>
                                </div>
                            </header>

                            {fieldUrl(selectedArticle.data?.coverImage) && (
                                <div className=" overflow-hidden aspect-video bg-wash">
                                    <img
                                        src={fieldUrl(selectedArticle.data?.coverImage)}
                                        alt={fieldText(selectedArticle.data?.title)}
                                        className="w-full h-full object-cover"
                                    />
                                </div>
                            )}

                            {/* Body */}
                            <Markdown
                                text={fieldText(selectedArticle.data?.content) || fieldText(selectedArticle.data?.excerpt)}
                                className="text-ink text-sm sm:text-base"
                            />
                        </div>
                    ) : (
                        // Articles Grid
                        <div className="space-y-8">
                            <div className="text-center max-w-xl mx-auto space-y-2">
                                <span className="text-xs font-bold uppercase tracking-wider text-accent">
                                    The Official Publication
                                </span>
                                <h2 className="text-3xl font-extrabold text-ink tracking-tight">
                                    Insights, Architecture & Guides
                                </h2>
                                <p className="text-sm text-ink-soft">
                                    Delivered in real-time via the Headless REST API with full Core Web Vitals optimization.
                                </p>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {publishedArticles.map((art) => (
                                    <article
                                        key={art.id}
                                        onClick={() => setSelectedArticle(art)}
                                        className="bg-paper border border-rule overflow-hidden transition-all cursor-pointer group flex flex-col"
                                    >
                                        {fieldUrl(art.data?.coverImage) && (
                                            <div className="h-44 bg-wash overflow-hidden">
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
                                                    <span className="text-[11px] font-semibold text-accent bg-paper px-2 py-0.5 rounded">
                                                        {fieldText(art.data?.category) || 'General'}
                                                    </span>
                                                    <span className="text-[11px] text-ink-faint">
                                                        {new Date(art.publishedAt || art.createdAt).toLocaleDateString()}
                                                    </span>
                                                </div>
                                                <h3 className="text-base font-bold text-ink group-hover:text-accent transition-colors leading-snug line-clamp-2">
                                                    {fieldText(art.data?.title)}
                                                </h3>
                                                <p className="text-xs text-ink-soft mt-1 line-clamp-2 leading-relaxed">
                                                    {fieldText(art.data?.excerpt)}
                                                </p>
                                            </div>

                                            <div className="flex items-center justify-between text-xs text-ink-soft pt-3 border-t border-rule">
                                                <span>By {fieldText(art.data?.author) || 'Editorial'}</span>
                                                <span className="text-accent font-semibold group-hover:translate-x-1 transition-transform">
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
