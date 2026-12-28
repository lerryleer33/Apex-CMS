import React, { useState } from 'react';
import {
    Sparkles,
    Globe,
    FileCode,
    ShieldCheck,
    CheckCircle2,
    AlertTriangle,
    ExternalLink,
    Copy,
    Check,
    Search,
    Eye,
    RefreshCw
} from 'lucide-react';
import { ContentItem } from '../types';
import { fieldText } from '../utils/fieldValue';
import { runSeoAudit } from '../utils/seoAuditor';
import { SeoScoreBadge } from './SeoScoreBadge';
import { useAuth } from '../context/AuthContext';

interface SeoHubProps {
    items: ContentItem[];
    onSelectItem: (item: ContentItem) => void;
}

export const SeoHub: React.FC<SeoHubProps> = ({ items, onSelectItem }) => {
    const { currentUser } = useAuth();
    const [activeSubTab, setActiveSubTab] = useState<'overview' | 'sitemap' | 'robots' | 'simulator'>('overview');
    const [copied, setCopied] = useState(false);
    const [searchSimQuery, setSearchSimQuery] = useState('');

    // Overall calculations
    const auditedItems = items.map(item => ({
        item,
        audit: runSeoAudit(item)
    }));

    const publishedItems = auditedItems.filter(i => i.item.status === 'published');
    const avgScore = auditedItems.length
        ? Math.round(auditedItems.reduce((acc, i) => acc + i.audit.score, 0) / auditedItems.length)
        : 0;

    const topScoring = [...auditedItems].sort((a, b) => b.audit.score - a.audit.score);
    const needsImprovement = auditedItems.filter(i => i.audit.score < 75);

    // A tenant's sitemap names its workspace; crawlers have no token to
    // scope by. The operator workspace keeps the bare URL.
    const wsParam = currentUser?.workspaceId && currentUser.workspaceId !== 'default'
        ? `?workspace=${currentUser.workspaceId}` : '';
    const sitemapUrl = `${window.location.origin}/api/seo/sitemap.xml${wsParam}`;
    const robotsUrl = `${window.location.origin}/api/seo/robots.txt${wsParam}`;

    const handleCopy = (text: string) => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-8">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2">
                        <h1 className="text-xl font-bold text-ink">SEO Command Center</h1>
                        <span className="text-xs bg-ink text-paper px-2 py-0.5 font-semibold border border-ink">
                            Technical SEO Engine
                        </span>
                    </div>
                    <p className="text-xs text-ink-soft mt-1">
                        Automated Google search readiness, dynamic XML sitemaps, robots.txt, and Schema.org rich markup.
                    </p>
                </div>

                {/* Global Average Score Card */}
                <div className="flex items-center gap-3 bg-paper p-3 border border-rule ">
                    <div className="text-right">
                        <div className="text-[10px] uppercase font-bold tracking-wider text-ink-faint">Site-wide Health</div>
                        <div className="text-xs font-semibold text-ink">{auditedItems.length} Total Documents</div>
                    </div>
                    <SeoScoreBadge score={avgScore} size="lg" />
                </div>
            </div>

            {/* Tabs */}
            <div className="flex border-b border-rule gap-6 text-sm">
                <button
                    onClick={() => setActiveSubTab('overview')}
                    className={`flex items-center gap-2 pb-3 font-semibold transition-all ${activeSubTab === 'overview' ? 'text-accent border-b-2 border-ink' : 'text-ink-soft hover:text-ink'
                        }`}
                >
                    <Sparkles className="w-4 h-4" />
                    <span>Audit & Recommendations</span>
                </button>

                <button
                    onClick={() => setActiveSubTab('sitemap')}
                    className={`flex items-center gap-2 pb-3 font-semibold transition-all ${activeSubTab === 'sitemap' ? 'text-accent border-b-2 border-ink' : 'text-ink-soft hover:text-ink'
                        }`}
                >
                    <Globe className="w-4 h-4" />
                    <span>Live XML Sitemap</span>
                </button>

                <button
                    onClick={() => setActiveSubTab('robots')}
                    className={`flex items-center gap-2 pb-3 font-semibold transition-all ${activeSubTab === 'robots' ? 'text-accent border-b-2 border-ink' : 'text-ink-soft hover:text-ink'
                        }`}
                >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Robots.txt</span>
                </button>

                <button
                    onClick={() => setActiveSubTab('simulator')}
                    className={`flex items-center gap-2 pb-3 font-semibold transition-all ${activeSubTab === 'simulator' ? 'text-accent border-b-2 border-ink' : 'text-ink-soft hover:text-ink'
                        }`}
                >
                    <Search className="w-4 h-4" />
                    <span>SERP Search Simulator</span>
                </button>
            </div>

            {/* SUBTAB 1: AUDIT & RECOMMENDATIONS */}
            {activeSubTab === 'overview' && (
                <div className="space-y-6">
                    {/* 3 Metric Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                        <div className="bg-paper p-5 border border-rule ">
                            <div className="text-xs text-ink-soft font-medium">Published & Search-Ready</div>
                            <div className="text-2xl font-bold text-ink mt-1">
                                {publishedItems.length} <span className="text-xs font-normal text-ink-faint">/ {items.length} pages</span>
                            </div>
                            <div className="text-[11px] text-ink font-medium mt-2 flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Indexed in XML Sitemap</span>
                            </div>
                        </div>

                        <div className="bg-paper p-5 border border-rule ">
                            <div className="text-xs text-ink-soft font-medium">High Performing SEO (80%+)</div>
                            <div className="text-2xl font-bold text-ink mt-1">
                                {auditedItems.filter(i => i.audit.score >= 80).length}
                            </div>
                            <div className="text-[11px] text-accent font-medium mt-2">
                                Optimal titles, keywords & schema
                            </div>
                        </div>

                        <div className="bg-paper p-5 border border-rule ">
                            <div className="text-xs text-ink-soft font-medium">Needs Attention (&lt;75%)</div>
                            <div className="text-2xl font-bold text-accent mt-1">
                                {needsImprovement.length}
                            </div>
                            <div className="text-[11px] text-ink-faint font-medium mt-2">
                                Missing descriptions or short titles
                            </div>
                        </div>
                    </div>

                    {/* Detailed Document SEO Table */}
                    <div className="bg-paper border border-rule overflow-hidden">
                        <div className="p-4 bg-paper border-b border-rule flex items-center justify-between">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-ink">
                                All Content SEO Audits
                            </h3>
                            <span className="text-xs text-ink-soft">Click any document to optimize</span>
                        </div>

                        <div className="divide-y divide-rule">
                            {topScoring.map(({ item, audit }) => (
                                <div
                                    key={item.id}
                                    onClick={() => onSelectItem(item)}
                                    className="p-4 hover:bg-wash transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                                >
                                    <div className="space-y-1">
                                        <div className="flex items-center gap-2">
                                            <span className="font-semibold text-xs text-ink">
                                                {fieldText(item.data?.title || item.data?.name) || item.slug}
                                            </span>
                                            <span className="text-[10px] text-ink-faint font-mono">
                                                /{item.collectionSlug}/{item.slug}
                                            </span>
                                        </div>
                                        <div className="text-xs text-ink-soft line-clamp-1">
                                            {item.seo?.metaDescription || 'No description provided.'}
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-4 shrink-0">
                                        <div className="text-right text-xs">
                                            {item.seo?.focusKeyword ? (
                                                <span className="font-mono text-[11px] bg-wash text-ink px-2 py-0.5 rounded">
                                                    {item.seo.focusKeyword}
                                                </span>
                                            ) : (
                                                <span className="text-accent text-[11px]">No keyword</span>
                                            )}
                                        </div>
                                        <SeoScoreBadge score={audit.score} size="md" />
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* SUBTAB 2: SITEMAP */}
            {activeSubTab === 'sitemap' && (
                <div className="space-y-6">
                    <div className="bg-paper p-6 border border-rule space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-4">
                            <div>
                                <h3 className="text-sm font-bold text-ink">Dynamic Google XML Sitemap</h3>
                                <p className="text-xs text-ink-soft mt-0.5">
                                    Automatically generated from all published content items in real-time.
                                </p>
                            </div>

                            <div className="flex items-center gap-2">
                                <a
                                    href={sitemapUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center gap-1.5 text-xs text-accent hover:text-ink bg-paper px-3 py-1.5 font-medium transition-colors"
                                >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    <span>Open Raw XML</span>
                                </a>

                                <button
                                    onClick={() => handleCopy(sitemapUrl)}
                                    className="flex items-center gap-1.5 text-xs bg-ink hover:bg-accent text-paper px-3 py-1.5 font-medium transition-colors cursor-pointer"
                                >
                                    {copied ? <Check className="w-3.5 h-3.5 text-ink" /> : <Copy className="w-3.5 h-3.5" />}
                                    <span>{copied ? 'Copied URL' : 'Copy Sitemap URL'}</span>
                                </button>
                            </div>
                        </div>

                        <div className="bg-ink text-paper p-4 text-xs font-mono overflow-x-auto leading-relaxed">
                            <pre className="text-paper">{`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
 <url>
 <loc>${window.location.origin}/</loc>
 <lastmod>${new Date().toISOString().split('T')[0]}</lastmod>
 <changefreq>daily</changefreq>
 <priority>1.0</priority>
 </url>
${publishedItems.map(({ item }) => ` <url>
 <loc>${item.seo?.canonicalUrl || `${window.location.origin}/${item.collectionSlug}/${item.slug}`}</loc>
 <lastmod>${item.updatedAt.split('T')[0]}</lastmod>
 <changefreq>weekly</changefreq>
 <priority>${item.data?.featured ? '0.9' : '0.7'}</priority>
 </url>`).join('\n')}
</urlset>`}</pre>
                        </div>
                    </div>
                </div>
            )}

            {/* SUBTAB 3: ROBOTS.TXT */}
            {activeSubTab === 'robots' && (
                <div className="bg-paper p-6 border border-rule space-y-4">
                    <div className="flex items-center justify-between">
                        <div>
                            <h3 className="text-sm font-bold text-ink">Robots.txt Directive</h3>
                            <p className="text-xs text-ink-soft mt-0.5">
                                Configured to invite Googlebot, Bingbot, and protect administrative endpoints.
                            </p>
                        </div>
                        <a
                            href={robotsUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1.5 text-xs text-accent bg-paper px-3 py-1.5 font-medium"
                        >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Open /api/seo/robots.txt</span>
                        </a>
                    </div>

                    <div className="bg-ink text-paper p-4 font-mono text-xs">
                        <pre>{`User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/

Sitemap: ${sitemapUrl}`}</pre>
                    </div>
                </div>
            )}

            {/* SUBTAB 4: SERP SIMULATOR */}
            {activeSubTab === 'simulator' && (
                <div className="bg-paper p-6 border border-rule space-y-6">
                    <div>
                        <h3 className="text-sm font-bold text-ink">Search Engine SERP Simulator</h3>
                        <p className="text-xs text-ink-soft mt-0.5">
                            Type any query to test how your published CMS documents match search results and render in Google.
                        </p>
                    </div>

                    <div className="relative max-w-md">
                        <Search className="w-4 h-4 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            type="text"
                            value={searchSimQuery}
                            onChange={(e) => setSearchSimQuery(e.target.value)}
                            placeholder="Search keyword (e.g. headless, core web vitals)..."
                            className="w-full text-xs bg-paper border border-rule pl-9 pr-3 py-2 text-ink focus:outline-hidden focus:border-accent"
                        />
                    </div>

                    <div className="serp-light space-y-5 max-w-2xl p-4 border border-rule">
                        {publishedItems
                            .filter(({ item }) => {
                                if (!searchSimQuery) return true;
                                const q = searchSimQuery.toLowerCase();
                                const title = (item.seo?.metaTitle || fieldText(item.data?.title)).toLowerCase();
                                const kw = (item.seo?.focusKeyword || '').toLowerCase();
                                const desc = (item.seo?.metaDescription || '').toLowerCase();
                                return title.includes(q) || kw.includes(q) || desc.includes(q);
                            })
                            .map(({ item }) => (
                                <div key={item.id} className="font-sans border-b border-rule pb-4 last:border-0">
                                    <div className="flex items-center gap-1.5 text-xs text-ink-soft mb-0.5">
                                        <span className="font-semibold text-ink">mysite.com</span>
                                        <span>›</span>
                                        <span>{item.collectionSlug}</span>
                                        <span>›</span>
                                        <span className="text-ink-soft">{item.slug}</span>
                                    </div>
                                    <h4
                                        onClick={() => onSelectItem(item)}
                                        className="text-base text-[#1a0dab] hover:underline cursor-pointer font-medium leading-snug mb-1"
                                    >
                                        {item.seo?.metaTitle || fieldText(item.data?.title)}
                                    </h4>
                                    <p className="text-xs text-[#4d5156] leading-relaxed">
                                        {item.seo?.metaDescription || fieldText(item.data?.excerpt) || 'Summary will appear here.'}
                                    </p>
                                </div>
                            ))}
                    </div>
                </div>
            )}
        </div>
    );
};
