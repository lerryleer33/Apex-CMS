import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';

interface Perm {
  role: 'Editor' | 'Viewer';
  collectionSlug: string;
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  fields?: string[];
}
interface Col { slug: string; name: string; fields: { key: string }[] }

/**
 * Granular permissions: per role (Editor/Viewer) per collection.
 * No saved rule = role defaults (Editor full content, Viewer read).
 * Fields empty = all fields; otherwise only the listed keys are
 * readable/writable for that role.
 */
export const PermissionsMatrix: React.FC = () => {
  const { authFetch } = useAuth();
  const [cols, setCols] = useState<Col[]>([]);
  const [perms, setPerms] = useState<Perm[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [colRes, permRes] = await Promise.all([
        authFetch('/api/collections'),
        authFetch('/api/permissions'),
      ]);
      const colData = await colRes.json();
      const permData = await permRes.json();
      if (!colRes.ok || !permRes.ok) throw new Error(permData.error || colData.error || 'Gagal memuat izin');
      setCols(Array.isArray(colData.data) ? colData.data : []);
      setPerms(Array.isArray(permData.data) ? permData.data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat izin');
    }
  }, [authFetch]);

  useEffect(() => { load(); }, [load]);

  const ruleFor = (role: Perm['role'], slug: string): Perm =>
    perms.find(p => p.role === role && p.collectionSlug === slug) || {
      role, collectionSlug: slug,
      canRead: true,
      canCreate: role === 'Editor',
      canUpdate: role === 'Editor',
      canDelete: role === 'Editor',
    };

  const save = async (perm: Perm) => {
    setError(null); setNotice(null);
    try {
      const res = await authFetch('/api/permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(perm),
      });
      const data = await res.json();
      if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal menyimpan');
      setPerms(prev => [...prev.filter(p => !(p.role === perm.role && p.collectionSlug === perm.collectionSlug)), perm]);
      setNotice(`Izin ${perm.role} di ${perm.collectionSlug} tersimpan.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menyimpan');
    }
  };

  const reset = async (role: Perm['role'], slug: string) => {
    setError(null); setNotice(null);
    try {
      const res = await authFetch('/api/permissions', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role, collectionSlug: slug, reset: true }),
      });
      const data = await res.json();
      if (!res.ok || data.success === false) throw new Error(data.error || 'Gagal reset');
      setPerms(prev => prev.filter(p => !(p.role === role && p.collectionSlug === slug)));
      setNotice(`Izin ${role} di ${slug} kembali ke default role.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal reset');
    }
  };

  const actions: { key: 'canRead' | 'canCreate' | 'canUpdate' | 'canDelete'; label: string }[] = [
    { key: 'canRead', label: 'Baca' },
    { key: 'canCreate', label: 'Buat' },
    { key: 'canUpdate', label: 'Ubah' },
    { key: 'canDelete', label: 'Hapus' },
  ];

  return (
    <section className="bg-paper border border-rule p-5 mt-6">
      <h3 className="text-sm font-bold text-ink">Izin Granular per Koleksi</h3>
      <p className="text-[11px] text-ink-faint mt-1">
        Atur Editor/Viewer per koleksi. Tanpa aturan tersimpan berlaku default role
        (Editor: semua aksi konten, Viewer: baca). Admin selalu akses penuh.
        Kolom field kosong = semua field; isi daftar key (pisah koma) untuk membatasi
        field yang bisa dibaca/ditulis role itu. Aturan ini tidak memengaruhi situs publik anonim.
      </p>
      {error && <p role="alert" className="text-xs text-accent mt-2">{error}</p>}
      {notice && <p className="text-xs text-ink-soft mt-2">{notice}</p>}
      <div className="overflow-x-auto mt-3">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-ink-faint border-b border-rule">
              <th className="py-2 pr-3">Koleksi</th>
              <th className="py-2 pr-3">Role</th>
              {actions.map(a => <th key={a.key} className="py-2 pr-3">{a.label}</th>)}
              <th className="py-2 pr-3">Field diizinkan</th>
              <th className="py-2"> </th>
            </tr>
          </thead>
          <tbody>
            {cols.flatMap(col => (['Editor', 'Viewer'] as const).map(role => {
              const perm = ruleFor(role, col.slug);
              const saved = perms.some(p => p.role === role && p.collectionSlug === col.slug);
              return (
                <tr key={`${col.slug}-${role}`} className="border-b border-rule/50">
                  <td className="py-2 pr-3 text-ink font-medium">{col.name} <span className="text-ink-faint">({col.slug})</span></td>
                  <td className="py-2 pr-3 text-ink">{role}</td>
                  {actions.map(a => (
                    <td key={a.key} className="py-2 pr-3">
                      <input
                        type="checkbox"
                        aria-label={`${a.label} ${role} ${col.slug}`}
                        checked={perm[a.key]}
                        onChange={(e) => save({ ...perm, [a.key]: e.target.checked })}
                        className="rounded text-accent"
                      />
                    </td>
                  ))}
                  <td className="py-2 pr-3">
                    <input
                      type="text"
                      defaultValue={(perm.fields || []).join(', ')}
                      placeholder="semua field"
                      aria-label={`Field ${role} ${col.slug}`}
                      onBlur={(e) => {
                        const fields = e.target.value.split(',').map(x => x.trim()).filter(Boolean);
                        save({ ...perm, fields: fields.length ? fields : undefined });
                      }}
                      className="w-44 text-[11px] bg-paper border border-rule p-1.5 text-ink"
                    />
                  </td>
                  <td className="py-2">
                    {saved && (
                      <button type="button" onClick={() => reset(role, col.slug)} className="text-[11px] text-accent hover:underline">
                        Reset
                      </button>
                    )}
                  </td>
                </tr>
              );
            }))}
          </tbody>
        </table>
        {cols.length === 0 && !error && <p className="text-xs text-ink-faint py-3">Belum ada koleksi.</p>}
      </div>
    </section>
  );
};
