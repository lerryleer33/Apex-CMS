import React, { useMemo, useState } from 'react';
import {
    FileText, Plus, Search, Trash2, Layers, Tag, ShoppingBag, CheckSquare, Square,
    MinusSquare, Check, X, Lock, GripVertical, ChevronRight, ChevronDown
} from 'lucide-react';
import { CollectionSchema, ContentItem, ContentStatus } from '../types';
import { fieldText } from '../utils/fieldValue';
import { runSeoAudit } from '../utils/seoAuditor';
import { useAuth } from '../context/AuthContext';
import { BatchOperationsPanel } from './BatchOperationsPanel';
import { findOrderField, orderValue } from '../utils/orderField';

const dateFormatter = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const entryCount = (count: number) => `${count} ${count === 1 ? 'entry' : 'entries'}`;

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
    setGlobalSearch: (query: string) => void;
    focusSearch: boolean;
    onSearchFocused: () => void;
    onOpenSchema: () => void;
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
    globalSearch, setGlobalSearch, focusSearch, onSearchFocused, onOpenSchema
}) => {
    const { permissions, setShowRoleModal, authFetch, role } = useAuth();
    const [reviewBusy, setReviewBusy] = useState<string>('');
    const review = async (item: ContentItem, decision: 'approve' | 'reject') => {
        setReviewBusy(item.id);
        try {
            const res = await authFetch(`/api/content/${item.collectionSlug}/${item.id}/review`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ decision }),
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok || body.success === false) throw new Error(body.error || `HTTP ${res.status}`);
            window.location.reload();
        } catch (e) {
            alert(e instanceof Error ? e.message : 'Review gagal');
        } finally { setReviewBusy(''); }
    };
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
    const counts = useMemo(() => {
        const totals = new Map<string, number>();
        for (const item of items) totals.set(item.collectionSlug, (totals.get(item.collectionSlug) ?? 0) + 1);
        return totals;
    }, [items]);
    const collectionItems = useMemo(() => items.filter(i => i.collectionSlug === currentCollection?.slug), [items, currentCollection?.slug]);
    const scores = useMemo(() => new Map(collectionItems.map(item => [item.id, runSeoAudit(item).score])), [collectionItems]);
    const matchingItems = collectionItems.filter(item => {
        if (searchKeyword) {
            const title = fieldText(item.data?.title || item.data?.name).toLowerCase();
            const slug = (item.slug || '').toLowerCase();
            const keyword = (item.seo?.focusKeyword || '').toLowerCase();
            return title.includes(searchKeyword) || slug.includes(searchKeyword) || keyword.includes(searchKeyword);
        }
        return true;
    });
    const filteredItems = matchingItems.filter(item => statusFilter === 'all' || item.status === statusFilter)
        .sort((a, b) => orderField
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

    const endDrag = () => { setDragId(null); setOverId(null); setArmedId(null); };
    const changeSearch = (query: string) => {
        setGlobalSearch(query);
        setSelectedItemIds([]);
    };
    const clearFilters = () => {
        changeSearch('');
        setStatusFilter('all');
    };
    const chooseCollection = (slug: string) => {
        if (slug === currentCollection?.slug) return;
        setSelectedCollectionSlug(slug);
        clearFilters();
    };

    const avgSeoScore = collectionItems.length
        ? Math.round(collectionItems.reduce((acc, i) => acc + (scores.get(i.id) ?? 0), 0) / collectionItems.length)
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

    const runBatch = async (status?: ContentStatus) => {
        if (!selectedItemIds.length || quickBatchLoading) return;
        if (status ? !permissions.canWriteContent : !permissions.canDeleteContent) {
            setShowRoleModal(true);
            return;
        }
        if (!status && !confirm(`Move ${entryCount(selectedItemIds.length)} to trash?`)) return;
        setQuickBatchLoading(true);
        try {
            const result = status
                ? await onBatchStatusUpdate(selectedItemIds, status)
                : await onBatchDelete(selectedItemIds);
            if (result.success) {
                setQuickFeedback(status ? `Updated ${entryCount(result.count)}` : `Moved ${entryCount(result.count)} to trash`);
                setSelectedItemIds([]);
            } else {
                setQuickFeedback(result.message || 'Could not update these entries.');
            }
            setTimeout(() => setQuickFeedback(null), 3500);
        } finally {
            setQuickBatchLoading(false);
        }
    };

    if (!currentCollection) {
        return (
            <div className="studio-library">
                <div className="library-empty">
                    <h1>Content library</h1>
                    <p>No collections available.</p>
                    {permissions.canManageCollections && <button type="button" onClick={onOpenSchema}>Open schema</button>}
                </div>
            </div>
        );
    }

    return (
        <div className="studio-library">
            {/* Batch Operations Studio Modal */}
            {isBatchModalOpen && <BatchOperationsPanel
                isOpen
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
            />}

            {quickFeedback && <div className="library-toast" role="status">{quickFeedback}</div>}

            <header className="library-heading">
                <div>
                    <h1>Content library</h1>
                    <p>{entryCount(items.length)} across {collections.length} {collections.length === 1 ? 'collection' : 'collections'}</p>
                </div>
                {permissions.canWriteContent ? (
                    <div className="library-actions">
                        <button type="button" className="library-secondary" onClick={() => setIsBatchModalOpen(true)}
                            aria-label="Batch actions" title="Batch actions" disabled={!items.length}>
                            <Layers size={17} /><span>Batch actions</span>
                        </button>
                        <button type="button" className="library-primary" onClick={onNewItem}>
                            <Plus size={18} /> New entry
                        </button>
                    </div>
                ) : (
                    <button type="button" className="library-secondary" onClick={() => setShowRoleModal(true)}>
                        <Lock size={16} /> Read only
                    </button>
                )}
            </header>

            <section aria-label="Collections" className="library-collections">
                {collections.length <= 4 && (
                    <div className="library-cards">
                        {collections.map(col => {
                            const active = col.slug === currentCollection.slug;
                            return (
                                <button key={col.id} type="button" onClick={() => chooseCollection(col.slug)}
                                    aria-pressed={active} title={col.name}>
                                    <span className="library-icon">{getCollectionIcon(col.icon)}</span>
                                    <span className="library-name">{col.name}</span>
                                    <span>{entryCount(counts.get(col.slug) ?? 0)}</span>
                                    {active && <span className="library-check"><Check size={13} strokeWidth={3} /></span>}
                                </button>
                            );
                        })}
                    </div>
                )}
                <div className="library-picker">
                    {getCollectionIcon(currentCollection.icon)}
                    <select aria-label="Collection" value={currentCollection.slug} onChange={e => chooseCollection(e.target.value)}>
                        {collections.map(col => (
                            <option key={col.id} value={col.slug}>{col.name} ({counts.get(col.slug) ?? 0})</option>
                        ))}
                    </select>
                    <ChevronDown size={17} />
                </div>
            </section>

            <section className="library-panel" aria-label={currentCollection.name}>
                <div className="library-intro">
                    <div>
                        <h2>{currentCollection.name}</h2>
                        {currentCollection.description && <p>{currentCollection.description}</p>}
                    </div>
                    <label className="library-search">
                        <Search size={17} />
                        <input type="search" placeholder="Search entries…" aria-label="Search entries"
                            autoFocus={focusSearch} onFocus={onSearchFocused}
                            value={globalSearch} onChange={e => changeSearch(e.target.value)} />
                    </label>
                </div>
                <div className="library-filters" role="group" aria-label="Filter entries by status">
                    {(['all', 'published', 'draft', 'archived'] as const).map(status => (
                        <button key={status} type="button" aria-pressed={status === statusFilter}
                            onClick={() => { setStatusFilter(status); setSelectedItemIds([]); }}>
                            {status === 'all' ? 'All' : status === 'draft' ? 'Drafts' : status}
                            <span>{status === 'all' ? matchingItems.length : matchingItems.filter(item => item.status === status).length}</span>
                        </button>
                    ))}
                </div>
                {canReorder && <p className="library-order">Drag the handles to reorder by {orderField?.name}.</p>}
                {filteredItems.length > 0 ? (
                    <>
                        <div className="library-row library-columns">
                            {permissions.canWriteContent && (
                                <button type="button" role="checkbox" className="library-select"
                                    aria-checked={isSomeFilteredSelected ? 'mixed' : isAllFilteredSelected}
                                    aria-label="Select all entries" onClick={handleToggleSelectAll}>
                                    {isAllFilteredSelected ? <CheckSquare size={17} /> : isSomeFilteredSelected ? <MinusSquare size={17} /> : <Square size={17} />}
                                </button>
                            )}
                            <span className="library-title">Entry</span>
                            <span className="library-status">Status</span>
                            <span className="library-score">SEO</span>
                            <span className="library-date">Updated</span>
                        </div>
                        {filteredItems.map(item => {
                            const selected = selectedItemIds.includes(item.id);
                            const title = fieldText(item.data?.title || item.data?.name) || 'Untitled entry';
                            const excerpt = fieldText(item.data?.excerpt || item.data?.summary || item.data?.description);
                            const score = scores.get(item.id) ?? 0;
                            return (
                                <article key={item.id} className="library-row library-entry" data-selected={selected}
                                    data-dragging={dragId === item.id} data-over={overId === item.id && dragId !== item.id}
                                    onClick={() => onEditItem(item)}
                                    draggable={canReorder && armedId === item.id}
                                    onDragStart={e => {
                                        setDragId(item.id);
                                        e.dataTransfer.effectAllowed = 'move';
                                        e.dataTransfer.setData('text/plain', item.id);
                                    }}
                                    onDragOver={e => {
                                        if (!canReorder || !dragId) return;
                                        e.preventDefault();
                                        e.dataTransfer.dropEffect = 'move';
                                        setOverId(item.id);
                                    }}
                                    onDrop={e => { e.preventDefault(); handleDrop(item.id); endDrag(); }}
                                    onDragEnd={endDrag}
                                >
                                    {permissions.canWriteContent && (
                                        <button type="button" className="library-select" role="checkbox" aria-checked={selected}
                                            aria-label={`Select ${title}`} onClick={e => { e.stopPropagation(); handleToggleSelectItem(item.id); }}>
                                            {selected ? <CheckSquare size={17} /> : <Square size={17} />}
                                        </button>
                                    )}
                                    <div className="library-title">
                                        {canReorder && (
                                            <span title="Drag to reorder" className="library-handle"
                                                onMouseDown={() => setArmedId(item.id)} onMouseUp={() => setArmedId(null)}
                                                onClick={e => e.stopPropagation()}>
                                                <GripVertical size={17} />
                                            </span>
                                        )}
                                        <div className="min-w-0">
                                            <button type="button" title={excerpt || title} className="library-open">
                                                {orderField && <span>{String(item.data?.[orderField.key] ?? '—')} · </span>}
                                                {title}
                                            </button>
                                            <p title={item.seo?.focusKeyword}>/{currentCollection.slug}/{item.slug}</p>
                                        </div>
                                    </div>
                                    <div className="library-status">
                                        <span data-status={item.status}>{item.status}</span>
                                        {item.reviewStatus === 'pending' && <span data-status="pending">menunggu approval</span>}
                                        {item.reviewStatus === 'rejected' && <span data-status="rejected">ditolak{item.reviewedBy ? ` oleh ${item.reviewedBy}` : ''}</span>}
                                        {item.reviewStatus === 'pending' && role === 'Admin' && (
                                            <>
                                                <button type="button" disabled={reviewBusy === item.id}
                                                    onClick={e => { e.stopPropagation(); void review(item, 'approve'); }}>Approve</button>
                                                <button type="button" disabled={reviewBusy === item.id}
                                                    onClick={e => { e.stopPropagation(); void review(item, 'reject'); }}>Reject</button>
                                            </>
                                        )}
                                        {item.status === 'draft' && item.publishAt && (
                                            <time dateTime={item.publishAt}>Scheduled {new Date(item.publishAt).toLocaleString()}</time>
                                        )}
                                    </div>
                                    <div className="library-score" title={`SEO score: ${score}/100`}>
                                        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" strokeWidth="3" aria-hidden="true">
                                            <circle cx="12" cy="12" r="10" stroke="var(--rule)" />
                                            <circle cx="12" cy="12" r="10" strokeLinecap="round" transform="rotate(-90 12 12)"
                                                stroke={score >= 80 ? 'var(--studio-green)' : score >= 50 ? '#d59829' : 'var(--accent)'}
                                                pathLength="100" strokeDasharray={`${score} 100`} />
                                        </svg>
                                        <span className="sr-only">SEO </span>{score}
                                    </div>
                                    <time dateTime={item.updatedAt} className="library-date">{dateFormatter.format(new Date(item.updatedAt))}</time>
                                    <div className="library-tools">
                                        {permissions.canDeleteContent && (
                                            <button type="button" aria-label={`Move ${title} to trash`} title="Move to trash"
                                                onClick={e => {
                                                    e.stopPropagation();
                                                    if (confirm(`Move “${title}” to trash?`)) onDeleteItem(item.id);
                                                }}>
                                                <Trash2 size={16} />
                                            </button>
                                        )}
                                        <ChevronRight size={17} aria-hidden="true" />
                                    </div>
                                </article>
                            );
                        })}
                    </>
                ) : (
                    <div className="library-empty">
                        <FileText size={28} />
                        {searchKeyword || statusFilter !== 'all' ? (
                            <>
                                <h3>No matching entries</h3>
                                <button type="button" onClick={clearFilters}>Clear filters</button>
                            </>
                        ) : <h3>No entries in this collection yet</h3>}
                    </div>
                )}
                <footer className="library-footer">
                    <span>{entryCount(filteredItems.length)}</span>
                    <span>{currentCollection.fields.length} fields</span>
                    <span>Avg. SEO {collectionItems.length ? avgSeoScore : '—'}</span>
                    <code>/api/content/{currentCollection.slug}</code>
                </footer>
            </section>

            {selectedItemIds.length > 0 && (
                <div className="library-dock" role="group" aria-label="Selected entries">
                    <strong>{selectedItemIds.length} selected</strong>
                    <button type="button" onClick={() => setSelectedItemIds([])} aria-label="Clear selection"><X size={17} /></button>
                    {(['published', 'draft', 'archived'] as const).map(status => (
                        <button key={status} type="button" disabled={quickBatchLoading} onClick={() => runBatch(status)}>
                            {status === 'published' ? 'Publish' : status === 'draft' ? 'Draft' : 'Archive'}
                        </button>
                    ))}
                    {permissions.canDeleteContent && (
                        <button type="button" onClick={() => runBatch()} disabled={quickBatchLoading} aria-label="Move selected to trash">
                            <Trash2 size={16} />
                        </button>
                    )}
                    <button type="button" onClick={() => setIsBatchModalOpen(true)} disabled={quickBatchLoading} aria-label="More batch actions">
                        <Layers size={17} />
                    </button>
                </div>
            )}
        </div>
    );
};
