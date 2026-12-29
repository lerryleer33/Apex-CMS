import React, { useCallback, useEffect, useState } from 'react';
import { Plug, Plus, Trash2 } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface Hook {
  id: string;
  name: string;
  event: string;
  collection?: string;
  url: string;
  enabled: boolean;
  failClosed: boolean;
  createdAt: string;
}

/**
 * Plugin hooks: synchronous filters that run before content is saved.
 * The endpoint receives {event, collection, item:{slug,status,data}} and
 * may answer {"data": {...}} to transform fields, {"reject": "reason"}
 * to block the save, or plain 2xx to approve unchanged. Requests are
 * HMAC-signed (X-CMS-Signature) when a secret is set.
 */
export const PluginHooks: React.FC = () => {
  const { authFetch, permissions } = useAuth();
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', event: 'content.before_create', collection: '', url: '', secret: '', failClosed: false });

  const load = useCallback(async () => {
    try {
      const res = await authFetch('/api/hooks');
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Gagal memuat hooks');
      setHooks(payload.data || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat hooks');
    }
  }, [authFetch]);

  useEffect(() => { if (permissions.canManageWebhooks) void load(); }, [load, permissions.canManageWebhooks]);

  if (!permissions.canManageWebhooks) return null;

  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Permintaan gagal');
    } finally {
      setBusy(false);
    }
  };
  const create = () => run(async () => {
    const res = await authFetch('/api/hooks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) throw new Error(payload?.error || 'Gagal membuat hook');
    setForm({ name: '', event: 'content.before_create', collection: '', url: '', secret: '', failClosed: false });
    await load();
  });
  const toggle = (hook: Hook) => run(async () => {
    const res = await authFetch(`/api/hooks/${hook.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !hook.enabled }),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) throw new Error(payload?.error || 'Gagal mengubah hook');
    await load();
  });
  const remove = (id: string) => run(async () => {
    const res = await authFetch(`/api/hooks/${id}`, { method: 'DELETE' });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) throw new Error(payload?.error || 'Gagal menghapus hook');
    await load();
  });

  const inputCls = 'bg-paper border border-rule px-2.5 py-1.5 text-sm text-ink w-full';

  return (
    <section className="card-editorial mt-4">
      <div className="border-b border-rule px-5 py-3 flex items-center gap-2">
        <Plug className="w-4 h-4 text-ink-soft" />
        <p className="label-editorial">Plugin Hooks</p>
        <span className="font-mono text-[10px] text-ink-faint">{hooks.length} hook</span>
      </div>
      <div className="px-5 py-4 space-y-4">
        <p className="text-ink-soft text-sm leading-relaxed max-w-2xl">
          Berbeda dari webhook yang memberi tahu <em>setelah</em> kejadian, hook berjalan <em>sebelum</em> konten
          disimpan: CMS mengirim <code className="font-mono">{'{event, collection, item}'}</code> ke URL kamu, dan endpoint
          bisa menjawab <code className="font-mono">{'{"data": {...}}'}</code> untuk mengubah field,{' '}
          <code className="font-mono">{'{"reject": "alasan"}'}</code> untuk menolak simpan, atau 2xx polos untuk menyetujui.
          Batas 3 detik per hook; tanda tangan HMAC di header <code className="font-mono">X-CMS-Signature</code> bila secret diisi.
        </p>
        {error && <p className="text-accent text-sm">{error}</p>}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          <input className={inputCls} placeholder="Nama hook" value={form.name}
            onChange={e => setForm({ ...form, name: e.target.value })} />
          <select className={inputCls} value={form.event}
            onChange={e => setForm({ ...form, event: e.target.value })}>
            <option value="content.before_create">content.before_create</option>
            <option value="content.before_update">content.before_update</option>
          </select>
          <input className={inputCls} placeholder="Koleksi (kosong = semua)" value={form.collection}
            onChange={e => setForm({ ...form, collection: e.target.value })} />
          <input className={inputCls} placeholder="https://endpoint-kamu/hook" value={form.url}
            onChange={e => setForm({ ...form, url: e.target.value })} />
          <input type="password" className={inputCls} placeholder="Secret HMAC (opsional)" value={form.secret}
            onChange={e => setForm({ ...form, secret: e.target.value })} />
          <label className="flex items-center gap-2 text-sm text-ink-soft px-1">
            <input type="checkbox" checked={form.failClosed}
              onChange={e => setForm({ ...form, failClosed: e.target.checked })} />
            Fail-closed (error hook = simpan ditolak)
          </label>
        </div>
        <button type="button" onClick={() => void create()} disabled={!form.url || busy}
          className="btn-editorial inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
          <Plus className="w-3.5 h-3.5" />
          <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Tambah hook</span>
        </button>

        <div className="space-y-2">
          {hooks.map(hook => (
            <div key={hook.id} className="border border-rule px-3.5 py-2.5 flex flex-wrap items-center gap-2">
              <span className="text-ink text-sm font-medium">{hook.name}</span>
              <span className="font-mono text-[10px] uppercase tracking-[0.12em] px-2 py-0.5 border border-rule text-ink-soft">{hook.event}</span>
              {hook.collection && <span className="font-mono text-[10px] text-ink-faint">{hook.collection}</span>}
              {hook.failClosed && <span className="font-mono text-[10px] uppercase tracking-[0.12em] px-2 py-0.5 border border-accent text-accent">fail-closed</span>}
              <span className="font-mono text-[11px] text-ink-faint truncate max-w-64">{hook.url}</span>
              <span className="ml-auto flex gap-1.5">
                <button type="button" onClick={() => void toggle(hook)} className="btn-editorial cursor-pointer">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em]">{hook.enabled ? 'Nonaktifkan' : 'Aktifkan'}</span>
                </button>
                <button type="button" onClick={() => void remove(hook.id)} className="btn-editorial inline-flex items-center gap-1 cursor-pointer">
                  <Trash2 className="w-3 h-3" /><span className="font-mono text-[10px] uppercase tracking-[0.14em]">Hapus</span>
                </button>
              </span>
            </div>
          ))}
          {hooks.length === 0 && <p className="text-ink-faint text-sm">Belum ada hook.</p>}
        </div>
      </div>
    </section>
  );
};
