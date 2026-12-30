import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Save,
  Trash2,
  Sparkles,
  Eye,
  History,
  RotateCcw,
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
  Lock,
  Wand2,
  SlidersHorizontal
} from 'lucide-react';
import { CollectionSchema, ContentItem, ContentStatus, ContentRevision, FieldValue, SeoMetadata, MediaAsset } from '../types';
import { runSeoAudit } from '../utils/seoAuditor';
import { diffRevision, diffSummary } from '../utils/revisionDiff';
import { fieldText, fieldUrl } from '../utils/fieldValue';
import { readJsonResponse, readFailure } from '../utils/apiResponse';
import { GoogleSerpPreview } from './GoogleSerpPreview';
import { SeoScoreBadge } from './SeoScoreBadge';
import { MediaLibrary } from './MediaLibrary';
import { Markdown } from './Markdown';
import { TagPicker, tagList } from './TagPicker';
import { useAuth } from '../context/AuthContext';

/**
 * Provider names as the AI endpoints report them. A result produced without a
 * provider is labelled as the local fallback, which is what it is — the previous
 * hardcoded name claimed a specific model regardless of who answered.
 */
const providerName = (provider?: string): string =>
  provider === 'gemini'
    ? 'Google Gemini'
    : provider === 'openrouter'
      ? 'OpenRouter'
      : provider === 'qwen'
        ? 'Alibaba Qwen'
        : provider === 'cloudflare'
          ? 'Cloudflare Workers AI'
          : provider && provider !== 'none'
          ? provider
          : '';

const sourceLabel = (source?: string): string =>
  providerName(source) || 'Smart Fallback Engine';

/**
 * Why this panel is showing local text instead of a model's answer. The server
 * distinguishes the cases — it knows whether the deployment has a key, whether
 * the provider refused, or whether the model answered with prose — so this only
 * has to put them into words an editor can act on.
 */
const fallbackHeadline = (reason?: string, provider?: string): string => {
  const who = providerName(provider) || 'Model AI';
  switch (reason) {
    case 'not_configured':
      return 'Model AI tidak dipanggil — belum ada yang dikonfigurasi';
    case 'provider_error':
      return `${who} menolak permintaan`;
    case 'invalid_response':
      return `${who} tidak menjawab dalam bentuk JSON`;
    default:
      return 'Teks ini dibuat mesin lokal, bukan model AI';
  }
};

// datetime-local inputs speak local wall-clock time; the API speaks UTC
// ISO. Slicing the ISO string (the old code) showed the UTC time as if it
// were local, so every save shifted the schedule by the timezone offset.
const toLocalInputValue = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

interface ContentEditorProps {
  item: ContentItem;
  collection: CollectionSchema;
  /** True when the item exists only in the browser and has no server row yet. */
  isNew?: boolean;
  onSave: (updatedItem: ContentItem) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
  /**
   * Sends the operator to Settings → AI & Models. Optional: the editor still
   * explains a failed generation when nobody wired this up, it just cannot
   * take them there.
   */
  onOpenAiSettings?: () => void;
}

export const ContentEditor: React.FC<ContentEditorProps> = ({
  item,
  isNew = false,
  collection,
  onSave,
  onDelete,
  onClose,
  onOpenAiSettings
}) => {
  const { role, permissions, setShowRoleModal, authFetch } = useAuth();
  const [activeTab, setActiveTab] = useState<'content' | 'seo' | 'history' | 'api'>('content');
  const [formData, setFormData] = useState<Record<string, FieldValue>>(() => ({ ...(item.data || {}), ...(item.data?.slug || !item.slug ? {} : { slug: item.slug }) }));
  const [translations, setTranslations] = useState<Record<string, Record<string, FieldValue>>>(item.translations || {});
  const [showEnVariant, setShowEnVariant] = useState(false);
  // Relation options per target collection slug, loaded once.
  const [relationOptions, setRelationOptions] = useState<Record<string, { slug: string; label: string }[]>>({});
  useEffect(() => {
    const targets = [...new Set(collection.fields.filter(f => f.type === 'relation' && f.relation).map(f => f.relation!.collection))];
    targets.forEach(async (target) => {
      try {
        const res = await authFetch(`/api/content/${encodeURIComponent(target)}?limit=200`);
        const data = await res.json();
        const rows = Array.isArray(data.data) ? data.data : [];
        setRelationOptions(prev => ({
          ...prev,
          [target]: rows.map((r: any) => ({ slug: r.slug, label: String(r.data?.title || r.data?.name || r.slug) })),
        }));
      } catch { /* picker stays empty; slug can still be typed via API */ }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collection.id]);
  const [status, setStatus] = useState<ContentStatus>(item.status || 'draft');
  const [slug, setSlug] = useState<string>(item.slug || '');
  const [publishAt, setPublishAt] = useState<string>(toLocalInputValue(item.publishAt));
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
  // The AI card names whoever Settings actually configured. The settings
  // endpoint is Admin-only, so other roles keep the generic label rather
  // than a hardcoded model that may not be the one answering.
  const [aiEngine, setAiEngine] = useState<{ provider: string; model: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    authFetch('/api/settings/ai')
      .then(async (res) => {
        if (!res.ok) return;
        const body = await res.json().catch(() => null);
        const active = body?.data?.active;
        if (!cancelled && active?.provider && active.provider !== 'none') {
          setAiEngine({ provider: active.provider, model: active.model || '' });
        }
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [authFetch]);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [markdownPreview, setMarkdownPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [mediaPickerFieldKey, setMediaPickerFieldKey] = useState<string | null>(null);

  // Revision history state
  const [revisions, setRevisions] = useState<ContentRevision[]>([]);
  const [revisionsLoading, setRevisionsLoading] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState<number | null>(null);
  const [expandedDiff, setExpandedDiff] = useState<string | null>(null);
  const [previewRevision, setPreviewRevision] = useState<ContentRevision | null>(null);

  // Draft autosave state
  const [autosaveState, setAutosaveState] = useState<'idle' | 'dirty' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const autosaveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const baselineRef = React.useRef(JSON.stringify({ data: item.data || {}, seo: item.seo || {}, slug: item.slug || '' }));

  // AI Content Generator State (Draft, Summary, SEO)
  const [aiDraftLoading, setAiDraftLoading] = useState(false);
  const [aiGeneratingTarget, setAiGeneratingTarget] = useState<'all' | 'draft' | 'summary' | 'seo' | null>(null);
  const [aiTone, setAiTone] = useState<'engaging' | 'professional' | 'technical' | 'casual'>('engaging');
  const [aiFeedbackToast, setAiFeedbackToast] = useState<{ text: string; type: 'success' | 'info' | 'error' } | null>(null);
  const [generatedResultModal, setGeneratedResultModal] = useState<{
    target: 'all' | 'draft' | 'summary' | 'seo';
    title: string;
    content?: string;
    excerpt?: string;
    seo?: {
      metaTitle?: string;
      metaDescription?: string;
      focusKeyword?: string;
      schemaType?: string;
      schemaJsonLd?: string;
    };
    readTime?: number;
    keyTakeaways?: string[];
    source?: string;
    /** Set when the answer was produced locally; see fallbackHeadline. */
    reason?: string;
    provider?: string;
    detail?: string;
    /** Values for the collection's own text fields, keyed by field key. */
    fields?: Record<string, string>;
    applyDraft: boolean;
    applySummary: boolean;
    applySeo: boolean;
    applyFields: boolean;
    applySlug: boolean;
  } | null>(null);

  // Slug and meta title follow the title while the editor has not touched
  // them by hand. The old checks (!slug, !seo.metaTitle) followed only the
  // first keystroke, leaving a one-letter slug behind.
  const slugTouchedRef = React.useRef(!isNew && !!(item.slug || item.data?.slug));
  const metaTitleTouchedRef = React.useRef(!isNew && !!item.seo?.metaTitle);
  const handleFieldChange = (key: string, value: FieldValue) => {
    if (key === 'slug') slugTouchedRef.current = true;
    setFormData(prev => ({ ...prev, [key]: value }));
    if (key === 'title' || key === 'name') {
      if (!slugTouchedRef.current) {
        const autoSlug = String(value)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/(^-|-$)+/g, '');
        setSlug(autoSlug);
        // Collections with their own slug field see it fill in too.
        if (collection.fields.some(f => f.key === 'slug')) {
          setFormData(prev => ({ ...prev, slug: autoSlug }));
        }
      }
      if (!metaTitleTouchedRef.current) {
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
  const audit = runSeoAudit(currentItemDraft, fieldText(formData.content) || fieldText(formData.description));

  // AI SEO Optimizer handler
  const handleAiOptimize = async () => {
    if (!permissions.canWriteContent) {
      setAiMessage('Running AI SEO generation requires the Editor or Admin role.');
      return;
    }
    setAiLoading(true);
    setAiMessage(null);
    try {
      const res = await authFetch('/api/ai/seo-optimize', {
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

      const data = await readJsonResponse<any>(res);
      const seoResult = data.data?.seo;
      if (data.success && seoResult) {
        setSeo(prev => ({
          ...prev,
          metaTitle: seoResult.metaTitle || prev.metaTitle,
          metaDescription: seoResult.metaDescription || prev.metaDescription,
          focusKeyword: seoResult.focusKeyword || prev.focusKeyword,
          schemaType: seoResult.schemaType || prev.schemaType,
          schemaJsonLd: seoResult.schemaJsonLd || prev.schemaJsonLd
        }));
        // A local answer has to say it is local, or it reads as a weak model.
        setAiMessage(
          data.reason
            ? `SEO metadata came from the local generator, not a model: ${data.detail || data.reason}.`
            : 'AI generated SEO metadata optimized for search engine intent.'
        );
      } else {
        setAiMessage(data?.error || 'AI optimizer returned no SEO metadata to apply.');
      }
    } catch (err) {
      console.error(err);
      setAiMessage('Failed to run AI optimizer.');
    } finally {
      setAiLoading(false);
    }
  };

  // Helper to extract content title
  const currentTitle = String(formData.title || formData.name || '').trim();

  // Unified AI Content Generator (Gemini 3.8 Flash)
  const handleGenerateAiContent = async (target: 'all' | 'draft' | 'summary' | 'seo') => {
    if (!permissions.canWriteContent) {
      setShowRoleModal(true);
      return;
    }

    if (!currentTitle) {
      setAiFeedbackToast({
        text: 'Please enter a content title or headline first to generate AI drafts or summaries.',
        type: 'info'
      });
      return;
    }

    setAiDraftLoading(true);
    setAiGeneratingTarget(target);
    setAiFeedbackToast(null); try {
      const res = await authFetch('/api/ai/generate-content', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          title: currentTitle,
          collectionSlug: collection.slug,
          type: target,
          tone: aiTone,
          focusKeyword: seo.focusKeyword,
          category: formData.category || collection.name,
          // The collection's own text fields (challenge/approach/result and
          // friends) ride along so AI All fills them too, not only the
          // standard content/excerpt pair. Title, slug, media and typed
          // fields stay the editor's.
          fields: collection.fields
            .filter(f => (['text', 'textarea', 'markdown', 'select'].includes(f.type)
              || (f.type === 'json' && (/tag/i.test(f.key) || /tag/i.test(f.name) || /json array/i.test(f.helpText || ''))))
              && !f.isTitleField
              && !['title', 'name', 'slug', 'content', 'description', 'excerpt', 'summary', 'shortSummary', 'shortDescription', 'category'].includes(f.key))
            .map(f => ({
              key: f.key, name: f.name,
              type: f.type === 'json' ? 'json array of tag strings' : f.type,
              helpText: f.helpText, options: f.options
            }))
        })
      });

      const json = await readJsonResponse<any>(res);
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to generate AI content');
      }

      const aiData = (json.data?.data && typeof json.data.data === 'object') ? json.data.data : json.data;

      setGeneratedResultModal({
        target,
        title: currentTitle,
        content: aiData?.content,
        excerpt: aiData?.excerpt,
        seo: aiData?.seo,
        readTime: aiData?.readTime,
        keyTakeaways: aiData?.keyTakeaways,
        fields: aiData?.fields,
        source: json.source,
        reason: json.reason,
        provider: json.provider,
        detail: json.detail,
        applyDraft: target === 'all' || target === 'draft',
        applySummary: target === 'all' || target === 'summary',
        applySeo: target === 'all' || target === 'seo',
        applyFields: target === 'all',
        applySlug: !slug || slug === 'untitled' || slug.startsWith('new-')
      });
    } catch (err) {
      // readJsonResponse explains a reply that was not JSON at all — an edge
      // timeout or an HTML error page — instead of leaving the browser's parse
      // error as the whole story.
      const message = readFailure(err) || 'Please check backend logs';
      console.error('AI Generation error:', err);
      setAiFeedbackToast({
        text: `AI Generation error: ${message}`,
        type: 'error'
      });
    } finally {
      setAiDraftLoading(false);
      setAiGeneratingTarget(null);
    }
  };


  // AI translate: every text field of the item in one provider call, so
  // terminology stays consistent. Results replace the field values in the
  // editor; nothing is saved until the editor saves, and revisions keep
  // the pre-translate version once it does.
  const [translating, setTranslating] = useState<'en' | 'id' | null>(null);
  const handleTranslate = async (targetLang: 'en' | 'id') => {
    if (!permissions.canWriteContent) {
      setShowRoleModal(true);
      return;
    }
    const texts: Record<string, string> = {};
    for (const field of collection.fields) {
      if (!['text', 'textarea', 'markdown'].includes(field.type)) continue;
      if (field.key === 'slug') continue;
      const value = formData[field.key];
      if (typeof value === 'string' && value.trim() !== '') texts[field.key] = value;
    }
    if (Object.keys(texts).length === 0) {
      setAiFeedbackToast({ text: 'Tidak ada field teks berisi untuk diterjemahkan.', type: 'info' });
      return;
    }
    setTranslating(targetLang);
    setAiFeedbackToast(null);
    try {
      const res = await authFetch('/api/ai/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts, targetLang })
      });
      const json = await readJsonResponse<any>(res);
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Terjemahan gagal');
      }
      const translated = json.data?.texts || {};
      const updates: Record<string, FieldValue> = {};
      for (const [key, value] of Object.entries(translated)) {
        if (typeof value === 'string' && value.trim() !== '') updates[key] = value;
      }
      if (Object.keys(updates).length === 0) throw new Error('Provider tidak mengembalikan field yang bisa dipakai');
      setFormData(prev => ({ ...prev, ...updates }));
      const missing = Object.keys(texts).filter(k => !(k in updates));
      setAiFeedbackToast({
        text: `${Object.keys(updates).length} field diterjemahkan ke ${targetLang === 'en' ? 'English' : 'Bahasa Indonesia'}${missing.length ? `; tidak kembali: ${missing.join(', ')}` : ''}. Periksa lalu simpan.`,
        type: missing.length ? 'info' : 'success'
      });
    } catch (err) {
      setAiFeedbackToast({ text: `Translate error: ${readFailure(err) || 'periksa log backend'}`, type: 'error' });
    } finally {
      setTranslating(null);
    }
  };

  const handleFillEnVariant = async () => {
    const texts: Record<string, string> = {};
    for (const field of collection.fields) {
      if (!['text', 'textarea', 'markdown'].includes(field.type) || field.key === 'slug') continue;
      const value = formData[field.key];
      if (typeof value === 'string' && value.trim() !== '') texts[field.key] = value;
    }
    if (Object.keys(texts).length === 0) return;
    setTranslating('en');
    try {
      const res = await authFetch('/api/ai/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts, targetLang: 'en' })
      });
      const json = await readJsonResponse<any>(res);
      if (!res.ok || !json.success) throw new Error(json.error || 'Terjemahan gagal');
      setTranslations(prev => ({ ...prev, en: { ...(prev.en || {}), ...(json.data?.texts || {}) } }));
      setShowEnVariant(true);
      setAiFeedbackToast({ text: 'Varian English terisi AI. Periksa lalu simpan.', type: 'success' });
    } catch (err) {
      setAiFeedbackToast({ text: `Translate error: ${readFailure(err) || 'periksa log backend'}`, type: 'error' });
    } finally { setTranslating(null); }
  };

  // Apply selected items from AI generation
  const handleApplyGeneratedContent = (mode: 'replace' | 'append' = 'replace') => {
    if (!generatedResultModal) return;

    const updates: Record<string, FieldValue> = {};

    // 1. Article Draft / Markdown Content
    if (generatedResultModal.applyDraft && generatedResultModal.content) {
      const contentField = collection.fields.find(f => f.type === 'markdown' || f.key === 'content' || f.key === 'description');
      const contentKey = contentField?.key || 'content';
      const existingText = formData[contentKey] || '';
      updates[contentKey] = mode === 'append' && existingText ? `${existingText}\n\n${generatedResultModal.content}` : generatedResultModal.content;

      if (generatedResultModal.readTime && collection.fields.some(f => f.key === 'readTime')) {
        updates['readTime'] = generatedResultModal.readTime;
      }
    }

    // 2. Summary / Excerpt
    if (generatedResultModal.applySummary && generatedResultModal.excerpt) {
      const summaryField = collection.fields.find(f => f.key === 'excerpt' || f.key === 'summary' || f.key === 'shortSummary' || f.key === 'shortDescription');
      const summaryKey = summaryField?.key || 'excerpt';
      updates[summaryKey] = generatedResultModal.excerpt;
    }

    // 2b. The collection's own fields (challenge/approach/result, ...)
    if (generatedResultModal.applyFields && generatedResultModal.fields) {
      for (const [key, value] of Object.entries(generatedResultModal.fields)) {
        if (!value || !collection.fields.some(f => f.key === key)) continue;
        const field = collection.fields.find(f => f.key === key);
        if (field?.type === 'json') {
          // Tag fields arrive as a JSON array string; store the array itself.
          updates[key] = tagList(value);
          continue;
        }
        const existingText = formData[key];
        updates[key] = mode === 'append' && typeof existingText === 'string' && existingText
          ? `${existingText}\n\n${value}`
          : value;
      }
    }

    if (Object.keys(updates).length > 0) {
      setFormData(prev => ({ ...prev, ...updates }));
    }

    // 3. SEO Meta
    if (generatedResultModal.applySeo && generatedResultModal.seo) {
      setSeo(prev => ({
        ...prev,
        metaTitle: generatedResultModal.seo?.metaTitle || prev.metaTitle,
        metaDescription: generatedResultModal.seo?.metaDescription || prev.metaDescription,
        focusKeyword: generatedResultModal.seo?.focusKeyword || prev.focusKeyword,
        schemaType: (generatedResultModal.seo?.schemaType as SeoMetadata['schemaType']) || prev.schemaType,
        schemaJsonLd: generatedResultModal.seo?.schemaJsonLd || prev.schemaJsonLd
      }));
    }

    // 4. Slug
    if (generatedResultModal.applySlug && (!slug || slug === 'untitled' || slug.startsWith('new-'))) {
      const cleanSlug = generatedResultModal.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
      setSlug(cleanSlug);
    }

    const appliedSummary: string[] = [];
    if (generatedResultModal.applyDraft) appliedSummary.push('Article Draft');
    if (generatedResultModal.applySummary) appliedSummary.push('Summary');
    if (generatedResultModal.applySeo) appliedSummary.push('SEO Description');
    if (generatedResultModal.applyFields && generatedResultModal.fields
      && Object.keys(generatedResultModal.fields).length > 0) {
      appliedSummary.push(`${Object.keys(generatedResultModal.fields).length} Field Koleksi`);
    }

    setAiFeedbackToast({
      text: `Successfully applied ${appliedSummary.join(', ')} to your document!`,
      type: 'success'
    });

    setGeneratedResultModal(null);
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
      translations,
      seo,
      updatedAt: new Date().toISOString(),
      publishedAt: status === 'published' && !item.publishedAt ? new Date().toISOString() : item.publishedAt,
      publishAt: status === 'draft' && publishAt ? new Date(publishAt).toISOString() : undefined
    };
    await onSave(updated);
    // Explicit save becomes the new autosave baseline.
    baselineRef.current = JSON.stringify({ data: formData, seo, slug });
    setLastSavedAt(new Date());
    setAutosaveState('saved');
    setSaving(false);
  };

  const fetchRevisions = async () => {
    if (revisionsLoading) return;
    setRevisionsLoading(true);
    try {
      const res = await authFetch(`/api/revisions/${item.collectionSlug}/${item.id}`);
      const json = await readJsonResponse<any>(res);
      if (json.success) setRevisions(json.data || []);
    } catch (e) {
      console.warn('Failed to load revisions:', e);
    } finally {
      setRevisionsLoading(false);
    }
  };

  const handleRestore = async (rev: ContentRevision) => {
    if (!permissions.canWriteContent) {
      alert('Restoring revisions requires Editor or Admin permissions.');
      return;
    }
    if (!confirm(`Restore content from version ${rev.version}? Current fields, SEO and slug will be replaced — this restore itself will be recorded as a new version.`)) return;
    setRestoringVersion(rev.version);
    try {
      const res = await authFetch(`/api/revisions/${item.collectionSlug}/${item.id}/${rev.id}/restore`, {
        method: 'POST'
      });
      const json = await readJsonResponse<any>(res);
      if (!json.success) throw new Error(json.error || 'Restore failed');
      // Adopt restored state into the editor.
      setFormData(rev.data || {});
      setSlug(rev.slug || slug);
      if (rev.seo) setSeo(prev => ({ ...prev, ...rev.seo }));
      setAiFeedbackToast({ text: `Restored version ${rev.version}`, type: 'success' });
      fetchRevisions();
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Restore failed');
    } finally {
      setRestoringVersion(null);
    }
  };

  // Draft autosave: debounced PUT of the current draft 2s after the last edit,
  // but only when the draft actually differs from the last saved baseline.
  // Scoped to drafts — published/archived items only change via explicit Save.
  // Latest autosave payload, for flushing when the editor closes inside
  // the debounce window — the last edits used to die with the timer.
  const pendingAutosaveRef = React.useRef<{ snapshot: string; payload: unknown } | null>(null);
  React.useEffect(() => {
    if (isNew || status !== 'draft' || !permissions.canWriteContent) return;
    const snapshot = JSON.stringify({ data: formData, seo, slug });
    if (snapshot === baselineRef.current) return;

    setAutosaveState('dirty');
    pendingAutosaveRef.current = { snapshot, payload: buildAutosavePayload() };
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(async () => {
      setAutosaveState('saving');
      try {
        const res = await authFetch(`/api/content/${item.collectionSlug}/${item.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pendingAutosaveRef.current?.payload ?? buildAutosavePayload())
        });
        const json = await readJsonResponse<any>(res);
        if (!json.success) throw new Error(json.error || 'Autosave failed');
        baselineRef.current = snapshot;
        pendingAutosaveRef.current = null;
        setLastSavedAt(new Date());
        setAutosaveState('saved');
      } catch (e) {
        console.warn('Autosave failed:', e);
        setAutosaveState('error');
      }
    }, 2000);
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    };
  }, [formData, seo, slug, status, permissions.canWriteContent, isNew]);

  // Flush a pending autosave when the editor unmounts (SPA navigation),
  // and warn before a tab close that would drop unsaved edits.
  React.useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pendingAutosaveRef.current || (isNew && JSON.stringify({ data: formData, seo, slug }) !== baselineRef.current)) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isNew, formData, seo, slug]);
  React.useEffect(() => () => {
    const pending = pendingAutosaveRef.current;
    if (pending && !isNew) {
      pendingAutosaveRef.current = null;
      authFetch(`/api/content/${item.collectionSlug}/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pending.payload),
        keepalive: true
      }).catch(() => { /* the tab is going away; beforeunload already warned */ });
    }
  }, []);

  // Autosave indicator label
  const autosaveLabel = isNew
    ? 'New item — Save to create it'
    : autosaveState === 'dirty' ? 'Unsaved changes…'
      : autosaveState === 'saving' ? 'Autosaving…'
        : autosaveState === 'saved' ? (lastSavedAt ? `Draft saved ${lastSavedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Draft saved')
          : autosaveState === 'error' ? 'Autosave failed — use Save'
            : '';

  // The autosave PUT: publishAt is included ONLY when a schedule is set or
  // was cleared (empty string on a draft that had one) — explicit null cancels
  // the schedule server-side; omitting the key leaves it untouched.
  const buildAutosavePayload = () => ({
    data: formData,
    seo,
    slug,
    status: 'draft' as ContentStatus,
    ...(publishAt ? { publishAt: new Date(publishAt).toISOString() } : item.publishAt ? { publishAt: null } : {})
  });

  const handleCopyApiUrl = () => {
    const url = `${window.location.origin}/api/content/${collection.slug}/${item.id}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="bg-paper min-h-[calc(100vh-4rem)]">
      {/* Top Action Bar */}
      <div className="sticky top-14 lg:top-0 z-20 bg-paper border-b border-rule px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-ink-soft hover:text-ink hover:bg-wash transition-colors cursor-pointer"
            title="Back to list"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs uppercase tracking-wider font-semibold text-accent bg-paper px-2 py-0.5 rounded border border-rule">
                {collection.name}
              </span>
              <h2 className="text-base font-bold text-ink truncate max-w-xs sm:max-w-md">
                {fieldText(formData.title || formData.name) || 'Untitled Document'}
              </h2>
            </div>
            <p className="text-[11px] text-ink-faint font-mono">
              /api/content/{collection.slug}/{slug || item.id}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Autosave indicator */}
          {status === 'draft' && permissions.canWriteContent && autosaveLabel && (
            <span className={`hidden sm:flex items-center gap-1.5 text-[11px] font-medium ${autosaveState === 'error' ? 'text-accent'
                : autosaveState === 'saved' ? 'text-ink-soft'
                  : 'text-ink-faint'
              }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${autosaveState === 'saving' || autosaveState === 'dirty' ? 'bg-accent animate-pulse'
                  : autosaveState === 'saved' ? 'bg-ink-soft'
                    : 'bg-accent'
                }`} />
              {autosaveLabel}
            </span>
          )}

          {/* SEO Score quick view */}
          <div className="hidden md:flex items-center gap-2">
            <span className="text-xs text-ink-soft font-medium">SEO Health:</span>
            <SeoScoreBadge score={audit.score} size="md" />
          </div>

          {/* Schedule picker — drafts only; clearable to cancel the schedule */}
          {status === 'draft' && permissions.canWriteContent && (
            <div className="relative flex items-center">
              <input
                type="datetime-local"
                value={publishAt}
                min={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
                onChange={(e) => setPublishAt(e.target.value)}
                title={publishAt ? `Scheduled: ${new Date(publishAt).toLocaleString()}` : 'Schedule publication'}
                className="text-xs font-medium px-2.5 py-1.5 border border-rule bg-wash text-ink focus:outline-hidden focus:border-ink transition-colors cursor-pointer"
              />
              {publishAt && (
                <button
                  type="button"
                  onClick={() => setPublishAt('')}
                  title="Cancel the scheduled publication"
                  className="absolute -right-1 -top-1 w-4 h-4 flex items-center justify-center bg-ink text-paper text-[9px] hover:bg-accent transition-colors cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          )}

          {/* Status selector */}
          <div className="relative">
            <select
              value={status}
              disabled={!permissions.canWriteContent}
              onChange={(e) => setStatus(e.target.value as ContentStatus)}
              className={`text-xs font-semibold px-3 py-1.5 border appearance-none pr-7 transition-all ${!permissions.canWriteContent ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                } focus:outline-hidden ${status === 'published'
                  ? 'bg-ink text-paper border-ink'
                  : status === 'draft'
                    ? 'bg-accent text-paper border-accent'
                    : 'bg-wash text-ink border-rule'
                }`}
            >
              <option value="draft">● Draft{publishAt ? ' · Scheduled' : ''}</option>
              <option value="published">● Published</option>
              <option value="archived">● Archived</option>
            </select>
            <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-ink-soft text-xs">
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
              className="p-1.5 text-accent hover:bg-accent hover:text-paper border border-rule transition-colors cursor-pointer"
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
              className="flex items-center gap-1.5 bg-ink hover:bg-accent text-paper px-4 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              {saving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{saving ? 'Saving...' : 'Save Item'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowRoleModal(true)}
              className="flex items-center gap-1.5 bg-wash hover:bg-wash text-ink-soft border border-rule px-3.5 py-1.5 text-xs font-medium cursor-pointer"
              title="Content is read-only for Viewer role"
            >
              <Lock className="w-3.5 h-3.5 text-ink-faint" />
              <span>Read-Only</span>
            </button>
          )}
        </div>
      </div>

      {/* Read-Only Notice for Viewer */}
      {!permissions.canWriteContent && (
        <div className="bg-accent border-b border-accent px-4 sm:px-8 py-2 text-xs text-paper flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Lock className="w-3.5 h-3.5 text-accent shrink-0" />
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
      <div className="w-full px-4 sm:px-6 lg:px-8 pt-4">
        <div className="flex border-b border-rule gap-6 text-sm">
          <button
            type="button"
            onClick={() => setActiveTab('content')}
            className={`flex items-center gap-2 pb-3 font-semibold transition-all relative ${activeTab === 'content'
                ? 'text-accent border-b-2 border-ink'
                : 'text-ink-soft hover:text-ink'
              }`}
          >
            <FileText className="w-4 h-4" />
            <span>Content Fields</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('seo')}
            className={`flex items-center gap-2 pb-3 font-semibold transition-all relative ${activeTab === 'seo'
                ? 'text-accent border-b-2 border-ink'
                : 'text-ink-soft hover:text-ink'
              }`}
          >
            <Globe className="w-4 h-4" />
            <span>SEO Engine & SERP</span>
            <SeoScoreBadge score={audit.score} size="sm" showLabel={false} />
          </button>

          <button
            type="button"
            onClick={() => { setActiveTab('history'); fetchRevisions(); }}
            className={`flex items-center gap-2 pb-3 font-semibold transition-all relative ${activeTab === 'history'
                ? 'text-accent border-b-2 border-ink'
                : 'text-ink-soft hover:text-ink'
              }`}
          >
            <History className="w-4 h-4" />
            <span>History</span>
            {revisions.length > 0 && <span className="font-mono text-[9px] px-1 border border-rule text-ink-soft">{revisions.length}</span>}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('api')}
            className={`flex items-center gap-2 pb-3 font-semibold transition-all relative ${activeTab === 'api'
                ? 'text-accent border-b-2 border-ink'
                : 'text-ink-soft hover:text-ink'
              }`}
          >
            <Code className="w-4 h-4" />
            <span>JSON REST Delivery</span>
          </button>
        </div>
      </div>

      {/* Main Body */}
      <div className="w-full px-4 sm:px-6 lg:px-8 py-6">
        {/* TAB 1: CONTENT FIELDS */}
        {activeTab === 'content' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-6">
              {/* Feedback Toast */}
              {aiFeedbackToast && (
                <div
                  className={`p-3.5 text-xs flex items-center justify-between border ${aiFeedbackToast.type === 'success'
                      ? 'bg-ink text-paper border-ink'
                      : aiFeedbackToast.type === 'error'
                        ? 'bg-accent text-paper border-accent'
                        : 'bg-paper text-ink border-rule'
                    }`}
                >
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span className="font-medium">{aiFeedbackToast.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAiFeedbackToast(null)}
                    className="text-ink-faint hover:text-ink font-bold ml-2 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* AI Content Studio & Draft Generator Card */}
              <div className=" border border-rule p-5 space-y-4">
                <div className="flex flex-wrap items-start sm:items-center justify-between gap-3 border-b border-rule pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 bg-ink text-paper flex items-center justify-center ">
                      <Wand2 className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-bold text-ink">
                          {aiEngine ? `${providerName(aiEngine.provider)} Editorial Assistant` : 'AI Editorial Assistant'}
                        </h3>
                        {aiEngine?.model && (
                          <span className="px-2 py-0.5 bg-wash text-ink font-mono text-[10px] font-semibold">
                            {aiEngine.model}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-ink-soft">
                        Generate comprehensive article drafts, summaries, or SEO metadata based on your content title.
                      </p>
                    </div>
                  </div>

                  {/* Tone selector toggle */}
                  <div className="flex items-center gap-1.5 bg-paper border border-rule p-1 text-[11px]">
                    <span className="text-ink-faint px-1 font-medium">Tone:</span>
                    {(['engaging', 'professional', 'technical', 'casual'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setAiTone(t)}
                        className={`capitalize px-2 py-0.5 font-medium transition-colors cursor-pointer ${aiTone === t
                            ? 'bg-ink text-paper '
                            : 'text-ink-soft hover:bg-wash'
                          }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Title context indicator */}
                <div className="bg-paper/80 border border-rule p-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-ink-faint">Target Title:</span>
                    <span className="text-xs font-semibold text-ink truncate">
                      {currentTitle ? `"${currentTitle}"` : <span className="italic text-ink-faint">No title entered yet — type a title below first</span>}
                    </span>
                  </div>
                  {currentTitle && (
                    <span className="text-[10px] text-paper font-medium bg-ink px-2 py-0.5 rounded border border-ink">
                      ✓ Ready to generate
                    </span>
                  )}
                </div>

                {/* Action Buttons Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleGenerateAiContent('all')}
                    disabled={aiDraftLoading}
                    className="flex items-center justify-center gap-2 bg-ink hover:bg-accent text-paper px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${aiGeneratingTarget === 'all' ? 'animate-spin' : ''}`} />
                    <span>{aiGeneratingTarget === 'all' ? 'Generating All...' : 'Au All'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleGenerateAiContent('draft')}
                    disabled={aiDraftLoading}
                    className="flex items-center justify-center gap-2 bg-paper hover:bg-wash text-ink border border-rule px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                  >
                    <FileText className={`w-3.5 h-3.5 ${aiGeneratingTarget === 'draft' ? 'animate-spin' : ''}`} />
                    <span>{aiGeneratingTarget === 'draft' ? 'Writing Draft...' : 'Draft Article'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleGenerateAiContent('summary')}
                    disabled={aiDraftLoading}
                    className="flex items-center justify-center gap-2 bg-paper hover:bg-wash text-ink border border-rule px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Sparkles className={`w-3.5 h-3.5 ${aiGeneratingTarget === 'summary' ? 'animate-spin' : ''}`} />
                    <span>{aiGeneratingTarget === 'summary' ? 'Summarizing...' : 'Generate Summary'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleGenerateAiContent('seo')}
                    disabled={aiDraftLoading}
                    className="flex items-center justify-center gap-2 bg-paper hover:bg-wash text-ink border border-rule px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Globe className={`w-3.5 h-3.5 ${aiGeneratingTarget === 'seo' ? 'animate-spin' : ''}`} />
                    <span>{aiGeneratingTarget === 'seo' ? 'Optimizing...' : 'Generate SEO'}</span>
                  </button>
                </div>

                {/* AI Translate ID <-> EN */}
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleTranslate('en')}
                    disabled={aiDraftLoading || translating !== null}
                    className="flex items-center justify-center gap-2 bg-paper hover:bg-wash text-ink border border-rule px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Globe className={`w-3.5 h-3.5 ${translating === 'en' ? 'animate-spin' : ''}`} />
                    <span>{translating === 'en' ? 'Translating...' : 'Translate ke English'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTranslate('id')}
                    disabled={aiDraftLoading || translating !== null}
                    className="flex items-center justify-center gap-2 bg-paper hover:bg-wash text-ink border border-rule px-3 py-2 text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Globe className={`w-3.5 h-3.5 ${translating === 'id' ? 'animate-spin' : ''}`} />
                    <span>{translating === 'id' ? 'Menerjemahkan...' : 'Translate ke Indonesia'}</span>
                  </button>
                </div>
                <button type="button" onClick={() => setShowEnVariant(v => !v)}
                  className="w-full flex items-center justify-center gap-2 bg-paper hover:bg-wash text-ink border border-rule px-3 py-2 text-xs font-semibold cursor-pointer">
                  <Globe className="w-3.5 h-3.5" />
                  <span>{showEnVariant ? 'Sembunyikan varian English (i18n)' : 'Varian English (i18n)'}</span>
                </button>
                {showEnVariant && (
                  <div className="border border-rule p-3 space-y-3 bg-wash">
                    <p className="text-xs text-ink-soft">Field kosong memakai bahasa utama. Konsumen API membaca varian ini dengan <code>?locale=en</code>.</p>
                    <button type="button" onClick={() => void handleFillEnVariant()} disabled={translating !== null}
                      className="px-3 py-1.5 text-xs font-semibold bg-accent text-white rounded disabled:opacity-50">
                      Isi varian EN dengan AI
                    </button>
                    {collection.fields.filter(f => ['text', 'textarea', 'markdown'].includes(f.type) && f.key !== 'slug').map(field => (
                      <label key={field.id} className="block">
                        <span className="text-xs font-bold text-ink">{field.name} (EN)</span>
                        <textarea rows={field.type === 'text' ? 1 : 3}
                          value={String(translations.en?.[field.key] ?? '')}
                          placeholder={String(formData[field.key] ?? '')}
                          onChange={e => setTranslations(prev => ({ ...prev, en: { ...(prev.en || {}), [field.key]: e.target.value } }))}
                          className="mt-1 w-full border border-rule bg-paper text-ink px-2 py-1.5 text-sm" />
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Dynamic Field Form */}
              {collection.fields.map((field) => {
                const val = formData[field.key] ?? field.defaultValue ?? '';

                if (field.type === 'markdown') {
                  return (
                    <div key={field.id} className="bg-paper p-5 border border-rule">
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                          <span>{field.name}</span>
                          {field.required && <span className="text-accent">*</span>}
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleGenerateAiContent('draft')}
                            disabled={aiDraftLoading}
                            className="flex items-center gap-1 text-xs text-accent hover:text-ink font-semibold px-2.5 py-1 bg-paper hover:bg-wash border border-rule transition-colors cursor-pointer disabled:opacity-50"
                            title="Generate a markdown draft from the article title"
                          >
                            <Sparkles className={`w-3 h-3 ${aiGeneratingTarget === 'draft' ? 'animate-spin' : ''}`} />
                            <span>AI Draft</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setMarkdownPreview(!markdownPreview)}
                            className="flex items-center gap-1 text-xs text-ink-soft hover:text-ink font-medium px-2 py-1 rounded bg-wash hover:bg-wash transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{markdownPreview ? 'Edit Markdown' : 'Preview'}</span>
                          </button>
                        </div>
                      </div>

                      {markdownPreview ? (
                        <div className="min-h-56 p-4 bg-paper border border-rule text-sm text-ink font-sans">
                          {fieldText(val)
                            ? <Markdown text={fieldText(val)} />
                            : <span className="text-ink-faint italic">No content yet...</span>}
                        </div>
                      ) : (
                        <textarea
                          rows={12}
                          value={fieldText(val)}
                          onChange={(e) => handleFieldChange(field.key, e.target.value)}
                          placeholder={field.placeholder || 'Type markdown content here...'}
                          className="w-full font-mono text-xs bg-paper/50 border border-rule p-3 text-ink focus:outline-hidden focus:border-accent focus:border-accent transition-all leading-relaxed"
                        />
                      )}
                      {field.helpText && <p className="text-[11px] text-ink-faint mt-1">{field.helpText}</p>}
                    </div>
                  );
                }

                if (field.type === 'textarea') {
                  const isSummaryField = ['excerpt', 'summary', 'shortSummary', 'shortDescription'].includes(field.key);
                  return (
                    <div key={field.id} className="bg-paper p-5 border border-rule">
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                          <span>{field.name}</span>
                          {field.required && <span className="text-accent">*</span>}
                        </label>
                        {isSummaryField && (
                          <button
                            type="button"
                            onClick={() => handleGenerateAiContent('summary')}
                            disabled={aiDraftLoading}
                            className="flex items-center gap-1 text-[11px] text-accent hover:text-ink font-semibold px-2 py-0.5 rounded bg-paper hover:bg-wash border border-rule transition-colors cursor-pointer disabled:opacity-50"
                            title="Generate 2-sentence summary hook with AI"
                          >
                            <Sparkles className={`w-3 h-3 ${aiGeneratingTarget === 'summary' ? 'animate-spin' : ''}`} />
                            <span>AI Summary</span>
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={3}
                        value={fieldText(val)}
                        onChange={(e) => handleFieldChange(field.key, e.target.value)}
                        placeholder={field.placeholder}
                        className="w-full text-xs bg-paper/50 border border-rule p-3 text-ink focus:outline-hidden focus:border-accent focus:border-accent transition-all"
                      />
                      {field.helpText && <p className="text-[11px] text-ink-faint mt-1">{field.helpText}</p>}
                    </div>
                  );
                }

                if (field.type === 'image') {
                  return (
                    <div key={field.id} className="bg-paper p-5 border border-rule">
                      <div className="flex items-center justify-between mb-2">
                        <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                          <span>{field.name}</span>
                          {field.required && <span className="text-accent">*</span>}
                        </label>
                        <button
                          type="button"
                          onClick={() => setMediaPickerFieldKey(field.key)}
                          className="flex items-center gap-1.5 text-xs text-accent hover:text-ink font-semibold bg-paper hover:bg-wash px-2.5 py-1 border border-rule transition-colors cursor-pointer"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>Browse Media DAM</span>
                        </button>
                      </div>
                      <div className="flex gap-4 items-start">
                        <div className="flex-1">
                          <input
                            type="url"
                            value={fieldText(val)}
                            onChange={(e) => {
                              handleFieldChange(field.key, e.target.value);
                              if (!seo.ogImage) setSeo(prev => ({ ...prev, ogImage: e.target.value }));
                            }}
                            placeholder={field.placeholder || 'https://images.unsplash.com/... or choose from DAM'}
                            className="w-full text-xs bg-paper/50 border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent"
                          />
                          <p className="text-[11px] text-ink-faint mt-1">Provide a high-resolution image URL or select an optimized WebP asset from your DAM.</p>
                        </div>
                        {val && (
                          <div
                            onClick={() => setMediaPickerFieldKey(field.key)}
                            className="relative group w-20 h-16 border border-rule overflow-hidden bg-wash shrink-0 cursor-pointer "
                            title="Click to replace from Media DAM"
                          >
                            <img src={fieldUrl(val)} alt="Thumbnail preview" className="w-full h-full object-cover" />
                            <div className="absolute inset-0 bg-ink/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                              <span className="text-[10px] text-paper font-semibold">Change</span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                }

                if (field.type === 'json') {
                  // A JSON-array tag field gets a picker, not a raw textarea
                  // editors must hand-write brackets into.
                  const isTagField = /tag/i.test(field.key) || /tag/i.test(field.name)
                    || /json array/i.test(field.helpText || '');
                  if (isTagField) {
                    return (
                      <div key={field.id} className="bg-paper p-5 border border-rule">
                        <label className="text-xs font-bold text-ink flex items-center gap-1.5 mb-2">
                          <span>{field.name}</span>
                          {field.required && <span className="text-accent">*</span>}
                        </label>
                        <TagPicker
                          value={tagList(val)}
                          onChange={(tags) => handleFieldChange(field.key, tags)}
                        />
                        <p className="text-[11px] text-ink-faint mt-1">
                          Klik untuk memilih dari saran, atau ketik lalu Enter untuk tag sendiri.
                        </p>
                      </div>
                    );
                  }
                  const text = typeof val === 'string' ? val : JSON.stringify(val ?? {}, null, 2);
                  let jsonError = '';
                  try { JSON.parse(text || '{}'); } catch { jsonError = 'Invalid JSON — fix it before saving, or the raw text is stored as-is.'; }
                  return (
                    <div key={field.id} className="bg-paper p-5 border border-rule">
                      <label className="text-xs font-bold text-ink flex items-center gap-1.5 mb-2">
                        <span>{field.name}</span>
                        {field.required && <span className="text-accent">*</span>}
                      </label>
                      <textarea
                        rows={6}
                        value={text}
                        onChange={(e) => {
                          try {
                            handleFieldChange(field.key, JSON.parse(e.target.value));
                          } catch {
                            handleFieldChange(field.key, e.target.value);
                          }
                        }}
                        placeholder={field.placeholder || '{ }'}
                        className="w-full font-mono text-xs bg-paper/50 border border-rule p-3 text-ink focus:outline-hidden focus:border-accent"
                      />
                      {jsonError
                        ? <p className="text-[11px] text-accent mt-1">{jsonError}</p>
                        : field.helpText && <p className="text-[11px] text-ink-faint mt-1">{field.helpText}</p>}
                    </div>
                  );
                }

                if (field.type === 'date') {
                  return (
                    <div key={field.id} className="bg-paper p-5 border border-rule">
                      <label className="text-xs font-bold text-ink flex items-center gap-1.5 mb-2">
                        <span>{field.name}</span>
                        {field.required && <span className="text-accent">*</span>}
                      </label>
                      <input
                        type="datetime-local"
                        value={toLocalInputValue(fieldText(val))}
                        onChange={(e) => handleFieldChange(field.key, e.target.value ? new Date(e.target.value).toISOString() : '')}
                        className="w-full text-xs bg-paper/50 border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent"
                      />
                      {field.helpText && <p className="text-[11px] text-ink-faint mt-1">{field.helpText}</p>}
                    </div>
                  );
                }

                if (field.type === 'select') {
                  return (
                    <div key={field.id} className="bg-paper p-5 border border-rule">
                      <label className="text-xs font-bold text-ink flex items-center gap-1.5 mb-2">
                        <span>{field.name}</span>
                        {field.required && <span className="text-accent">*</span>}
                      </label>
                      <select
                        value={fieldText(val)}
                        onChange={(e) => handleFieldChange(field.key, e.target.value)}
                        className="w-full text-xs bg-paper/50 border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent"
                      >
                        <option value="">— Select —</option>
                        {(field.options || []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                        {fieldText(val) && !(field.options || []).includes(fieldText(val)) && (
                          <option value={fieldText(val)}>{fieldText(val)} (current)</option>
                        )}
                      </select>
                      {(!field.options || field.options.length === 0) && (
                        <p className="text-[11px] text-accent mt-1">No options defined for this field — add them in Data Studio.</p>
                      )}
                    </div>
                  );
                }

                if (field.type === 'relation' && field.relation) {
                  const options = relationOptions[field.relation.collection] || [];
                  const selected: string[] = field.relation.many
                    ? (Array.isArray(val) ? val.map(String) : [])
                    : (fieldText(val) ? [fieldText(val)] : []);
                  const toggle = (slug: string) => {
                    if (field.relation!.many) {
                      handleFieldChange(field.key, selected.includes(slug) ? selected.filter(x => x !== slug) : [...selected, slug]);
                    } else {
                      handleFieldChange(field.key, slug);
                    }
                  };
                  return (
                    <div key={field.id} className="bg-paper p-5 border border-rule">
                      <label className="text-xs font-bold text-ink flex items-center gap-1.5 mb-2">
                        <span>{field.name}</span>
                        {field.required && <span className="text-accent">*</span>}
                        <span className="text-[10px] font-normal text-ink-faint">→ {field.relation.collection}{field.relation.many ? ' (many)' : ''}</span>
                      </label>
                      {field.relation.many ? (
                        <div className="flex flex-wrap gap-1.5">
                          {options.map(opt => (
                            <button
                              key={opt.slug}
                              type="button"
                              onClick={() => toggle(opt.slug)}
                              className={`text-[11px] px-2 py-1 border ${selected.includes(opt.slug) ? 'bg-ink text-paper border-ink' : 'bg-paper text-ink border-rule hover:border-accent'}`}
                            >
                              {opt.label}
                            </button>
                          ))}
                          {options.length === 0 && <p className="text-[11px] text-ink-faint">No {field.relation.collection} items yet.</p>}
                        </div>
                      ) : (
                        <select
                          value={selected[0] || ''}
                          onChange={(e) => toggle(e.target.value)}
                          className="w-full text-xs bg-paper/50 border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent"
                        >
                          <option value="">— None —</option>
                          {options.map(opt => (
                            <option key={opt.slug} value={opt.slug}>{opt.label}</option>
                          ))}
                          {selected[0] && !options.some(o => o.slug === selected[0]) && (
                            <option value={selected[0]}>{selected[0]} (current)</option>
                          )}
                        </select>
                      )}
                      {field.helpText && <p className="text-[11px] text-ink-faint mt-1">{field.helpText}</p>}
                    </div>
                  );
                }

                if (field.type === 'boolean') {
                  return (
                    <div key={field.id} className="bg-paper p-5 border border-rule flex items-center justify-between">
                      <div>
                        <span className="text-xs font-bold text-ink">{field.name}</span>
                        {field.helpText && <p className="text-[11px] text-ink-faint">{field.helpText}</p>}
                      </div>
                      <input
                        type="checkbox"
                        checked={!!val}
                        onChange={(e) => handleFieldChange(field.key, e.target.checked)}
                        className="w-4 h-4 text-accent rounded border-rule focus:border-accent"
                      />
                    </div>
                  );
                }

                // Default string / number / slug
                const isTitle = field.isTitleField || field.key === 'title' || field.key === 'name';
                return (
                  <div key={field.id} className="bg-paper p-5 border border-rule">
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                        <span>{field.name}</span>
                        {field.required && <span className="text-accent">*</span>}
                        {isTitle && (
                          <span className="text-[10px] bg-paper text-ink px-1.5 py-0.5 rounded font-medium">
                            AI Anchor
                          </span>
                        )}
                      </label>
                      {isTitle && (
                        <button
                          type="button"
                          onClick={() => handleGenerateAiContent('all')}
                          disabled={aiDraftLoading || !String(val).trim()}
                          className="flex items-center gap-1 text-[11px] text-accent hover:text-ink font-semibold px-2 py-0.5 rounded bg-paper hover:bg-wash border border-rule transition-colors cursor-pointer disabled:opacity-40"
                          title="Au Draft, Summary, and SEO from this title"
                        >
                          <Sparkles className={`w-3 h-3 ${aiGeneratingTarget === 'all' ? 'animate-spin' : ''}`} />
                          <span>AI Au All</span>
                        </button>
                      )}
                    </div>
                    <input
                      type={field.type === 'number' ? 'number' : 'text'}
                      value={fieldText(val)}
                      onChange={(e) => handleFieldChange(field.key, field.type === 'number' ? Number(e.target.value) : e.target.value)}
                      placeholder={field.placeholder}
                      className="w-full text-xs bg-paper/50 border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent"
                    />
                    {field.helpText && <p className="text-[11px] text-ink-faint mt-1">{field.helpText}</p>}
                  </div>
                );
              })}
            </div>

            {/* Right sidebar: URL Slug, Quick SEO Card & Stats */}
            <div className="space-y-6">
              <div className="bg-paper p-5 border border-rule space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-ink-soft">Document URL & Canonical</h4>
                <div>
                  <label className="text-xs font-semibold text-ink block mb-1">Permalink Slug</label>
                  <div className="flex items-center gap-1 text-xs text-ink-soft bg-paper p-2 border border-rule">
                    <span className="text-ink-faint truncate">/{collection.slug}/</span>
                    <input
                      type="text"
                      value={slug}
                      onChange={(e) => { slugTouchedRef.current = true; setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-')); }}
                      className="flex-1 bg-transparent font-mono text-xs text-ink focus:outline-hidden"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-rule flex items-center justify-between text-xs">
                  <span className="text-ink-soft">Status</span>
                  <span className="font-semibold capitalize text-ink">{status}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-ink-soft">Last Modified</span>
                  <span className="text-ink">{new Date(item.updatedAt).toLocaleDateString()}</span>
                </div>
              </div>

              {/* Quick SEO Health overview */}
              <div className="bg-paper p-5 border border-rule space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-ink-soft">SEO Health</h4>
                  <SeoScoreBadge score={audit.score} size="sm" />
                </div>
                <p className="text-xs text-ink-soft">
                  {audit.score >= 80
                    ? 'Excellent technical SEO parameters detected.'
                    : 'A few search engine recommendations can be improved in the SEO tab.'}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('seo')}
                  className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-accent bg-paper hover:bg-wash p-2 transition-colors"
                >
                  <Globe className="w-3.5 h-3.5" />
                  <span>Open SEO Engine & SERP</span>
                </button>
              </div>

              {/* Quick REST API Endpoint Info */}
              <div className="bg-ink text-paper p-4 text-xs font-mono space-y-2">
                <div className="flex items-center justify-between text-ink-faint">
                  <span className="text-[10px] uppercase tracking-wider">REST API</span>
                  <button
                    type="button"
                    onClick={handleCopyApiUrl}
                    className="hover:text-paper flex items-center gap-1 text-[11px]"
                  >
                    {copied ? <Check className="w-3 h-3 text-ink" /> : <Copy className="w-3 h-3" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <div className="truncate text-accent">
                  GET /api/content/{collection.slug}/{item.id}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB: REVISION HISTORY */}
        {activeTab === 'history' && (
          <div className="max-w-3xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="font-serif text-2xl text-ink">Revision History</h3>
                <p className="text-xs text-ink-soft mt-1">Every save snapshots this item. Restoring writes the snapshot back and records it as a new version — nothing is lost.</p>
              </div>
              <button
                type="button"
                onClick={fetchRevisions}
                disabled={revisionsLoading}
                className="p-2 text-ink-soft hover:text-ink hover:bg-wash border border-rule transition-colors cursor-pointer disabled:opacity-50"
                title="Refresh history"
              >
                <RefreshCw className={`w-4 h-4 ${revisionsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {revisions.length === 0 && !revisionsLoading && (
              <div className="border border-rule bg-wash p-8 text-center">
                <History className="w-8 h-8 text-ink-faint mx-auto mb-3" />
                <p className="text-sm text-ink-soft">No revisions yet. Save this item to create its first snapshot.</p>
              </div>
            )}

            {revisionsLoading && revisions.length === 0 && (
              <p className="text-sm text-ink-faint py-8 text-center">Loading history…</p>
            )}

            <div className="space-y-0">
              {revisions.map((rev, idx) => {
                const diffs = diffRevision(rev, { data: formData, seo });
                const changedCount = diffs.filter((d) => d.changed).length;
                const isExpanded = expandedDiff === rev.id;
                return (
                  <div key={rev.id} className="border-b border-rule">
                    <div className="flex items-center gap-4 py-3.5">
                      <div className="w-12 shrink-0 text-center">
                        <div className="font-serif text-xl text-ink leading-none">v{rev.version}</div>
                        {idx === 0 && <div className="text-[9px] font-mono uppercase tracking-wider text-accent mt-0.5">Latest</div>}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm text-ink font-medium truncate">
                            {String(rev.data?.title ?? rev.data?.name ?? '(untitled)')}
                          </span>
                          <span className="font-mono text-[9px] uppercase tracking-[0.15em] px-1.5 py-0.5 border border-rule text-ink-soft">{rev.status}</span>
                          {changedCount > 0 ? (
                            <button
                              type="button"
                              onClick={() => setExpandedDiff(isExpanded ? null : rev.id)}
                              className="font-mono text-[9px] uppercase tracking-[0.15em] px-1.5 py-0.5 border border-accent text-accent hover:bg-wash transition-colors cursor-pointer"
                              title="Show field-level diff vs current editor state"
                            >
                              {changedCount} changed {isExpanded ? '▲' : '▼'}
                            </button>
                          ) : (
                            <span className="font-mono text-[9px] uppercase tracking-[0.15em] px-1.5 py-0.5 border border-rule text-ink-faint">identical</span>
                          )}
                        </div>
                        <p className="text-xs text-ink-soft mt-0.5">
                          {new Date(rev.createdAt).toLocaleString()} · {rev.editedBy || 'Unknown'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPreviewRevision(rev)}
                        className="shrink-0 p-1.5 text-ink-soft hover:text-ink hover:bg-wash border border-rule transition-colors cursor-pointer"
                        title="Preview this revision read-only"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      {permissions.canWriteContent && (
                        <button
                          type="button"
                          onClick={() => handleRestore(rev)}
                          disabled={restoringVersion !== null}
                          className="shrink-0 flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 border border-rule text-ink hover:bg-ink hover:text-paper hover:border-ink transition-colors cursor-pointer disabled:opacity-50"
                          title={`Restore content from version ${rev.version}`}
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          {restoringVersion === rev.version ? 'Restoring…' : 'Restore'}
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="pb-4 pl-16 pr-2">
                        <div className="border border-rule bg-wash">
                          <div className="px-3 py-2 border-b border-rule flex items-center justify-between">
                            <span className="font-mono text-[9px] uppercase tracking-[0.15em] text-ink-soft">Diff vs current editor state</span>
                            <span className="font-mono text-[9px] text-ink-faint">v{rev.version} → current</span>
                          </div>
                          {diffs.filter((d) => d.changed).length === 0 ? (
                            <p className="px-3 py-3 text-xs text-ink-soft">No differences — this snapshot matches the current editor state.</p>
                          ) : (
                            <table className="w-full text-xs">
                              <tbody>
                                {diffs.filter((d) => d.changed).map((d) => (
                                  <tr key={d.field} className="border-b border-rule last:border-b-0">
                                    <td className="px-3 py-2 font-mono text-[10px] text-ink-soft align-top w-32">{d.field}</td>
                                    <td className="px-3 py-2 align-top">
                                      {d.before !== null && <div className="text-ink-faint line-through decoration-accent/60 break-all max-w-md">{d.before || <span className="italic">(empty)</span>}</div>}
                                      {d.after !== null && <div className="text-ink break-all max-w-md">{d.after || <span className="italic">(empty)</span>}</div>}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 2: SEO ENGINE & SERP */}
        {activeTab === 'seo' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-6">
              {/* AI Assistant Banner */}
              <div className=" border border-rule p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-ink font-bold text-sm mb-1">
                    <Sparkles className="w-4 h-4 text-accent" />
                    <span>AI SEO Assistant{aiEngine?.model ? ` (${aiEngine.model})` : ''}</span>
                  </div>
                  <p className="text-xs text-ink">
                    Automatically craft high-CTR meta titles, Google descriptions, focus keywords, and Schema.org JSON-LD from your content.
                  </p>
                  {aiMessage && (
                    <p className="text-xs font-medium text-paper mt-2 bg-ink px-2 py-1 rounded inline-block border border-ink">
                      ✓ {aiMessage}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleAiOptimize}
                  disabled={aiLoading}
                  className="flex items-center gap-2 bg-ink hover:bg-accent text-paper px-4 py-2 text-xs font-semibold transition-colors shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className={`w-4 h-4 ${aiLoading ? 'animate-spin' : ''}`} />
                  <span>{aiLoading ? 'Analyzing...' : 'Generate SEO Tags'}</span>
                </button>
              </div>

              {/* Live SERP Preview Component */}
              <GoogleSerpPreview
                seo={seo}
                slug={slug}
                fallbackTitle={fieldText(formData.title || formData.name)}
                fallbackDesc={fieldText(formData.excerpt || formData.summary)}
                collectionSlug={collection.slug}
              />

              {/* Form: SEO Inputs */}
              <div className="bg-paper p-6 border border-rule space-y-5">
                <h3 className="text-sm font-bold text-ink border-b border-rule pb-3">
                  Search Engine Meta Directives
                </h3>

                {/* Focus Keyword */}
                <div>
                  <label className="text-xs font-bold text-ink flex items-center justify-between mb-1.5">
                    <span>Target Focus Keyword</span>
                    <span className="text-[11px] font-normal text-ink-faint">Primary search intent</span>
                  </label>
                  <input
                    type="text"
                    value={seo.focusKeyword}
                    onChange={(e) => setSeo({ ...seo, focusKeyword: e.target.value })}
                    placeholder="e.g. headless cms modern"
                    className="w-full text-xs bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent font-medium"
                  />
                </div>

                {/* Meta Title */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-ink">SEO Meta Title</label>
                    <span className={`text-[11px] font-mono ${(seo.metaTitle?.length || 0) >= 45 && (seo.metaTitle?.length || 0) <= 65
                        ? 'text-ink font-semibold'
                        : 'text-accent'
                      }`}>
                      {seo.metaTitle?.length || 0} / 60 characters
                    </span>
                  </div>
                  <input
                    type="text"
                    value={seo.metaTitle}
                    onChange={(e) => { metaTitleTouchedRef.current = true; setSeo({ ...seo, metaTitle: e.target.value }); }}
                    placeholder="Engaging, clickable headline for search results"
                    className="w-full text-xs bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent font-medium"
                  />
                  <div className="w-full bg-wash h-1 mt-1.5 overflow-hidden">
                    <div
                      className={`h-full transition-all ${(seo.metaTitle?.length || 0) >= 45 && (seo.metaTitle?.length || 0) <= 65
                          ? 'bg-ink'
                          : 'bg-accent'
                        }`}
                      style={{ width: `${Math.min(100, ((seo.metaTitle?.length || 0) / 60) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Meta Description */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-bold text-ink">Meta Description</label>
                    <span className={`text-[11px] font-mono ${(seo.metaDescription?.length || 0) >= 120 && (seo.metaDescription?.length || 0) <= 165
                        ? 'text-ink font-semibold'
                        : 'text-accent'
                      }`}>
                      {seo.metaDescription?.length || 0} / 160 characters
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={seo.metaDescription}
                    onChange={(e) => setSeo({ ...seo, metaDescription: e.target.value })}
                    placeholder="Provide a persuasive summary that entices users to click from Google SERP..."
                    className="w-full text-xs bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent"
                  />
                  <div className="w-full bg-wash h-1 mt-1.5 overflow-hidden">
                    <div
                      className={`h-full transition-all ${(seo.metaDescription?.length || 0) >= 120 && (seo.metaDescription?.length || 0) <= 165
                          ? 'bg-ink'
                          : 'bg-accent'
                        }`}
                      style={{ width: `${Math.min(100, ((seo.metaDescription?.length || 0) / 160) * 100)}%` }}
                    />
                  </div>
                </div>

                {/* Canonical & Robots */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-bold text-ink block mb-1.5">Canonical URL</label>
                    <input
                      type="url"
                      value={seo.canonicalUrl || ''}
                      onChange={(e) => setSeo({ ...seo, canonicalUrl: e.target.value })}
                      placeholder="https://mysite.com/blog/..."
                      className="w-full text-xs bg-paper border border-rule p-2 text-ink focus:outline-hidden focus:border-accent focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-ink block mb-1.5">Robots Meta Directive</label>
                    <select
                      value={seo.robots || 'index, follow'}
                      onChange={(e) => setSeo({ ...seo, robots: e.target.value })}
                      className="w-full text-xs bg-paper border border-rule p-2 text-ink focus:outline-hidden"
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
                    <label className="text-xs font-bold text-ink flex items-center gap-1.5">
                      <span>Structured Data (Schema.org JSON-LD)</span>
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        value={seo.schemaType || 'Article'}
                        onChange={(e) => {
                          const type = e.target.value as SeoMetadata['schemaType'];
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
                        className="text-xs border border-rule rounded px-2 py-0.5 bg-paper text-ink"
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
                    className="w-full font-mono text-xs bg-ink text-paper p-3 focus:outline-hidden leading-relaxed"
                  />
                </div>
              </div>
            </div>

            {/* Right sidebar: SEO Checklist & Audit */}
            <div className="space-y-6">
              <div className="bg-paper p-5 border border-rule">
                <div className="flex items-center justify-between mb-4 border-b border-rule pb-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-ink">
                    Live SEO Checklist
                  </h4>
                  <SeoScoreBadge score={audit.score} size="md" />
                </div>

                <div className="space-y-3">
                  {audit.checks.map((check) => (
                    <div key={check.id} className="text-xs flex items-start gap-2.5 pb-2.5 border-b border-rule last:border-0 last:pb-0">
                      {check.status === 'good' ? (
                        <CheckCircle2 className="w-4 h-4 text-ink shrink-0 mt-0.5" />
                      ) : check.status === 'warning' ? (
                        <AlertTriangle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="font-semibold text-ink">{check.label}</div>
                        <div className="text-[11px] text-ink-soft leading-snug">{check.message}</div>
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
            <div className="bg-ink text-paper p-6 border border-rule">
              <div className="flex items-center justify-between border-b border-rule pb-4 mb-4">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-ink text-paper font-mono text-xs font-bold">
                    GET
                  </span>
                  <span className="font-mono text-xs text-ink-faint">
                    /api/content/{collection.slug}/{item.id}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={handleCopyApiUrl}
                  className="flex items-center gap-1.5 text-xs bg-ink hover:bg-accent text-paper px-3 py-1.5 transition-colors cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-ink" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>

              <div className="text-xs font-mono text-ink-faint mb-2">JSON Response Payload:</div>
              <pre className="bg-ink p-4 overflow-x-auto text-xs font-mono text-paper max-h-96 leading-relaxed">
                {JSON.stringify(currentItemDraft, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </div>

      {/* AI Generation Review & Apply Modal */}
      {generatedResultModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-ink/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-paper border border-rule max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-rule flex items-center justify-between bg-paper">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-ink text-paper flex items-center justify-center ">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-ink">Review & Apply AI Content</h3>
                    <span className="px-2 py-0.5 bg-ink text-paper font-mono text-[10px] font-semibold">
                      {sourceLabel(generatedResultModal.source)}
                    </span>
                  </div>
                  <p className="text-xs text-ink-soft">
                    Generated for: <span className="font-semibold text-ink">&quot;{generatedResultModal.title}&quot;</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setGeneratedResultModal(null)}
                className="text-ink-faint hover:text-ink-soft p-1.5 hover:bg-wash cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Scrollable Content */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
              {/* Why a local answer is being offered. Without this the panel
                  shows text that simply looks wrong, which is exactly how a
                  missing or rejected key hides as a content-quality problem. */}
              {generatedResultModal.reason && (
                <div className="border border-accent/40 bg-accent/5 p-3.5">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                    <div className="space-y-1.5 min-w-0">
                      <p className="text-xs font-bold text-ink">
                        {fallbackHeadline(generatedResultModal.reason, generatedResultModal.provider)} — teks di bawah ini
                        dibuat mesin lokal, bukan model AI.
                      </p>
                      {generatedResultModal.detail && (
                        <p className="text-[11px] font-mono text-ink-soft break-words leading-relaxed">
                          {generatedResultModal.detail}
                        </p>
                      )}
                      {onOpenAiSettings && (
                        <button
                          type="button"
                          onClick={() => {
                            setGeneratedResultModal(null);
                            onOpenAiSettings();
                          }}
                          className="text-[11px] font-semibold text-accent hover:underline cursor-pointer"
                        >
                          Buka Settings → AI &amp; Models
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* 1. Article Draft Preview / Editable */}
              {generatedResultModal.content !== undefined && (
                <div className="border border-rule overflow-hidden bg-paper">
                  <div className="bg-wash/60 p-3 border-b border-rule flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={generatedResultModal.applyDraft}
                        onChange={(e) => setGeneratedResultModal({ ...generatedResultModal, applyDraft: e.target.checked })}
                        className="w-4 h-4 text-accent rounded border-rule focus:border-accent"
                      />
                      <span>Draf Artikel (Markdown)</span>
                    </label>
                    <div className="flex items-center gap-2 text-[11px] text-ink-soft font-mono">
                      <span>{generatedResultModal.content.split(/\s+/).filter(Boolean).length} kata</span>
                      <span>•</span>
                      <span>~{generatedResultModal.readTime || 4} mnt baca</span>
                    </div>
                  </div>
                  <div className="p-3">
                    <textarea
                      value={generatedResultModal.content}
                      onChange={(e) => setGeneratedResultModal({ ...generatedResultModal, content: e.target.value })}
                      placeholder="Hasil draf konten AI..."
                      rows={10}
                      className="w-full bg-paper border border-rule text-ink text-xs font-mono p-3 focus:outline-none focus:border-accent leading-relaxed resize-y"
                    />
                    <p className="text-[10px] text-ink-faint mt-1">Anda dapat menyunting teks draf di atas secara langsung sebelum menerapkannya ke artikel.</p>
                  </div>
                </div>
              )}

              {/* 2. Summary / Excerpt Preview / Editable */}
              {generatedResultModal.excerpt !== undefined && (
                <div className="border border-rule overflow-hidden bg-paper">
                  <div className="bg-wash/60 p-3 border-b border-rule flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={generatedResultModal.applySummary}
                        onChange={(e) => setGeneratedResultModal({ ...generatedResultModal, applySummary: e.target.checked })}
                        className="w-4 h-4 text-accent rounded border-rule focus:border-accent"
                      />
                      <span>Ringkasan / Excerpt</span>
                    </label>
                    <span className="text-[11px] text-ink-soft font-mono">
                      {generatedResultModal.excerpt.length} karakter
                    </span>
                  </div>
                  <div className="p-3">
                    <textarea
                      value={generatedResultModal.excerpt}
                      onChange={(e) => setGeneratedResultModal({ ...generatedResultModal, excerpt: e.target.value })}
                      placeholder="Ringkasan konten..."
                      rows={3}
                      className="w-full bg-paper border border-rule text-xs text-ink p-2.5 focus:outline-none focus:border-accent leading-relaxed resize-y"
                    />
                  </div>
                </div>
              )}

              {/* 3. SEO Meta Preview / Editable */}
              {generatedResultModal.seo && (
                <div className="border border-rule overflow-hidden bg-paper">
                  <div className="bg-wash/60 p-3 border-b border-rule flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={generatedResultModal.applySeo}
                        onChange={(e) => setGeneratedResultModal({ ...generatedResultModal, applySeo: e.target.checked })}
                        className="w-4 h-4 text-accent rounded border-rule focus:border-accent"
                      />
                      <span>Metadata SEO & Kata Kunci</span>
                    </label>
                    {generatedResultModal.seo.focusKeyword && (
                      <span className="text-[10px] bg-paper text-ink font-mono px-2 py-0.5 rounded border border-rule">
                        keyword: {generatedResultModal.seo.focusKeyword}
                      </span>
                    )}
                  </div>
                  <div className="p-3.5 space-y-3 bg-paper">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-ink-faint">Meta Title</span>
                        <span className="text-[10px] font-mono text-ink-faint">{(generatedResultModal.seo.metaTitle || '').length}/60</span>
                      </div>
                      <input
                        type="text"
                        value={generatedResultModal.seo.metaTitle || ''}
                        onChange={(e) => setGeneratedResultModal({
                          ...generatedResultModal,
                          seo: { ...generatedResultModal.seo, metaTitle: e.target.value }
                        })}
                        className="w-full bg-paper border border-rule text-xs font-semibold text-ink px-2.5 py-1.5 focus:outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-ink-faint">Meta Description</span>
                        <span className="text-[10px] font-mono text-ink-faint">{(generatedResultModal.seo.metaDescription || '').length}/155</span>
                      </div>
                      <textarea
                        value={generatedResultModal.seo.metaDescription || ''}
                        onChange={(e) => setGeneratedResultModal({
                          ...generatedResultModal,
                          seo: { ...generatedResultModal.seo, metaDescription: e.target.value }
                        })}
                        rows={2}
                        className="w-full bg-paper border border-rule text-xs text-ink-soft p-2.5 focus:outline-none focus:border-accent leading-relaxed resize-y"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Collection fields preview / editable */}
              {generatedResultModal.fields && Object.keys(generatedResultModal.fields).length > 0 && (
                <div className="border border-rule overflow-hidden bg-paper">
                  <div className="bg-wash/60 p-3 border-b border-rule flex items-center justify-between">
                    <label className="flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={generatedResultModal.applyFields}
                        onChange={(e) => setGeneratedResultModal({ ...generatedResultModal, applyFields: e.target.checked })}
                        className="w-4 h-4 text-accent rounded border-rule focus:border-accent"
                      />
                      <span>Field Koleksi</span>
                    </label>
                    <span className="text-[11px] text-ink-soft font-mono">
                      {Object.keys(generatedResultModal.fields).length} field
                    </span>
                  </div>
                  <div className="p-3.5 space-y-3 bg-paper">
                    {Object.entries(generatedResultModal.fields).map(([key, value]) => (
                      <div key={key}>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-ink-faint">
                          {collection.fields.find(f => f.key === key)?.name || key}
                        </span>
                        <textarea
                          value={value}
                          onChange={(e) => setGeneratedResultModal({
                            ...generatedResultModal,
                            fields: { ...generatedResultModal.fields, [key]: e.target.value }
                          })}
                          rows={3}
                          className="w-full bg-paper border border-rule text-xs text-ink p-2.5 mt-1 focus:outline-none focus:border-accent leading-relaxed resize-y"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Key Takeaways preview if present */}
              {generatedResultModal.keyTakeaways && generatedResultModal.keyTakeaways.length > 0 && (
                <div className="bg-paper p-3.5 border border-rule text-xs">
                  <span className="font-bold text-ink block mb-1.5">Poin Kunci Redaksional:</span>
                  <ul className="list-disc pl-4 space-y-1 text-ink">
                    {generatedResultModal.keyTakeaways.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Modal Footer Actions */}
            <div className="p-4 border-t border-rule bg-paper flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setGeneratedResultModal(null)}
                className="px-4 py-2 text-xs text-ink-soft hover:bg-wash/70 font-medium cursor-pointer transition-colors"
              >
                Batal
              </button>

              <div className="flex items-center gap-2">
                {generatedResultModal.content && (
                  <button
                    type="button"
                    onClick={() => handleApplyGeneratedContent('append')}
                    className="px-3.5 py-2 text-xs text-ink hover:bg-wash/60 bg-paper border border-rule font-semibold cursor-pointer transition-colors"
                  >
                    Tambahkan ke Konten yang Ada
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleApplyGeneratedContent('replace')}
                  className="flex items-center gap-1.5 px-4 py-2 bg-ink hover:bg-accent text-paper text-xs font-semibold cursor-pointer transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Terapkan Hasil AI</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Media DAM Picker Modal */}
      {mediaPickerFieldKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-ink/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-paper border border-rule max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-rule flex items-center justify-between bg-paper">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-paper border border-rule flex items-center justify-center text-accent">
                  <ImageIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-ink">Select Asset from Media DAM</h3>
                  <p className="text-[11px] text-ink-faint">Click &apos;Select&apos; on any asset to apply its URL and au SEO metadata</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMediaPickerFieldKey(null)}
                className="text-ink-faint hover:text-ink-soft p-1.5 hover:bg-wash cursor-pointer"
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

      {/* Revision read-only preview modal */}
      {previewRevision && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/60" onClick={() => setPreviewRevision(null)}>
          <div
            className="bg-paper border border-rule max-w-2xl w-full max-h-[80vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-rule">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-serif text-xl text-ink">v{previewRevision.version}</span>
                  <span className="font-mono text-[9px] uppercase tracking-[0.15em] px-1.5 py-0.5 border border-rule text-ink-soft">{previewRevision.status}</span>
                </div>
                <p className="text-[11px] text-ink-soft mt-0.5">
                  Snapshot from {new Date(previewRevision.createdAt).toLocaleString()} · {previewRevision.editedBy || 'Unknown'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewRevision(null)}
                className="p-1.5 text-ink-faint hover:text-ink hover:bg-wash transition-colors cursor-pointer"
                title="Close preview"
              >
                ✕
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <div>
                <div className="font-mono text-[9px] uppercase tracking-[0.15em] text-ink-faint mb-1">Slug</div>
                <p className="text-sm text-ink font-mono">/{item.collectionSlug}/{previewRevision.slug}</p>
              </div>
              {Object.entries(previewRevision.data || {}).map(([key, value]) => (
                <div key={key}>
                  <div className="font-mono text-[9px] uppercase tracking-[0.15em] text-ink-faint mb-1">{key}</div>
                  <div className="text-sm text-ink whitespace-pre-wrap break-words">
                    {typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value ?? '')}
                  </div>
                </div>
              ))}
              <div>
                <div className="font-mono text-[9px] uppercase tracking-[0.15em] text-ink-faint mb-1">SEO metadata</div>
                <div className="text-xs text-ink-soft space-y-1">
                  {Object.entries(previewRevision.seo || {}).filter(([, v]) => v !== '' && v != null).map(([key, value]) => (
                    <p key={key}><span className="font-mono text-[10px] text-ink-faint">{key}:</span> {String(value)}</p>
                  ))}
                </div>
              </div>
            </div>
            <div className="px-5 py-3 border-t border-rule flex items-center justify-between">
              <span className="text-[11px] text-ink-faint">Read-only snapshot — fields here are not the live item.</span>
              {permissions.canWriteContent && (
                <button
                  type="button"
                  onClick={() => {
                    handleRestore(previewRevision);
                    setPreviewRevision(null);
                  }}
                  disabled={restoringVersion !== null}
                  className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 bg-ink text-paper hover:bg-accent transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Restore this version
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
