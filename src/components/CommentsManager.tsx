import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, RefreshCw, Trash2, Check, ShieldAlert, Clock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface CommentItem {
  id: string;
  collectionSlug: string;
  itemSlug: string;
  parentId?: string;
  authorName: string;
  authorEmail?: string;
  body: string;
  status: 'pending' | 'approved' | 'spam';
  sourceIp?: string;
  createdAt: string;
}

const FILTERS = [
  { key: 'pending', label: 'Menunggu' },
  { key: 'approved', label: 'Disetujui' },
  { key: 'spam', label: 'Spam' },
  { key: '', label: 'Semua' },
] as const;

/**
 * Comment moderation. Public submissions land as pending and only show on
 * the website after approval here; the public list endpoint never exposes
 * author email or IP.
 */
export const CommentsManager: React.FC = () => {
  const { authFetch, currentUser } = useAuth();
  const [items, setItems] = useState<CommentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<string>('pending');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const origin = window.location.origin;
  const wsParam = currentUser?.workspaceId && currentUser.workspaceId !== 'default' ? `?workspace=${currentUser.workspaceId}` : '';
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      const q = filter ? `?status=${filter}&limit=100` : '?limit=100';
      const res = await authFetch(`/api/comments${q}`);
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Gagal memuat komentar');
      if (seq !== loadSeq.current) return;
      setItems(payload.data || []);
      setTotal(payload.meta?.total ?? (payload.data || []).length);
    } catch (e) {
      if (seq === loadSeq.current) setError(e instanceof Error ? e.message : 'Gagal memuat komentar');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [authFetch, filter]);

  useEffect(() => { void load(); }, [load]);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const q = filter ? `?status=${filter}&limit=100&offset=${items.length}` : `?limit=100&offset=${items.length}`;
      const res = await authFetch(`/api/comments${q}`);
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Gagal memuat lagi');
      setItems(prev => [...prev, ...(payload.data || [])]);
      setTotal(payload.meta?.total ?? total);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat lagi');
    } finally {
      setLoadingMore(false);
    }
  };


  const mutate = async (id: string, init: RequestInit) => {
    setError(null);
    try {
      const res = await authFetch(`/api/comments/${id}`, init);
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) throw new Error(payload?.error || 'Perubahan gagal disimpan');
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Perubahan gagal disimpan');
    }
  };
  const setStatus = (id: string, status: CommentItem['status']) =>
    mutate(id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
  const remove = (id: string) => mutate(id, { method: 'DELETE' });

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-4">
      <section className="card-editorial">
        <div className="border-b border-rule px-5 py-3 flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-ink-soft" />
          <p className="label-editorial">Komentar — moderasi</p>
          <span className="font-mono text-[10px] text-ink-faint">{total} komentar</span>
          <button type="button" onClick={() => void load()} className="btn-editorial ml-auto inline-flex items-center gap-1.5 cursor-pointer">
            <RefreshCw className="w-3 h-3" />
            <span className="font-mono text-[10px] uppercase tracking-[0.18em]">Muat ulang</span>
          </button>
        </div>
        <div className="px-5 py-4 space-y-3">
          <p className="text-ink-soft text-sm leading-relaxed max-w-2xl">
            Website mengirim komentar ke <code className="font-mono">POST {origin}/api/comments/&lt;koleksi&gt;/&lt;slug-artikel&gt;{wsParam}</code> dengan
            JSON <code className="font-mono">{'{"name","email","body"}'}</code> dan membaca yang sudah disetujui dari endpoint yang sama (GET).
            Komentar baru berstatus menunggu sampai kamu setujui di sini; webhook <code className="font-mono">comment.create</code> memberi tahu setiap komentar masuk.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map(f => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={`font-mono text-[10px] uppercase tracking-[0.14em] px-2.5 py-1 border cursor-pointer ${filter === f.key ? 'bg-ink text-paper border-ink' : 'border-rule text-ink-soft hover:bg-wash'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {error && <p className="text-accent text-sm">{error}</p>}
      {loading && <p className="text-ink-faint text-sm">Memuat…</p>}
      {!loading && items.length === 0 && (
        <p className="text-ink-faint text-sm">Tidak ada komentar{filter ? ' dengan status ini' : ''}.</p>
      )}

      <div className="space-y-3">
        {items.map(item => (
          <section key={item.id} className="card-editorial">
            <div className="border-b border-rule px-5 py-2.5 flex flex-wrap items-center gap-2">
              <span className="text-ink text-sm font-medium">{item.authorName}</span>
              {item.authorEmail && <span className="font-mono text-[10px] text-ink-faint">{item.authorEmail}</span>}
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] px-2 py-0.5 border border-rule text-ink-soft">
                {item.collectionSlug}/{item.itemSlug}
              </span>
              <span className={`font-mono text-[10px] uppercase tracking-[0.14em] px-2 py-0.5 border ${item.status === 'pending' ? 'border-accent text-accent' : 'border-rule text-ink-faint'}`}>
                {item.status === 'pending' ? 'Menunggu' : item.status === 'approved' ? 'Disetujui' : 'Spam'}
              </span>
              <span className="font-mono text-[10px] text-ink-faint">
                {new Date(item.createdAt).toLocaleString('id-ID')}{item.sourceIp ? ` · ${item.sourceIp}` : ''}
              </span>
              <span className="ml-auto flex gap-1.5">
                {item.status !== 'approved' && (
                  <button type="button" onClick={() => void setStatus(item.id, 'approved')} className="btn-editorial inline-flex items-center gap-1 cursor-pointer">
                    <Check className="w-3 h-3" /><span className="font-mono text-[10px] uppercase tracking-[0.14em]">Setujui</span>
                  </button>
                )}
                {item.status === 'approved' && (
                  <button type="button" onClick={() => void setStatus(item.id, 'pending')} className="btn-editorial inline-flex items-center gap-1 cursor-pointer">
                    <Clock className="w-3 h-3" /><span className="font-mono text-[10px] uppercase tracking-[0.14em]">Tahan</span>
                  </button>
                )}
                {item.status !== 'spam' && (
                  <button type="button" onClick={() => void setStatus(item.id, 'spam')} className="btn-editorial inline-flex items-center gap-1 cursor-pointer">
                    <ShieldAlert className="w-3 h-3" /><span className="font-mono text-[10px] uppercase tracking-[0.14em]">Spam</span>
                  </button>
                )}
                <button type="button" onClick={() => void remove(item.id)} className="btn-editorial inline-flex items-center gap-1 cursor-pointer">
                  <Trash2 className="w-3 h-3" /><span className="font-mono text-[10px] uppercase tracking-[0.14em]">Hapus</span>
                </button>
              </span>
            </div>
            <p className="px-5 py-3 text-ink text-sm leading-relaxed whitespace-pre-wrap break-words">{item.body}</p>
          </section>
        ))}
      </div>
      {items.length < total && (
        <button type="button" onClick={() => void loadMore()} disabled={loadingMore}
          className="btn-editorial cursor-pointer disabled:opacity-50">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em]">
            {loadingMore ? 'Memuat…' : `Muat lebih banyak (${items.length} dari ${total})`}
          </span>
        </button>
      )}
    </div>
  );
};
