import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Users,
  UserPlus,
  Search,
  RefreshCw,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Shield,
  PenTool,
  Eye,
  Info
} from 'lucide-react';
import { ManagedUser, UserRole } from '../types';
import { useAuth } from '../context/AuthContext';
import { PermissionsMatrix } from './PermissionsMatrix';

const ROLES: UserRole[] = ['Admin', 'Editor', 'Viewer'];

/** What each role may do, mirroring the server's RBAC matrix. */
const ROLE_HELP: Record<UserRole, string> = {
  Admin: 'Full access: schemas, users, webhooks, and every content action.',
  Editor: 'Can create, publish, and delete content. Cannot change schemas or manage users.',
  Viewer: 'Read-only. Can inspect content, media, and SEO but change nothing.'
};

const roleIcon = (role: UserRole) => {
  if (role === 'Admin') return <Shield className="w-3.5 h-3.5" />;
  if (role === 'Editor') return <PenTool className="w-3.5 h-3.5" />;
  return <Eye className="w-3.5 h-3.5" />;
};

const formatDate = (iso: string): string => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
};

/**
 * User management for Admins.
 *
 * The API has supported listing, re-roling and deleting users from the start,
 * but nothing in the UI reached it — which left "delete the account I no longer
 * want" impossible without curl. This screen closes that gap.
 *
 * Both destructive guards are the server's rules mirrored in the UI: you cannot
 * delete your own account, and you cannot remove or demote the last Admin. The
 * server still enforces them; here they are explained before the click instead
 * of failing after it.
 */
export const UsersManager: React.FC = () => {
  const { authFetch, currentUser, permissions, setShowRoleModal, applySessionToken } = useAuth();

  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<UserRole | 'All'>('All');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('Editor');
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [invites, setInvites] = useState<Array<{ id: string; email: string; role: string; expiresAt: string; acceptedAt?: string }>>([]);
  const [mfaSecret, setMfaSecret] = useState<string | null>(null);
  const [mfaUrl, setMfaUrl] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [mfaPassword, setMfaPassword] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/auth/users');
      const body = await res.json();
      if (!res.ok || !body.success) {
        setError(body?.error || `Tidak bisa memuat daftar user (HTTP ${res.status}).`);
        setUsers([]);
        return;
      }
      setUsers(body.data as ManagedUser[]);
    } catch (e) {
      setError('Tidak bisa menghubungi server.');
      console.warn(e);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  const loadInvites = useCallback(async () => {
    try {
      const res = await authFetch('/api/auth/invites');
      const body = await res.json();
      if (res.ok && body.success) setInvites(body.data);
    } catch { /* invites panel is secondary */ }
  }, [authFetch]);

  useEffect(() => {
    void load();
    void loadInvites();
  }, [load, loadInvites]);

  const createInvite = async () => {
    setError(null); setNotice(null); setInviteLink(null);
    try {
      const res = await authFetch('/api/auth/invites', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole })
      });
      const body = await res.json();
      if (!res.ok || !body.success) { setError(body?.error || 'Gagal membuat invite.'); return; }
      setInviteLink(body.data.inviteLink);
      setInviteEmail('');
      setNotice(body.data.delivery === 'email'
        ? `Invite terkirim ke ${body.data.email}. Link juga bisa disalin di bawah.`
        : `Invite untuk ${body.data.email} dibuat. Salin link di bawah dan kirimkan ke orangnya.`);
      void loadInvites();
    } catch { setError('Gagal membuat invite: tidak bisa menghubungi server.'); }
  };

  const revokeInvite = async (id: string) => {
    await authFetch(`/api/auth/invites/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => null);
    void loadInvites();
  };

  const mfaSetup = async () => {
    setError(null); setNotice(null);
    const res = await authFetch('/api/auth/mfa/setup', { method: 'POST' });
    const body = await res.json();
    if (!res.ok || !body.success) { setError(body?.error || 'Gagal memulai setup MFA.'); return; }
    setMfaSecret(body.data.secret);
    setMfaUrl(body.data.otpauthUrl);
  };

  const mfaEnable = async () => {
    const res = await authFetch('/api/auth/mfa/enable', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: mfaCode })
    });
    const body = await res.json();
    if (!res.ok || !body.success) { setError(body?.error || 'Kode tidak cocok.'); return; }
    applySessionToken(body.data.token, body.data.user);
    setMfaSecret(null); setMfaUrl(null); setMfaCode('');
    setNotice('MFA aktif. Sesi lain sudah dikeluarkan; login berikutnya meminta kode authenticator.');
  };

  const mfaDisable = async () => {
    const res = await authFetch('/api/auth/mfa/disable', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: mfaPassword, code: mfaCode })
    });
    const body = await res.json();
    if (!res.ok || !body.success) { setError(body?.error || 'Gagal menonaktifkan MFA.'); return; }
    applySessionToken(body.data.token, body.data.user);
    setMfaCode(''); setMfaPassword('');
    setNotice('MFA nonaktif.');
  };

  const counts = useMemo(() => {
    const base: Record<UserRole, number> = { Admin: 0, Editor: 0, Viewer: 0 };
    users.forEach((u) => {
      if (base[u.role] !== undefined) base[u.role] += 1;
    });
    return base;
  }, [users]);

  const adminCount = counts.Admin;

  const isSelf = (user: ManagedUser) => user.id === currentUser.id;

  /** Deleting yourself would end your own session; the server refuses too. */
  const deleteBlockedReason = (user: ManagedUser): string | null => {
    if (isSelf(user)) return 'Ini akun Anda sendiri — server menolak menghapus akun yang sedang dipakai.';
    if (user.role === 'Admin' && adminCount <= 1) {
      return 'Admin terakhir tidak bisa dihapus: studio akan terkunci dan hanya bisa diperbaiki lewat database.';
    }
    return null;
  };

  /** Mirrors the server rule: the last remaining Admin must stay an Admin. */
  const roleBlockedReason = (user: ManagedUser, next: UserRole): string | null => {
    if (user.role === 'Admin' && next !== 'Admin' && adminCount <= 1) {
      return 'Admin terakhir tidak bisa diturunkan rolenya.';
    }
    return null;
  };

  const changeRole = async (user: ManagedUser, next: UserRole) => {
    if (next === user.role) return;
    const blocked = roleBlockedReason(user, next);
    if (blocked) {
      setError(blocked);
      return;
    }
    setBusyId(user.id);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/auth/users/${encodeURIComponent(user.id)}/role`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: next })
      });
      const body = await res.json();
      if (!res.ok || !body.success) {
        setError(body?.error || `Gagal mengubah role (HTTP ${res.status}).`);
        return;
      }
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, role: (body.data?.role as UserRole) ?? next } : u))
      );
      setNotice(
        `${user.name} sekarang ${next}. Sesi aktifnya langsung dicabut; login berikutnya memakai role baru.`
      );
    } catch (e) {
      setError('Gagal mengubah role: tidak bisa menghubungi server.');
      console.warn(e);
    } finally {
      setBusyId(null);
    }
  };

  const removeUser = async (user: ManagedUser) => {
    setBusyId(user.id);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/auth/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.success) {
        setError(body?.error || `Gagal menghapus akun (HTTP ${res.status}).`);
        return;
      }
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      setNotice(`Akun ${user.email} dihapus. Konten yang pernah dibuatnya tetap ada.`);
    } catch (e) {
      setError('Gagal menghapus akun: tidak bisa menghubungi server.');
      console.warn(e);
    } finally {
      setBusyId(null);
      setConfirmingId(null);
    }
  };

  const filtered = users.filter((u) => {
    if (roleFilter !== 'All' && u.role !== roleFilter) return false;
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return (
      u.name.toLowerCase().includes(needle) ||
      u.email.toLowerCase().includes(needle) ||
      (u.title ?? '').toLowerCase().includes(needle)
    );
  });

  if (!permissions.canManageCollections) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-8 py-6">
        <div className="border border-rule bg-wash p-5 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-accent shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h4 className="text-sm font-bold text-ink">User management is Admin-only</h4>
            <p className="text-xs text-ink-soft">
              Hanya Admin yang boleh melihat dan mengubah akun. Anda masuk sebagai {currentUser.role}.
            </p>
            <button
              type="button"
              onClick={() => setShowRoleModal(true)}
              className="mt-1 px-3 py-1.5 bg-ink hover:bg-accent text-paper text-xs font-semibold cursor-pointer transition-colors"
            >
              Lihat role sesi ini
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-6 animate-in fade-in duration-200">
      {/* Header */}
      <div className="bg-ink p-6 sm:p-10 text-paper">
        <div className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 border border-paper/30 text-paper text-xs font-semibold">
            <Users className="w-3.5 h-3.5 text-accent" />
            <span>Access Control</span>
            <span className="bg-accent text-paper text-[10px] px-2 font-bold">{users.length} accounts</span>
          </div>
          <h1 className="font-serif text-3xl sm:text-5xl tracking-tight text-paper leading-tight">
            Decide who may publish, edit, and administer.
          </h1>
          <p className="text-paper/70 text-xs sm:text-sm leading-relaxed">
            Role ditentukan per akun dan ditegakkan di server: Admin ({counts.Admin}), Editor (
            {counts.Editor}), Viewer ({counts.Viewer}). Perubahan role langsung mencabut sesi aktif
            user tersebut.
          </p>
        </div>
      </div>

      {notice && (
        <div className="border border-accent bg-wash p-4 flex items-start gap-3">
          <CheckCircle2 className="w-4 h-4 text-accent shrink-0 mt-0.5" />
          <p className="text-xs text-ink flex-1">{notice}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-ink-faint hover:text-accent cursor-pointer text-xs"
          >
            ✕
          </button>
        </div>
      )}

      {error && (
        <div className="border border-accent bg-wash p-4 flex items-start gap-3">
          <AlertTriangle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
          <p className="text-xs text-ink flex-1">{error}</p>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-ink-faint hover:text-accent cursor-pointer text-xs"
          >
            ✕
          </button>
        </div>
      )}

      {adminCount === 1 && users.length > 0 && (
        <div className="border border-rule p-4 flex items-start gap-3">
          <Info className="w-4 h-4 text-ink-soft shrink-0 mt-0.5" />
          <p className="text-[11px] text-ink-soft">
            Hanya ada <strong className="text-ink">satu Admin</strong>. Akun itu tidak bisa dihapus atau
            diturunkan (server maupun halaman ini menolaknya), jadi pastikan Anda tahu passwordnya — kalau
            tidak, pemulihannya hanya bisa lewat terminal Postgres di server.
          </p>
        </div>
      )}

      {/* Toolbar */}
      <div className="bg-paper p-4 border border-rule flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto">
          {(['All', ...ROLES] as Array<UserRole | 'All'>).map((role) => (
            <button
              key={role}
              type="button"
              onClick={() => setRoleFilter(role)}
              className={`text-xs font-semibold px-3 py-1.5 transition-all cursor-pointer shrink-0 ${roleFilter === role ? 'bg-ink text-paper' : 'bg-wash hover:bg-wash text-ink'
                }`}
            >
              {role === 'All' ? 'Semua Role' : `${role} (${counts[role]})`}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <div className="relative flex-1 md:w-64">
            <Search className="w-4 h-4 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari nama, email, atau title…"
              className="input-editorial w-full pl-9"
            />
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="px-3 py-2 border border-rule hover:border-ink text-ink text-xs font-semibold cursor-pointer disabled:opacity-40 transition-colors flex items-center gap-1.5 shrink-0"
            title="Muat ulang daftar user"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="border border-ink bg-paper">
        <div className="hidden md:flex items-center gap-4 px-4 py-3 border-b border-rule">
          <span className="label-editorial flex-1">User</span>
          <span className="label-editorial w-40">Role</span>
          <span className="label-editorial w-28">Joined</span>
          <span className="label-editorial w-24 text-right">Actions</span>
        </div>

        {loading && users.length === 0 && (
          <div className="p-10 text-center space-y-2">
            <Loader2 className="w-6 h-6 text-ink-faint mx-auto animate-spin" />
            <p className="text-xs text-ink-soft">Memuat daftar user…</p>
          </div>
        )}

        {!loading && filtered.length === 0 && (
          <div className="p-10 text-center space-y-2">
            <Users className="w-10 h-10 text-ink-faint mx-auto" />
            <h3 className="text-sm font-bold text-ink">
              {users.length === 0 ? 'Belum ada akun yang bisa ditampilkan' : 'Tidak ada user yang cocok'}
            </h3>
            <p className="text-xs text-ink-soft">
              {users.length === 0
                ? 'Akun dibuat lewat halaman register di luar studio ini. Pastikan Anda login sebagai Admin.'
                : 'Coba kata kunci lain atau pilih filter role "Semua Role".'}
            </p>
          </div>
        )}

        <div className="divide-y divide-rule">
          {filtered.map((user) => {
            const deleteBlocked = deleteBlockedReason(user);
            const busy = busyId === user.id;
            const confirming = confirmingId === user.id;

            return (
              <div key={user.id} className="px-4 py-4 space-y-3">
                <div className="flex flex-wrap md:flex-nowrap items-center gap-4">
                  {/* Identity */}
                  <div className="flex items-center gap-3 flex-1 min-w-[220px]">
                    <div className="w-10 h-10 bg-ink text-paper flex items-center justify-center font-mono text-xs font-bold shrink-0">
                      {user.avatar || user.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-ink truncate">{user.name}</span>
                        {isSelf(user) && <span className="tag-editorial">You</span>}
                      </div>
                      <div className="font-mono text-[11px] text-ink-soft truncate">{user.email}</div>
                      {user.title && <div className="text-[11px] text-ink-faint truncate">{user.title}</div>}
                    </div>
                  </div>

                  {/* Role */}
                  <div className="w-full md:w-40 shrink-0">
                    <div className="flex items-center gap-2">
                      <select
                        value={user.role}
                        disabled={busy || (user.role === 'Admin' && adminCount <= 1)}
                        onChange={(e) => void changeRole(user, e.target.value as UserRole)}
                        title={
                          roleBlockedReason(user, user.role === 'Admin' ? 'Viewer' : 'Admin') ??
                          ROLE_HELP[user.role]
                        }
                        className="w-full text-xs bg-paper border border-rule p-2 text-ink focus:outline-hidden focus:border-accent disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {ROLES.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                      {busy && <Loader2 className="w-3.5 h-3.5 text-ink-faint animate-spin shrink-0" />}
                    </div>
                    {user.role === 'Admin' && adminCount <= 1 && (
                      <div className="text-[10px] text-ink-faint mt-1">Admin terakhir — terkunci</div>
                    )}
                  </div>

                  {/* Joined */}
                  <div className="w-full md:w-28 shrink-0 font-mono text-[11px] text-ink-soft">
                    {formatDate(user.createdAt)}
                  </div>

                  {/* Actions */}
                  <div className="w-full md:w-24 shrink-0 flex md:justify-end">
                    <button
                      type="button"
                      onClick={() => setConfirmingId(confirming ? null : user.id)}
                      disabled={busy || !!deleteBlocked}
                      title={deleteBlocked ?? `Hapus akun ${user.email}`}
                      className="px-3 py-1.5 border border-rule hover:border-accent hover:text-accent text-ink-soft text-[11px] font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:border-rule disabled:hover:text-ink-soft transition-colors flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>

                {/* Why an action is unavailable, stated where the button is */}
                {deleteBlocked && (
                  <p className="text-[10px] text-ink-faint flex items-start gap-1.5">
                    <Info className="w-3 h-3 mt-0.5 shrink-0" />
                    <span>{deleteBlocked}</span>
                  </p>
                )}

                {confirming && (
                  <div className="border border-accent bg-wash p-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                    <div className="text-[11px] text-ink">
                      Hapus akun <strong className="font-mono">{user.email}</strong>? Konten yang pernah
                      dibuatnya tetap ada, dan orang ini langsung tidak bisa login lagi.
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmingId(null)}
                        className="px-3 py-1.5 border border-rule hover:border-ink text-ink-soft text-[11px] font-semibold cursor-pointer transition-colors"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeUser(user)}
                        disabled={busy}
                        className="px-3 py-1.5 bg-accent hover:bg-ink text-paper text-[11px] font-semibold cursor-pointer disabled:opacity-40 transition-colors flex items-center gap-1.5"
                      >
                        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                        <span>Ya, hapus</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Role legend + how to add users */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="border border-rule p-4 space-y-3">
          <h4 className="label-editorial">Role matrix</h4>
          {ROLES.map((role) => (
            <div key={role} className="flex items-start gap-2.5">
              <span className="text-accent mt-0.5">{roleIcon(role)}</span>
              <div>
                <div className="text-xs font-semibold text-ink">{role}</div>
                <div className="text-[11px] text-ink-soft">{ROLE_HELP[role]}</div>
              </div>
            </div>
          ))}
        </div>

        <div className="border border-rule p-4 space-y-3">
          <h4 className="label-editorial">Invite ke workspace ini</h4>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="email@tim.com" className="border border-rule px-3 py-2 text-xs flex-1 min-w-48 bg-paper text-ink"
            />
            <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as UserRole)}
              className="border border-rule px-2 py-2 text-xs bg-paper text-ink">
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            <button type="button" onClick={createInvite} disabled={!inviteEmail.includes('@')}
              className="px-3 py-2 bg-ink hover:bg-accent text-paper text-xs font-semibold cursor-pointer disabled:opacity-50">
              Buat invite
            </button>
          </div>
          <p className="text-[11px] text-ink-soft">
            Link sekali pakai, terikat ke email itu, berlaku 7 hari. Penerima langsung masuk workspace ini
            dengan role pilihan — tanpa verifikasi email terpisah.
          </p>
          {inviteLink && (
            <div className="flex items-center gap-2">
              <input readOnly value={inviteLink} className="border border-rule px-3 py-2 text-[11px] font-mono flex-1 bg-wash text-ink" />
              <button type="button" onClick={() => navigator.clipboard.writeText(inviteLink)}
                className="px-3 py-2 border border-rule text-xs font-semibold cursor-pointer">Salin</button>
            </div>
          )}
          {invites.filter((i) => !i.acceptedAt).length > 0 && (
            <ul className="space-y-1">
              {invites.filter((i) => !i.acceptedAt).map((i) => (
                <li key={i.id} className="flex items-center justify-between text-[11px] text-ink-soft">
                  <span>{i.email} · {i.role} · sampai {formatDate(i.expiresAt)}</span>
                  <button type="button" onClick={() => revokeInvite(i.id)} className="text-accent hover:underline cursor-pointer">Cabut</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border border-rule p-4 space-y-3">
          <h4 className="label-editorial">MFA akun saya (TOTP)</h4>
          {currentUser.mfaEnabled ? (
            <div className="space-y-2">
              <p className="text-[11px] text-ink-soft">MFA <strong className="text-ink">aktif</strong> untuk {currentUser.email}. Untuk menonaktifkan, masukkan password dan kode authenticator.</p>
              <div className="flex flex-wrap items-center gap-2">
                <input type="password" value={mfaPassword} onChange={(e) => setMfaPassword(e.target.value)}
                  placeholder="Password" className="border border-rule px-3 py-2 text-xs bg-paper text-ink" />
                <input type="text" inputMode="numeric" value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456" className="border border-rule px-3 py-2 text-xs w-28 bg-paper text-ink" />
                <button type="button" onClick={mfaDisable} disabled={!mfaPassword || mfaCode.length !== 6}
                  className="px-3 py-2 border border-rule text-xs font-semibold cursor-pointer disabled:opacity-50">Nonaktifkan MFA</button>
              </div>
            </div>
          ) : mfaSecret ? (
            <div className="space-y-2">
              <p className="text-[11px] text-ink-soft">Tambahkan secret ini ke aplikasi authenticator (Google Authenticator, 1Password, dll), lalu masukkan kode 6 digit untuk mengaktifkan.</p>
              <p className="font-mono text-xs break-all bg-wash border border-rule px-3 py-2 text-ink">{mfaSecret}</p>
              {mfaUrl && <p className="font-mono text-[10px] break-all text-ink-faint">{mfaUrl}</p>}
              <div className="flex items-center gap-2">
                <input type="text" inputMode="numeric" value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456" className="border border-rule px-3 py-2 text-xs w-28 bg-paper text-ink" />
                <button type="button" onClick={mfaEnable} disabled={mfaCode.length !== 6}
                  className="px-3 py-2 bg-ink hover:bg-accent text-paper text-xs font-semibold cursor-pointer disabled:opacity-50">Aktifkan MFA</button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <p className="text-[11px] text-ink-soft flex-1">MFA belum aktif untuk {currentUser.email}. Aktifkan agar login meminta kode dari aplikasi authenticator.</p>
              <button type="button" onClick={mfaSetup}
                className="px-3 py-2 bg-ink hover:bg-accent text-paper text-xs font-semibold cursor-pointer">Setup MFA</button>
            </div>
          )}
        </div>
      </div>
      <PermissionsMatrix />
    </div>
  );
};
