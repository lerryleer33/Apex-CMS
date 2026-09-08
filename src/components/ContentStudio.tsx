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
  Code
} from 'lucide-react';
import { CollectionSchema, ContentItem, ContentStatus } from '../types';
import { runSeoAudit } from '../utils/seoAuditor';
import { SeoScoreBadge } from './SeoScoreBadge';
import { useAuth } from '../context/AuthContext';
import { Lock } from 'lucide-react';

interface ContentStudioProps {
  collections: CollectionSchema[];
  items: ContentItem[];
  selectedCollectionSlug: string;
  setSelectedCollectionSlug: (slug: string) => void;
  onEditItem: (item: ContentItem) => void;
  onNewItem: () => void;
  onDeleteItem: (id: string) => void;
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
  globalSearch
}) => {
  const { role, permissions, setShowRoleModal } = useAuth();
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [localSearch, setLocalSearch] = useState<string>('');

  const currentCollection = collections.find(c => c.slug === selectedCollectionSlug) || collections[0];

  const searchKeyword = (globalSearch || localSearch).toLowerCase().trim();

  // Filter items for active collection
  const filteredItems = items.filter(item => {
    if (item.collectionSlug !== currentCollection?.slug) return false;
    if (statusFilter !== 'all' && item.status !== statusFilter) return false;
    if (searchKeyword) {
      const title = (item.data?.title || item.data?.name || '').toLowerCase();
      const slug = (item.slug || '').toLowerCase();
      const keyword = (item.seo?.focusKeyword || '').toLowerCase();
      return title.includes(searchKeyword) || slug.includes(searchKeyword) || keyword.includes(searchKeyword);
    }
    return true;
  });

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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
        {/* Left Sidebar: Collections list (Directus style) */}
        <div className="lg:col-span-1 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between mb-3 px-1">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Collections
              </span>
              <span className="text-xs text-slate-500 font-medium">
                {collections.length} models
              </span>
            </div>

            <div className="space-y-1">
              {collections.map((col) => {
                const count = items.filter(i => i.collectionSlug === col.slug).length;
                const isActive = col.slug === currentCollection?.slug;

                return (
                  <button
                    key={col.id}
                    onClick={() => setSelectedCollectionSlug(col.slug)}
                    className={`w-full flex items-center justify-between p-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer text-left ${
                      isActive
                        ? 'bg-indigo-50 text-indigo-700 font-semibold'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 truncate">
                      <div className={`p-1.5 rounded-md ${isActive ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                        {getCollectionIcon(col.icon)}
                      </div>
                      <span className="truncate">{col.name}</span>
                    </div>
                    <span className={`text-[11px] px-2 py-0.5 rounded-full ${
                      isActive ? 'bg-indigo-100/70 text-indigo-700' : 'bg-slate-100 text-slate-500'
                    }`}>
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Collection Overview Card */}
          {currentCollection && (
            <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 text-xs space-y-3">
              <div className="font-bold text-slate-800 flex items-center gap-1.5">
                <span>Model Stats: {currentCollection.name}</span>
              </div>
              <p className="text-slate-500 leading-relaxed">
                {currentCollection.description || 'Collection managing dynamic schema fields.'}
              </p>
              <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                <span className="text-slate-500">Average SEO Score</span>
                <SeoScoreBadge score={avgSeoScore} size="sm" />
              </div>
              <div className="flex items-center justify-between text-slate-500">
                <span>Fields Defined</span>
                <span className="font-semibold text-slate-700">{currentCollection.fields.length} fields</span>
              </div>
            </div>
          )}
        </div>

        {/* Right Main Table: Content Items List */}
        <div className="lg:col-span-3 space-y-4">
          {/* Header Bar */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <span>{currentCollection?.name || 'Content Items'}</span>
                <span className="text-xs font-normal text-slate-500 font-mono">
                  /api/content/{currentCollection?.slug}
                </span>
              </h1>
              <p className="text-xs text-slate-500">
                {filteredItems.length} items found in this collection
              </p>
            </div>

            <div className="flex items-center gap-3">
              {/* Status filter pills */}
              <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
                {(['all', 'published', 'draft'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded-md capitalize transition-colors font-medium cursor-pointer ${
                      statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>

              {/* Add item button */}
              {permissions.canWriteContent ? (
                <button
                  onClick={onNewItem}
                  className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Document</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowRoleModal(true)}
                  className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-500 border border-slate-200 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                  title="Content creation requires Editor or Admin role"
                >
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Create (Viewer)</span>
                </button>
              )}
            </div>
          </div>

          {/* Table / List */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            {filteredItems.length === 0 ? (
              <div className="p-12 text-center">
                <FileText className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                <h3 className="text-sm font-semibold text-slate-800 mb-1">No items found</h3>
                <p className="text-xs text-slate-500 max-w-sm mx-auto mb-4">
                  {searchKeyword
                    ? `No items matched "${searchKeyword}". Try clearing the search query.`
                    : 'Get started by creating your first SEO-optimized content item.'}
                </p>
                {permissions.canWriteContent && (
                  <button
                    onClick={onNewItem}
                    className="inline-flex items-center gap-1.5 bg-indigo-600 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-xs cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Item</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredItems.map((item) => {
                  const audit = runSeoAudit(item);
                  const title = item.data?.title || item.data?.name || 'Untitled Document';
                  const excerpt = item.data?.excerpt || item.data?.summary || item.data?.description || '';

                  return (
                    <div
                      key={item.id}
                      onClick={() => onEditItem(item)}
                      className="p-4 sm:p-5 hover:bg-slate-50/80 transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 group"
                    >
                      <div className="space-y-1.5 max-w-xl">
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full ${
                              item.status === 'published'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : item.status === 'draft'
                                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                : 'bg-slate-100 text-slate-600 border border-slate-200'
                            }`}
                          >
                            {item.status}
                          </span>

                          {item.seo?.focusKeyword && (
                            <span className="text-[11px] text-slate-500 bg-slate-100 px-2 py-0.5 rounded font-mono">
                              kw: {item.seo.focusKeyword}
                            </span>
                          )}

                          <span className="text-[11px] text-slate-400 font-mono">
                            /{currentCollection.slug}/{item.slug}
                          </span>
                        </div>

                        <h3 className="text-sm font-semibold text-slate-900 group-hover:text-indigo-600 transition-colors">
                          {title}
                        </h3>

                        {excerpt && (
                          <p className="text-xs text-slate-500 line-clamp-1">
                            {excerpt}
                          </p>
                        )}
                      </div>

                      {/* Right side: SEO Score & Quick Actions */}
                      <div className="flex items-center gap-4 shrink-0 justify-between sm:justify-end">
                        <div className="flex flex-col items-end gap-1">
                          <SeoScoreBadge score={audit.score} size="sm" />
                          <span className="text-[10px] text-slate-400">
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
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="Delete Item"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                          <div className="p-1.5 rounded-lg text-slate-400 group-hover:text-indigo-600 transition-colors">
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
