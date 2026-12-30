import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollText } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface Entry {
  id: number;
  actor: string;
  role: string;
  action: string;
  collectionSlug: string;
  itemSlug: string;
  detail: string;
  createdAt: string;
}

const ACTIONS = ['', 'content.create', 'content.update', 'content.delete', 'content.approve', 'content.reject', 'collection.create', 'collection.update', 'collection.delete'];

export const AuditLog: React.FC = () => {
  const { authFetch } = useAuth();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [action, setAction] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const seq = useRef(0);

  const load = useCallback(async (offset = 0) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const q = new URLSearchParams({ limit: '50', offset: String(offset) });
      if (action) q.set('action', action);
      const res = await authFetch(`/api/audit-log?${q}`);
      const body = await res.json().catch(() => ({}));
      if (mine !== seq.current) return;
      if (!res.ok || body.success === false) throw new Error(body.error || `HTTP ${res.status}`);
      setEntries((prev) => (offset === 0 ? body.data : [...prev, ...body.data]));
      setTotal(body.meta?.total ?? body.data.length);
      setError('');
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : 'Gagal memuat audit log');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [action, authFetch]);

  useEffect(() => { void load(0); }, [load]);

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6">
      <div className="flex items-center gap-3 mb-1">
        <ScrollText className="w-6 h-6 text-accent" />
        <h1 className="text-2xl font-bold text-ink">Audit Log</h1>
      </div>
      <p className="text-sm text-ink-soft mb-5">Siapa mengubah apa di workspace ini. Hanya Admin yang bisa melihat.</p>
      <div className="flex gap-2 mb-4 flex-wrap">
        {ACTIONS.map((a) => (
          <button key={a || 'all'} onClick={() => setAction(a)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${action === a ? 'bg-accent text-white border-accent' : 'bg-paper text-ink-soft border-line hover:bg-wash'}`}>
            {a || 'Semua'}
          </button>
        ))}
      </div>
      {error && <div role="alert" className="mb-4 p-3 rounded-lg bg-wash border border-line text-sm text-ink">{error}</div>}
      {loading && entries.length === 0 ? (
        <p className="text-sm text-ink-soft">Memuat…</p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-ink-soft">Belum ada aktivitas tercatat.</p>
      ) : (
        <div className="border border-line rounded-xl overflow-hidden">
          {entries.map((e) => (
            <div key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 border-b border-line last:border-b-0 bg-paper">
              <span className="font-mono text-xs font-bold text-accent">{e.action}</span>
              <span className="text-sm text-ink">{e.actor || '—'}{e.role ? ` (${e.role})` : ''}</span>
              <span className="text-sm text-ink-soft">{e.collectionSlug}{e.itemSlug ? ` / ${e.itemSlug}` : ''}{e.detail ? ` · ${e.detail}` : ''}</span>
              <span className="ml-auto text-xs text-ink-faint">{new Date(e.createdAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      )}
      {entries.length < total && (
        <button onClick={() => void load(entries.length)} disabled={loading}
          className="mt-4 px-4 py-2 rounded-lg border border-line text-sm font-semibold text-ink hover:bg-wash disabled:opacity-50">
          Muat lebih banyak ({entries.length} dari {total})
        </button>
      )}
    </div>
  );
};
