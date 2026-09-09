import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Search,
  Check,
  Eye,
  ShoppingBag,
  BookOpen,
  Calendar,
  MessageSquare,
  Briefcase,
  HelpCircle,
  Users,
  Layers,
  PenTool,
  Code2,
  Database,
  ArrowRight,
  CheckCircle2,
  Copy,
  ExternalLink,
  SlidersHorizontal,
  Info,
  Zap,
  Tag,
  FileText
} from 'lucide-react';
import { CollectionSchema, ContentItem, FieldType } from '../types';
import { READY_TO_USE_TEMPLATES, CollectionTemplatePreset } from '../data/schemaTemplates';
import { useAuth } from '../context/AuthContext';
import { ActiveTab } from './Navbar';

interface TemplateLibraryProps {
  collections: CollectionSchema[];
  onCreateCollection: (collectionData: Partial<CollectionSchema> & { seedItems?: ContentItem[] }) => Promise<void> | void;
  onNavigateTab?: (tab: ActiveTab, collectionSlug?: string) => void;
}

export const TemplateLibrary: React.FC<TemplateLibraryProps> = ({
  collections,
  onCreateCollection,
  onNavigateTab
}) => {
  const { permissions, setShowRoleModal } = useAuth();

  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [previewTemplate, setPreviewTemplate] = useState<CollectionTemplatePreset | null>(null);
  const [customizeTemplate, setCustomizeTemplate] = useState<CollectionTemplatePreset | null>(null);
  
  // Customization modal form state
  const [customName, setCustomName] = useState<string>('');
  const [customSlug, setCustomSlug] = useState<string>('');
  const [includeSeed, setIncludeSeed] = useState<boolean>(true);

  // Status & Feedback
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<{
    name: string;
    slug: string;
    fieldsCount: number;
    hasSeed: boolean;
  } | null>(null);
  const [copiedSchemaId, setCopiedSchemaId] = useState<string | null>(null);

  const categories = ['All', 'Editorial', 'Commerce', 'Marketing', 'Tech & Docs', 'Company', 'Support'];

  const getTemplateIcon = (iconName: string) => {
    switch (iconName) {
      case 'PenTool':
        return <PenTool className="w-5 h-5 text-indigo-600" />;
      case 'ShoppingBag':
        return <ShoppingBag className="w-5 h-5 text-emerald-600" />;
      case 'BookOpen':
        return <BookOpen className="w-5 h-5 text-sky-600" />;
      case 'Calendar':
        return <Calendar className="w-5 h-5 text-purple-600" />;
      case 'MessageSquare':
        return <MessageSquare className="w-5 h-5 text-amber-600" />;
      case 'Briefcase':
        return <Briefcase className="w-5 h-5 text-rose-600" />;
      case 'HelpCircle':
        return <HelpCircle className="w-5 h-5 text-teal-600" />;
      case 'Users':
        return <Users className="w-5 h-5 text-blue-600" />;
      case 'Layers':
      default:
        return <Layers className="w-5 h-5 text-indigo-600" />;
    }
  };

  const getFieldTypeBadge = (type: FieldType) => {
    const map: Record<FieldType, { label: string; color: string }> = {
      text: { label: 'String', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      textarea: { label: 'Textarea', color: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
      markdown: { label: 'Markdown', color: 'bg-purple-50 text-purple-700 border-purple-200' },
      number: { label: 'Number', color: 'bg-amber-50 text-amber-700 border-amber-200' },
      boolean: { label: 'Boolean', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
      date: { label: 'Datetime', color: 'bg-rose-50 text-rose-700 border-rose-200' },
      image: { label: 'Media URL', color: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
      select: { label: 'Select', color: 'bg-teal-50 text-teal-700 border-teal-200' },
      slug: { label: 'Slug', color: 'bg-slate-100 text-slate-700 border-slate-300' },
      json: { label: 'JSON Object', color: 'bg-violet-50 text-violet-700 border-violet-200' }
    };
    const b = map[type] || { label: type, color: 'bg-slate-100 text-slate-700 border-slate-200' };
    return (
      <span className={`text-[10px] font-mono font-medium px-2 py-0.5 rounded border ${b.color}`}>
        {b.label}
      </span>
    );
  };

  const filteredTemplates = useMemo(() => {
    return READY_TO_USE_TEMPLATES.filter((tpl) => {
      const matchCat = selectedCategory === 'All' || tpl.category.toLowerCase().includes(selectedCategory.toLowerCase());
      const q = searchQuery.toLowerCase().trim();
      const matchQuery =
        !q ||
        tpl.name.toLowerCase().includes(q) ||
        tpl.indonesianName.toLowerCase().includes(q) ||
        tpl.slug.toLowerCase().includes(q) ||
        tpl.description.toLowerCase().includes(q) ||
        tpl.fields.some((f) => f.name.toLowerCase().includes(q) || f.key.toLowerCase().includes(q));

      return matchCat && matchQuery;
    });
  }, [selectedCategory, searchQuery]);

  // Generate unique slug if already exists in collection
  const resolveUniqueSlug = (baseSlug: string) => {
    let finalSlug = baseSlug;
    let counter = 1;
    while (collections.some(c => c.slug === finalSlug)) {
      finalSlug = `${baseSlug}-${counter}`;
      counter++;
    }
    return finalSlug;
  };

  // Instant 1-Click Generate handler
  const handleInstantGenerate = async (template: CollectionTemplatePreset) => {
    if (!permissions.canManageCollections) {
      setShowRoleModal(true);
      return;
    }

    setGeneratingId(template.id);
    const targetSlug = resolveUniqueSlug(template.slug);

    // Prepare seed items with resolved collectionSlug
    const preparedSeedItems: ContentItem[] = (template.seedItems || []).map((seed, idx) => ({
      ...seed,
      id: `seed_${targetSlug}_${Date.now()}_${idx}`,
      collectionSlug: targetSlug,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    }));

    try {
      await onCreateCollection({
        name: template.name,
        slug: targetSlug,
        description: template.description,
        icon: template.icon,
        fields: template.fields,
        seedItems: preparedSeedItems
      });

      setSuccessBanner({
        name: template.name,
        slug: targetSlug,
        fieldsCount: template.fields.length,
        hasSeed: preparedSeedItems.length > 0
      });

      // Scroll to top to see banner
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      console.error('Failed to generate collection from blueprint:', err);
    } finally {
      setGeneratingId(null);
    }
  };

  // Open customization modal
  const handleOpenCustomize = (template: CollectionTemplatePreset) => {
    if (!permissions.canManageCollections) {
      setShowRoleModal(true);
      return;
    }
    setCustomizeTemplate(template);
    setCustomName(template.name);
    setCustomSlug(resolveUniqueSlug(template.slug));
    setIncludeSeed(true);
  };

  // Apply customized template
  const handleApplyCustomized = async () => {
    if (!customizeTemplate) return;

    const safeSlug = customSlug.trim() ? customSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-') : resolveUniqueSlug(customizeTemplate.slug);
    const safeName = customName.trim() || customizeTemplate.name;

    const preparedSeedItems: ContentItem[] = includeSeed && customizeTemplate.seedItems
      ? customizeTemplate.seedItems.map((seed, idx) => ({
          ...seed,
          id: `seed_${safeSlug}_${Date.now()}_${idx}`,
          collectionSlug: safeSlug,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }))
      : [];

    setGeneratingId(customizeTemplate.id);
    try {
      await onCreateCollection({
        name: safeName,
        slug: safeSlug,
        description: customizeTemplate.description,
        icon: customizeTemplate.icon,
        fields: customizeTemplate.fields,
        seedItems: preparedSeedItems
      });

      setSuccessBanner({
        name: safeName,
        slug: safeSlug,
        fieldsCount: customizeTemplate.fields.length,
        hasSeed: preparedSeedItems.length > 0
      });

      setCustomizeTemplate(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      console.error('Failed to create customized template collection:', err);
    } finally {
      setGeneratingId(null);
    }
  };

  // Copy Schema JSON
  const handleCopySchemaJson = (tpl: CollectionTemplatePreset) => {
    const schemaJson = {
      collection: tpl.slug,
      name: tpl.name,
      fields: tpl.fields,
      exportedAt: new Date().toISOString()
    };
    navigator.clipboard.writeText(JSON.stringify(schemaJson, null, 2));
    setCopiedSchemaId(tpl.id);
    setTimeout(() => {
      setCopiedSchemaId(null);
    }, 2500);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8 animate-in fade-in duration-200">
      {/* Header & Hero Showcase */}
      <div className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-slate-900 rounded-3xl p-6 sm:p-10 text-white shadow-xl relative overflow-hidden">
        <div className="absolute right-0 top-0 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/30 text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-indigo-300" />
            <span>Collection Blueprint Library</span>
            <span className="bg-indigo-400/30 text-white text-[10px] px-2 py-0.2 rounded-full font-bold">
              {READY_TO_USE_TEMPLATES.length} Predefined Blueprints
            </span>
          </div>

          <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white leading-tight">
            Instantly spin up production schemas with verified blueprints.
          </h1>

          <p className="text-slate-300 text-xs sm:text-sm leading-relaxed">
            Choose from battle-tested models like <strong>Blog & Editorial</strong>, <strong>Product Catalog</strong>, <strong>Event Calendar</strong>, and technical docs. Every blueprint auto-configures field validations, instant REST API endpoints, and starter test content.
          </p>

          <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-indigo-200">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              1-Click Schema Generation
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Auto REST Endpoints (/api/content/*)
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Includes Starter Seed Documents
            </span>
          </div>
        </div>
      </div>

      {/* Success Notification Banner */}
      {successBanner && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-in slide-in-from-top duration-200">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Check className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-emerald-950">
                Skema Koleksi "{successBanner.name}" Berhasil Dibuat!
              </h4>
              <p className="text-xs text-emerald-700">
                Koleksi dengan endpoint <code className="font-mono bg-emerald-100/80 px-1 py-0.5 rounded text-emerald-900 font-bold">/api/content/{successBanner.slug}</code> ({successBanner.fieldsCount} kolom) siap digunakan.
                {successBanner.hasSeed && ' 1 starter document contoh telah dimasukkan.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onNavigateTab && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateTab('schema', successBanner.slug)}
                  className="px-3 py-1.5 bg-white border border-emerald-300 hover:bg-emerald-100/50 text-emerald-900 rounded-lg text-xs font-semibold cursor-pointer shadow-2xs transition-colors flex items-center gap-1.5"
                >
                  <Database className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Lihat di Data Studio</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab('content', successBanner.slug)}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold cursor-pointer shadow-2xs transition-colors flex items-center gap-1.5"
                >
                  <FileText className="w-3.5 h-3.5 text-white" />
                  <span>Buka Content Studio</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setSuccessBanner(null)}
              className="p-1.5 text-emerald-600 hover:text-emerald-900 rounded-lg hover:bg-emerald-100 cursor-pointer"
              title="Tutup Notifikasi"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs flex flex-col md:flex-row items-center justify-between gap-4">
        {/* Category Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`text-xs font-semibold px-3 py-1.5 rounded-xl transition-all cursor-pointer shrink-0 ${
                selectedCategory === cat
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              {cat === 'All' ? 'Semua Blueprint' : cat}
            </button>
          ))}
        </div>

        {/* Search Input */}
        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari blueprint (e.g. Blog, Products, Events)..."
            className="w-full text-xs pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-900 placeholder:text-slate-400 transition-all"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-slate-400 hover:text-slate-600 absolute right-2.5 top-1/2 -translate-y-1/2 text-xs"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Blueprints Grid */}
      {filteredTemplates.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center space-y-3">
          <Database className="w-12 h-12 text-slate-300 mx-auto" />
          <h3 className="text-base font-bold text-slate-800">Tidak ada template blueprint yang cocok</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Coba gunakan kata kunci pencarian yang lebih umum seperti "blog", "product", atau pilih filter kategori "Semua Blueprint".
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedCategory('All');
              setSearchQuery('');
            }}
            className="px-4 py-2 bg-indigo-600 text-white text-xs font-semibold rounded-xl hover:bg-indigo-700 transition-colors cursor-pointer inline-flex items-center gap-2"
          >
            Reset Pencarian
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredTemplates.map((template) => {
            const isGenerating = generatingId === template.id;
            const alreadyExists = collections.some((c) => c.slug === template.slug);

            return (
              <div
                key={template.id}
                className="bg-white rounded-2xl border border-slate-200 hover:border-indigo-300 hover:shadow-lg transition-all duration-200 p-6 flex flex-col justify-between group relative overflow-hidden"
              >
                {/* Accent top gradient */}
                <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-indigo-500 via-purple-500 to-emerald-500 opacity-0 group-hover:opacity-100 transition-opacity" />

                <div className="space-y-4">
                  {/* Top metadata row */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-xl bg-slate-100 group-hover:bg-indigo-50 flex items-center justify-center transition-colors shadow-2xs shrink-0">
                        {getTemplateIcon(template.icon)}
                      </div>
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          {template.category}
                        </span>
                        <div className="text-xs font-mono text-slate-500 font-semibold">
                          /{template.slug}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {alreadyExists && (
                        <span className="text-[10px] bg-slate-100 text-slate-600 font-bold px-2 py-0.5 rounded-full border border-slate-200" title="Koleksi dengan slug ini sudah terpasang">
                          Aktif
                        </span>
                      )}
                      <span className="text-[10px] bg-emerald-50 text-emerald-700 font-bold px-2 py-0.5 rounded-full border border-emerald-200">
                        {template.fields.length} Fields
                      </span>
                    </div>
                  </div>

                  {/* Blueprint Title & Description */}
                  <div>
                    <h3 className="text-base font-bold text-slate-900 group-hover:text-indigo-600 transition-colors">
                      {template.name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed line-clamp-2">
                      {template.description}
                    </p>
                  </div>

                  {/* Field badges showcase */}
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                      Struktur Kolom Utama:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {template.fields.slice(0, 4).map((f) => (
                        <span
                          key={f.id}
                          className="text-[10px] font-mono bg-slate-50 text-slate-700 border border-slate-200 px-2 py-0.5 rounded-md"
                        >
                          {f.name}
                        </span>
                      ))}
                      {template.fields.length > 4 && (
                        <span className="text-[10px] font-mono text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded-md border border-slate-100">
                          +{template.fields.length - 4} lainnya
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Seed Item highlight */}
                  {template.seedItems && template.seedItems.length > 0 && (
                    <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-2.5 flex items-center justify-between text-[11px] text-slate-600">
                      <div className="flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>Contoh dokumen & SEO starter terpasang</span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400">1 Item</span>
                    </div>
                  )}
                </div>

                {/* Card Action Controls */}
                <div className="pt-5 mt-4 border-t border-slate-100 flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewTemplate(template)}
                      className="flex items-center justify-center gap-1.5 text-xs font-semibold py-2 px-3 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl transition-colors cursor-pointer border border-slate-200"
                    >
                      <Eye className="w-3.5 h-3.5 text-slate-500" />
                      <span>Lihat Skema</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenCustomize(template)}
                      className="flex items-center justify-center gap-1.5 text-xs font-semibold py-2 px-3 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl transition-colors cursor-pointer border border-slate-200"
                      title="Ubah nama dan slug sebelum digenerate"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
                      <span>Kustomisasi</span>
                    </button>
                  </div>

                  {/* Primary 1-Click Generate Button */}
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => handleInstantGenerate(template)}
                    className={`w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer ${
                      isGenerating
                        ? 'bg-indigo-400 text-white cursor-wait'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-600/20 active:scale-[0.98]'
                    }`}
                  >
                    {isGenerating ? (
                      <>
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Membangun Skema...</span>
                      </>
                    ) : (
                      <>
                        <Zap className="w-3.5 h-3.5 text-amber-300 fill-amber-300" />
                        <span>Generate Skema Instan</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Schema Detail & Inspection Modal */}
      {previewTemplate && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center shadow-2xs">
                  {getTemplateIcon(previewTemplate.icon)}
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-900">{previewTemplate.name}</h3>
                    <span className="text-[10px] bg-indigo-100 text-indigo-700 font-bold px-2 py-0.5 rounded-full">
                      {previewTemplate.category}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    Endpoint: /api/content/{previewTemplate.slug}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTemplate(null)}
                className="text-slate-400 hover:text-slate-600 p-2 rounded-xl hover:bg-slate-200/60 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <p className="text-xs text-slate-600 leading-relaxed">
                {previewTemplate.description}
              </p>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Daftar Kolom Skema ({previewTemplate.fields.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => handleCopySchemaJson(previewTemplate)}
                    className="flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                  >
                    {copiedSchemaId === previewTemplate.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700">Tersalin ke Clipboard!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin JSON Skema</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden shadow-2xs">
                  {previewTemplate.fields.map((f, i) => (
                    <div key={f.id} className="p-3.5 bg-white flex items-center justify-between text-xs hover:bg-slate-50">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-slate-900 flex items-center gap-2">
                          <span className="w-4 h-4 rounded-full bg-slate-100 text-slate-500 text-[10px] flex items-center justify-center font-mono font-bold">
                            {i + 1}
                          </span>
                          <span>{f.name}</span>
                          {f.required && <span className="text-[10px] text-rose-600 font-bold">Wajib</span>}
                          {f.isTitleField && (
                            <span className="text-[10px] bg-indigo-50 text-indigo-700 font-medium px-1.5 py-0.2 rounded border border-indigo-200">
                              Title Key
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 pl-6">
                          key: <code className="text-slate-600">{f.key}</code>
                        </div>
                      </div>
                      <div>{getFieldTypeBadge(f.type)}</div>
                    </div>
                  ))}
                </div>
              </div>

              {previewTemplate.seedItems && previewTemplate.seedItems.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Pratinjau Dokumen Starter JSON
                  </h4>
                  <div className="bg-slate-950 text-emerald-400 p-4 rounded-2xl font-mono text-[11px] overflow-x-auto max-h-52 leading-relaxed border border-slate-800">
                    <pre>{JSON.stringify(previewTemplate.seedItems[0].data, null, 2)}</pre>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setPreviewTemplate(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:bg-slate-200/60 rounded-xl font-medium cursor-pointer"
              >
                Kembali
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const tpl = previewTemplate;
                    setPreviewTemplate(null);
                    handleOpenCustomize(tpl);
                  }}
                  className="px-3.5 py-2 bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Kustomisasi Dulu
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const tpl = previewTemplate;
                    setPreviewTemplate(null);
                    handleInstantGenerate(tpl);
                  }}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Zap className="w-3.5 h-3.5 text-amber-300 fill-amber-300" />
                  <span>Generate Skema Ini Sekarang</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Customize & Generate Blueprint Modal */}
      {customizeTemplate && (
        <div className="fixed inset-0 z-60 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center shrink-0">
                {getTemplateIcon(customizeTemplate.icon)}
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Kustomisasi Skema Koleksi</h3>
                <p className="text-xs text-slate-500">Sesuaikan nama & slug endpoint sebelum digenerate</p>
              </div>
            </div>

            <div className="space-y-4 pt-1">
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Nama Koleksi</label>
                <input
                  type="text"
                  required
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-900 focus:outline-hidden focus:border-indigo-500 font-medium"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Slug Endpoint REST API</label>
                <div className="flex items-center text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-500 font-mono">
                  <span>/api/content/</span>
                  <input
                    type="text"
                    required
                    value={customSlug}
                    onChange={(e) => setCustomSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                    className="flex-1 bg-transparent text-slate-900 focus:outline-hidden font-bold"
                  />
                </div>
              </div>

              <div className="bg-indigo-50/70 border border-indigo-100 rounded-2xl p-3.5">
                <label className="flex items-start gap-2.5 text-xs font-medium text-indigo-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSeed}
                    onChange={(e) => setIncludeSeed(e.target.checked)}
                    className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 mt-0.5 shrink-0"
                  />
                  <span>
                    <strong>Sertakan dokumen starter contoh</strong> (1 item siap diedit dengan data lengkap dan SEO metadata).
                  </span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCustomizeTemplate(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-xl font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleApplyCustomized}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Buat Koleksi & Terapkan</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
