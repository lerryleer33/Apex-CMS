import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Inbox, RefreshCw, Trash2, Archive, MailOpen, Copy, Check } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface Submission {
  id: string;
  form: string;
  data: Record<string, unknown>;
  status: 'new' | 'read' | 'archived';
  sourceIp?: string;
  createdAt: string;
}

const FILTERS = [
  { key: '', label: 'Semua' },
  { key: 'new', label: 'Baru' },
  { key: 'read', label: 'Dibaca' },
  { key: 'archived', label: 'Arsip' },
] as const;

/**
 * Form inbox: messages public website forms post to /api/forms/<nama>.
 * The endpoint snippet is shown with this deployment's own origin so a
 * frontend can copy it verbatim; submissions are triaged here and can
 * also fan out through webhooks subscribed to form.submit.
 */
export const FormInbox: React.FC = () => {
  const { authFetch, currentUser } = useAuth();
  const [items, setItems] = useState<Submission[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const wsParam = currentUser?.workspaceId && currentUser.workspaceId !== 'default' ? `?workspace=${currentUser.workspaceId}` : '';
  const endpoint = `${window.location.origin}/api/forms/kontak${wsParam}`;
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      const q = filter ? `?status=${filter}&limit=100` : '?limit=100';
      const res = await authFetch(`/api/form-submissions${q}`);
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Gagal memuat inbox');
      if (seq !== loadSeq.current) return;
      setItems(payload.data || []);
      setTotal(payload.meta?.total ?? (payload.data || []).length);
    } catch (e) {
      if (seq === loadSeq.current) setError(e instanceof Error ? e.message : 'Gagal memuat inbox');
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
      const res = await authFetch(`/api/form-submissions${q}`);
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
      const res = await authFetch(`/api/form-submissions/${id}`, init);
      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload?.success) throw new Error(payload?.error || 'Perubahan gagal disimpan');
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Perubahan gagal disimpan');
    }
  };
  const setStatus = (id: string, status: Submission['status']) =>
    mutate(id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
  const remove = (id: string) => mutate(id, { method: 'DELETE' });

  const copyEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(endpoint);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-4">
      <section className="card-editorial">
        <div className="border-b border-rule px-5 py-3 flex items-center gap-2">
          <Inbox className="w-4 h-4 text-ink-soft" />
          <p className="label-editorial">Form Inbox — pesan dari website</p>
          <span className="font-mono text-[10px] text-ink-faint">{total} pesan</span>
          <button type="button" onClick={() => void load()} className="btn-editorial ml-auto inline-flex items-center gap-1.5 cursor-pointer">
            <RefreshCw className="w-3 h-3" />
            <span className="font-mono text-[10px] uppercase tracking-[0.18em]">Muat ulang</span>
          </button>
        </div>
        <div className="px-5 py-4 space-y-3">
          <p className="text-ink-soft text-sm leading-relaxed max-w-2xl">
            Form di website cukup POST JSON ke endpoint ini — nama terakhir adalah nama form-nya
            (mis. <code className="font-mono">kontak</code>, <code className="font-mono">lead</code>, <code className="font-mono">quote</code>).
            Tambahkan field honeypot <code className="font-mono">_gotcha</code> tersembunyi untuk menyaring bot,
            dan webhook yang berlangganan event <code className="font-mono">form.submit</code> menerima setiap pesan baru.
          </p>
          <div className="flex items-center gap-2">
            <pre className="bg-wash border border-rule p-3 font-mono text-[11px] text-ink overflow-x-auto flex-1">{`POST ${endpoint}`}</pre>
            <button type="button" onClick={() => void copyEndpoint()} className="btn-editorial inline-flex items-center gap-1.5 cursor-pointer">
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span className="font-mono text-[10px] uppercase tracking-[0.18em]">{copied ? 'Tersalin' : 'Salin'}</span>
            </button>
          </div>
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
        <p className="text-ink-faint text-sm">Belum ada pesan{filter ? ' dengan status ini' : ''}. Kirim POST pertama ke endpoint di atas untuk mencobanya.</p>
      )}

      <div className="space-y-3">
        {items.map(item => (
          <section key={item.id} className="card-editorial">
            <div className="border-b border-rule px-5 py-2.5 flex flex-wrap items-center gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] px-2 py-0.5 border border-rule text-ink-soft">{item.form}</span>
              <span className={`font-mono text-[10px] uppercase tracking-[0.14em] px-2 py-0.5 border ${item.status === 'new' ? 'border-accent text-accent' : 'border-rule text-ink-faint'}`}>
                {item.status === 'new' ? 'Baru' : item.status === 'read' ? 'Dibaca' : 'Arsip'}
              </span>
              <span className="font-mono text-[10px] text-ink-faint">
                {new Date(item.createdAt).toLocaleString('id-ID')}{item.sourceIp ? ` · ${item.sourceIp}` : ''}
              </span>
              <span className="ml-auto flex gap-1.5">
                {item.status === 'new' && (
                  <button type="button" title="Tandai dibaca" onClick={() => void setStatus(item.id, 'read')} className="btn-editorial inline-flex items-center gap-1 cursor-pointer">
                    <MailOpen className="w-3 h-3" /><span className="font-mono text-[10px] uppercase tracking-[0.14em]">Dibaca</span>
                  </button>
                )}
                {item.status !== 'archived' && (
                  <button type="button" title="Arsipkan" onClick={() => void setStatus(item.id, 'archived')} className="btn-editorial inline-flex items-center gap-1 cursor-pointer">
                    <Archive className="w-3 h-3" /><span className="font-mono text-[10px] uppercase tracking-[0.14em]">Arsip</span>
                  </button>
                )}
                <button type="button" title="Hapus" onClick={() => void remove(item.id)} className="btn-editorial inline-flex items-center gap-1 cursor-pointer">
                  <Trash2 className="w-3 h-3" /><span className="font-mono text-[10px] uppercase tracking-[0.14em]">Hapus</span>
                </button>
              </span>
            </div>
            <dl className="px-5 py-3 grid sm:grid-cols-2 gap-x-6 gap-y-2">
              {Object.entries(item.data).map(([key, value]) => (
                <div key={key} className="min-w-0">
                  <dt className="label-editorial">{key}</dt>
                  <dd className="text-ink text-sm leading-relaxed break-words whitespace-pre-wrap">
                    {typeof value === 'string' ? value : JSON.stringify(value)}
                  </dd>
                </div>
              ))}
            </dl>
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
