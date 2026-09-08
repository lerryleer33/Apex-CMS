import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Save,
  Trash2,
  Sparkles,
  Eye,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Copy,
  Check,
  Code,
  FileText,
  Globe,
  Settings,
  RefreshCw,
  ExternalLink,
  Image as ImageIcon,
  Lock
} from 'lucide-react';
import { CollectionSchema, ContentItem, ContentStatus, SeoMetadata, MediaAsset } from '../types';
import { runSeoAudit } from '../utils/seoAuditor';
import { GoogleSerpPreview } from './GoogleSerpPreview';
import { SeoScoreBadge } from './SeoScoreBadge';
import { MediaLibrary } from './MediaLibrary';
import { useAuth } from '../context/AuthContext';

interface ContentEditorProps {
  item: ContentItem;
  collection: CollectionSchema;
  onSave: (updatedItem: ContentItem) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}

export const ContentEditor: React.FC<ContentEditorProps> = ({
  item,
  collection,
  onSave,
  onDelete,
  onClose
}) => {
  const { role, permissions, setShowRoleModal } = useAuth();
  const [activeTab, setActiveTab] = useState<'content' | 'seo' | 'api'>('content');
  const [formData, setFormData] = useState<Record<string, any>>(item.data || {});
  const [status, setStatus] = useState<ContentStatus>(item.status || 'draft');
  const [slug, setSlug] = useState<string>(item.slug || '');
  const [seo, setSeo] = useState<SeoMetadata>({
    metaTitle: item.seo?.metaTitle || '',
    metaDescription: item.seo?.metaDescription || '',
    focusKeyword: item.seo?.focusKeyword || '',
    canonicalUrl: item.seo?.canonicalUrl || '',
    ogImage: item.seo?.ogImage || '',
    robots: item.seo?.robots || 'index, follow',
    schemaType: item.seo?.schemaType || 'Article',
    schemaJsonLd: item.seo?.schemaJsonLd || ''
  });

  const [saving, setSaving] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [markdownPreview, setMarkdownPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [mediaPickerFieldKey, setMediaPickerFieldKey] = useState<string | null>(null);

  // Sync title to slug if new
  const handleFieldChange = (key: string, value: any) => {
    setFormData(prev => ({ ...prev, [key]: value }));
    if (key === 'title' || key === 'name') {
      if (!slug || slug === 'untitled') {
        const autoSlug = String(value)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)+/g, '');
        setSlug(autoSlug);
      }
      if (!seo.metaTitle) {
        setSeo(prev => ({ ...prev, metaTitle: String(value).slice(0, 60) }));
      }
    }
  };

  // Run SEO audit live
  const currentItemDraft: ContentItem = {
    ...item,
    slug,
    status,
    data: formData,
    seo
  };
  const audit = runSeoAudit(currentItemDraft, formData.content || formData.description || '');

  // AI SEO Optimizer handler
  const handleAiOptimize = async () => {
    if (!permissions.canWriteContent) {
      setAiMessage('Running AI SEO generation requires the Editor or Admin role.');
      return;
    }
    setAiLoading(true);
    setAiMessage(null);
    try {
      const res = await fetch('/api/ai/seo-optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: formData.title || formData.name || slug,
          content: formData.content || formData.description || '',
          excerpt: formData.excerpt || formData.summary || '',
          category: formData.category || collection.name,
          focusKeyword: seo.focusKeyword
        })
      });

      const data = await res.json();
      if (data.success && data.seo) {
        setSeo(prev => ({
          ...prev,
          metaTitle: data.seo.metaTitle || prev.metaTitle,
          metaDescription: data.seo.metaDescription || prev.metaDescription,
          focusKeyword: data.seo.focusKeyword || prev.focusKeyword,
          schemaType: data.seo.schemaType || prev.schemaType,
          schemaJsonLd: data.seo.schemaJsonLd || prev.schemaJsonLd
        }));
        setAiMessage(`AI generated SEO metadata optimized for search engine intent.`);
      }
    } catch (err: any) {
      console.error(err);
      setAiMessage('Failed to run AI optimizer.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSave = async () => {
    if (!permissions.canWriteContent) {
      alert('Saving content requires Editor or Admin permissions.');
      return;
    }
    setSaving(true);
    const updated: ContentItem = {
      ...item,
      slug,
      status,
      data: formData,
      seo,
      updatedAt: new Date().toISOString(),
      publishedAt: status === 'published' && !item.publishedAt ? new Date().toISOString() : item.publishedAt
    };
    await onSave(updated);
    setSaving(false);
  };

  const handleCopyApiUrl = () => {
    const url = `${window.location.origin}/api/content/${collection.slug}/${item.id}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="bg-white min-h-[calc(100vh-4rem)]">
      {/* Top Action Bar */}
      <div className="sticky top-16 z-20 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
            title="Back to list"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs uppercase tracking-wider font-semibold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-100">
                {collection.name}
              </span>
              <h2 className="text-base font-bold text-slate-900 truncate max-w-xs sm:max-w-md">
                {formData.title || formData.name || 'Untitled Document'}
              </h2>
            </div>
            <p className="text-[11px] text-slate-400 font-mono">
              /api/content/{collection.slug}/{slug || item.id}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* SEO Score quick view */}
          <div className="hidden md:flex items-center gap-2">
            <span className="text-xs text-slate-500 font-medium">SEO Health:</span>
            <SeoScoreBadge score={audit.score} size="md" />
          </div>

          {/* Status selector */}
          <div className="relative">
            <select
              value={status}
              disabled={!permissions.canWriteContent}
              onChange={(e) => setStatus(e.target.value as ContentStatus)}
              className={`text-xs font-semibold rounded-lg px-3 py-1.5 border appearance-none pr-7 transition-all ${
                !permissions.canWriteContent ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
              } focus:outline-hidden ${
                status === 'published'
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : status === 'draft'
                  ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : 'bg-slate-100 text-slate-700 border-slate-300'
              }`}
            >
              <option value="draft">● Draft</option>
              <option value="published">● Published</option>
              <option value="archived">● Archived</option>
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-slate-500 text-xs">
              ▼
            </div>
          </div>

          {/* Delete */}
          {permissions.canWriteContent && (
            <button
              type="button"
              onClick={() => {
                if (confirm('Are you sure you want to delete this content item?')) {
                  onDelete(item.id);
                }
              }}
              className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 border border-slate-200 transition-colors cursor-pointer"
              title="Delete item"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          {/* Save */}
          {permissions.canWriteContent ? (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{saving ? 'Saving...' : 'Save Item'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowRoleModal(true)}
              className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-500 border border-slate-200 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
              title="Content is read-only for Viewer role"
            >
              <Lock className="w-3.5 h-3.5 text-slate-400" />
              <span>Read-Only</span>
            </button>
          )}
        </div>
      </div>

      {/* Read-Only Notice for Viewer */}
      {!permissions.canWriteContent && (
        <div className="bg-amber-50/80 border-b border-amber-200 px-4 sm:px-8 py-2 text-xs text-amber-900 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span>Document is in Read-Only mode ({role}). Editing and deleting are disabled.</span>
          </div>
          <button
            type="button"
            onClick={() => setShowRoleModal(true)}
            className="font-semibold underline hover:no-underline cursor-pointer"
          >
            Switch to Editor / Admin
          </button>
        </div>
      )}

      {/* Navigation Sub-tabs */}
      <div className="max-w-7xl mx-auto px-4 sm:px-8 pt-4">
        <div className="flex border-b border-slate-200 gap-6 text-sm">
          <button
            type="button"
            onClick={() => setActiveTab('content')}
            className={`flex items-center gap-2 pb-3 font-semibold transition-all relative ${
              activeTab === 'content'
                ? 'text-indigo-600 border-b-2 border-indigo-600'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>Content Fields</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('seo')}
            className={`flex items-center gap-2 pb-3 font-semibold transition-all relative ${
              activeTab === 'seo'
                ? 'text-indigo-600 border-b-2 border-indigo-600'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Globe className="w-4 h-4" />
            <span>SEO Engine & SERP</span>
            <SeoScoreBadge score={audit.score} size="sm" showLabel={false} />
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('api')}
            className={`flex items-center gap-2 pb-3 font-semibold transition-all relative ${
              activeTab === 'api'
                ? 'text-indigo-600 border-b-2 border-indigo-600'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Code className="w-4 h-4" />
            <span>JSON REST Delivery</span>
          </button>
        </div>
      </div>

      {/* Main Body */}
      <div className="max-w-7xl mx-auto px-4 sm:px-8 py-6">
        {/* TAB 1: CONTENT FIELDS */}
        {activeTab === 'content' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-6">
              {/* Dynamic Field Form */}
              {collection.fields.map((field) => {
                const val = formData[field.key] ?? field.defaultValue ?? '';

                if (field.type === 'markdown') {
                  return (
                    <div key={field.id} className="bg-white p-5 rounded-xl border border-slate-200">
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <span>{field.name}</span>
                          {field.required && <span className="text-rose-500">*</span>}
                        </label>
                        <button
                          type="button"
                          onClick={() => setMarkdownPreview(!markdownPreview)}
                          className="flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-700 font-medium px-2 py-1 rounded bg-indigo-50"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{markdownPreview ? 'Edit Markdown' : 'Preview'}</span>
                        </button>
                      </div>

                      {markdownPreview ? (
                        <div className="min-h-56 p-4 rounded-lg bg-slate-50 border border-slate-200 prose prose-sm max-w-none text-slate-800 whitespace-pre-wrap font-sans">
                          {val || <span className="text-slate-400 italic">No content yet...</span>}
                        </div>
                      ) : (
                        <textarea
                          rows={12}
                          value={val}
                          onChange={(e) => handleFieldChange(field.key, e.target.value)}
                          placeholder={field.placeholder || 'Type markdown content here...'}
                          className="w-full font-mono text-xs bg-slate-50/50 border border-slate-200 rounded-lg p-3 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all leading-relaxed"
                        />
                      )}
                      {field.helpText && <p className="text-[11px] text-slate-400 mt-1">{field.helpText}</p>}
                    </div>
                  );
                }

                if (field.type === 'textarea') {
                  return (
                    <div key={field.id} className="bg-white p-5 rounded-xl border border-slate-200">
                      <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5 mb-2">
                        <span>{field.name}</span>
                        {field.required && <span className="text-rose-500">*</span>}
                      </label>
                      <textarea
                        rows={3}
                        value={val}
                        onChange={(e) => handleFieldChange(field.key, e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full text-xs bg-slate-50/50 border border-slate-200 rounded-lg p-3 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
                      />
                      {field.helpText && <p className="text-[11px] text-slate-400 mt-1">{field.helpText}</p>}
                    </div>
                  );
                }

                if (field.type === 'image') {
                  return (
                    <div key={field.id} className="bg-white p-5 rounded-xl border border-slate-200">
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                          <span>{field.name}</span>
                          {field.required && <span className="text-rose-500">*</span>}
                        </label>
                        <button
                          type="button"
                          onClick={() => setMediaPickerFieldKey(field.key)}
                          className="flex items-center gap-1.5 text-xs text-indigo-600 hover:text-indigo-700 font-semibold bg-indigo-50 hover:bg-indigo-100 px-2.5 py-1 rounded-lg border border-indigo-200 transition-colors cursor-pointer"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>Browse Media DAM</span>
                        </button>
                      </div>
                      <div className="flex gap-4 items-start">
                        <div className="flex-1">
                          <input
                            type="url"
                            value={val}
                            onChange={(e) => {
                              handleFieldChange(field.key, e.target.value);
                              if (!seo.ogImage) setSeo(prev => ({ ...prev, ogImage: e.target.value }));
                            }}
                            placeholder={field.placeholder || 'https://images.unsplash.com/... or choose from DAM'}
                            className="w-full text-xs bg-slate-50/50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                          />
                          <p className="text-[11px] text-slate-400 mt-1">Provide a high-resolution image URL or select an optimized WebP asset from your DAM.</p>
                        </div>
                        {val && (
                          <div
                            onClick={() => setMediaPickerFieldKey(field.key)}
                            className="relative group w-20 h-16 rounded-lg border border-slate-200 overflow-hidden bg-slate-100 shrink-0 cursor-pointer shadow-2xs"
                            title="Click to replace from Media DAM"
                          >
                            <img src={val} alt="Thumbnail preview" className="w-full h-full object-cover" />
                            <div className="absolute inset-0 bg-slate-900/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                              <span className="text-[10px] text-white font-semibold">Change</span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                if (field.type === 'select') {
                  return (
                    <div key={field.id} className="bg-white p-5 rounded-xl border border-slate-200">
                      <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5 mb-2">
                        <span>{field.name}</span>
                        {field.required && <span className="text-rose-500">*</span>}
                      </label>
                      <select
                        value={val}
                        onChange={(e) => handleFieldChange(field.key, e.target.value)}
                        className="w-full text-xs bg-slate-50/50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                      >
                        {(field.options || []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                }

                if (field.type === 'boolean') {
                  return (
                    <div key={field.id} className="bg-white p-5 rounded-xl border border-slate-200 flex items-center justify-between">
                      <div>
                        <span className="text-xs font-bold text-slate-800">{field.name}</span>
                        {field.helpText && <p className="text-[11px] text-slate-400">{field.helpText}</p>}
                      </div>
                      <input
                        type="checkbox"
                        checked={!!val}
                        onChange={(e) => handleFieldChange(field.key, e.target.checked)}
                        className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                      />
                    </div>
                  );
                }

                // Default string / number / slug
                return (
                  <div key={field.id} className="bg-white p-5 rounded-xl border border-slate-200">
                    <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5 mb-2">
                      <span>{field.name}</span>
                      {field.required && <span className="text-rose-500">*</span>}
                    </label>
                    <input
                      type={field.type === 'number' ? 'number' : 'text'}
                      value={val}
                      onChange={(e) => handleFieldChange(field.key, field.type === 'number' ? Number(e.target.value) : e.target.value)}
                      placeholder={field.placeholder}
                      className="w-full text-xs bg-slate-50/50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                    />
                    {field.helpText && <p className="text-[11px] text-slate-400 mt-1">{field.helpText}</p>}
                  </div>
                );
              })}
            </div>

            {/* Right sidebar: URL Slug, Quick SEO Card & Stats */}
            <div className="space-y-6">
              <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Document URL & Canonical</h4>
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1">Permalink Slug</label>
                  <div className="flex items-center gap-1 text-xs text-slate-500 bg-slate-50 p-2 rounded-lg border border-slate-200">
                    <span className="text-slate-400 truncate">/{collection.slug}/</span>
                    <input
                      type="text"
                      value={slug}
                      onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                      className="flex-1 bg-transparent font-mono text-xs text-slate-900 focus:outline-hidden"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                  <span className="text-slate-500">Status</span>
                  <span className="font-semibold capitalize text-slate-800">{status}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">Last Modified</span>
                  <span className="text-slate-700">{new Date(item.updatedAt).toLocaleDateString()}</span>
                </div>
              </div>

              {/* Quick SEO Health overview */}
              <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">SEO Health</h4>
                  <SeoScoreBadge score={audit.score} size="sm" />
                </div>
                <p className="text-xs text-slate-600">
                  {audit.score >= 80
                    ? 'Excellent technical SEO parameters detected.'
                    : 'A few search engine recommendations can be improved in the SEO tab.'}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('seo')}
                  className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 p-2 rounded-lg transition-colors"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Open SEO Engine & SERP</span>
                </button>
              </div>

              {/* Quick REST API Endpoint Info */}
              <div className="bg-slate-900 text-slate-200 p-4 rounded-xl text-xs font-mono space-y-2">
                <div className="flex items-center justify-between text-slate-400">
                  <span className="text-[10px] uppercase tracking-wider">REST API</span>
                  <button
                    type="button"
                    onClick={handleCopyApiUrl}
                    className="hover:text-white flex items-center gap-1 text-[11px]"
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <div className="truncate text-indigo-400">
                  GET /api/content/{collection.slug}/{item.id}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: SEO ENGINE & SERP */}
        {activeTab === 'seo' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-6">
              {/* AI Assistant Banner */}
              <div className="bg-gradient-to-r from-indigo-50 via-purple-50 to-blue-50 border border-indigo-100 rounded-xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-indigo-900 font-bold text-sm mb-1">
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    <span>AI SEO Assistant (Gemini 3.8 Flash)</span>
                  </div>
                  <p className="text-xs text-indigo-700">
                    Automatically craft high-CTR meta titles, Google descriptions, focus keywords, and Schema.org JSON-LD from your content.
                  </p>
                  {aiMessage && (
                    <p className="text-xs font-medium text-emerald-700 mt-2 bg-emerald-50 px-2 py-1 rounded inline-block border border-emerald-200">
                      ✓ {aiMessage}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleAiOptimize}
                  disabled={aiLoading}
                  className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-lg text-xs font-semibold shadow-xs transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className={`w-4 h-4 ${aiLoading ? 'animate-spin' : ''}`} />
                  <span>{aiLoading ? 'Analyzing...' : 'Generate SEO Tags'}</span>
                </button>
              </div>

              {/* Live SERP Preview Component */}
              <GoogleSerpPreview
                seo={seo}
                slug={slug}
                fallbackTitle={formData.title || formData.name}
                fallbackDesc={formData.excerpt || formData.summary}
                collectionSlug={collection.slug}
              />

              {/* Form: SEO Inputs */}
              <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-5">
                <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-3">
                  Search Engine Meta Directives
                </h3>

                {/* Focus Keyword */}
                <div>
                  <label className="text-xs font-bold text-slate-800 flex items-center justify-between mb-1.5">
                    <span>Target Focus Keyword</span>
                    <span className="text-[11px] font-normal text-slate-400">Primary search intent</span>
                  </label>
                  <input
                    type="text"
                    value={seo.focusKeyword}
                    onChange={(e) => setSeo({ ...seo, focusKeyword: e.target.value })}
                    placeholder="e.g. headless cms modern"
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium"
                  />
                </div>

                {/* Meta Title */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-800">SEO Meta Title</label>
                    <span className={`text-[11px] font-mono ${
                      (seo.metaTitle?.length || 0) >= 45 && (seo.metaTitle?.length || 0) <= 65
                        ? 'text-emerald-600 font-semibold'
                        : 'text-amber-600'
                    }`}>
                      {seo.metaTitle?.length || 0} / 60 characters
                    </span>
                  </div>
                  <input
                    type="text"
                    value={seo.metaTitle}
                    onChange={(e) => setSeo({ ...seo, metaTitle: e.target.value })}
                    placeholder="Engaging, clickable headline for search results"
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 font-medium"
                  />
                  <div className="w-full bg-slate-100 h-1 rounded-full mt-1.5 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        (seo.metaTitle?.length || 0) >= 45 && (seo.metaTitle?.length || 0) <= 65
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                      }`}
                      style={{ width: `${Math.min(100, ((seo.metaTitle?.length || 0) / 60) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Meta Description */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-slate-800">Meta Description</label>
                    <span className={`text-[11px] font-mono ${
                      (seo.metaDescription?.length || 0) >= 120 && (seo.metaDescription?.length || 0) <= 165
                        ? 'text-emerald-600 font-semibold'
                        : 'text-amber-600'
                    }`}>
                      {seo.metaDescription?.length || 0} / 160 characters
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={seo.metaDescription}
                    onChange={(e) => setSeo({ ...seo, metaDescription: e.target.value })}
                    placeholder="Provide a persuasive summary that entices users to click from Google SERP..."
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                  <div className="w-full bg-slate-100 h-1 rounded-full mt-1.5 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        (seo.metaDescription?.length || 0) >= 120 && (seo.metaDescription?.length || 0) <= 165
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                      }`}
                      style={{ width: `${Math.min(100, ((seo.metaDescription?.length || 0) / 160) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Canonical & Robots */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-bold text-slate-800 block mb-1.5">Canonical URL</label>
                    <input
                      type="url"
                      value={seo.canonicalUrl || ''}
                      onChange={(e) => setSeo({ ...seo, canonicalUrl: e.target.value })}
                      placeholder="https://mysite.com/blog/..."
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-800 block mb-1.5">Robots Meta Directive</label>
                    <select
                      value={seo.robots || 'index, follow'}
                      onChange={(e) => setSeo({ ...seo, robots: e.target.value })}
                      className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden"
                    >
                      <option value="index, follow">index, follow (Default / Searchable)</option>
                      <option value="noindex, follow">noindex, follow (Do not index page)</option>
                      <option value="noindex, nofollow">noindex, nofollow (Complete privacy)</option>
                    </select>
                  </div>
                </div>

                {/* Schema.org Structured Data */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                      <span>Structured Data (Schema.org JSON-LD)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        value={seo.schemaType || 'Article'}
                        onChange={(e) => {
                          const type = e.target.value as any;
                          const template = {
                            "@context": "https://schema.org",
                            "@type": type,
                            "headline": seo.metaTitle || formData.title || 'Headline',
                            "description": seo.metaDescription || formData.excerpt || '',
                            "author": { "@type": "Person", "name": formData.author || "Editor" }
                          };
                          setSeo({
                            ...seo,
                            schemaType: type,
                            schemaJsonLd: JSON.stringify(template, null, 2)
                          });
                        }}
                        className="text-xs border border-slate-200 rounded px-2 py-0.5 bg-white text-slate-700"
                      >
                        <option value="Article">Article</option>
                        <option value="BlogPosting">BlogPosting</option>
                        <option value="Product">Product</option>
                        <option value="WebPage">WebPage</option>
                        <option value="FAQPage">FAQPage</option>
                      </select>
                    </div>
                  </div>
                  <textarea
                    rows={6}
                    value={seo.schemaJsonLd || ''}
                    onChange={(e) => setSeo({ ...seo, schemaJsonLd: e.target.value })}
                    placeholder='{"@context": "https://schema.org", "@type": "Article", ...}'
                    className="w-full font-mono text-xs bg-slate-900 text-emerald-400 rounded-lg p-3 focus:outline-hidden leading-relaxed"
                  />
                </div>
              </div>
            </div>

            {/* Right sidebar: SEO Checklist & Audit */}
            <div className="space-y-6">
              <div className="bg-white p-5 rounded-xl border border-slate-200">
                <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Live SEO Checklist
                  </h4>
                  <SeoScoreBadge score={audit.score} size="md" />
                </div>

                <div className="space-y-3">
                  {audit.checks.map((check) => (
                    <div key={check.id} className="text-xs flex items-start gap-2.5 pb-2.5 border-b border-slate-50 last:border-0 last:pb-0">
                      {check.status === 'good' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      ) : check.status === 'warning' ? (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold text-slate-800">{check.label}</div>
                        <div className="text-[11px] text-slate-500 leading-snug">{check.message}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: REST API DELIVERY */}
        {activeTab === 'api' && (
          <div className="space-y-6">
            <div className="bg-slate-900 text-slate-100 rounded-xl p-6 border border-slate-800">
              <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 font-mono text-xs font-bold">
                    GET
                  </span>
                  <span className="font-mono text-xs text-slate-300">
                    /api/content/{collection.slug}/{item.id}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyApiUrl}
                  className="flex items-center gap-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>

              <div className="text-xs font-mono text-slate-400 mb-2">JSON Response Payload:</div>
              <pre className="bg-slate-950 p-4 rounded-lg overflow-x-auto text-xs font-mono text-emerald-400 max-h-96 leading-relaxed">
                {JSON.stringify(currentItemDraft, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </div>

      {/* Media DAM Picker Modal */}
      {mediaPickerFieldKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
                  <ImageIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">Select Asset from Media DAM</h3>
                  <p className="text-[11px] text-slate-400">Click &apos;Select&apos; on any asset to apply its URL and auto-link SEO metadata</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMediaPickerFieldKey(null)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">
              <MediaLibrary
                isModalPicker={true}
                onCloseModalPicker={() => setMediaPickerFieldKey(null)}
                onSelectAsset={(asset: MediaAsset) => {
                  handleFieldChange(mediaPickerFieldKey, asset.url);
                  if (!seo.ogImage) {
                    setSeo(prev => ({ ...prev, ogImage: asset.url }));
                  }
                  setMediaPickerFieldKey(null);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
