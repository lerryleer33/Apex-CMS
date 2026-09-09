import React, { useState } from 'react';
import {
  Database,
  Plus,
  Trash2,
  Settings,
  Layers,
  FileText,
  Tag,
  Hash,
  ToggleLeft,
  Calendar,
  Image as ImageIcon,
  Link,
  Code,
  Check,
  AlertCircle,
  Lock,
  ShieldAlert,
  Sparkles,
  BookOpen,
  ShoppingBag,
  Briefcase,
  HelpCircle,
  Users,
  MessageSquare,
  Search,
  Eye,
  CheckCircle2,
  ArrowRight,
  X,
  GripVertical,
  ChevronUp,
  ChevronDown,
  ArrowUpDown,
  LayoutList
} from 'lucide-react';
import { CollectionSchema, FieldDefinition, FieldType, ContentItem } from '../types';
import { useAuth } from '../context/AuthContext';
import { READY_TO_USE_TEMPLATES, CollectionTemplatePreset } from '../data/schemaTemplates';

interface DataStudioProps {
  collections: CollectionSchema[];
  onUpdateCollection: (collection: CollectionSchema) => Promise<void>;
  onCreateCollection: (collectionData: Partial<CollectionSchema> & { seedItems?: ContentItem[] }) => Promise<void>;
  onDeleteCollection: (id: string) => Promise<void>;
  onOpenTemplateLibrary?: () => void;
}

export const DataStudio: React.FC<DataStudioProps> = ({
  collections,
  onUpdateCollection,
  onCreateCollection,
  onDeleteCollection,
  onOpenTemplateLibrary
}) => {
  const { role, permissions, setShowRoleModal } = useAuth();
  const [selectedColId, setSelectedColId] = useState<string>(collections[0]?.id || '');
  const [showNewColModal, setShowNewColModal] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColSlug, setNewColSlug] = useState('');
  const [newColDesc, setNewColDesc] = useState('');

  // Ready-to-use Templates state
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [previewTemplate, setPreviewTemplate] = useState<CollectionTemplatePreset | null>(null);
  const [selectedTemplateForUse, setSelectedTemplateForUse] = useState<CollectionTemplatePreset | null>(null);
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateCategory, setTemplateCategory] = useState<string>('All');
  const [tplCustomName, setTplCustomName] = useState('');
  const [tplCustomSlug, setTplCustomSlug] = useState('');
  const [tplIncludeSeed, setTplIncludeSeed] = useState(true);
  const [templateToast, setTemplateToast] = useState<string | null>(null);

  // Add field form state
  const [showAddField, setShowAddField] = useState(false);
  const [fieldName, setFieldName] = useState('');
  const [fieldKey, setFieldKey] = useState('');
  const [fieldType, setFieldType] = useState<FieldType>('text');
  const [fieldRequired, setFieldRequired] = useState(false);
  const [fieldHelp, setFieldHelp] = useState('');

  // Drag-and-drop & Reordering state
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [reorderSaving, setReorderSaving] = useState(false);
  const [reorderNotice, setReorderNotice] = useState<string | null>(null);
  const [showFormPreview, setShowFormPreview] = useState(false);

  const activeCollection = collections.find(c => c.id === selectedColId) || collections[0];

  // Apply a ready-to-use template
  const handleApplyTemplate = async (template: CollectionTemplatePreset) => {
    if (!permissions.canManageCollections) {
      setShowRoleModal(true);
      return;
    }

    const finalName = tplCustomName.trim() || template.name;
    const baseSlug = (tplCustomSlug.trim() || template.slug).toLowerCase().replace(/[^a-z0-9_-]/g, '-');

    // Ensure unique slug
    let resolvedSlug = baseSlug;
    if (collections.some(c => c.slug === resolvedSlug)) {
      resolvedSlug = `${baseSlug}-${Date.now().toString().slice(-4)}`;
    }

    const seedItemsToPass = tplIncludeSeed && template.seedItems ? template.seedItems.map(item => ({
      ...item,
      collectionSlug: resolvedSlug,
      id: `item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`
    })) : [];

    await onCreateCollection({
      name: finalName,
      slug: resolvedSlug,
      description: template.description,
      icon: template.icon,
      fields: template.fields,
      seedItems: seedItemsToPass
    });

    setTemplateToast(`Template "${finalName}" berhasil diaktifkan dengan ${template.fields.length} kolom dan dokumen starter!`);
    setShowTemplateModal(false);
    setSelectedTemplateForUse(null);
    setPreviewTemplate(null);
    setTplCustomName('');
    setTplCustomSlug('');
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName) return;
    const slug = newColSlug || newColName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
    await onCreateCollection({
      name: newColName,
      slug,
      description: newColDesc,
      icon: 'Database',
      fields: [
        { id: `f_${Date.now()}_1`, name: 'Title', key: 'title', type: 'text', required: true, isTitleField: true },
        { id: `f_${Date.now()}_2`, name: 'Slug', key: 'slug', type: 'slug', required: true }
      ]
    });
    setNewColName('');
    setNewColSlug('');
    setNewColDesc('');
    setShowNewColModal(false);
  };

  const handleAddField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fieldName || !activeCollection) return;

    const key = fieldKey || fieldName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/(^_|_$)+/g, '');
    const newField: FieldDefinition = {
      id: `f_${Date.now()}`,
      name: fieldName,
      key,
      type: fieldType,
      required: fieldRequired,
      helpText: fieldHelp
    };

    const updated: CollectionSchema = {
      ...activeCollection,
      fields: [...activeCollection.fields, newField],
      updatedAt: new Date().toISOString()
    };

    await onUpdateCollection(updated);
    setFieldName('');
    setFieldKey('');
    setFieldHelp('');
    setShowAddField(false);
  };

  const handleDeleteField = async (fieldId: string) => {
    if (!activeCollection) return;
    const updated: CollectionSchema = {
      ...activeCollection,
      fields: activeCollection.fields.filter(f => f.id !== fieldId),
      updatedAt: new Date().toISOString()
    };
    await onUpdateCollection(updated);
  };

  const handleReorderField = async (fromIndex: number, toIndex: number) => {
    if (!activeCollection || fromIndex === toIndex) return;
    if (!permissions.canManageCollections) {
      setShowRoleModal(true);
      return;
    }
    if (toIndex < 0 || toIndex >= activeCollection.fields.length) return;

    const newFields = [...activeCollection.fields];
    const [movedField] = newFields.splice(fromIndex, 1);
    newFields.splice(toIndex, 0, movedField);

    const updated: CollectionSchema = {
      ...activeCollection,
      fields: newFields,
      updatedAt: new Date().toISOString()
    };

    setReorderSaving(true);
    try {
      await onUpdateCollection(updated);
      setReorderNotice(`Kolom "${movedField.name}" dipindahkan ke urutan #${toIndex + 1}. Struktur form editor otomatis diselaraskan.`);
      setTimeout(() => {
        setReorderNotice(null);
      }, 3500);
    } catch (err) {
      console.error('Failed to update field order:', err);
    } finally {
      setReorderSaving(false);
    }
  };

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    if (!permissions.canManageCollections) {
      e.preventDefault();
      setShowRoleModal(true);
      return;
    }
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>, targetIndex: number) => {
    e.preventDefault();
    const sourceIndex = draggedIndex;
    setDragOverIndex(null);
    setDraggedIndex(null);

    if (sourceIndex === null || sourceIndex === targetIndex) return;
    await handleReorderField(sourceIndex, targetIndex);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
    setDragOverIndex(null);
  };

  const getFieldTypeBadge = (type: FieldType) => {
    const map: Record<FieldType, { label: string; color: string }> = {
      text: { label: 'String', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      textarea: { label: 'Long Text', color: 'bg-slate-100 text-slate-700 border-slate-200' },
      markdown: { label: 'Markdown', color: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
      number: { label: 'Number', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
      boolean: { label: 'Boolean', color: 'bg-purple-50 text-purple-700 border-purple-200' },
      date: { label: 'DateTime', color: 'bg-amber-50 text-amber-700 border-amber-200' },
      select: { label: 'Enum / Select', color: 'bg-rose-50 text-rose-700 border-rose-200' },
      image: { label: 'Media URL', color: 'bg-teal-50 text-teal-700 border-teal-200' },
      slug: { label: 'Slug', color: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
      json: { label: 'JSON Object', color: 'bg-slate-100 text-slate-700 border-slate-200' }
    };
    const info = map[type] || { label: type, color: 'bg-slate-100 text-slate-700 border-slate-200' };
    return (
      <span className={`text-[10px] font-mono font-medium px-2 py-0.5 rounded border ${info.color}`}>
        {info.label}
      </span>
    );
  };

  const getTemplateIcon = (iconName: string) => {
    switch (iconName) {
      case 'ShoppingBag': return <ShoppingBag className="w-4 h-4 text-emerald-600" />;
      case 'BookOpen': return <BookOpen className="w-4 h-4 text-indigo-600" />;
      case 'Calendar': return <Calendar className="w-4 h-4 text-amber-600" />;
      case 'MessageSquare': return <MessageSquare className="w-4 h-4 text-pink-600" />;
      case 'Briefcase': return <Briefcase className="w-4 h-4 text-blue-600" />;
      case 'HelpCircle': return <HelpCircle className="w-4 h-4 text-purple-600" />;
      case 'Users': return <Users className="w-4 h-4 text-teal-600" />;
      default: return <Database className="w-4 h-4 text-indigo-600" />;
    }
  };

  const filteredTemplates = READY_TO_USE_TEMPLATES.filter((tpl) => {
    const matchesCategory = templateCategory === 'All' || tpl.category === templateCategory;
    const q = templateSearch.toLowerCase().trim();
    if (!q) return matchesCategory;

    const matchesSearch =
      tpl.name.toLowerCase().includes(q) ||
      tpl.slug.toLowerCase().includes(q) ||
      tpl.description.toLowerCase().includes(q) ||
      tpl.category.toLowerCase().includes(q) ||
      tpl.fields.some(f => f.name.toLowerCase().includes(q) || f.key.toLowerCase().includes(q));

    return matchesCategory && matchesSearch;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Toast Notification */}
      {templateToast && (
        <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="font-semibold">{templateToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setTemplateToast(null)}
            className="text-emerald-700 hover:text-emerald-950 font-bold ml-2 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Database className="w-5 h-5 text-indigo-600" />
            <span>Data Studio (Schema & Collection Builder)</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Build custom data structures like Directus. All changes dynamically expose REST API endpoints.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {onOpenTemplateLibrary ? (
            <button
              type="button"
              onClick={onOpenTemplateLibrary}
              className="flex items-center gap-1.5 bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 hover:from-indigo-700 hover:to-purple-800 text-white px-3.5 py-2 rounded-lg text-xs font-semibold shadow-xs transition-all cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-indigo-200" />
              <span>Blueprint Library ({READY_TO_USE_TEMPLATES.length})</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSelectedTemplateForUse(null);
                setPreviewTemplate(null);
                setShowTemplateModal(true);
              }}
              className="flex items-center gap-1.5 bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 hover:from-indigo-700 hover:to-purple-800 text-white px-3.5 py-2 rounded-lg text-xs font-semibold shadow-xs transition-all cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-indigo-200" />
              <span>Blueprint Library ({READY_TO_USE_TEMPLATES.length})</span>
            </button>
          )}

          {permissions.canManageCollections ? (
            <button
              type="button"
              onClick={() => setShowNewColModal(true)}
              className="flex items-center gap-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 px-3.5 py-2 rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Custom Model</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowRoleModal(true)}
              className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-500 border border-slate-200 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer"
              title="Creating collections requires Admin role"
            >
              <Lock className="w-3.5 h-3.5 text-slate-400" />
              <span>Custom (Admin)</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
        {/* Left Column: List of Collections */}
        <div className="lg:col-span-1 space-y-4">
          <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
            <span>Active Schemas</span>
            <span className="font-mono text-[11px] text-slate-500">{collections.length}</span>
          </div>

          <div className="space-y-1.5">
            {collections.map((col) => {
              const isActive = col.id === activeCollection?.id;
              return (
                <button
                  key={col.id}
                  onClick={() => setSelectedColId(col.id)}
                  className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    isActive
                      ? 'bg-white border-indigo-500 shadow-xs ring-2 ring-indigo-500/10'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div>
                    <div className="font-semibold text-xs text-slate-900">{col.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">/{col.slug}</div>
                  </div>
                  <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-medium">
                    {col.fields.length} fields
                  </span>
                </button>
              );
            })}
          </div>

          {/* Preset Library Quick Promo */}
          <div className="p-4 bg-gradient-to-br from-indigo-50/90 via-purple-50/40 to-white rounded-xl border border-indigo-100 space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-950">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
              <span>Template Skema Siap Pakai</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              Tersedia {READY_TO_USE_TEMPLATES.length}+ template siap pakai lengkap dengan field schema & data starter.
            </p>
            <button
              type="button"
              onClick={() => {
                if (onOpenTemplateLibrary) {
                  onOpenTemplateLibrary();
                } else {
                  setSelectedTemplateForUse(null);
                  setPreviewTemplate(null);
                  setShowTemplateModal(true);
                }
              }}
              className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-indigo-700 hover:text-indigo-800 bg-white hover:bg-indigo-50/80 py-2 px-3 rounded-lg border border-indigo-200 shadow-2xs transition-colors cursor-pointer"
            >
              <span>Buka Template Library</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Right Column: Schema Field Builder */}
        <div className="lg:col-span-3 space-y-6">
          {activeCollection && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-xs space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900">{activeCollection.name}</h2>
                    <span className="text-xs font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                      slug: {activeCollection.slug}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {activeCollection.description || 'Dynamic collection schema.'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {permissions.canManageCollections ? (
                    <button
                      type="button"
                      onClick={() => setShowAddField(true)}
                      className="flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Field</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowRoleModal(true)}
                      className="flex items-center gap-1.5 bg-slate-100 text-slate-400 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border border-slate-200"
                      title="Adding schema fields requires Admin role"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Add Field (Admin)</span>
                    </button>
                  )}

                  {collections.length > 1 && (
                    permissions.canDeleteCollections ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (confirm(`Delete entire collection "${activeCollection.name}"?`)) {
                            onDeleteCollection(activeCollection.id);
                          }
                        }}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg border border-slate-200 cursor-pointer transition-colors"
                        title="Delete collection"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowRoleModal(true)}
                        className="p-1.5 text-slate-400 bg-slate-100/70 rounded-lg border border-slate-200 cursor-pointer"
                        title="Deleting collections is restricted to Admin role"
                      >
                        <Lock className="w-4 h-4" />
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Add Field Inline Drawer */}
              {showAddField && (
                <form onSubmit={handleAddField} className="bg-slate-50 p-4 rounded-xl border border-indigo-200 space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-900">Define New Schema Field</h4>
                    <button
                      type="button"
                      onClick={() => setShowAddField(false)}
                      className="text-xs text-slate-400 hover:text-slate-600"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">Field Label</label>
                      <input
                        type="text"
                        required
                        value={fieldName}
                        onChange={(e) => {
                          setFieldName(e.target.value);
                          if (!fieldKey) {
                            setFieldKey(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
                          }
                        }}
                        placeholder="e.g. Subtitle, InStock"
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">JSON Key</label>
                      <input
                        type="text"
                        required
                        value={fieldKey}
                        onChange={(e) => setFieldKey(e.target.value)}
                        placeholder="e.g. subtitle"
                        className="w-full font-mono text-xs bg-white border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">Field Type</label>
                      <select
                        value={fieldType}
                        onChange={(e) => setFieldType(e.target.value as FieldType)}
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden"
                      >
                        <option value="text">String (Single Line)</option>
                        <option value="textarea">Textarea (Multi Line)</option>
                        <option value="markdown">Markdown / Rich Text</option>
                        <option value="number">Number (Integer/Float)</option>
                        <option value="boolean">Boolean (True/False)</option>
                        <option value="image">Media / Image URL</option>
                        <option value="slug">URL Slug</option>
                        <option value="date">Date & Time</option>
                        <option value="select">Dropdown Select</option>
                        <option value="json">JSON Code Block</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={fieldRequired}
                        onChange={(e) => setFieldRequired(e.target.checked)}
                        className="rounded text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>Required Field</span>
                    </label>
                    <input
                      type="text"
                      value={fieldHelp}
                      onChange={(e) => setFieldHelp(e.target.value)}
                      placeholder="Helper tooltip text (optional)"
                      className="flex-1 text-xs bg-white border border-slate-200 rounded-lg p-1.5 text-slate-900"
                    />
                    <button
                      type="submit"
                      className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 rounded-lg text-xs font-semibold shadow-xs"
                    >
                      Save Field
                    </button>
                  </div>
                </form>
              )}

              {/* Reorder Notification Toast */}
              {reorderNotice && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 animate-in fade-in duration-150 shadow-2xs">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-medium">{reorderNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReorderNotice(null)}
                    className="text-emerald-500 hover:text-emerald-700 font-bold text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Form Structure & Reorder Header Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50/90 p-3.5 rounded-xl border border-slate-200/80">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                    <GripVertical className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900">Urutan Kolom & Struktur Visual Form</span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                        Live Sync Editor
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Tahan dan geser handle <strong className="text-slate-700 font-mono">⠿</strong> atau gunakan panah ▲▼ untuk mengatur urutan input formulir editor.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFormPreview(!showFormPreview)}
                    className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                      showFormPreview
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                    title="Buka pratinjau tata letak visual Content Editor berdasarkan urutan kolom saat ini"
                  >
                    <LayoutList className="w-3.5 h-3.5" />
                    <span>{showFormPreview ? 'Tutup Pratinjau Form' : 'Pratinjau Struktur Form'}</span>
                  </button>
                </div>
              </div>

              {/* Form Visual Structure Live Wireframe Preview */}
              {showFormPreview && (
                <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 rounded-2xl p-5 text-white space-y-4 shadow-md border border-slate-700 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between border-b border-slate-700/80 pb-3">
                    <div className="flex items-center gap-2">
                      <LayoutList className="w-4 h-4 text-indigo-400" />
                      <div>
                        <h4 className="text-xs font-bold text-white">
                          Simulasi Tampilan Visual Formulir Editor: <span className="font-mono text-indigo-300">/{activeCollection.slug}</span>
                        </h4>
                        <p className="text-[11px] text-slate-400">
                          Berikut adalah urutan input yang akan dilihat penulis konten di <strong>Content Editor</strong> saat membuat/mengedit dokumen.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowFormPreview(false)}
                      className="text-slate-400 hover:text-white text-xs font-medium cursor-pointer"
                    >
                      ✕ Tutup
                    </button>
                  </div>

                  <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                    {activeCollection.fields.map((field, idx) => (
                      <div
                        key={field.id}
                        className="bg-slate-800/80 border border-slate-700 rounded-xl p-3.5 space-y-1.5 relative group hover:border-indigo-500/60 transition-colors"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-400/40 text-[10px] font-mono font-bold flex items-center justify-center">
                              {idx + 1}
                            </span>
                            <span className="text-xs font-bold text-slate-100">
                              {field.name}
                              {field.required && <span className="text-rose-400 ml-1">*</span>}
                            </span>
                            {field.isTitleField && (
                              <span className="text-[10px] bg-indigo-900/60 text-indigo-300 border border-indigo-700 px-1.5 py-0.2 rounded font-medium">
                                Title Anchor
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] font-mono text-slate-400">key: {field.key}</span>
                            <span className="text-[10px] bg-slate-700 text-slate-300 px-2 py-0.5 rounded font-mono">
                              {field.type}
                            </span>
                          </div>
                        </div>

                        {/* Mock Input Widget Preview */}
                        <div className="mt-1">
                          {field.type === 'markdown' ? (
                            <div className="bg-slate-900/90 border border-slate-700/80 rounded-lg p-2.5 text-xs text-slate-400 space-y-1.5 font-mono">
                              <div className="flex items-center gap-2 border-b border-slate-800 pb-1 text-[10px] text-slate-500">
                                <span className="font-bold">B</span>
                                <span className="italic">I</span>
                                <span>H1</span>
                                <span>H2</span>
                                <span>Quote</span>
                                <span>Code</span>
                                <span>List</span>
                              </div>
                              <div className="text-slate-500 text-[11px]">Markdown content editor placeholder...</div>
                            </div>
                          ) : field.type === 'textarea' ? (
                            <div className="bg-slate-900/90 border border-slate-700/80 rounded-lg p-2.5 text-xs text-slate-500 h-14">
                              Multi-line text input field...
                            </div>
                          ) : field.type === 'image' ? (
                            <div className="bg-slate-900/90 border border-dashed border-slate-700 rounded-lg p-3 text-xs text-slate-400 flex items-center justify-center gap-2">
                              <ImageIcon className="w-4 h-4 text-indigo-400" />
                              <span>Media Library picker & URL preview</span>
                            </div>
                          ) : field.type === 'boolean' ? (
                            <div className="bg-slate-900/90 border border-slate-700/80 rounded-lg p-2 flex items-center justify-between text-xs text-slate-400">
                              <span>Toggle {field.name}</span>
                              <div className="w-8 h-4 bg-indigo-600 rounded-full p-0.5 flex justify-end">
                                <div className="w-3 h-3 bg-white rounded-full"></div>
                              </div>
                            </div>
                          ) : field.type === 'select' ? (
                            <div className="bg-slate-900/90 border border-slate-700/80 rounded-lg p-2 text-xs text-slate-400 flex items-center justify-between">
                              <span>Pilih opsi dropdown...</span>
                              <span className="text-slate-500">▼</span>
                            </div>
                          ) : (
                            <div className="bg-slate-900/90 border border-slate-700/80 rounded-lg p-2 text-xs text-slate-500">
                              Input {field.name}...
                            </div>
                          )}
                        </div>

                        {field.helpText && (
                          <div className="text-[10px] text-slate-400 italic">
                            💡 {field.helpText}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="text-[11px] text-slate-400 pt-2 border-t border-slate-700/80 flex items-center justify-between">
                    <span>Perubahan urutan di tabel bawah langsung mengubah posisi komponen di atas.</span>
                    <span className="text-indigo-300 font-semibold">{activeCollection.fields.length} Input Fields</span>
                  </div>
                </div>
              )}

              {/* Fields Table with Drag & Drop */}
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
                <div className="bg-slate-50 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 grid grid-cols-12 items-center gap-2">
                  <div className="col-span-1 text-center">Urutan</div>
                  <div className="col-span-5">Field Name & Key</div>
                  <div className="col-span-3">Type</div>
                  <div className="col-span-1">Validasi</div>
                  <div className="col-span-2 text-right">Pindah & Aksi</div>
                </div>

                {activeCollection.fields.map((field, index) => {
                  const isDragging = draggedIndex === index;
                  const isDragOver = dragOverIndex === index && draggedIndex !== index;
                  const isFirst = index === 0;
                  const isLast = index === activeCollection.fields.length - 1;

                  return (
                    <div
                      key={field.id}
                      draggable={permissions.canManageCollections}
                      onDragStart={(e) => handleDragStart(e, index)}
                      onDragOver={(e) => handleDragOver(e, index)}
                      onDrop={(e) => handleDrop(e, index)}
                      onDragEnd={handleDragEnd}
                      className={`px-4 py-3 text-xs grid grid-cols-12 items-center gap-2 transition-all select-none group ${
                        isDragging
                          ? 'opacity-40 bg-indigo-50/70 border-2 border-dashed border-indigo-400 scale-[0.99]'
                          : isDragOver
                          ? 'bg-indigo-50 border-t-2 border-indigo-600 ring-2 ring-indigo-400/30 shadow-xs'
                          : 'hover:bg-slate-50/70 bg-white'
                      }`}
                    >
                      {/* Col 1: Drag handle & Position badge */}
                      <div className="col-span-1 flex items-center justify-center gap-1.5">
                        <div
                          className={`p-1 rounded transition-colors ${
                            permissions.canManageCollections
                              ? 'cursor-grab active:cursor-grabbing text-slate-400 group-hover:text-indigo-600 hover:bg-indigo-50'
                              : 'text-slate-300 cursor-not-allowed'
                          }`}
                          title={permissions.canManageCollections ? 'Tahan dan geser (drag) untuk memindahkan urutan kolom' : 'Perlu akses Admin'}
                        >
                          <GripVertical className="w-4 h-4" />
                        </div>
                        <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 font-mono text-[10px] font-bold flex items-center justify-center shrink-0 border border-slate-200">
                          {index + 1}
                        </span>
                      </div>

                      {/* Col 2: Field Name & Key */}
                      <div className="col-span-5 space-y-0.5">
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <span>{field.name}</span>
                          {field.isTitleField && (
                            <span className="text-[10px] bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded font-medium border border-indigo-200">
                              Display Field
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400 flex items-center gap-2">
                          <span>key: <code className="text-slate-600">{field.key}</code></span>
                          {field.helpText && (
                            <span className="text-[10px] text-slate-400 italic truncate max-w-[160px]" title={field.helpText}>
                              • {field.helpText}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Col 3: Type */}
                      <div className="col-span-3">
                        {getFieldTypeBadge(field.type)}
                      </div>

                      {/* Col 4: Validation */}
                      <div className="col-span-1 text-slate-600 text-[11px]">
                        {field.required ? (
                          <span className="text-rose-600 font-semibold">Wajib</span>
                        ) : (
                          <span className="text-slate-400">Opsional</span>
                        )}
                      </div>

                      {/* Col 5: Reorder buttons & Action */}
                      <div className="col-span-2 flex items-center justify-end gap-1">
                        {permissions.canManageCollections ? (
                          <>
                            <button
                              type="button"
                              disabled={isFirst || reorderSaving}
                              onClick={() => handleReorderField(index, index - 1)}
                              className={`p-1 rounded transition-colors ${
                                isFirst || reorderSaving
                                  ? 'text-slate-200 cursor-not-allowed'
                                  : 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 cursor-pointer'
                              }`}
                              title="Pindahkan ke atas (Move Up)"
                            >
                              <ChevronUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={isLast || reorderSaving}
                              onClick={() => handleReorderField(index, index + 1)}
                              className={`p-1 rounded transition-colors ${
                                isLast || reorderSaving
                                  ? 'text-slate-200 cursor-not-allowed'
                                  : 'text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 cursor-pointer'
                              }`}
                              title="Pindahkan ke bawah (Move Down)"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                          </>
                        ) : null}

                        {!field.isTitleField && (
                          permissions.canManageCollections ? (
                            <button
                              type="button"
                              onClick={() => handleDeleteField(field.id)}
                              className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer ml-1"
                              title="Hapus kolom"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <span className="p-1 text-slate-300 inline-block" title="Admin only">
                              <Lock className="w-3.5 h-3.5" />
                            </span>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* New Collection Modal */}
      {showNewColModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-slate-900">Create New Collection</h3>
            <p className="text-xs text-slate-500">
              Directus-like schema container that automatically spins up REST endpoints.
            </p>

            <div className="bg-indigo-50 border border-indigo-200/80 rounded-xl p-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                <span className="text-xs text-indigo-900 font-medium">
                  Mau lebih cepat? Gunakan salah satu dari <strong>{READY_TO_USE_TEMPLATES.length} Template Siap Pakai</strong>.
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowNewColModal(false);
                  setShowTemplateModal(true);
                }}
                className="text-xs font-bold text-indigo-600 hover:text-indigo-800 underline shrink-0 cursor-pointer"
              >
                Pilih Template
              </button>
            </div>

            <form onSubmit={handleCreateCollection} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Collection Name</label>
                <input
                  type="text"
                  required
                  value={newColName}
                  onChange={(e) => {
                    setNewColName(e.target.value);
                    if (!newColSlug) {
                      setNewColSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
                    }
                  }}
                  placeholder="e.g. Testimonials, Case Studies"
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">API Endpoint Slug</label>
                <div className="flex items-center text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-500 font-mono">
                  <span>/api/content/</span>
                  <input
                    type="text"
                    required
                    value={newColSlug}
                    onChange={(e) => setNewColSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                    placeholder="testimonials"
                    className="flex-1 bg-transparent text-slate-900 focus:outline-hidden font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Description</label>
                <textarea
                  rows={2}
                  value={newColDesc}
                  onChange={(e) => setNewColDesc(e.target.value)}
                  placeholder="Brief note about the data stored in this model..."
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewColModal(false)}
                  className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-xs"
                >
                  Create Model
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Ready-to-Use Templates Modal */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-5xl w-full max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-gradient-to-r from-indigo-50/80 via-purple-50/40 to-white">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
                  <Sparkles className="w-5 h-5 text-indigo-100" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">Template Skema Siap Pakai</h2>
                    <span className="text-[10px] bg-indigo-100 text-indigo-700 font-bold px-2 py-0.5 rounded-full">
                      {READY_TO_USE_TEMPLATES.length} Presets
                    </span>
                  </div>
                  <p className="text-xs text-slate-500">
                    Pilih skema industri siap pakai dengan kolom, validasi, dan starter document yang terstruktur.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filters Bar: Search & Category Pills */}
            <div className="p-4 border-b border-slate-100 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                {['All', 'Commerce', 'Tech & Docs', 'Marketing', 'Company', 'Support'].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setTemplateCategory(cat)}
                    className={`text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                      templateCategory === cat
                        ? 'bg-indigo-600 text-white shadow-2xs'
                        : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {cat === 'All' ? 'Semua Kategori' : cat}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={templateSearch}
                  onChange={(e) => setTemplateSearch(e.target.value)}
                  placeholder="Cari template atau kolom..."
                  className="w-full text-xs pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-lg focus:outline-hidden focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                />
              </div>
            </div>

            {/* Template Grid */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              {filteredTemplates.length === 0 ? (
                <div className="text-center py-16">
                  <Database className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-slate-700">Tidak ada template yang cocok</p>
                  <p className="text-xs text-slate-400 mt-1">Coba kata kunci pencarian atau kategori lain</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredTemplates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="bg-white rounded-xl border border-slate-200 hover:border-indigo-300 hover:shadow-md transition-all p-5 flex flex-col justify-between group space-y-4"
                    >
                      <div className="space-y-3">
                        {/* Top row */}
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-lg bg-slate-100 group-hover:bg-indigo-50 flex items-center justify-center transition-colors">
                              {getTemplateIcon(tpl.icon)}
                            </div>
                            <div>
                              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                {tpl.category}
                              </span>
                              <div className="text-xs font-mono text-slate-500">/{tpl.slug}</div>
                            </div>
                          </div>
                          <span className="text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full flex items-center gap-1">
                            <span>✓ Starter Item</span>
                          </span>
                        </div>

                        {/* Title & Desc */}
                        <div>
                          <h4 className="text-sm font-bold text-slate-900 group-hover:text-indigo-600 transition-colors">
                            {tpl.name}
                          </h4>
                          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                            {tpl.description}
                          </p>
                        </div>

                        {/* Field tags */}
                        <div className="space-y-1.5 pt-1">
                          <div className="flex items-center justify-between text-[11px] text-slate-400 font-medium">
                            <span>Struktur Kolom ({tpl.fields.length}):</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {tpl.fields.slice(0, 5).map((f) => (
                              <span
                                key={f.id}
                                className="text-[10px] font-mono bg-slate-50 text-slate-600 border border-slate-200 px-2 py-0.5 rounded"
                              >
                                {f.name}
                              </span>
                            ))}
                            {tpl.fields.length > 5 && (
                              <span className="text-[10px] font-mono text-slate-400 px-1 py-0.5">
                                +{tpl.fields.length - 5} lainnya
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Card actions */}
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setPreviewTemplate(tpl)}
                          className="flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 font-medium px-2.5 py-1.5 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Lihat Kolom</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setSelectedTemplateForUse(tpl);
                            setTplCustomName(tpl.name);
                            setTplCustomSlug(tpl.slug);
                            setTplIncludeSeed(true);
                          }}
                          className="flex items-center gap-1 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg shadow-2xs transition-colors cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Gunakan Template</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-xs text-slate-500">
              <span>Semua skema template siap diedit dan diexpose ke REST API publik secara otomatis.</span>
              <button
                type="button"
                onClick={() => setShowTemplateModal(false)}
                className="px-3.5 py-1.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg font-medium text-slate-700 cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Template Schema Preview Modal */}
      {previewTemplate && (
        <div className="fixed inset-0 z-60 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-indigo-50 flex items-center justify-center">
                  {getTemplateIcon(previewTemplate.icon)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">{previewTemplate.name}</h3>
                  <p className="text-xs text-slate-500">/{previewTemplate.slug} • {previewTemplate.fields.length} Fields</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewTemplate(null)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-lg hover:bg-slate-200/60 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
              <p className="text-xs text-slate-600">{previewTemplate.description}</p>

              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                  Daftar Kolom Skema
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-xs">
                  {previewTemplate.fields.map((f) => (
                    <div key={f.id} className="p-3 bg-white flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-slate-900 flex items-center gap-2">
                          <span>{f.name}</span>
                          {f.required && <span className="text-[10px] text-rose-600 font-bold">Wajib</span>}
                        </div>
                        <div className="font-mono text-[11px] text-slate-400">key: {f.key}</div>
                        {f.helpText && <div className="text-[11px] text-slate-400 mt-0.5">{f.helpText}</div>}
                      </div>
                      <div>{getFieldTypeBadge(f.type)}</div>
                    </div>
                  ))}
                </div>
              </div>

              {previewTemplate.seedItems && previewTemplate.seedItems.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">
                    Contoh Dokumen Starter
                  </h4>
                  <div className="bg-slate-950 text-slate-200 p-3.5 rounded-xl font-mono text-[11px] overflow-x-auto max-h-48 leading-relaxed">
                    <pre>{JSON.stringify(previewTemplate.seedItems[0].data, null, 2)}</pre>
                  </div>
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreviewTemplate(null)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-200/60 rounded-lg font-medium cursor-pointer"
              >
                Kembali
              </button>
              <button
                type="button"
                onClick={() => {
                  const tpl = previewTemplate;
                  setPreviewTemplate(null);
                  setSelectedTemplateForUse(tpl);
                  setTplCustomName(tpl.name);
                  setTplCustomSlug(tpl.slug);
                  setTplIncludeSeed(true);
                }}
                className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-xs cursor-pointer"
              >
                Gunakan Template Ini
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Selected Template Customizer / Confirmation Modal */}
      {selectedTemplateForUse && (
        <div className="fixed inset-0 z-70 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 flex items-center justify-center">
                {getTemplateIcon(selectedTemplateForUse.icon)}
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Aktifkan Template</h3>
                <p className="text-xs text-slate-500">Sesuaikan nama & slug sebelum membuat koleksi</p>
              </div>
            </div>

            <div className="space-y-3.5 pt-1">
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Nama Koleksi</label>
                <input
                  type="text"
                  required
                  value={tplCustomName}
                  onChange={(e) => setTplCustomName(e.target.value)}
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Slug Endpoint API</label>
                <div className="flex items-center text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-500 font-mono">
                  <span>/api/content/</span>
                  <input
                    type="text"
                    required
                    value={tplCustomSlug}
                    onChange={(e) => setTplCustomSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                    className="flex-1 bg-transparent text-slate-900 focus:outline-hidden font-bold"
                  />
                </div>
              </div>

              <div className="bg-indigo-50/70 border border-indigo-100 rounded-xl p-3">
                <label className="flex items-start gap-2 text-xs font-medium text-indigo-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tplIncludeSeed}
                    onChange={(e) => setTplIncludeSeed(e.target.checked)}
                    className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500 mt-0.5 shrink-0"
                  />
                  <span>
                    <strong>Sertakan dokumen starter contoh</strong> (1 item siap diedit dengan data lengkap untuk preview langsung).
                  </span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setSelectedTemplateForUse(null)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => handleApplyTemplate(selectedTemplateForUse)}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-xs flex items-center gap-1.5 cursor-pointer"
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
