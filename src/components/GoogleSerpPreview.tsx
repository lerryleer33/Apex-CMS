import React, { useState } from 'react';
import { Smartphone, Monitor, Globe, Share2, X, ExternalLink } from 'lucide-react';
import { SeoMetadata } from '../types';

interface GoogleSerpPreviewProps {
    seo: SeoMetadata;
    slug: string;
    fallbackTitle?: string;
    fallbackDesc?: string;
    collectionSlug?: string;
}

export const GoogleSerpPreview: React.FC<GoogleSerpPreviewProps> = ({
    seo,
    slug,
    fallbackTitle = 'Article Title',
    fallbackDesc = 'Add a descriptive meta summary to show up here...',
    collectionSlug = 'blog'
}) => {
    const [viewMode, setViewMode] = useState<'desktop' | 'mobile' | 'social'>('desktop');

    const displayTitle = (seo.metaTitle || fallbackTitle).trim();
    const displayDesc = (seo.metaDescription || fallbackDesc).trim();
    const displaySlug = slug || 'sample-post-url';
    const siteUrl = 'https://mysite.com';
    const fullUrl = `${siteUrl}/${collectionSlug}/${displaySlug}`;
    const displayImage = seo.ogImage || 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=800&auto=format&fit=crop&q=80';

    return (
        <div className="bg-paper border border-rule overflow-hidden ">
            <div className="flex items-center justify-between px-4 py-2.5 bg-paper border-b border-rule">
                <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                    <Globe className="w-4 h-4 text-accent" />
                    <span>Search & Social Engine Preview</span>
                </div>
                <div className="flex items-center gap-1 bg-paper p-0.5 border border-rule text-xs text-ink-soft">
                    <button
                        type="button"
                        onClick={() => setViewMode('desktop')}
                        className={`flex items-center gap-1 px-2.5 py-1 transition-colors ${viewMode === 'desktop' ? 'bg-paper text-ink font-medium' : 'hover:bg-wash'
                            }`}
                    >
                        <Monitor className="w-3.5 h-3.5" />
                        <span>Google Desktop</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setViewMode('mobile')}
                        className={`flex items-center gap-1 px-2.5 py-1 transition-colors ${viewMode === 'mobile' ? 'bg-paper text-ink font-medium' : 'hover:bg-wash'
                            }`}
                    >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Google Mobile</span>
                    </button>
                    <button
                        type="button"
                        onClick={() => setViewMode('social')}
                        className={`flex items-center gap-1 px-2.5 py-1 transition-colors ${viewMode === 'social' ? 'bg-paper text-ink font-medium' : 'hover:bg-wash'
                            }`}
                    >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>OpenGraph Card</span>
                    </button>
                </div>
            </div>

            <div className="p-4 sm:p-5">
                {viewMode === 'desktop' && (
                    <div className="serp-light font-sans max-w-2xl p-4 border border-rule">
                        {/* Desktop URL breadcrumb */}
                        <div className="flex items-center gap-1.5 text-xs text-ink mb-1">
                            <div className="w-4 h-4 bg-wash flex items-center justify-center border border-rule">
                                <Globe className="w-2.5 h-2.5 text-accent" />
                            </div>
                            <span className="font-normal text-ink">My Website</span>
                            <span className="text-ink-faint">›</span>
                            <span className="text-ink-soft truncate">{collectionSlug}</span>
                            <span className="text-ink-faint">›</span>
                            <span className="text-ink-soft truncate">{displaySlug}</span>
                        </div>

                        {/* Desktop Headline */}
                        <h4 className="text-lg text-[#1a0dab] hover:underline cursor-pointer font-normal leading-snug line-clamp-1 mb-1">
                            {displayTitle || 'Add an SEO Title to preview Google appearance'}
                        </h4>

                        {/* Desktop Description */}
                        <p className="text-sm text-[#4d5156] leading-relaxed line-clamp-2">
                            {displayDesc || 'Meta description preview will appear here. Aim for 120-160 characters for best Google results.'}
                        </p>

                        {/* Rich schema badge */}
                        {seo.schemaType && (
                            <div className="mt-2.5 inline-flex items-center gap-1 text-[11px] text-paper bg-ink px-2 py-0.5 rounded border border-ink">
                                <span>✓ Rich Result: Schema.org {seo.schemaType}</span>
                            </div>
                        )}
                    </div>
                )}

                {viewMode === 'mobile' && (
                    <div className="serp-light max-w-md mx-auto p-4 border border-rule font-sans">
                        <div className="flex items-center gap-2 mb-2">
                            <div className="w-6 h-6 bg-wash flex items-center justify-center text-ink font-bold text-xs">
                                M
                            </div>
                            <div className="flex flex-col text-xs leading-tight">
                                <span className="font-medium text-ink">mysite.com</span>
                                <span className="text-ink-soft text-[11px] truncate">{fullUrl}</span>
                            </div>
                        </div>

                        <h4 className="text-base text-[#1a0dab] font-medium leading-snug mb-1 line-clamp-2">
                            {displayTitle}
                        </h4>

                        <p className="text-xs text-[#4d5156] leading-relaxed line-clamp-3">
                            {displayDesc}
                        </p>
                    </div>
                )}

                {viewMode === 'social' && (
                    <div className="max-w-md mx-auto border border-rule overflow-hidden bg-paper">
                        <div className="relative h-44 bg-wash overflow-hidden">
                            <img
                                src={displayImage}
                                alt="Social preview"
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                    (e.target as HTMLElement).style.display = 'none';
                                }}
                            />
                            <div className="absolute top-2 left-2 bg-ink/75 text-paper text-[10px] px-2 py-0.5 rounded backdrop-blur-xs flex items-center gap-1">
                                <X className="w-3 h-3" />
                                <span>summary_large_image</span>
                            </div>
                        </div>
                        <div className="p-3.5 bg-paper border-t border-rule">
                            <div className="text-[11px] uppercase tracking-wider text-ink-faint font-medium mb-1">
                                mysite.com
                            </div>
                            <h5 className="text-sm font-semibold text-ink leading-snug line-clamp-1 mb-1">
                                {displayTitle}
                            </h5>
                            <p className="text-xs text-ink-soft line-clamp-2 leading-relaxed">
                                {displayDesc}
                            </p>
                        </div>
                    </div>
                )}
            </div>

            <div className="px-4 py-2 bg-paper border-t border-rule flex items-center justify-between text-xs text-ink-soft">
                <span>Title: {displayTitle.length} chars (Target: 50-60)</span>
                <span>Description: {displayDesc.length} chars (Target: 120-160)</span>
            </div>
        </div>
    );
};
