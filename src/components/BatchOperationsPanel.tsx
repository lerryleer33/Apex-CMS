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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-6xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="p-4 sm:px-6 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-xs">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 tracking-tight">
                  Batch Operations Studio
                </h2>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Bulk Actions
                </span>
                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                  Webhook-Synced
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Simultaneously update publication statuses, archive pipelines, or safely batch delete multiple content items
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-slate-700 p-2 rounded-xl hover:bg-slate-200/60 transition-colors cursor-pointer"
              title="Close panel"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Floating Notification */}
        {notification && (
          <div
            className={`mx-6 mt-3 p-3 rounded-xl border text-xs flex items-center justify-between gap-3 animate-in slide-in-from-top-2 ${
              notification.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-rose-50 text-rose-800 border-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {notification.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span className="font-semibold">{notification.message}</span>
            </div>
            <button
              type="button"
              onClick={() => setNotification(null)}
              className="text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Main Content Layout: Two Columns (Left: Selection & Table, Right: Action Configurator) */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Left Column: Filter & Selection Table (7 cols) */}
          <div className="lg:col-span-7 border-r border-slate-200 flex flex-col overflow-hidden bg-slate-50/30">
            {/* Filter Bar */}
            <div className="p-3.5 border-b border-slate-200 bg-white space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                {/* Search */}
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search by title, slug, or focus keyword..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-indigo-500 text-slate-800 placeholder:text-slate-400"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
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
                    className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-hidden focus:ring-1 focus:ring-indigo-500 cursor-pointer"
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
                    className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-hidden focus:ring-1 focus:ring-indigo-500 cursor-pointer capitalize"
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
                <div className="flex items-center gap-1 text-slate-500 font-medium">
                  <span className="text-slate-400 uppercase tracking-wider text-[10px] font-bold mr-1">Select:</span>
                  <button
                    type="button"
                    onClick={handleSelectAllVisible}
                    className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition-colors cursor-pointer"
                  >
                    All ({availableItems.length})
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectAllDrafts}
                    className="px-2 py-0.5 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded border border-amber-200 transition-colors cursor-pointer"
                  >
                    All Drafts
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectAllPublished}
                    className="px-2 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded border border-emerald-200 transition-colors cursor-pointer"
                  >
                    All Published
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectLowSeo}
                    className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 rounded border border-indigo-200 transition-colors cursor-pointer"
                    title="Select items with SEO score below 60"
                  >
                    Low SEO (&lt;60)
                  </button>
                  <button
                    type="button"
                    onClick={handleInvertSelection}
                    className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded transition-colors cursor-pointer"
                  >
                    Invert
                  </button>
                </div>

                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAllSelection}
                    className="text-rose-600 hover:text-rose-700 font-medium cursor-pointer"
                  >
                    Clear ({selectedIds.length})
                  </button>
                )}
              </div>
            </div>

            {/* Selection Header Row */}
            <div className="px-4 py-2 bg-slate-100/70 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600 font-semibold">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={isAllVisibleSelected ? handleDeselectAllVisible : handleSelectAllVisible}
                  className="p-0.5 hover:text-indigo-600 cursor-pointer"
                  title={isAllVisibleSelected ? 'Deselect all visible' : 'Select all visible'}
                >
                  {isAllVisibleSelected ? (
                    <CheckSquare className="w-4 h-4 text-indigo-600" />
                  ) : isSomeVisibleSelected ? (
                    <MinusSquare className="w-4 h-4 text-indigo-600" />
                  ) : (
                    <Square className="w-4 h-4 text-slate-400" />
                  )}
                </button>
                <span>Items Pool ({availableItems.length})</span>
              </div>
              <div className="text-[11px] font-medium text-slate-500">
                <span className="font-bold text-indigo-600">{selectedIds.length}</span> items currently selected
              </div>
            </div>

            {/* Items List */}
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-white">
              {availableItems.length === 0 ? (
                <div className="p-12 text-center">
                  <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                  <p className="text-xs font-medium text-slate-600">No items match this filter criteria</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">Try resetting search keywords or collection filters</p>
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
                      className={`px-4 py-3 flex items-center justify-between gap-3 transition-colors cursor-pointer select-none ${
                        isSelected ? 'bg-indigo-50/60 hover:bg-indigo-50' : 'hover:bg-slate-50'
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
                            <CheckSquare className="w-4 h-4 text-indigo-600" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-300 hover:text-slate-400" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[10px] font-mono text-slate-400 uppercase bg-slate-100 px-1.5 py-0.2 rounded">
                              {item.collectionSlug}
                            </span>
                            <span
                              className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.2 rounded-full ${
                                item.status === 'published'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : item.status === 'draft'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {item.status}
                            </span>
                            <span className="text-[11px] text-slate-400 font-mono truncate">
                              /{item.slug}
                            </span>
                          </div>
                          <div className="text-xs font-bold text-slate-900 truncate mt-0.5">
                            {title}
                          </div>
                        </div>
                      </div>

                      {/* Right Meta */}
                      <div className="flex items-center gap-2.5 shrink-0">
                        <SeoScoreBadge score={audit.score} size="sm" />
                        <span className="text-[10px] text-slate-400 hidden sm:inline">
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
          <div className="lg:col-span-5 flex flex-col overflow-y-auto bg-white p-5 space-y-5">
            {/* Tabs */}
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setActiveTab('status')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  activeTab === 'status'
                    ? 'bg-white text-indigo-600 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Bulk Status</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('delete')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  activeTab === 'delete'
                    ? 'bg-white text-rose-600 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Bulk Delete</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('history')}
                className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  activeTab === 'history'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Audit Log</span>
              </button>
            </div>

            {/* Selection Overview Pill */}
            <div className="bg-indigo-50/50 rounded-xl p-3.5 border border-indigo-100 text-xs space-y-2">
              <div className="flex items-center justify-between font-bold text-slate-900">
                <span className="flex items-center gap-1.5">
                  <CheckSquare className="w-4 h-4 text-indigo-600" />
                  <span>Selected Targets: {selectedIds.length} items</span>
                </span>
                <span className="text-[11px] text-slate-500 font-medium">
                  {availableItems.length} in current view
                </span>
              </div>

              {selectedIds.length > 0 ? (
                <div className="pt-2 border-t border-indigo-100 flex flex-wrap gap-2 text-[11px]">
                  <span className="bg-white px-2 py-0.5 rounded border border-indigo-200 text-slate-700">
                    Drafts: <strong className="text-amber-700">{statusBreakdown.draft}</strong>
                  </span>
                  <span className="bg-white px-2 py-0.5 rounded border border-indigo-200 text-slate-700">
                    Published: <strong className="text-emerald-700">{statusBreakdown.published}</strong>
                  </span>
                  <span className="bg-white px-2 py-0.5 rounded border border-indigo-200 text-slate-700">
                    Archived: <strong className="text-slate-700">{statusBreakdown.archived}</strong>
                  </span>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500 italic">
                  No items selected yet. Use the checkboxes on the left or click preset filters.
                </p>
              )}
            </div>

            {/* TAB 1: BULK STATUS UPDATE */}
            {activeTab === 'status' && (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1.5">
                    Target Publication Status
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      {
                        status: 'published' as ContentStatus,
                        label: 'Published',
                        color: 'emerald',
                        desc: 'Live on API'
                      },
                      {
                        status: 'draft' as ContentStatus,
                        label: 'Draft',
                        color: 'amber',
                        desc: 'Unpublished'
                      },
                      {
                        status: 'archived' as ContentStatus,
                        label: 'Archived',
                        color: 'slate',
                        desc: 'Deprecated'
                      }
                    ].map(st => {
                      const isSelected = targetStatus === st.status;
                      return (
                        <button
                          key={st.status}
                          type="button"
                          onClick={() => setTargetStatus(st.status)}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            isSelected
                              ? 'border-indigo-600 bg-indigo-50/50 shadow-xs ring-1 ring-indigo-600'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <div className="text-xs font-bold text-slate-900 flex items-center justify-between">
                            <span>{st.label}</span>
                            {isSelected && <Check className="w-3.5 h-3.5 text-indigo-600" />}
                          </div>
                          <span className="text-[10px] text-slate-500 block mt-0.5">
                            {st.desc}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Impact Preview */}
                <div className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs space-y-2">
                  <div className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-slate-500" />
                    <span>Pipeline Impact Summary</span>
                  </div>
                  <ul className="text-[11px] text-slate-600 space-y-1 list-disc list-inside">
                    <li>
                      Will update <strong>{selectedIds.length}</strong> items to status{' '}
                      <strong className="uppercase text-indigo-700">{targetStatus}</strong>.
                    </li>
                    {targetStatus === 'published' && (
                      <li>
                        Items marked <strong>published</strong> will update their <code className="bg-slate-200/70 px-1 py-0.2 rounded font-mono">publishedAt</code> timestamp and immediately become available to public frontend queries.
                      </li>
                    )}
                    <li>
                      Triggers <code className="bg-slate-200/70 px-1 py-0.2 rounded font-mono">content.update</code> webhooks to connected endpoints.
                    </li>
                  </ul>
                </div>

                {/* Role Warning / Action Button */}
                {!permissions.canWriteContent ? (
                  <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 text-amber-800">
                      <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Viewer role cannot modify content. Switch to Editor or Admin.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRoleModal(true)}
                      className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold text-[11px] shrink-0 cursor-pointer"
                    >
                      Switch Role
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={selectedIds.length === 0 || isExecuting}
                    onClick={handleExecuteStatusUpdate}
                    className={`w-full py-2.5 rounded-xl text-xs font-semibold shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer ${
                      selectedIds.length === 0 || isExecuting
                        ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-indigo-500/20'
                    }`}
                  >
                    {isExecuting ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Updating {selectedIds.length} items...</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Apply Status &apos;{targetStatus}&apos; to {selectedIds.length} Items</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            )}

            {/* TAB 2: BULK DELETION */}
            {activeTab === 'delete' && (
              <div className="space-y-4">
                <div className="bg-rose-50 border border-rose-200 p-4 rounded-xl text-xs space-y-2">
                  <div className="flex items-center gap-2 text-rose-800 font-bold">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>Permanent Multi-Item Deletion</span>
                  </div>
                  <p className="text-[11px] text-rose-700 leading-relaxed">
                    You are about to delete <strong>{selectedIds.length} content items</strong> across{' '}
                    <strong>{Object.keys(collectionBreakdown).length} collections</strong>. This action cannot be reversed.
                  </p>
                  <div className="pt-2 border-t border-rose-200/80 text-[11px] text-rose-800 space-y-0.5">
                    {Object.entries(collectionBreakdown).map(([slug, count]) => (
                      <div key={slug} className="flex justify-between">
                        <span className="font-mono">{slug}:</span>
                        <strong>{count} items</strong>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Confirmation Checkbox */}
                <div className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-2">
                  <label className="flex items-start gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={confirmDeleteChecked}
                      onChange={e => setConfirmDeleteChecked(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500 cursor-pointer"
                    />
                    <span className="text-xs text-slate-700 font-medium leading-tight">
                      I understand that deleting these {selectedIds.length} items will remove them permanently and trigger <code className="font-mono text-slate-800 bg-slate-100 px-1 rounded">content.delete</code> webhook alerts.
                    </span>
                  </label>
                </div>

                {/* Role Warning / Action Button */}
                {!permissions.canDeleteContent ? (
                  <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 text-amber-800">
                      <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Role &apos;{role}&apos; lacks deletion permission. Switch to Admin or Editor.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowRoleModal(true)}
                      className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-semibold text-[11px] shrink-0 cursor-pointer"
                    >
                      Switch Role
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={selectedIds.length === 0 || !confirmDeleteChecked || isExecuting}
                    onClick={handleExecuteBatchDelete}
                    className={`w-full py-2.5 rounded-xl text-xs font-semibold shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer ${
                      selectedIds.length === 0 || !confirmDeleteChecked || isExecuting
                        ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                        : 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-500/20'
                    }`}
                  >
                    {isExecuting ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin" />
                        <span>Deleting {selectedIds.length} items...</span>
                      </>
                    ) : (
                      <>
                        <Trash2 className="w-4 h-4" />
                        <span>Permanently Delete {selectedIds.length} Items</span>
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
                  <span className="text-xs font-bold text-slate-800">Session Batch Operations Log</span>
                  <span className="text-[11px] text-slate-400">{operationHistory.length} actions</span>
                </div>

                {operationHistory.length === 0 ? (
                  <div className="p-8 text-center bg-slate-50 rounded-xl border border-slate-200">
                    <Clock className="w-6 h-6 text-slate-300 mx-auto mb-1.5" />
                    <p className="text-xs text-slate-500 font-medium">No batch operations executed yet in this session</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Bulk status changes and deletions will appear here with timestamps</p>
                  </div>
                ) : (
                  <div className="space-y-2 max-h-80 overflow-y-auto">
                    {operationHistory.map(rec => (
                      <div
                        key={rec.id}
                        className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.2 rounded ${
                              rec.action === 'status_update'
                                ? 'bg-indigo-100 text-indigo-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {rec.action === 'status_update' ? `Status → ${rec.targetStatus}` : 'Deleted'}
                          </span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            {new Date(rec.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        <p className="text-xs font-semibold text-slate-800 mt-1">{rec.summary}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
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
