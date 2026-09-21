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

    // Ready- Templates state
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

    // Apply a ready- template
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
            text: { label: 'String', color: 'bg-ink text-paper border-ink' },
            textarea: { label: 'Long Text', color: 'bg-wash text-ink border-rule' },
            markdown: { label: 'Markdown', color: 'bg-paper text-ink border-rule' },
            number: { label: 'Number', color: 'bg-ink text-paper border-ink' },
            boolean: { label: 'Boolean', color: 'bg-ink text-paper border-accent' },
            date: { label: 'DateTime', color: 'bg-accent text-paper border-accent' },
            select: { label: 'Enum / Select', color: 'bg-accent text-paper border-accent' },
            image: { label: 'Media URL', color: 'bg-ink text-paper border-ink' },
            slug: { label: 'Slug', color: 'bg-ink text-paper border-ink' },
            json: { label: 'JSON Object', color: 'bg-wash text-ink border-rule' }
        };
        const info = map[type] || { label: type, color: 'bg-wash text-ink border-rule' };
        return (
            <span className={`text-[10px] font-mono font-medium px-2 py-0.5 rounded border ${info.color}`}>
                {info.label}
            </span>
        );
    };

    const getTemplateIcon = (iconName: string) => {
        switch (iconName) {
            case 'ShoppingBag': return <ShoppingBag className="w-4 h-4 text-ink" />;
            case 'BookOpen': return <BookOpen className="w-4 h-4 text-accent" />;
            case 'Calendar': return <Calendar className="w-4 h-4 text-accent" />;
            case 'MessageSquare': return <MessageSquare className="w-4 h-4 text-accent" />;
            case 'Briefcase': return <Briefcase className="w-4 h-4 text-ink" />;
            case 'HelpCircle': return <HelpCircle className="w-4 h-4 text-accent" />;
            case 'Users': return <Users className="w-4 h-4 text-ink" />;
            default: return <Database className="w-4 h-4 text-accent" />;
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
                <div className="mb-6 p-4 bg-ink border border-ink text-xs text-paper flex items-center justify-between ">
                    <div className="flex items-center gap-2.5">
                        <CheckCircle2 className="w-4 h-4 text-ink shrink-0" />
                        <span className="font-semibold">{templateToast}</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setTemplateToast(null)}
                        className="text-ink hover:text-ink font-bold ml-2 cursor-pointer"
                    >
                        ✕
                    </button>
                </div>
            )}

            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
                <div>
                    <h1 className="text-xl font-bold text-ink flex items-center gap-2">
                        <Database className="w-5 h-5 text-accent" />
                        <span>Data Studio (Schema & Collection Builder)</span>
                    </h1>
                    <p className="text-xs text-ink-soft mt-1">
                        Build custom data structures like Directus. All changes dynamically expose REST API endpoints.
                    </p>
                </div>

                <div className="flex items-center gap-2.5">
                    {onOpenTemplateLibrary ? (
                        <button
                            type="button"
                            onClick={onOpenTemplateLibrary}
                            className="flex items-center gap-1.5 bg-ink hover:bg-accent text-paper px-3.5 py-2 text-xs font-semibold transition-all cursor-pointer"
                        >
                            <Sparkles className="w-4 h-4 text-ink-soft" />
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
                            className="flex items-center gap-1.5 bg-ink hover:bg-accent text-paper px-3.5 py-2 text-xs font-semibold transition-all cursor-pointer"
                        >
                            <Sparkles className="w-4 h-4 text-ink-soft" />
                            <span>Blueprint Library ({READY_TO_USE_TEMPLATES.length})</span>
                        </button>
                    )}

                    {permissions.canManageCollections ? (
                        <button
                            type="button"
                            onClick={() => setShowNewColModal(true)}
                            className="flex items-center gap-1.5 bg-paper hover:bg-paper text-ink border border-rule px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                        >
                            <Plus className="w-4 h-4" />
                            <span>Custom Model</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={() => setShowRoleModal(true)}
                            className="flex items-center gap-1.5 bg-wash hover:bg-wash text-ink-soft border border-rule px-3.5 py-2 text-xs font-medium cursor-pointer"
                            title="Creating collections requires Admin role"
                        >
                            <Lock className="w-3.5 h-3.5 text-ink-faint" />
                            <span>Custom (Admin)</span>
                        </button>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
                {/* Left Column: List of Collections */}
                <div className="lg:col-span-1 space-y-4">
                    <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-ink-faint px-1">
                        <span>Active Schemas</span>
                        <span className="font-mono text-[11px] text-ink-soft">{collections.length}</span>
                    </div>

                    <div className="space-y-1.5">
                        {collections.map((col) => {
                            const isActive = col.id === activeCollection?.id;
                            return (
                                <button
                                    key={col.id}
                                    onClick={() => setSelectedColId(col.id)}
                                    className={`w-full flex items-center justify-between p-3 border text-left transition-all cursor-pointer ${isActive
                                            ? 'bg-paper border-accent ring-2 ring-accent-soft'
                                            : 'bg-paper border-rule hover:border-rule'
                                        }`}
                                >
                                    <div>
                                        <div className="font-semibold text-xs text-ink">{col.name}</div>
                                        <div className="font-mono text-[11px] text-ink-faint">/{col.slug}</div>
                                    </div>
                                    <span className="text-[10px] bg-wash text-ink-soft px-2 py-0.5 font-medium">
                                        {col.fields.length} fields
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    {/* Preset Library Quick Promo */}
                    <div className="p-4 bg-paper border border-rule space-y-2.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                            <Sparkles className="w-3.5 h-3.5 text-accent" />
                            <span>Template Skema Siap Pakai</span>
                        </div>
                        <p className="text-[11px] text-ink-soft leading-relaxed">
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
                            className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-ink hover:text-ink bg-paper hover:bg-paper py-2 px-3 border border-rule transition-colors cursor-pointer"
                        >
                            <span>Buka Template Library</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                    </div>
                </div>

                {/* Right Column: Schema Field Builder */}
                <div className="lg:col-span-3 space-y-6">
                    {activeCollection && (
                        <div className="bg-paper border border-rule p-6 space-y-6">
                            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-5">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h2 className="text-lg font-bold text-ink">{activeCollection.name}</h2>
                                        <span className="text-xs font-mono bg-wash text-ink px-2 py-0.5 rounded">
                                            slug: {activeCollection.slug}
                                        </span>
                                    </div>
                                    <p className="text-xs text-ink-soft mt-1">
                                        {activeCollection.description || 'Dynamic collection schema.'}
                                    </p>
                                </div>

                                <div className="flex items-center gap-2">
                                    {permissions.canManageCollections ? (
                                        <button
                                            type="button"
                                            onClick={() => setShowAddField(true)}
                                            className="flex items-center gap-1.5 bg-paper hover:bg-wash text-ink px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer"
                                        >
                                            <Plus className="w-3.5 h-3.5" />
                                            <span>Add Field</span>
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => setShowRoleModal(true)}
                                            className="flex items-center gap-1.5 bg-wash text-ink-faint px-3 py-1.5 text-xs font-medium cursor-pointer border border-rule"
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
                                                className="p-1.5 text-accent hover:bg-accent hover:text-paper border border-rule cursor-pointer transition-colors"
                                                title="Delete collection"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => setShowRoleModal(true)}
                                                className="p-1.5 text-ink-faint bg-wash/70 border border-rule cursor-pointer"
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
                                <form onSubmit={handleAddField} className="bg-paper p-4 border border-rule space-y-4">
                                    <div className="flex items-center justify-between">
                                        <h4 className="text-xs font-bold text-ink">Define New Schema Field</h4>
                                        <button
                                            type="button"
                                            onClick={() => setShowAddField(false)}
                                            className="text-xs text-ink-faint hover:text-ink-soft"
                                        >
                                            Cancel
                                        </button>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                        <div>
                                            <label className="text-[11px] font-semibold text-ink block mb-1">Field Label</label>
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
                                                className="w-full text-xs bg-paper border border-rule p-2 text-ink focus:outline-hidden focus:border-accent"
                                            />
                                        </div>

                                        <div>
                                            <label className="text-[11px] font-semibold text-ink block mb-1">JSON Key</label>
                                            <input
                                                type="text"
                                                required
                                                value={fieldKey}
                                                onChange={(e) => setFieldKey(e.target.value)}
                                                placeholder="e.g. subtitle"
                                                className="w-full font-mono text-xs bg-paper border border-rule p-2 text-ink focus:outline-hidden focus:border-accent"
                                            />
                                        </div>

                                        <div>
                                            <label className="text-[11px] font-semibold text-ink block mb-1">Field Type</label>
                                            <select
                                                value={fieldType}
                                                onChange={(e) => setFieldType(e.target.value as FieldType)}
                                                className="w-full text-xs bg-paper border border-rule p-2 text-ink focus:outline-hidden"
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
                                        <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={fieldRequired}
                                                onChange={(e) => setFieldRequired(e.target.checked)}
                                                className="rounded text-accent focus:border-accent"
                                            />
                                            <span>Required Field</span>
                                        </label>
                                        <input
                                            type="text"
                                            value={fieldHelp}
                                            onChange={(e) => setFieldHelp(e.target.value)}
                                            placeholder="Helper tooltip text (optional)"
                                            className="flex-1 text-xs bg-paper border border-rule p-1.5 text-ink"
                                        />
                                        <button
                                            type="submit"
                                            className="bg-ink hover:bg-accent text-paper px-4 py-1.5 text-xs font-semibold "
                                        >
                                            Save Field
                                        </button>
                                    </div>
                                </form>
                            )}

                            {/* Reorder Notification Toast */}
                            {reorderNotice && (
                                <div className="bg-ink border border-ink text-paper text-xs px-3.5 py-2.5 flex items-center justify-between gap-2 animate-in fade-in duration-150 ">
                                    <div className="flex items-center gap-2">
                                        <CheckCircle2 className="w-4 h-4 text-ink shrink-0" />
                                        <span className="font-medium">{reorderNotice}</span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setReorderNotice(null)}
                                        className="text-ink hover:text-ink font-bold text-xs cursor-pointer"
                                    >
                                        ✕
                                    </button>
                                </div>
                            )}

                            {/* Form Structure & Reorder Header Bar */}
                            <div className="flex flex-wrap items-center justify-between gap-3 bg-paper/90 p-3.5 border border-rule/80">
                                <div className="flex items-center gap-2.5">
                                    <div className="w-8 h-8 bg-wash text-ink flex items-center justify-center shrink-0">
                                        <GripVertical className="w-4 h-4" />
                                    </div>
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span className="text-xs font-bold text-ink">Urutan Kolom & Struktur Visual Form</span>
                                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-paper bg-ink border border-ink px-2 py-0.5 ">
                                                <span className="w-1.5 h-1.5 bg-ink animate-pulse"></span>
                                                Live Sync Editor
                                            </span>
                                        </div>
                                        <p className="text-[11px] text-ink-soft">
                                            Tahan dan geser handle <strong className="text-ink font-mono">⠿</strong> atau gunakan panah ▲▼ untuk mengatur urutan input formulir editor.
                                        </p>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setShowFormPreview(!showFormPreview)}
                                        className={`flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 border transition-colors cursor-pointer ${showFormPreview
                                                ? 'bg-ink text-paper border-ink '
                                                : 'bg-paper text-ink border-rule hover:bg-wash'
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
                                <div className="bg-ink p-5 text-paper space-y-4 border border-rule animate-in fade-in duration-150">
                                    <div className="flex items-center justify-between border-b border-rule/80 pb-3">
                                        <div className="flex items-center gap-2">
                                            <LayoutList className="w-4 h-4 text-accent" />
                                            <div>
                                                <h4 className="text-xs font-bold text-paper">
                                                    Simulasi Tampilan Visual Formulir Editor: <span className="font-mono text-accent">/{activeCollection.slug}</span>
                                                </h4>
                                                <p className="text-[11px] text-ink-faint">
                                                    Berikut adalah urutan input yang akan dilihat penulis konten di <strong>Content Editor</strong> saat membuat/mengedit dokumen.
                                                </p>
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setShowFormPreview(false)}
                                            className="text-ink-faint hover:text-paper text-xs font-medium cursor-pointer"
                                        >
                                            ✕ Tutup
                                        </button>
                                    </div>

                                    <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                                        {activeCollection.fields.map((field, idx) => (
                                            <div
                                                key={field.id}
                                                className="bg-ink/80 border border-rule p-3.5 space-y-1.5 relative group hover:border-accent transition-colors"
                                            >
                                                <div className="flex items-center justify-between">
                                                    <div className="flex items-center gap-2">
                                                        <span className="w-5 h-5 bg-accent/10 text-accent border border-rule text-[10px] font-mono font-bold flex items-center justify-center">
                                                            {idx + 1}
                                                        </span>
                                                        <span className="text-xs font-bold text-paper">
                                                            {field.name}
                                                            {field.required && <span className="text-accent ml-1">*</span>}
                                                        </span>
                                                        {field.isTitleField && (
                                                            <span className="text-[10px] bg-ink text-accent border border-ink px-1.5 py-0.2 rounded font-medium">
                                                                Title Anchor
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-[10px] font-mono text-ink-faint">key: {field.key}</span>
                                                        <span className="text-[10px] bg-ink-soft text-ink-faint px-2 py-0.5 rounded font-mono">
                                                            {field.type}
                                                        </span>
                                                    </div>
                                                </div>

                                                {/* Mock Input Widget Preview */}
                                                <div className="mt-1">
                                                    {field.type === 'markdown' ? (
                                                        <div className="bg-ink/90 border border-rule/80 p-2.5 text-xs text-ink-faint space-y-1.5 font-mono">
                                                            <div className="flex items-center gap-2 border-b border-rule pb-1 text-[10px] text-ink-soft">
                                                                <span className="font-bold">B</span>
                                                                <span className="italic">I</span>
                                                                <span>H1</span>
                                                                <span>H2</span>
                                                                <span>Quote</span>
                                                                <span>Code</span>
                                                                <span>List</span>
                                                            </div>
                                                            <div className="text-ink-soft text-[11px]">Markdown content editor placeholder...</div>
                                                        </div>
                                                    ) : field.type === 'textarea' ? (
                                                        <div className="bg-ink/90 border border-rule/80 p-2.5 text-xs text-ink-soft h-14">
                                                            Multi-line text input field...
                                                        </div>
                                                    ) : field.type === 'image' ? (
                                                        <div className="bg-ink/90 border border-dashed border-rule p-3 text-xs text-ink-faint flex items-center justify-center gap-2">
                                                            <ImageIcon className="w-4 h-4 text-accent" />
                                                            <span>Media Library picker & URL preview</span>
                                                        </div>
                                                    ) : field.type === 'boolean' ? (
                                                        <div className="bg-ink/90 border border-rule/80 p-2 flex items-center justify-between text-xs text-ink-faint">
                                                            <span>Toggle {field.name}</span>
                                                            <div className="w-8 h-4 bg-ink p-0.5 flex justify-end">
                                                                <div className="w-3 h-3 bg-paper "></div>
                                                            </div>
                                                        </div>
                                                    ) : field.type === 'select' ? (
                                                        <div className="bg-ink/90 border border-rule/80 p-2 text-xs text-ink-faint flex items-center justify-between">
                                                            <span>Pilih opsi dropdown...</span>
                                                            <span className="text-ink-soft">▼</span>
                                                        </div>
                                                    ) : (
                                                        <div className="bg-ink/90 border border-rule/80 p-2 text-xs text-ink-soft">
                                                            Input {field.name}...
                                                        </div>
                                                    )}
                                                </div>

                                                {field.helpText && (
                                                    <div className="text-[10px] text-ink-faint italic">
                                                        💡 {field.helpText}
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                    </div>

                                    <div className="text-[11px] text-ink-faint pt-2 border-t border-rule/80 flex items-center justify-between">
                                        <span>Perubahan urutan di tabel bawah langsung mengubah posisi komponen di atas.</span>
                                        <span className="text-accent font-semibold">{activeCollection.fields.length} Input Fields</span>
                                    </div>
                                </div>
                            )}

                            {/* Fields Table with Drag & Drop */}
                            <div className="divide-y divide-rule border border-rule overflow-hidden ">
                                <div className="bg-paper px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-ink-soft grid grid-cols-12 items-center gap-2">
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
                                            className={`px-4 py-3 text-xs grid grid-cols-12 items-center gap-2 transition-all select-none group ${isDragging
                                                    ? 'opacity-40 bg-paper border-2 border-dashed border-rule scale-[0.99]'
                                                    : isDragOver
                                                        ? 'bg-paper border-t-2 border-ink ring-2 ring-accent-soft '
                                                        : 'hover:bg-paper/70 bg-paper'
                                                }`}
                                        >
                                            {/* Col 1: Drag handle & Position badge */}
                                            <div className="col-span-1 flex items-center justify-center gap-1.5">
                                                <div
                                                    className={`p-1 rounded transition-colors ${permissions.canManageCollections
                                                            ? 'cursor-grab active:cursor-grabbing text-ink-faint group-hover:text-accent hover:bg-paper'
                                                            : 'text-ink-faint cursor-not-allowed'
                                                        }`}
                                                    title={permissions.canManageCollections ? 'Tahan dan geser (drag) untuk memindahkan urutan kolom' : 'Perlu akses Admin'}
                                                >
                                                    <GripVertical className="w-4 h-4" />
                                                </div>
                                                <span className="w-5 h-5 bg-wash text-ink-soft font-mono text-[10px] font-bold flex items-center justify-center shrink-0 border border-rule">
                                                    {index + 1}
                                                </span>
                                            </div>

                                            {/* Col 2: Field Name & Key */}
                                            <div className="col-span-5 space-y-0.5">
                                                <div className="font-semibold text-ink flex items-center gap-1.5">
                                                    <span>{field.name}</span>
                                                    {field.isTitleField && (
                                                        <span className="text-[10px] bg-paper text-ink px-1.5 py-0.2 rounded font-medium border border-rule">
                                                            Display Field
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="font-mono text-[11px] text-ink-faint flex items-center gap-2">
                                                    <span>key: <code className="text-ink-soft">{field.key}</code></span>
                                                    {field.helpText && (
                                                        <span className="text-[10px] text-ink-faint italic truncate max-w-[160px]" title={field.helpText}>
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
                                            <div className="col-span-1 text-ink-soft text-[11px]">
                                                {field.required ? (
                                                    <span className="text-accent font-semibold">Wajib</span>
                                                ) : (
                                                    <span className="text-ink-faint">Opsional</span>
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
                                                            className={`p-1 rounded transition-colors ${isFirst || reorderSaving
                                                                    ? 'text-paper cursor-not-allowed'
                                                                    : 'text-ink-faint hover:text-accent hover:bg-paper cursor-pointer'
                                                                }`}
                                                            title="Pindahkan ke atas (Move Up)"
                                                        >
                                                            <ChevronUp className="w-4 h-4" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            disabled={isLast || reorderSaving}
                                                            onClick={() => handleReorderField(index, index + 1)}
                                                            className={`p-1 rounded transition-colors ${isLast || reorderSaving
                                                                    ? 'text-paper cursor-not-allowed'
                                                                    : 'text-ink-faint hover:text-accent hover:bg-paper cursor-pointer'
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
                                                            className="p-1 text-ink-faint hover:text-accent hover:bg-accent hover:text-paper hover:text-paper rounded cursor-pointer ml-1"
                                                            title="Hapus kolom"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                    ) : (
                                                        <span className="p-1 text-ink-faint inline-block" title="Admin only">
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
                <div className="fixed inset-0 z-50 bg-ink/40 backdrop-blur-xs flex items-center justify-center p-4">
                    <div className="bg-paper max-w-md w-full p-6 space-y-4">
                        <h3 className="text-base font-bold text-ink">Create New Collection</h3>
                        <p className="text-xs text-ink-soft">
                            Directus-like schema container that automatically spins up REST endpoints.
                        </p>

                        <div className="bg-paper border border-rule p-3 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <Sparkles className="w-4 h-4 text-accent shrink-0" />
                                <span className="text-xs text-ink font-medium">
                                    Mau lebih cepat? Gunakan salah satu dari <strong>{READY_TO_USE_TEMPLATES.length} Template Siap Pakai</strong>.
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setShowNewColModal(false);
                                    setShowTemplateModal(true);
                                }}
                                className="text-xs font-bold text-accent hover:text-ink underline shrink-0 cursor-pointer"
                            >
                                Pilih Template
                            </button>
                        </div>

                        <form onSubmit={handleCreateCollection} className="space-y-4">
                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">Collection Name</label>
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
                                    className="w-full text-xs bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent"
                                />
                            </div>

                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">API Endpoint Slug</label>
                                <div className="flex items-center text-xs bg-paper border border-rule p-2 text-ink-soft font-mono">
                                    <span>/api/content/</span>
                                    <input
                                        type="text"
                                        required
                                        value={newColSlug}
                                        onChange={(e) => setNewColSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                                        placeholder="testimonials"
                                        className="flex-1 bg-transparent text-ink focus:outline-hidden font-bold"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">Description</label>
                                <textarea
                                    rows={2}
                                    value={newColDesc}
                                    onChange={(e) => setNewColDesc(e.target.value)}
                                    placeholder="Brief note about the data stored in this model..."
                                    className="w-full text-xs bg-paper border border-rule p-2 text-ink focus:outline-hidden focus:border-accent"
                                />
                            </div>

                            <div className="flex items-center justify-end gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setShowNewColModal(false)}
                                    className="px-3.5 py-1.5 text-xs text-ink-soft hover:bg-wash font-medium"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="px-4 py-1.5 bg-ink hover:bg-accent text-paper text-xs font-semibold "
                                >
                                    Create Model
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
            {/* Ready- Templates Modal */}
            {showTemplateModal && (
                <div className="fixed inset-0 z-50 bg-ink/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
                    <div className="bg-paper max-w-5xl w-full max-h-[92vh] flex flex-col border border-rule overflow-hidden">
                        {/* Modal Header */}
                        <div className="p-5 border-b border-rule flex items-center justify-between bg-paper">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 bg-ink text-paper flex items-center justify-center ">
                                    <Sparkles className="w-5 h-5 text-ink-faint" />
                                </div>
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h2 className="text-base font-bold text-ink">Template Skema Siap Pakai</h2>
                                        <span className="text-[10px] bg-wash text-ink font-bold px-2 py-0.5 ">
                                            {READY_TO_USE_TEMPLATES.length} Presets
                                        </span>
                                    </div>
                                    <p className="text-xs text-ink-soft">
                                        Pilih skema industri siap pakai dengan kolom, validasi, dan starter document yang terstruktur.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowTemplateModal(false)}
                                className="text-ink-faint hover:text-ink-soft p-1.5 hover:bg-wash cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Filters Bar: Search & Category Pills */}
                        <div className="p-4 border-b border-rule bg-paper/50 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
                                {['All', 'Commerce', 'Tech & Docs', 'Marketing', 'Company', 'Support'].map((cat) => (
                                    <button
                                        key={cat}
                                        type="button"
                                        onClick={() => setTemplateCategory(cat)}
                                        className={`text-xs font-semibold px-3 py-1.5 transition-colors cursor-pointer shrink-0 ${templateCategory === cat
                                                ? 'bg-ink text-paper '
                                                : 'bg-paper text-ink-soft border border-rule hover:bg-wash'
                                            }`}
                                    >
                                        {cat === 'All' ? 'Semua Kategori' : cat}
                                    </button>
                                ))}
                            </div>

                            <div className="relative w-full sm:w-64">
                                <Search className="w-4 h-4 text-ink-faint absolute left-3 top-2.5" />
                                <input
                                    type="text"
                                    value={templateSearch}
                                    onChange={(e) => setTemplateSearch(e.target.value)}
                                    placeholder="Cari template atau kolom..."
                                    className="w-full text-xs pl-9 pr-3 py-2 bg-paper border border-rule focus:outline-hidden focus:border-accent focus:border-accent"
                                />
                            </div>
                        </div>

                        {/* Template Grid */}
                        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
                            {filteredTemplates.length === 0 ? (
                                <div className="text-center py-16">
                                    <Database className="w-10 h-10 text-ink-faint mx-auto mb-2" />
                                    <p className="text-sm font-semibold text-ink">Tidak ada template yang cocok</p>
                                    <p className="text-xs text-ink-soft mt-1">Coba kata kunci pencarian atau kategori lain</p>
                                </div>
                            ) : (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {filteredTemplates.map((tpl) => (
                                        <div
                                            key={tpl.id}
                                            className="bg-paper border border-rule hover:border-ink transition-all p-5 flex flex-col justify-between group space-y-4"
                                        >
                                            <div className="space-y-3">
                                                {/* Top row */}
                                                <div className="flex items-center justify-between">
                                                    <div className="flex items-center gap-2.5">
                                                        <div className="w-9 h-9 bg-wash group-hover:bg-paper flex items-center justify-center transition-colors">
                                                            {getTemplateIcon(tpl.icon)}
                                                        </div>
                                                        <div>
                                                            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-faint">
                                                                {tpl.category}
                                                            </span>
                                                            <div className="text-xs font-mono text-ink-soft">/{tpl.slug}</div>
                                                        </div>
                                                    </div>
                                                    <span className="text-[10px] font-semibold bg-ink text-paper border border-ink px-2 py-0.5 flex items-center gap-1">
                                                        <span>✓ Starter Item</span>
                                                    </span>
                                                </div>

                                                {/* Title & Desc */}
                                                <div>
                                                    <h4 className="text-sm font-bold text-ink group-hover:text-accent transition-colors">
                                                        {tpl.name}
                                                    </h4>
                                                    <p className="text-xs text-ink-soft mt-1 leading-relaxed">
                                                        {tpl.description}
                                                    </p>
                                                </div>

                                                {/* Field tags */}
                                                <div className="space-y-1.5 pt-1">
                                                    <div className="flex items-center justify-between text-[11px] text-ink-faint font-medium">
                                                        <span>Struktur Kolom ({tpl.fields.length}):</span>
                                                    </div>
                                                    <div className="flex flex-wrap gap-1">
                                                        {tpl.fields.slice(0, 5).map((f) => (
                                                            <span
                                                                key={f.id}
                                                                className="text-[10px] font-mono bg-paper text-ink-soft border border-rule px-2 py-0.5 rounded"
                                                            >
                                                                {f.name}
                                                            </span>
                                                        ))}
                                                        {tpl.fields.length > 5 && (
                                                            <span className="text-[10px] font-mono text-ink-faint px-1 py-0.5">
                                                                +{tpl.fields.length - 5} lainnya
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Card actions */}
                                            <div className="pt-3 border-t border-rule flex items-center justify-between gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setPreviewTemplate(tpl)}
                                                    className="flex items-center gap-1 text-xs text-ink-soft hover:text-ink font-medium px-2.5 py-1.5 hover:bg-wash transition-colors cursor-pointer"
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
                                                    className="flex items-center gap-1 bg-ink hover:bg-accent text-paper text-xs font-semibold px-3 py-1.5 transition-colors cursor-pointer"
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
                        <div className="p-4 border-t border-rule bg-paper flex items-center justify-between text-xs text-ink-soft">
                            <span>Semua skema template siap diedit dan diexpose ke REST API publik secara otomatis.</span>
                            <button
                                type="button"
                                onClick={() => setShowTemplateModal(false)}
                                className="px-3.5 py-1.5 bg-paper border border-rule hover:bg-wash font-medium text-ink cursor-pointer"
                            >
                                Tutup
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Template Schema Preview Modal */}
            {previewTemplate && (
                <div className="fixed inset-0 z-60 bg-ink/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
                    <div className="bg-paper max-w-2xl w-full max-h-[88vh] flex flex-col border border-rule overflow-hidden">
                        <div className="p-4 sm:p-5 border-b border-rule flex items-center justify-between bg-paper">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 bg-paper flex items-center justify-center">
                                    {getTemplateIcon(previewTemplate.icon)}
                                </div>
                                <div>
                                    <h3 className="text-sm font-bold text-ink">{previewTemplate.name}</h3>
                                    <p className="text-xs text-ink-soft">/{previewTemplate.slug} • {previewTemplate.fields.length} Fields</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setPreviewTemplate(null)}
                                className="text-ink-faint hover:text-ink-soft p-1.5 hover:bg-wash/60 cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                            <p className="text-xs text-ink-soft">{previewTemplate.description}</p>

                            <div>
                                <h4 className="text-xs font-bold uppercase tracking-wider text-ink-faint mb-2">
                                    Daftar Kolom Skema
                                </h4>
                                <div className="divide-y divide-rule border border-rule overflow-hidden text-xs">
                                    {previewTemplate.fields.map((f) => (
                                        <div key={f.id} className="p-3 bg-paper flex items-center justify-between">
                                            <div>
                                                <div className="font-semibold text-ink flex items-center gap-2">
                                                    <span>{f.name}</span>
                                                    {f.required && <span className="text-[10px] text-accent font-bold">Wajib</span>}
                                                </div>
                                                <div className="font-mono text-[11px] text-ink-faint">key: {f.key}</div>
                                                {f.helpText && <div className="text-[11px] text-ink-soft mt-0.5">{f.helpText}</div>}
                                            </div>
                                            <div>{getFieldTypeBadge(f.type)}</div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {previewTemplate.seedItems && previewTemplate.seedItems.length > 0 && (
                                <div>
                                    <h4 className="text-xs font-bold uppercase tracking-wider text-ink-faint mb-2">
                                        Contoh Dokumen Starter
                                    </h4>
                                    <div className="bg-ink text-paper p-3.5 font-mono text-[11px] overflow-x-auto max-h-48 leading-relaxed">
                                        <pre>{JSON.stringify(previewTemplate.seedItems[0].data, null, 2)}</pre>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="p-4 border-t border-rule bg-paper flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setPreviewTemplate(null)}
                                className="px-3.5 py-1.5 text-xs text-ink-soft hover:bg-wash/60 font-medium cursor-pointer"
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
                                className="px-4 py-1.5 bg-ink hover:bg-accent text-paper text-xs font-semibold cursor-pointer"
                            >
                                Gunakan Template Ini
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Selected Template Customizer / Confirmation Modal */}
            {selectedTemplateForUse && (
                <div className="fixed inset-0 z-70 bg-ink/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
                    <div className="bg-paper max-w-md w-full p-6 border border-rule space-y-4">
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-paper flex items-center justify-center">
                                {getTemplateIcon(selectedTemplateForUse.icon)}
                            </div>
                            <div>
                                <h3 className="text-base font-bold text-ink">Aktifkan Template</h3>
                                <p className="text-xs text-ink-soft">Sesuaikan nama & slug sebelum membuat koleksi</p>
                            </div>
                        </div>

                        <div className="space-y-3.5 pt-1">
                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">Nama Koleksi</label>
                                <input
                                    type="text"
                                    required
                                    value={tplCustomName}
                                    onChange={(e) => setTplCustomName(e.target.value)}
                                    className="w-full text-xs bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent"
                                />
                            </div>

                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">Slug Endpoint API</label>
                                <div className="flex items-center text-xs bg-paper border border-rule p-2 text-ink-soft font-mono">
                                    <span>/api/content/</span>
                                    <input
                                        type="text"
                                        required
                                        value={tplCustomSlug}
                                        onChange={(e) => setTplCustomSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                                        className="flex-1 bg-transparent text-ink focus:outline-hidden font-bold"
                                    />
                                </div>
                            </div>

                            <div className="bg-paper border border-rule p-3">
                                <label className="flex items-start gap-2 text-xs font-medium text-ink cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={tplIncludeSeed}
                                        onChange={(e) => setTplIncludeSeed(e.target.checked)}
                                        className="w-4 h-4 text-accent rounded border-rule focus:border-accent mt-0.5 shrink-0"
                                    />
                                    <span>
                                        <strong>Sertakan dokumen starter contoh</strong> (1 item siap diedit dengan data lengkap untuk preview langsung).
                                    </span>
                                </label>
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-rule">
                            <button
                                type="button"
                                onClick={() => setSelectedTemplateForUse(null)}
                                className="px-3.5 py-1.5 text-xs text-ink-soft hover:bg-wash font-medium cursor-pointer"
                            >
                                Batal
                            </button>
                            <button
                                type="button"
                                onClick={() => handleApplyTemplate(selectedTemplateForUse)}
                                className="px-4 py-2 bg-ink hover:bg-accent text-paper text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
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
