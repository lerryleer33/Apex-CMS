import React, { useState } from 'react';
import {
    FileText,
    Plus,
    Search,
    Filter,
    ArrowRight,
    Sparkles,
    ExternalLink,
    Trash2,
    Calendar,
    Layers,
    Database,
    Tag,
    ShoppingBag,
    MoreVertical,
    Code,
    CheckSquare,
    Square,
    MinusSquare,
    Check,
    X,
    RefreshCw,
    CheckCircle2,
    AlertTriangle,
    Lock,
    GripVertical
} from 'lucide-react';
import { CollectionSchema, ContentItem, ContentStatus } from '../types';
import { fieldText } from '../utils/fieldValue';
import { runSeoAudit } from '../utils/seoAuditor';
import { SeoScoreBadge } from './SeoScoreBadge';
import { useAuth } from '../context/AuthContext';
import { BatchOperationsPanel } from './BatchOperationsPanel';
import { findOrderField, orderValue } from '../utils/orderField';

interface ContentStudioProps {
    collections: CollectionSchema[];
    items: ContentItem[];
    selectedCollectionSlug: string;
    setSelectedCollectionSlug: (slug: string) => void;
    onEditItem: (item: ContentItem) => void;
    onNewItem: () => void;
    onDeleteItem: (id: string) => void;
    onBatchStatusUpdate: (ids: string[], newStatus: ContentStatus) => Promise<{ success: boolean; count: number; message?: string }>;
    onBatchDelete: (ids: string[]) => Promise<{ success: boolean; count: number; message?: string }>;
    /** Persist a drag-reordered list; App renumbers the order field. */
    onReorderItems: (ordered: ContentItem[]) => Promise<void>;
    globalSearch: string;
}

export const ContentStudio: React.FC<ContentStudioProps> = ({
    collections,
    items,
    selectedCollectionSlug,
    setSelectedCollectionSlug,
    onEditItem,
    onNewItem,
    onDeleteItem,
    onBatchStatusUpdate,
    onBatchDelete,
    onReorderItems,
    globalSearch
}) => {
    const { role, permissions, setShowRoleModal } = useAuth();
    const [statusFilter, setStatusFilter] = useState<string>('all');

    // Batch selection states
    const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
    const [isBatchModalOpen, setIsBatchModalOpen] = useState(false);
    const [quickBatchLoading, setQuickBatchLoading] = useState(false);
    const [quickFeedback, setQuickFeedback] = useState<string | null>(null);

    const currentCollection = collections.find(c => c.slug === selectedCollectionSlug) || collections[0];
    const orderField = findOrderField(currentCollection);
    const [dragId, setDragId] = useState<string | null>(null);
    const [overId, setOverId] = useState<string | null>(null);
    const [armedId, setArmedId] = useState<string | null>(null);

    const searchKeyword = globalSearch.toLowerCase().trim();

    // Filter items for active collection; a collection with an order field
    // lists in that order, which is the order the site displays.
    const filteredItems = items.filter(item => {
        if (item.collectionSlug !== currentCollection?.slug) return false;
        if (statusFilter !== 'all' && item.status !== statusFilter) return false;
        if (searchKeyword) {
            const title = fieldText(item.data?.title || item.data?.name).toLowerCase();
            const slug = (item.slug || '').toLowerCase();
            const keyword = (item.seo?.focusKeyword || '').toLowerCase();
            return title.includes(searchKeyword) || slug.includes(searchKeyword) || keyword.includes(searchKeyword);
        }
        return true;
    }).sort((a, b) => orderField
        ? orderValue(a.data?.[orderField.key]) - orderValue(b.data?.[orderField.key])
        : 0);

    // Dragging only makes sense over the whole unfiltered list: renumbering
    // a searched/filtered subset would silently reorder items off-screen.
    const canReorder = Boolean(orderField) && permissions.canWriteContent
        && statusFilter === 'all' && !searchKeyword;
    const handleDrop = (targetId: string) => {
        if (!dragId || dragId === targetId) return;
        const from = filteredItems.findIndex(i => i.id === dragId);
        const to = filteredItems.findIndex(i => i.id === targetId);
        if (from < 0 || to < 0) return;
        const next = [...filteredItems];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved);
        void onReorderItems(next);
    };

    // Calculate SEO average for this collection
    const collectionItems = items.filter(i => i.collectionSlug === currentCollection?.slug);
    const avgSeoScore = collectionItems.length
        ? Math.round(collectionItems.reduce((acc, i) => acc + runSeoAudit(i).score, 0) / collectionItems.length)
        : 0;

    const getCollectionIcon = (iconName: string) => {
        switch (iconName) {
            case 'ShoppingBag': return <ShoppingBag className="w-4 h-4" />;
            case 'Tag': return <Tag className="w-4 h-4" />;
            default: return <FileText className="w-4 h-4" />;
        }
    };

    // Selection toggle helpers
    const handleToggleSelectItem = (id: string) => {
        setSelectedItemIds(prev =>
            prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
        );
    };

    const isAllFilteredSelected =
        filteredItems.length > 0 && filteredItems.every(i => selectedItemIds.includes(i.id));
    const isSomeFilteredSelected =
        filteredItems.some(i => selectedItemIds.includes(i.id)) && !isAllFilteredSelected;

    const handleToggleSelectAll = () => {
        if (isAllFilteredSelected) {
            const filteredIdsSet = new Set(filteredItems.map(i => i.id));
            setSelectedItemIds(prev => prev.filter(id => !filteredIdsSet.has(id)));
        } else {
            const filteredIds = filteredItems.map(i => i.id);
            setSelectedItemIds(prev => Array.from(new Set([...prev, ...filteredIds])));
        }
    };

    // Quick Action Handlers from Floating Dock
    const handleQuickStatusUpdate = async (newStatus: ContentStatus) => {
        if (selectedItemIds.length === 0) return;
        if (!permissions.canWriteContent) {
            setShowRoleModal(true);
            return;
        }

        setQuickBatchLoading(true);
        try {
            const res = await onBatchStatusUpdate(selectedItemIds, newStatus);
            if (res.success) {
                setQuickFeedback(`Updated ${res.count} items to '${newStatus}'`);
                setTimeout(() => setQuickFeedback(null), 3500);
            }
        } finally {
            setQuickBatchLoading(false);
        }
    };

    const handleQuickDelete = async () => {
        if (selectedItemIds.length === 0) return;
        if (!permissions.canDeleteContent) {
            setShowRoleModal(true);
            return;
        }

        if (
            confirm(
                `Are you sure you want to permanently delete ${selectedItemIds.length} content item(s)? This action cannot be reversed.`
            )
        ) {
            setQuickBatchLoading(true);
            try {
                const res = await onBatchDelete(selectedItemIds);
                if (res.success) {
                    setQuickFeedback(`Deleted ${res.count} items`);
                    setSelectedItemIds([]);
                    setTimeout(() => setQuickFeedback(null), 3500);
                }
            } finally {
                setQuickBatchLoading(false);
            }
        }
    };

    return (
        <div className="w-full px-4 sm:px-6 lg:px-8 py-6 relative">
            {/* Batch Operations Studio Modal */}
            <BatchOperationsPanel
                isOpen={isBatchModalOpen}
                onClose={() => setIsBatchModalOpen(false)}
                collections={collections}
                items={items}
                selectedCollectionSlug={currentCollection?.slug}
                initialSelectedIds={selectedItemIds}
                onBatchStatusUpdate={onBatchStatusUpdate}
                onBatchDelete={async (ids) => {
                    const res = await onBatchDelete(ids);
                    if (res.success) {
                        setSelectedItemIds(prev => prev.filter(id => !ids.includes(id)));
                    }
                    return res;
                }}
            />

            {/* Quick Feedback Toast */}
            {quickFeedback && (
                <div className="fixed top-20 right-6 z-50 bg-ink text-paper px-4 py-2.5 shadow-editorial-accent text-xs font-mono flex items-center gap-2 animate-in slide-in-">
                    <CheckCircle2 className="w-4 h-4 text-paper shrink-0" />
                    <span className="uppercase tracking-[0.12em]">{quickFeedback}</span>
                </div>
            )}

            {/* Floating Batch Actions Dock (Appears when items are selected) */}
            {selectedItemIds.length > 0 && (
                <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-ink text-paper px-4 py-2.5 shadow-editorial-accent flex flex-wrap items-center gap-2.5 animate-in slide-in-">
                    <div className="flex items-center gap-2 pr-3 border-r border-paper/25 font-mono text-[11px] uppercase tracking-[0.12em]">
                        <CheckSquare className="w-4 h-4 shrink-0" />
                        <span>{selectedItemIds.length} selected</span>
                    </div>

                    {/* Quick Publish */}
                    <button
                        type="button"
                        disabled={quickBatchLoading}
                        onClick={() => handleQuickStatusUpdate('published')}
                        className="btn-editorial px-2.5 py-1 bg-paper text-ink hover:bg-accent hover:text-paper disabled:opacity-50 cursor-pointer"
                        title="Publish all selected items"
                    >
                        Publish ({selectedItemIds.length})
                    </button>

                    {/* Quick Draft */}
                    <button
                        type="button"
                        disabled={quickBatchLoading}
                        onClick={() => handleQuickStatusUpdate('draft')}
                        className="btn-editorial px-2.5 py-1 border border-paper/40 text-paper hover:border-paper disabled:opacity-50 cursor-pointer"
                        title="Move all selected to draft"
                    >
                        Draft ({selectedItemIds.length})
                    </button>

                    {/* Quick Archive */}
                    <button
                        type="button"
                        disabled={quickBatchLoading}
                        onClick={() => handleQuickStatusUpdate('archived')}
                        className="btn-editorial px-2.5 py-1 border border-paper/40 text-paper hover:border-paper disabled:opacity-50 hidden md:inline-flex cursor-pointer"
                        title="Archive all selected items"
                    >
                        Archive ({selectedItemIds.length})
                    </button>

                    {/* Quick Delete */}
                    <button
                        type="button"
                        disabled={quickBatchLoading}
                        onClick={handleQuickDelete}
                        className="btn-editorial px-2.5 py-1 bg-accent text-paper hover:bg-paper hover:text-accent disabled:opacity-50 cursor-pointer"
                        title="Permanently delete selected items"
                    >
                        Delete ({selectedItemIds.length})
                    </button>

                    {/* Expand Full Batch Panel */}
                    <button
                        type="button"
                        onClick={() => setIsBatchModalOpen(true)}
                        className="btn-editorial px-3 py-1 border border-paper/40 text-paper hover:border-paper cursor-pointer flex items-center gap-1.5"
                        title="Open comprehensive batch manager"
                    >
                        <Layers className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Batch Studio</span>
                    </button>

                    {/* Deselect All */}
                    <button
                        type="button"
                        onClick={() => setSelectedItemIds([])}
                        className="p-1 text-ink-faint hover:text-paper transition-colors cursor-pointer ml-1"
                        title="Deselect all"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
                {/* Left Sidebar: Collections list (Directus style) */}
                <div className="lg:col-span-1 space-y-4 min-w-0">
                    <div className="rounded-lg border border-rule bg-paper p-4">
                        <div className="flex items-center justify-between mb-3 px-1 pb-2 border-b border-rule">
                            <span className="label-editorial">Collections</span>
                            <span className="font-mono text-[10px] text-ink-soft">{collections.length} models</span>
                        </div>

                        <div>
                            {collections.map((col) => {
                                const count = items.filter(i => i.collectionSlug === col.slug).length;
                                const isActive = col.slug === currentCollection?.slug;

                                return (
                                    <button
                                        key={col.id}
                                        onClick={() => {
                                            setSelectedCollectionSlug(col.slug);
                                        }}
                                        type="button"
                                        aria-pressed={isActive}
                                        className={`w-full flex items-center justify-between rounded-md px-2.5 py-2.5 text-sm transition-colors cursor-pointer text-left ${isActive
                                                ? 'bg-action-wash text-ink font-semibold'
                                                : 'text-ink-soft hover:bg-wash hover:text-ink'
                                            }`}
                                    >
                                        <div className="flex items-center gap-2.5 truncate">
                                            <span className={isActive ? 'text-action' : 'text-ink-faint'}>
                                                {getCollectionIcon(col.icon)}
                                            </span>
                                            <span className="truncate">{col.name}</span>
                                        </div>
                                        <span className={`font-mono text-[10px] ${isActive ? 'text-action' : 'text-ink-faint'}`}>
                                            {count}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Quick Collection Overview Card */}
                    {currentCollection && (
                        <div className="card-inset rounded-lg p-4 text-xs space-y-3">
                            <div className="label-editorial">{currentCollection.name}</div>
                            <p className="text-ink-soft leading-relaxed">
                                {currentCollection.description || 'Collection managing dynamic schema fields.'}
                            </p>
                            <div className="pt-2 border-t border-rule flex items-center justify-between">
                                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">Avg SEO</span>
                                <SeoScoreBadge score={avgSeoScore} size="sm" />
                            </div>
                            <div className="flex items-center justify-between">
                                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">Fields</span>
                                <span className="font-serif text-base text-ink">{currentCollection.fields.length}</span>
                            </div>

                            {/* Batch link from sidebar */}
                            <div className="pt-2 border-t border-rule">
                                <button
                                    type="button"
                                    onClick={() => setIsBatchModalOpen(true)}
                                    className="w-full flex items-center justify-center gap-1.5 bg-paper hover:bg-ink hover:text-paper text-ink border border-ink py-2 px-3 btn-editorial transition-colors cursor-pointer"
                                >
                                    <Layers className="w-3.5 h-3.5" />
                                    <span>Batch Operations</span>
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                {/* Right Main Table: Content Items List */}
                <div className="lg:col-span-3 space-y-4 min-w-0">
                    {/* Header Bar */}
                    <div className="rounded-lg border border-rule bg-paper p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0">
                            <h1 className="text-2xl font-semibold tracking-tight text-ink flex flex-wrap items-baseline gap-x-3">
                                <span>{currentCollection?.name || 'Content Items'}</span>
                            </h1>
                            <div className="mt-1 flex flex-wrap items-baseline gap-x-3 text-xs text-ink-soft">
                                <span>{filteredItems.length} {filteredItems.length === 1 ? 'item' : 'items'}</span>
                                {currentCollection && <code className="break-all">/api/content/{currentCollection.slug}</code>}
                            </div>
                        </div>

                        <div className="flex items-center gap-2.5 flex-wrap">
                            {/* Status filter pills */}
                            <div className="flex items-center gap-1 rounded-lg border border-rule bg-wash p-1" role="group" aria-label="Filter by status">
                                {(['all', 'published', 'draft'] as const).map((st) => (
                                    <button
                                        key={st}
                                        type="button"
                                        onClick={() => setStatusFilter(st)}
                                        aria-pressed={statusFilter === st}
                                        className={`min-h-8 rounded-md px-2.5 py-1.5 text-xs capitalize transition-colors cursor-pointer ${statusFilter === st ? 'bg-action text-action-ink font-medium' : 'text-ink-soft hover:bg-paper hover:text-ink'
                                            }`}
                                    >
                                        {st}
                                    </button>
                                ))}
                            </div>

                            {/* Batch Operations Panel Trigger */}
                            <button
                                type="button"
                                onClick={() => setIsBatchModalOpen(true)}
                                className={`flex items-center gap-1.5 px-3 py-2 btn-editorial border transition-colors cursor-pointer ${selectedItemIds.length > 0
                                        ? 'bg-accent border-accent text-paper'
                                        : 'bg-paper border-ink text-ink hover:bg-paper'
                                    }`}
                                title="Open Batch Operations Panel"
                            >
                                <Layers className="w-3.5 h-3.5" />
                                <span>Batch Actions</span>
                                {selectedItemIds.length > 0 && (
                                    <span className="bg-paper text-accent text-[10px] px-1.5 font-mono">{selectedItemIds.length}</span>
                                )}
                            </button>

                            {/* Add item button */}
                            {permissions.canWriteContent ? (
                                <button
                                    onClick={onNewItem}
                                    className="flex items-center gap-1.5 min-h-11 rounded-lg px-4 py-2 btn-editorial btn-primary-editorial cursor-pointer"
                                >
                                    <Plus className="w-4 h-4" />
                                    <span>Create Document</span>
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setShowRoleModal(true)}
                                    className="flex items-center gap-1.5 bg-paper text-ink-soft border border-rule px-3.5 py-2 btn-editorial cursor-pointer"
                                    title="Content creation requires Editor or Admin role"
                                >
                                    <Lock className="w-3.5 h-3.5" />
                                    <span>Create (Viewer)</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Table / List */}
                    <div className="rounded-lg border border-rule bg-paper overflow-hidden">
                        {/* Selection Subheader Toolbar when items exist */}
                        {filteredItems.length > 0 && (
                            <div className="px-4 py-2.5 bg-wash border-b border-rule flex items-center justify-between gap-3 text-xs">
                                <div className="flex items-center gap-2.5">
                                    <button
                                        type="button"
                                        onClick={handleToggleSelectAll}
                                        className="grid min-h-7 min-w-7 place-items-center rounded text-ink-soft hover:text-action cursor-pointer"
                                        title={isAllFilteredSelected ? 'Deselect all' : 'Select all'}
                                    >
                                        {isAllFilteredSelected ? (
                                            <CheckSquare className="w-4 h-4 text-ink" />
                                        ) : isSomeFilteredSelected ? (
                                            <MinusSquare className="w-4 h-4 text-ink" />
                                        ) : (
                                            <Square className="w-4 h-4 text-ink-faint" />
                                        )}
                                    </button>
                                    <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft">
                                        {selectedItemIds.length > 0
                                            ? `${selectedItemIds.length} of ${filteredItems.length} selected`
                                            : `Select all (${filteredItems.length})`}
                                    </span>
                                </div>

                                <div className="flex items-center gap-2">
                                    {selectedItemIds.length > 0 ? (
                                        <button
                                            type="button"
                                            onClick={() => setSelectedItemIds([])}
                                            className="font-mono text-[10px] uppercase tracking-[0.12em] text-accent hover:underline transition-colors cursor-pointer"
                                        >
                                            Clear Selection
                                        </button>
                                    ) : (
                                        <span className="font-mono text-[9px] uppercase tracking-[0.15em] text-ink-faint hidden sm:inline">
                                            {canReorder
                                                ? `Drag to reorder — ${orderField?.name} renumbers automatically`
                                                : 'Click checkboxes to enable bulk actions'}
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}

                        {filteredItems.length === 0 ? (
                            <div className="p-16 text-center">
                                <FileText className="w-8 h-8 text-ink-faint mx-auto mb-4" />
                                <h3 className="font-serif text-2xl tracking-tight text-ink">No items found</h3>
                                <p className="text-xs text-ink-soft max-w-sm mx-auto mt-2 mb-6 leading-relaxed">
                                    {searchKeyword
                                        ? `No items matched "${searchKeyword}". Try clearing the search query.`
                                        : 'Get started by creating your first SEO-optimized content item.'}
                                </p>
                                {permissions.canWriteContent && (
                                    <button
                                        onClick={onNewItem}
                                        className="inline-flex items-center gap-1.5 min-h-11 rounded-lg px-4 py-2 btn-editorial btn-primary-editorial cursor-pointer"
                                    >
                                        <Plus className="w-4 h-4" />
                                        <span>Create Item</span>
                                    </button>
                                )}
                            </div>
                        ) : (
                            <div className="divide-y divide-rule">
                                {filteredItems.map((item) => {
                                    const isSelected = selectedItemIds.includes(item.id);
                                    const audit = runSeoAudit(item);
                                    const title = fieldText(item.data?.title || item.data?.name) || 'Untitled Document';
                                    const excerpt = fieldText(item.data?.excerpt || item.data?.summary || item.data?.description);

                                    return (
                                        <div
                                            key={item.id}
                                            onClick={() => onEditItem(item)}
                                            draggable={canReorder && armedId === item.id}
                                            onDragStart={(e) => {
                                                setDragId(item.id);
                                                e.dataTransfer.effectAllowed = 'move';
                                                e.dataTransfer.setData('text/plain', item.id);
                                            }}
                                            onDragOver={(e) => {
                                                if (!canReorder || !dragId) return;
                                                e.preventDefault();
                                                e.dataTransfer.dropEffect = 'move';
                                                setOverId(item.id);
                                            }}
                                            onDrop={(e) => {
                                                e.preventDefault();
                                                handleDrop(item.id);
                                                setDragId(null);
                                                setOverId(null);
                                                setArmedId(null);
                                            }}
                                            onDragEnd={() => { setDragId(null); setOverId(null); setArmedId(null); }}
                                            className={`p-4 sm:p-5 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 group ${isSelected
                                                    ? 'bg-action-wash border-l-4 border-l-action'
                                                    : 'hover:bg-wash border-l-4 border-l-transparent'
                                                } ${dragId === item.id ? 'opacity-40' : ''} ${overId === item.id && dragId !== item.id ? 'border-t-2 border-t-accent' : ''}`}
                                        >
                                            <div className="flex items-start gap-3 min-w-0 max-w-xl">
                                                {canReorder && (
                                                    <span
                                                        title="Drag to reorder"
                                                        onMouseDown={() => setArmedId(item.id)}
                                                        onClick={(e) => e.stopPropagation()}
                                                        className="mt-0.5 p-0.5 text-ink-faint hover:text-ink cursor-grab active:cursor-grabbing shrink-0"
                                                    >
                                                        <GripVertical className="w-4 h-4" />
                                                    </span>
                                                )}
                                                {orderField && (
                                                    <span className="mt-0.5 font-mono text-xs font-bold text-ink-faint shrink-0 w-7">
                                                        {String(item.data?.[orderField.key] ?? '—')}
                                                    </span>
                                                )}
                                                {/* Checkbox */}
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleToggleSelectItem(item.id);
                                                    }}
                                                    className="grid min-h-7 min-w-7 place-items-center rounded text-ink-faint hover:text-action cursor-pointer shrink-0 transition-colors"
                                                    aria-label={`Select ${title}`}
                                                    aria-pressed={isSelected}
                                                    title={isSelected ? 'Deselect item' : 'Select item for batch operation'}
                                                >
                                                    {isSelected ? (
                                                        <CheckSquare className="w-4 h-4 text-ink" />
                                                    ) : (
                                                        <Square className="w-4 h-4 text-ink-faint hover:text-ink-soft" />
                                                    )}
                                                </button>

                                                <div className="space-y-1.5 min-w-0">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span
                                                            className={`font-mono text-[9px] uppercase tracking-[0.15em] px-1.5 py-0.5 border ${item.status === 'published'
                                                                    ? 'border-action bg-action-wash text-action'
                                                                    : item.status === 'draft'
                                                                        ? 'border-accent text-accent'
                                                                        : 'border-rule text-ink-soft'
                                                                }`}
                                                        >
                                                            {item.status}
                                                        </span>

                                                        {item.status === 'draft' && item.publishAt && (
                                                            <span className="font-mono text-[9px] uppercase tracking-[0.15em] px-1.5 py-0.5 border border-accent text-accent bg-wash">
                                                                ⏱ {new Date(item.publishAt).toLocaleDateString()} {new Date(item.publishAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                            </span>
                                                        )}

                                                        {item.seo?.focusKeyword && (
                                                            <span className="text-[10px] text-ink-soft font-mono">
                                                                kw: {item.seo.focusKeyword}
                                                            </span>
                                                        )}

                                                        <span className="text-[10px] text-ink-faint font-mono">
                                                            /{currentCollection.slug}/{item.slug}
                                                        </span>
                                                    </div>

                                                    <h3 className="font-semibold tracking-tight text-ink">
                                                        <button type="button" onClick={event => {
                                                            event.stopPropagation();
                                                            onEditItem(item);
                                                        }} className="max-w-full rounded text-left cursor-pointer group-hover:text-action [overflow-wrap:anywhere]">
                                                            {title}
                                                        </button>
                                                    </h3>

                                                    {excerpt && (
                                                        <p className="text-xs text-ink-soft line-clamp-1">
                                                            {excerpt}
                                                        </p>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Right side: SEO Score & Quick Actions */}
                                            <div className="flex items-center gap-4 shrink-0 justify-between sm:justify-end">
                                                <div className="flex flex-col items-end gap-1">
                                                    <SeoScoreBadge score={audit.score} size="sm" />
                                                    <span className="font-mono text-[9px] text-ink-faint">
                                                        {new Date(item.updatedAt).toLocaleDateString()}
                                                    </span>
                                                </div>

                                                <div className="flex items-center gap-1.5">
                                                    {permissions.canWriteContent && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                if (confirm('Delete this item?')) {
                                                                    onDeleteItem(item.id);
                                                                }
                                                            }}
                                                            className="p-1.5 text-ink-faint hover:text-accent transition-colors cursor-pointer"
                                                            title="Delete Item"
                                                        >
                                                            <Trash2 className="w-4 h-4" />
                                                        </button>
                                                    )}
                                                    <div className="p-1.5 text-ink-faint group-hover:text-accent transition-colors">
                                                        <ArrowRight className="w-4 h-4" />
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};

