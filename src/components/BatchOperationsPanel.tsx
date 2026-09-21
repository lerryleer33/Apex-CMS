import React, { useState, useMemo } from 'react';
import {
    Layers,
    CheckSquare,
    Square,
    MinusSquare,
    Check,
    X,
    Trash2,
    AlertTriangle,
    CheckCircle2,
    Clock,
    Sparkles,
    Search,
    Filter,
    ArrowRight,
    RefreshCw,
    FileText,
    Lock,
    Globe,
    Archive,
    Info,
    History,
    SlidersHorizontal
} from 'lucide-react';
import { CollectionSchema, ContentItem, ContentStatus, BatchOperationRecord } from '../types';
import { fieldText } from '../utils/fieldValue';
import { runSeoAudit } from '../utils/seoAuditor';
import { SeoScoreBadge } from './SeoScoreBadge';
import { useAuth } from '../context/AuthContext';

interface BatchOperationsPanelProps {
    isOpen: boolean;
    onClose: () => void;
    collections: CollectionSchema[];
    items: ContentItem[];
    selectedCollectionSlug?: string;
    initialSelectedIds?: string[];
    onBatchStatusUpdate: (ids: string[], newStatus: ContentStatus) => Promise<{ success: boolean; count: number; message?: string }>;
    onBatchDelete: (ids: string[]) => Promise<{ success: boolean; count: number; message?: string }>;
}

export const BatchOperationsPanel: React.FC<BatchOperationsPanelProps> = ({
    isOpen,
    onClose,
    collections,
    items,
    selectedCollectionSlug,
    initialSelectedIds = [],
    onBatchStatusUpdate,
    onBatchDelete
}) => {
    const { permissions, role, setShowRoleModal } = useAuth();

    // Selection state
    const [selectedIds, setSelectedIds] = useState<string[]>(initialSelectedIds);
    const [scopeCollection, setScopeCollection] = useState<string>(selectedCollectionSlug || 'all');
    const [filterStatus, setFilterStatus] = useState<'all' | ContentStatus>('all');
    const [filterSeo, setFilterSeo] = useState<'all' | 'needs_improvement' | 'good'>('all');
    const [searchQuery, setSearchQuery] = useState('');

    // Active batch action configuration
    const [activeTab, setActiveTab] = useState<'status' | 'delete' | 'history'>('status');
    const [targetStatus, setTargetStatus] = useState<ContentStatus>('published');
    const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);
    const [isExecuting, setIsExecuting] = useState(false);

    // Notifications & Audit Log
    const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
    const [operationHistory, setOperationHistory] = useState<BatchOperationRecord[]>([]);

    const showNotification = (type: 'success' | 'error', message: string) => {
        setNotification({ type, message });
        setTimeout(() => setNotification(null), 4000);
    };

    // Synchronize when initialSelectedIds changes externally
    React.useEffect(() => {
        if (initialSelectedIds.length > 0) {
            setSelectedIds(prev => Array.from(new Set([...prev, ...initialSelectedIds])));
        }
    }, [initialSelectedIds]);

    // Filtered pool of items available for batch operation
    const availableItems = useMemo(() => {
        return items.filter(item => {
            // Collection filter
            if (scopeCollection !== 'all' && item.collectionSlug !== scopeCollection) {
                return false;
            }
            // Status filter
            if (filterStatus !== 'all' && item.status !== filterStatus) {
                return false;
            }
            // Search query
            if (searchQuery.trim()) {
                const q = searchQuery.toLowerCase();
                const title = fieldText(item.data?.title || item.data?.name).toLowerCase();
                const slug = item.slug.toLowerCase();
                const kw = (item.seo?.focusKeyword || '').toLowerCase();
                if (!title.includes(q) && !slug.includes(q) && !kw.includes(q)) return false;
            }
            // SEO filter
            if (filterSeo !== 'all') {
                const audit = runSeoAudit(item);
                if (filterSeo === 'needs_improvement' && audit.score >= 60) return false;
                if (filterSeo === 'good' && audit.score < 60) return false;
            }
            return true;
        });
    }, [items, scopeCollection, filterStatus, filterSeo, searchQuery]);

    // Items currently selected
    const selectedItems = useMemo(() => {
        return items.filter(i => selectedIds.includes(i.id));
    }, [items, selectedIds]);

    // Selection helpers
    const handleToggleSelect = (id: string) => {
        setSelectedIds(prev =>
            prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
        );
    };

    const handleSelectAllVisible = () => {
        const visibleIds = availableItems.map(i => i.id);
        setSelectedIds(prev => Array.from(new Set([...prev, ...visibleIds])));
    };

    const handleDeselectAllVisible = () => {
        const visibleIdsSet = new Set(availableItems.map(i => i.id));
        setSelectedIds(prev => prev.filter(id => !visibleIdsSet.has(id)));
    };

    const handleSelectAllDrafts = () => {
        const draftIds = availableItems.filter(i => i.status === 'draft').map(i => i.id);
        setSelectedIds(prev => Array.from(new Set([...prev, ...draftIds])));
    };

    const handleSelectAllPublished = () => {
        const publishedIds = availableItems.filter(i => i.status === 'published').map(i => i.id);
        setSelectedIds(prev => Array.from(new Set([...prev, ...publishedIds])));
    };

    const handleSelectLowSeo = () => {
        const lowSeoIds = availableItems.filter(i => runSeoAudit(i).score < 60).map(i => i.id);
        setSelectedIds(prev => Array.from(new Set([...prev, ...lowSeoIds])));
    };

    const handleInvertSelection = () => {
        const visibleIds = availableItems.map(i => i.id);
        setSelectedIds(prev => {
            const currentSelectedSet = new Set(prev);
            const inverted = visibleIds.filter(id => !currentSelectedSet.has(id));
            const retainedOutside = prev.filter(id => !visibleIds.includes(id));
            return [...retainedOutside, ...inverted];
        });
    };

    const handleClearAllSelection = () => {
        setSelectedIds([]);
    };

    // Breakdown of selected items
    const statusBreakdown = useMemo(() => {
        const counts = { draft: 0, published: 0, archived: 0 };
        selectedItems.forEach(item => {
            if (item.status in counts) {
                counts[item.status]++;
            }
        });
        return counts;
    }, [selectedItems]);

    const collectionBreakdown = useMemo(() => {
        const counts: Record<string, number> = {};
        selectedItems.forEach(item => {
            counts[item.collectionSlug] = (counts[item.collectionSlug] || 0) + 1;
        });
        return counts;
    }, [selectedItems]);

    // Execute Batch Status Update
    const handleExecuteStatusUpdate = async () => {
        if (selectedIds.length === 0) return;
        if (!permissions.canWriteContent) {
            setShowRoleModal(true);
            return;
        }

        try {
            setIsExecuting(true);
            const res = await onBatchStatusUpdate(selectedIds, targetStatus);
            if (res.success) {
                const record: BatchOperationRecord = {
                    id: `batch_${Date.now()}`,
                    action: 'status_update',
                    targetStatus,
                    affectedCount: res.count,
                    itemIds: [...selectedIds],
                    timestamp: new Date().toISOString(),
                    summary: `Updated ${res.count} items to '${targetStatus}'`
                };
                setOperationHistory(prev => [record, ...prev]);
                showNotification('success', res.message || `Successfully updated ${res.count} items to '${targetStatus}'`);
            } else {
                showNotification('error', res.message || 'Batch update failed');
            }
        } catch (err) {
            showNotification('error', err instanceof Error ? err.message : 'Failed to execute status update');
        } finally {
            setIsExecuting(false);
        }
    };

    // Execute Batch Deletion
    const handleExecuteBatchDelete = async () => {
        if (selectedIds.length === 0) return;
        if (!permissions.canDeleteContent) {
            setShowRoleModal(true);
            return;
        }
        if (!confirmDeleteChecked) {
            showNotification('error', 'Please check the confirmation box to confirm permanent deletion.');
            return;
        }

        try {
            setIsExecuting(true);
            const res = await onBatchDelete(selectedIds);
            if (res.success) {
                const record: BatchOperationRecord = {
                    id: `batch_${Date.now()}`,
                    action: 'delete',
                    affectedCount: res.count,
                    itemIds: [...selectedIds],
                    timestamp: new Date().toISOString(),
                    summary: `Deleted ${res.count} items across collections`
                };
                setOperationHistory(prev => [record, ...prev]);
                setSelectedIds([]);
                setConfirmDeleteChecked(false);
                showNotification('success', res.message || `Successfully deleted ${res.count} items`);
            } else {
                showNotification('error', res.message || 'Batch deletion failed');
            }
        } catch (err) {
            showNotification('error', err instanceof Error ? err.message : 'Failed to execute batch deletion');
        } finally {
            setIsExecuting(false);
        }
    };

    if (!isOpen) return null;

    const isAllVisibleSelected =
        availableItems.length > 0 && availableItems.every(i => selectedIds.includes(i.id));
    const isSomeVisibleSelected =
        availableItems.some(i => selectedIds.includes(i.id)) && !isAllVisibleSelected;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-ink/70 animate-in fade-in duration-150">
            <div className="bg-paper border border-ink shadow-editorial-lg max-w-6xl w-full max-h-[92vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="p-4 sm:px-6 border-b border-ink flex items-center justify-between bg-paper">
                    <div className="flex items-center gap-4">
                        <div className="w-10 h-10 bg-ink text-paper flex items-center justify-center">
                            <Layers className="w-5 h-5" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="font-serif text-2xl tracking-tight text-ink">
                                    Batch Operations
                                </h2>
                                <span className="tag-editorial">Bulk</span>
                                <span className="tag-editorial tag-editorial-accent">Webhook-synced</span>
                            </div>
                            <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft mt-0.5">
                                Update statuses, archive pipelines, or batch delete multiple content items
                            </p>
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={onClose}
                            className="p-1.5 border border-ink bg-paper hover:bg-accent hover:text-paper hover:border-accent text-ink transition-colors cursor-pointer"
                            title="Close panel"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </div>
                </div>

                {/* Floating Notification */}
                {notification && (
                    <div
                        className={`mx-6 mt-3 p-3 border text-xs flex items-center justify-between gap-3 animate-in slide-in- font-mono ${notification.type === 'success'
                                ? 'bg-ink text-paper border-ink'
                                : 'bg-accent text-paper border-accent'
                            }`}
                    >
                        <div className="flex items-center gap-2">
                            {notification.type === 'success' ? (
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                            ) : (
                                <AlertTriangle className="w-4 h-4 shrink-0" />
                            )}
                            <span className="uppercase tracking-[0.12em] text-[11px]">{notification.message}</span>
                        </div>
                        <button
                            type="button"
                            onClick={() => setNotification(null)}
                            className="opacity-70 hover:opacity-100 cursor-pointer"
                        >
                            <X className="w-3.5 h-3.5" />
                        </button>
                    </div>
                )}

                {/* Main Content Layout: Two Columns (Left: Selection & Table, Right: Action Configurator) */}
                <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
                    {/* Left Column: Filter & Selection Table (7 cols) */}
                    <div className="lg:col-span-7 border-r border-ink flex flex-col overflow-hidden bg-paper">
                        {/* Filter Bar */}
                        <div className="p-3.5 border-b border-ink bg-paper space-y-2.5">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                                {/* Search */}
                                <div className="relative flex-1">
                                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" />
                                    <input
                                        type="text"
                                        value={searchQuery}
                                        onChange={e => setSearchQuery(e.target.value)}
                                        placeholder="Search by title, slug, or focus keyword..."
                                        className="input-editorial w-full pl-8 pr-3 py-1.5"
                                    />
                                    {searchQuery && (
                                        <button
                                            type="button"
                                            onClick={() => setSearchQuery('')}
                                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink-soft"
                                        >
                                            <X className="w-3 h-3" />
                                        </button>
                                    )}
                                </div>

                                {/* Collection Filter */}
                                <div className="flex items-center gap-1.5">
                                    <select
                                        value={scopeCollection}
                                        onChange={e => setScopeCollection(e.target.value)}
                                        className="input-editorial cursor-pointer"
                                    >
                                        <option value="all">All Collections ({items.length})</option>
                                        {collections.map(c => {
                                            const count = items.filter(i => i.collectionSlug === c.slug).length;
                                            return (
                                                <option key={c.id} value={c.slug}>
                                                    {c.name} ({count})
                                                </option>
                                            );
                                        })}
                                    </select>

                                    {/* Status Filter */}
                                    <select
                                        value={filterStatus}
                                        onChange={e => setFilterStatus(e.target.value as typeof filterStatus)}
                                        className="input-editorial cursor-pointer capitalize"
                                    >
                                        <option value="all">Status: All</option>
                                        <option value="published">Status: Published</option>
                                        <option value="draft">Status: Draft</option>
                                        <option value="archived">Status: Archived</option>
                                    </select>
                                </div>
                            </div>

                            {/* Quick Preset Selection Bar */}
                            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 text-[11px]">
                                <div className="flex items-center gap-1 text-ink-soft font-mono">
                                    <span className="label-editorial mr-1">Select:</span>
                                    <button
                                        type="button"
                                        onClick={handleSelectAllVisible}
                                        className="px-2 py-0.5 border border-ink bg-paper hover:bg-ink hover:text-paper text-ink btn-editorial cursor-pointer"
                                    >
                                        All ({availableItems.length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleSelectAllDrafts}
                                        className="px-2 py-0.5 border border-accent text-accent bg-paper hover:bg-accent hover:text-paper btn-editorial cursor-pointer"
                                    >
                                        Drafts
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleSelectAllPublished}
                                        className="px-2 py-0.5 border border-ink text-ink bg-paper hover:bg-ink hover:text-paper btn-editorial cursor-pointer"
                                    >
                                        Published
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleSelectLowSeo}
                                        className="px-2 py-0.5 border border-rule text-ink-soft bg-paper hover:border-accent hover:text-accent btn-editorial cursor-pointer"
                                        title="Select items with SEO score below 60"
                                    >
                                        Low SEO
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleInvertSelection}
                                        className="px-2 py-0.5 border border-rule text-ink-soft bg-paper hover:border-ink hover:text-ink btn-editorial cursor-pointer"
                                    >
                                        Invert
                                    </button>
                                </div>

                                {selectedIds.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={handleClearAllSelection}
                                        className="font-mono text-[10px] uppercase tracking-[0.12em] text-accent hover:underline cursor-pointer"
                                    >
                                        Clear ({selectedIds.length})
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Selection Header Row */}
                        <div className="px-4 py-2 bg-paper border-b border-ink flex items-center justify-between text-xs text-ink-soft font-mono">
                            <div className="flex items-center gap-2.5">
                                <button
                                    type="button"
                                    onClick={isAllVisibleSelected ? handleDeselectAllVisible : handleSelectAllVisible}
                                    className="p-0.5 hover:text-accent cursor-pointer"
                                    title={isAllVisibleSelected ? 'Deselect all visible' : 'Select all visible'}
                                >
                                    {isAllVisibleSelected ? (
                                        <CheckSquare className="w-4 h-4 text-ink" />
                                    ) : isSomeVisibleSelected ? (
                                        <MinusSquare className="w-4 h-4 text-ink" />
                                    ) : (
                                        <Square className="w-4 h-4 text-ink-faint" />
                                    )}
                                </button>
                                <span className="uppercase tracking-[0.12em] text-[10px]">Items Pool ({availableItems.length})</span>
                            </div>
                            <div className="text-[11px]">
                                <span className="text-accent font-medium">{selectedIds.length}</span> selected
                            </div>
                        </div>

                        {/* Items List */}
                        <div className="flex-1 overflow-y-auto divide-y divide-rule bg-paper studio-scroll">
                            {availableItems.length === 0 ? (
                                <div className="p-12 text-center">
                                    <FileText className="w-8 h-8 text-ink-faint mx-auto mb-2" />
                                    <p className="text-xs font-medium text-ink">No items match this filter criteria</p>
                                    <p className="text-[11px] text-ink-soft mt-0.5">Try resetting search keywords or collection filters</p>
                                </div>
                            ) : (
                                availableItems.map(item => {
                                    const isSelected = selectedIds.includes(item.id);
                                    const title = fieldText(item.data?.title || item.data?.name) || 'Untitled Document';
                                    const audit = runSeoAudit(item);

                                    return (
                                        <div
                                            key={item.id}
                                            onClick={() => handleToggleSelect(item.id)}
                                            className={`px-4 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer select-none border-l-2 ${isSelected ? 'bg-paper border-l-[#d92c1f]' : 'border-l-transparent hover:bg-paper'
                                                }`}
                                        >
                                            <div className="flex items-center gap-3 min-w-0 flex-1">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleToggleSelect(item.id);
                                                    }}
                                                    className="p-0.5 shrink-0 cursor-pointer"
                                                >
                                                    {isSelected ? (
                                                        <CheckSquare className="w-4 h-4 text-ink" />
                                                    ) : (
                                                        <Square className="w-4 h-4 text-ink-faint hover:text-ink-soft" />
                                                    )}
                                                </button>

                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <span className="font-mono text-[9px] text-ink-faint uppercase tracking-[0.12em]">
                                                            {item.collectionSlug}
                                                        </span>
                                                        <span
                                                            className={`font-mono text-[9px] uppercase tracking-[0.15em] px-1.5 py-0.5 border ${item.status === 'published'
                                                                    ? 'border-ink text-ink'
                                                                    : item.status === 'draft'
                                                                        ? 'border-accent text-accent'
                                                                        : 'border-rule text-ink-soft'
                                                                }`}
                                                        >
                                                            {item.status}
                                                        </span>
                                                        <span className="text-[10px] text-ink-faint font-mono truncate">
                                                            /{item.slug}
                                                        </span>
                                                    </div>
                                                    <div className="font-serif text-base tracking-tight text-ink truncate mt-0.5">
                                                        {title}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* Right Meta */}
                                            <div className="flex items-center gap-2.5 shrink-0">
                                                <SeoScoreBadge score={audit.score} size="sm" />
                                                <span className="font-mono text-[9px] text-ink-faint hidden sm:inline">
                                                    {new Date(item.updatedAt).toLocaleDateString()}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>

                    {/* Right Column: Batch Action Configurator (5 cols) */}
                    <div className="lg:col-span-5 flex flex-col overflow-y-auto bg-paper p-5 space-y-5 studio-scroll">
                        {/* Tabs */}
                        <div className="flex items-center border border-ink divide-x divide-ink">
                            <button
                                type="button"
                                onClick={() => setActiveTab('status')}
                                className={`flex-1 py-2 btn-editorial flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${activeTab === 'status'
                                        ? 'bg-ink text-paper'
                                        : 'text-ink-soft hover:text-ink'
                                    }`}
                            >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Status</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveTab('delete')}
                                className={`flex-1 py-2 btn-editorial flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${activeTab === 'delete'
                                        ? 'bg-accent text-paper'
                                        : 'text-ink-soft hover:text-accent'
                                    }`}
                            >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setActiveTab('history')}
                                className={`flex-1 py-2 btn-editorial flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${activeTab === 'history'
                                        ? 'bg-ink text-paper'
                                        : 'text-ink-soft hover:text-ink'
                                    }`}
                            >
                                <History className="w-3.5 h-3.5" />
                                <span>Log</span>
                            </button>
                        </div>

                        {/* Selection Overview Pill */}
                        <div className="bg-paper p-3.5 border border-ink text-xs space-y-2">
                            <div className="flex items-center justify-between font-semibold text-ink">
                                <span className="flex items-center gap-1.5 font-mono uppercase tracking-[0.12em] text-[11px]">
                                    <CheckSquare className="w-4 h-4" />
                                    <span>Targets: {selectedIds.length}</span>
                                </span>
                                <span className="font-mono text-[10px] text-ink-soft">
                                    {availableItems.length} in view
                                </span>
                            </div>

                            {selectedIds.length > 0 ? (
                                <div className="pt-2 border-t border-rule flex flex-wrap gap-2 font-mono text-[10px]">
                                    <span className="border border-accent text-accent px-2 py-0.5">
                                        Drafts: {statusBreakdown.draft}
                                    </span>
                                    <span className="border border-ink text-ink px-2 py-0.5">
                                        Published: {statusBreakdown.published}
                                    </span>
                                    <span className="border border-rule text-ink-soft px-2 py-0.5">
                                        Archived: {statusBreakdown.archived}
                                    </span>
                                </div>
                            ) : (
                                <p className="text-[11px] text-ink-soft italic font-mono">
                                    No items selected yet — use checkboxes or preset filters.
                                </p>
                            )}
                        </div>

                        {/* TAB 1: BULK STATUS UPDATE */}
                        {activeTab === 'status' && (
                            <div className="space-y-4">
                                <div>
                                    <label className="label-editorial block mb-2">
                                        Target Publication Status
                                    </label>
                                    <div className="grid grid-cols-3 divide-x divide-ink border border-ink">
                                        {[
                                            {
                                                status: 'published' as ContentStatus,
                                                label: 'Published',
                                                desc: 'Live on API'
                                            },
                                            {
                                                status: 'draft' as ContentStatus,
                                                label: 'Draft',
                                                desc: 'Unpublished'
                                            },
                                            {
                                                status: 'archived' as ContentStatus,
                                                label: 'Archived',
                                                desc: 'Deprecated'
                                            }
                                        ].map(st => {
                                            const isSelected = targetStatus === st.status;
                                            return (
                                                <button
                                                    key={st.status}
                                                    type="button"
                                                    onClick={() => setTargetStatus(st.status)}
                                                    className={`p-3 text-left transition-colors cursor-pointer ${isSelected
                                                            ? 'bg-ink text-paper'
                                                            : 'bg-paper text-ink hover:bg-paper'
                                                        }`}
                                                >
                                                    <div className="font-serif text-base tracking-tight flex items-center justify-between">
                                                        <span>{st.label}</span>
                                                        {isSelected && <Check className="w-3.5 h-3.5 text-accent" strokeWidth={3} />}
                                                    </div>
                                                    <span className={`font-mono text-[9px] uppercase tracking-[0.12em] block mt-0.5 ${isSelected ? 'text-ink-faint' : 'text-ink-soft'
                                                        }`}>
                                                        {st.desc}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Impact Preview */}
                                <div className="bg-paper p-3.5 border border-rule text-xs space-y-2">
                                    <div className="label-editorial flex items-center gap-1.5">
                                        <Info className="w-3.5 h-3.5" />
                                        <span>Pipeline Impact</span>
                                    </div>
                                    <ul className="text-[11px] text-ink-soft space-y-1 list-disc list-inside">
                                        <li>
                                            Will update <strong className="text-ink">{selectedIds.length}</strong> items to status{' '}
                                            <strong className="uppercase text-accent">{targetStatus}</strong>.
                                        </li>
                                        {targetStatus === 'published' && (
                                            <li>
                                                Items marked <strong className="text-ink">published</strong> update their <code className="bg-ink text-paper px-1 font-mono">publishedAt</code> timestamp and become publicly queryable.
                                            </li>
                                        )}
                                        <li>
                                            Triggers <code className="bg-ink text-paper px-1 font-mono">content.update</code> webhooks to connected endpoints.
                                        </li>
                                    </ul>
                                </div>

                                {/* Role Warning / Action Button */}
                                {!permissions.canWriteContent ? (
                                    <div className="bg-paper border border-accent p-3 flex items-center justify-between gap-3 text-xs">
                                        <div className="flex items-center gap-2 text-accent font-mono text-[11px]">
                                            <Lock className="w-4 h-4 shrink-0" />
                                            <span>Viewer role cannot modify content.</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setShowRoleModal(true)}
                                            className="btn-editorial px-2.5 py-1.5 bg-ink text-paper hover:bg-accent shrink-0 cursor-pointer"
                                        >
                                            Switch Role
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        disabled={selectedIds.length === 0 || isExecuting}
                                        onClick={handleExecuteStatusUpdate}
                                        className={`w-full py-3 btn-editorial transition-all flex items-center justify-center gap-2 cursor-pointer ${selectedIds.length === 0 || isExecuting
                                                ? 'bg-wash text-ink-faint border border-rule cursor-not-allowed'
                                                : 'bg-ink hover:bg-accent text-paper'
                                            }`}
                                    >
                                        {isExecuting ? (
                                            <>
                                                <RefreshCw className="w-4 h-4 animate-spin" />
                                                <span>Updating {selectedIds.length} items…</span>
                                            </>
                                        ) : (
                                            <>
                                                <CheckCircle2 className="w-4 h-4" />
                                                <span>Apply &apos;{targetStatus}&apos; to {selectedIds.length} items</span>
                                            </>
                                        )}
                                    </button>
                                )}
                            </div>
                        )}

                        {/* TAB 2: BULK DELETION */}
                        {activeTab === 'delete' && (
                            <div className="space-y-4">
                                <div className="bg-accent text-paper p-4 text-xs space-y-2">
                                    <div className="flex items-center gap-2 font-mono uppercase tracking-[0.15em] text-[11px]">
                                        <AlertTriangle className="w-4 h-4 shrink-0" />
                                        <span>Permanent deletion</span>
                                    </div>
                                    <p className="text-[11px] leading-relaxed">
                                        You are about to delete <strong>{selectedIds.length} content items</strong> across{' '}
                                        <strong>{Object.keys(collectionBreakdown).length} collections</strong>. This action cannot be reversed.
                                    </p>
                                    <div className="pt-2 border-t border-white/30 text-[11px] space-y-0.5 font-mono">
                                        {Object.entries(collectionBreakdown).map(([slug, count]) => (
                                            <div key={slug} className="flex justify-between">
                                                <span>{slug}:</span>
                                                <strong>{count} items</strong>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* Confirmation Checkbox */}
                                <div className="bg-paper p-3.5 border border-ink space-y-2">
                                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                                        <input
                                            type="checkbox"
                                            checked={confirmDeleteChecked}
                                            onChange={e => setConfirmDeleteChecked(e.target.checked)}
                                            className="mt-0.5 accent-accent cursor-pointer"
                                        />
                                        <span className="text-xs text-ink font-medium leading-relaxed">
                                            I understand that deleting these {selectedIds.length} items will remove them permanently and trigger <code className="font-mono bg-ink text-paper px-1">content.delete</code> webhook alerts.
                                        </span>
                                    </label>
                                </div>

                                {/* Role Warning / Action Button */}
                                {!permissions.canDeleteContent ? (
                                    <div className="bg-paper border border-accent p-3 flex items-center justify-between gap-3 text-xs">
                                        <div className="flex items-center gap-2 text-accent font-mono text-[11px]">
                                            <Lock className="w-4 h-4 shrink-0" />
                                            <span>Role &apos;{role}&apos; lacks deletion permission.</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setShowRoleModal(true)}
                                            className="btn-editorial px-2.5 py-1.5 bg-ink text-paper hover:bg-accent shrink-0 cursor-pointer"
                                        >
                                            Switch Role
                                        </button>
                                    </div>
                                ) : (
                                    <button
                                        type="button"
                                        disabled={selectedIds.length === 0 || !confirmDeleteChecked || isExecuting}
                                        onClick={handleExecuteBatchDelete}
                                        className={`w-full py-3 btn-editorial transition-all flex items-center justify-center gap-2 cursor-pointer ${selectedIds.length === 0 || !confirmDeleteChecked || isExecuting
                                                ? 'bg-wash text-ink-faint border border-rule cursor-not-allowed'
                                                : 'bg-accent hover:bg-ink text-paper'
                                            }`}
                                    >
                                        {isExecuting ? (
                                            <>
                                                <RefreshCw className="w-4 h-4 animate-spin" />
                                                <span>Deleting {selectedIds.length} items…</span>
                                            </>
                                        ) : (
                                            <>
                                                <Trash2 className="w-4 h-4" />
                                                <span>Permanently delete {selectedIds.length} items</span>
                                            </>
                                        )}
                                    </button>
                                )}
                            </div>
                        )}

                        {/* TAB 3: AUDIT LOG */}
                        {activeTab === 'history' && (
                            <div className="space-y-3">
                                <div className="flex items-center justify-between">
                                    <span className="label-editorial">Session Batch Log</span>
                                    <span className="font-mono text-[10px] text-ink-soft">{operationHistory.length} actions</span>
                                </div>

                                {operationHistory.length === 0 ? (
                                    <div className="p-8 text-center bg-paper border border-rule">
                                        <Clock className="w-6 h-6 text-ink-faint mx-auto mb-1.5" />
                                        <p className="text-xs text-ink-soft font-medium">No batch operations executed yet in this session</p>
                                        <p className="text-[11px] text-ink-soft mt-0.5">Bulk status changes and deletions will appear here with timestamps</p>
                                    </div>
                                ) : (
                                    <div className="space-y-2 max-h-80 overflow-y-auto studio-scroll">
                                        {operationHistory.map(rec => (
                                            <div
                                                key={rec.id}
                                                className="p-3 border border-rule bg-paper text-xs space-y-1"
                                            >
                                                <div className="flex items-center justify-between">
                                                    <span
                                                        className={`font-mono text-[9px] uppercase tracking-[0.15em] px-1.5 py-0.5 border ${rec.action === 'status_update'
                                                                ? 'border-ink text-ink'
                                                                : 'border-accent text-accent'
                                                            }`}
                                                    >
                                                        {rec.action === 'status_update' ? `Status → ${rec.targetStatus}` : 'Deleted'}
                                                    </span>
                                                    <span className="text-[10px] text-ink-faint font-mono">
                                                        {new Date(rec.timestamp).toLocaleTimeString()}
                                                    </span>
                                                </div>
                                                <p className="text-xs font-semibold text-ink mt-1">{rec.summary}</p>
                                                <p className="text-[10px] text-ink-soft font-mono">
                                                    Affected IDs: {rec.itemIds.slice(0, 3).join(', ')}
                                                    {rec.itemIds.length > 3 && ` +${rec.itemIds.length - 3} more`}
                                                </p>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
};
