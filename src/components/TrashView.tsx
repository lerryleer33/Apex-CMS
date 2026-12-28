import React, { useState } from 'react';
import { Trash2, RotateCcw, XCircle, RefreshCw, AlertTriangle } from 'lucide-react';
import { ContentItem, CollectionSchema } from '../types';
import { useAuth } from '../context/AuthContext';

interface TrashViewProps {
  trashItems: ContentItem[];
  collections: CollectionSchema[];
  onRestore: (item: ContentItem) => void;
  onPurge: (id: string) => void;
  onEmptyTrash: () => void;
  onRefresh: () => void;
}

export const TrashView: React.FC<TrashViewProps> = ({
  trashItems,
  collections,
  onRestore,
  onPurge,
  onEmptyTrash,
  onRefresh
}) => {
  const { permissions, role } = useAuth();
  const canWrite = permissions.canWriteContent;
  const isAdmin = role === 'Admin';
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [purgeTarget, setPurgeTarget] = useState<ContentItem | null>(null);

  const colLabel = (slug: string) => collections.find(c => c.slug === slug)?.name || slug;

  const fmtDate = (iso?: string) => {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString(); } catch { return iso; }
  };

  if (trashItems.length === 0) {
    return (
      <div className="page-enter max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="border border-ink bg-paper">
          <div className="p-10 text-center">
            <Trash2 className="w-10 h-10 mx-auto mb-4 text-ink-soft" strokeWidth={1.5} />
            <h2 className="font-serif text-2xl text-ink mb-2">Trash is empty</h2>
            <p className="text-ink-soft mb-6 max-w-md mx-auto">
              Deleted content lands here first. Nothing is permanent until you empty the trash or delete forever.
            </p>
            <button type="button" onClick={onRefresh} className="btn-editorial-secondary">
              <RefreshCw className="w-4 h-4" /> Refresh
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-enter max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Header */}
      <div className="flex items-end justify-between gap-4 mb-6">
        <div>
          <p className="label-editorial text-accent mb-1">Recoverable · Retention 30 days</p>
          <h1 className="font-serif text-3xl text-ink">Trash</h1>
          <p className="text-ink-soft mt-1">
            {trashItems.length} item{trashItems.length === 1 ? '' : 's'} deleted — restore anytime before purge.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={onRefresh} className="btn-editorial-secondary" title="Reload trash list">
            <RefreshCw className="w-4 h-4" />
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setConfirmEmpty(true)}
              className="btn-editorial-danger"
            >
              <Trash2 className="w-4 h-4" /> Empty trash
            </button>
          )}
        </div>
      </div>

      {/* Items */}
      <div className="border border-ink bg-paper divide-y divide-ink/10">
        {trashItems.map(item => (
          <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="label-editorial text-ink-soft">{colLabel(item.collectionSlug)}</span>
                <span className="text-ink/20">·</span>
                <span className="label-editorial">{item.status}</span>
                {item.publishAt && (
                  <>
                    <span className="text-ink/20">·</span>
                    <span className="label-editorial text-accent">scheduled {fmtDate(item.publishAt)}</span>
                  </>
                )}
              </div>
              <h3 className="font-serif text-lg text-ink truncate">
                {String(item.data?.title ?? item.slug ?? item.id)}
              </h3>        <p className="text-xs text-ink-soft">
                deleted {fmtDate(item.deletedAt)}
              </p>
            </div>

            {canWrite && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onRestore(item)}
                  className="btn-editorial-secondary"
                  title="Put this item back into Content"
                >
                  <RotateCcw className="w-4 h-4" /> Restore
                </button>
                <button
                  type="button"
                  onClick={() => setPurgeTarget(item)}
                  className="btn-editorial-danger"
                  title="Delete permanently — cannot be undone"
                >
                  <XCircle className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Empty-trash confirmation */}
      {confirmEmpty && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/60">
          <div className="w-full max-w-md bg-paper border border-ink p-6">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="w-5 h-5 text-accent" />
              <h3 className="font-serif text-xl text-ink">Empty entire trash?</h3>
            </div>
            <p className="text-ink-soft mb-6">
              All {trashItems.length} item{trashItems.length === 1 ? '' : 's'} will be permanently deleted. This cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmEmpty(false)} className="btn-editorial-secondary">Cancel</button>
              <button
                type="button"
                onClick={() => { onEmptyTrash(); setConfirmEmpty(false); }}
                className="btn-editorial-danger"
              >
                Delete forever
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single-item purge confirmation */}
      {purgeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/60">
          <div className="w-full max-w-md bg-paper border border-ink p-6">
            <div className="flex items-center gap-2 mb-3">
              <AlertTriangle className="w-5 h-5 text-accent" />
              <h3 className="font-serif text-xl text-ink">Delete forever?</h3>
            </div>
            <p className="text-ink-soft mb-1">
              “{String(purgeTarget.data?.title ?? purgeTarget.slug ?? purgeTarget.id)}” will be permanently deleted,
              including its revision history. This cannot be undone.
            </p>
            <p className="text-xs text-ink-soft mb-6">Slug “{purgeTarget.slug}” will become available again.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPurgeTarget(null)} className="btn-editorial-secondary">Cancel</button>
              <button
                type="button"
                onClick={() => { onPurge(purgeTarget.id); setPurgeTarget(null); }}
                className="btn-editorial-danger"
              >
                Delete forever
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
