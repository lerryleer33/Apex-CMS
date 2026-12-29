import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  KeyRound,
  Loader2,
  PlugZap,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
  Copy,
  Check,
  Bot
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { readJsonResponse, readFailure } from '../utils/apiResponse';

/** One selectable provider, as described by the server. */
interface ProviderOption {
  id: string;
  label: string;
  defaultModel: string;
  keyPrefix: string;
  keyUrl: string;
  /** The endpoint used when nothing is stored or set in the environment. */
  defaultBase: string;
  /** Why an operator might need to change it — present only where it matters. */
  baseNote?: string;
  curatedModels: string[];
}

interface ActiveConfig {
  provider: string;
  model: string;
  source: 'database' | 'environment' | 'none';
  ready: boolean;
  base: string;
}

interface StoredConfig {
  provider: string;
  model: string;
  base: string;
  keySet: boolean;
  keyHint: string;
  keyState: 'ok' | 'missing' | 'unreadable' | 'none';
  updatedAt: string;
  updatedBy: string;
}

interface SettingsPayload {
  active: ActiveConfig;
  stored: StoredConfig | null;
  environment: { provider: string; model: string; base: string; keySet: boolean };
  providers: ProviderOption[];
  secrets: { sealedBy: string; hintLength: number; canDecrypt: boolean; environment: boolean };
  problem: string | null;
}

interface ModelsPayload {
  provider: string;
  live: boolean;
  models: { id: string; name?: string; contextLength?: number }[];
  default: string;
  note: string;
}

interface TestResult {
  ok: boolean;
  provider: string;
  model: string;
  base?: string;
  latencyMs: number;
  error?: string;
  answer?: unknown;
}

const sourceLabel = (source: ActiveConfig['source']): string =>
  source === 'database'
    ? 'Tersimpan di database'
    : source === 'environment'
      ? 'Dari environment deployment'
      : 'Belum dikonfigurasi';

/**
 * Settings → AI & Models.
 *
 * The point of this screen is that a provider key never has to become an
 * environment variable: an operator pastes it here, picks a model, tests it, and
 * every AI feature follows. Two facts are stated plainly rather than hidden,
 * because both surprise people otherwise:
 *
 *   - the key is stored encrypted (sealed with a key derived from JWT_SECRET),
 *     which means rotating JWT_SECRET invalidates it and it must be entered
 *     again;
 *   - a stored configuration overrides the environment, and the screen says
 *     which one is actually in effect.
 *
 * Admin-only. The server enforces it; this screen explains it rather than
 * showing a form that would 403.
 */
export const AiSettings: React.FC = () => {
  const { authFetch, permissions } = useAuth();

  const [state, setState] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [base, setBase] = useState('');
  // Cloudflare Workers AI is account-scoped: the account id is part of the
  // endpoint, so it gets its own field instead of asking the operator to
  // hand-edit a template URL.
  const [accountId, setAccountId] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<ModelsPayload | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const isAdmin = permissions.canManageCollections;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/settings/ai');
      const body = await readJsonResponse<any>(res);
      if (!res.ok || !body.success) {
        setError(body?.error || `Tidak bisa memuat pengaturan AI (HTTP ${res.status}).`);
        setState(null);
        return;
      }
      const payload = body.data as SettingsPayload;
      setState(payload);
      // Start the form from what is in effect, so "save" without touching
      // anything is a no-op rather than a surprise change. The active provider
      // is the sentinel "none" when nothing is configured yet, and that is not
      // something the select can offer — a form left holding it fails on the
      // operator's first save, which is exactly the case this screen exists
      // for. Fall through to the first real provider instead.
      const selectable = (id?: string): string =>
        id && payload.providers.some((p) => p.id === id) ? id : '';
      setProvider(
        selectable(payload.stored?.provider) ||
        selectable(payload.active.provider) ||
        payload.providers[0]?.id ||
        ''
      );
      setModel(payload.stored?.model || payload.active.model || '');
      // The endpoint is only prefilled from what is stored: an empty field means
      // "the provider's own endpoint", and writing the resolved default here
      // would freeze today's default into the database.
      setBase(payload.stored?.base || '');
      const account = payload.stored?.base?.match(/\/accounts\/([^/]+)\//);
      setAccountId(account && account[1] !== '{account_id}' ? account[1] : '');
    } catch (e) {
      // The reader names why the call failed — an edge timeout, a gateway, a
      // reply that was HTML — instead of collapsing every case into "no server".
      setError(`Tidak bisa memuat pengaturan AI. ${readFailure(e)}`);
      console.warn(e);
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = useMemo(
    () => state?.providers.find((p) => p.id === provider) ?? null,
    [state, provider]
  );

  // What actually gets saved/tested: for Cloudflare the account id field
  // builds the endpoint, unless the operator overrode the base URL by hand.
  const effectiveBase =
    provider === 'cloudflare' && accountId.trim()
      ? `https://api.cloudflare.com/client/v4/accounts/${accountId.trim()}/ai/v1`
      : base;

  const suggestions = useMemo(() => {
    const live = models?.provider === provider ? models.models.map((m) => m.id) : [];
    const curated = selected?.curatedModels ?? [];
    return Array.from(new Set([...live, ...curated]));
  }, [models, provider, selected]);

  const loadModels = useCallback(async () => {
    if (!provider) return;
    setLoadingModels(true);
    setModels(null);
    try {
      const res = await authFetch(`/api/settings/ai/models?provider=${encodeURIComponent(provider)}`);
      const body = await readJsonResponse<any>(res);
      if (res.ok && body.success) {
        setModels(body.data as ModelsPayload);
      } else {
        setNotice(body?.error || 'Tidak bisa memuat daftar model; saran bawaan tetap dipakai.');
      }
    } catch (e) {
      setNotice(`Tidak bisa memuat daftar model; saran bawaan tetap dipakai. ${readFailure(e)}`);
    } finally {
      setLoadingModels(false);
    }
  }, [authFetch, provider]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    setTestResult(null);
    try {
      const res = await authFetch('/api/settings/ai', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, model, apiKey, baseUrl: effectiveBase })
      });
      const body = await readJsonResponse<any>(res);
      if (!res.ok || !body.success) {
        setError(body?.error || 'Penyimpanan gagal.');
        return;
      }
      setApiKey('');
      setNotice(body?.message || 'Konfigurasi disimpan.');
      await load();
    } catch (e) {
      setError(`Penyimpanan gagal. ${readFailure(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setError(null);
    setNotice(null);
    setTestResult(null);
    try {
      const res = await authFetch('/api/settings/ai/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Sending the draft lets an operator check a key before storing it.
        body: JSON.stringify({ provider, model, apiKey, baseUrl: effectiveBase })
      });
      const body = await readJsonResponse<any>(res);
      if (!res.ok || !body.success) {
        setError(body?.error || 'Uji koneksi gagal.');
        return;
      }
      setTestResult(body.data as TestResult);
      setNotice(body?.message || null);
    } catch (e) {
      // A connection test is where an operator learns what their key does, so
      // the reason has to survive: "no server" would hide a 401 or a timeout.
      setError(`Uji koneksi gagal. ${readFailure(e)}`);
    } finally {
      setTesting(false);
    }
  };

  const removeStored = async () => {
    setRemoving(true);
    setError(null);
    setNotice(null);
    setTestResult(null);
    try {
      const res = await authFetch('/api/settings/ai', { method: 'DELETE' });
      const body = await readJsonResponse<any>(res);
      if (!res.ok || !body.success) {
        setError(body?.error || 'Penghapusan gagal.');
        return;
      }
      setApiKey('');
      setNotice(body?.message || 'Konfigurasi tersimpan dihapus.');
      await load();
    } catch (e) {
      setError(`Penghapusan gagal. ${readFailure(e)}`);
    } finally {
      setRemoving(false);
    }
  };

  if (!isAdmin) {
    return (
      <div className="w-full px-4 sm:px-6 lg:px-8 py-6">
        <div className="card-editorial p-6">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-4 h-4 text-accent shrink-0 mt-0.5" />
            <div>
              <p className="label-editorial">Admin only</p>
              <p className="font-serif text-lg text-ink mt-2">
                Pengaturan provider AI menyimpan kredensial yang bisa ditagih, jadi hanya Admin yang bisa membuka atau
                mengubahnya. Server menolak permintaan dari role lain — layar ini tidak menyembunyikan form yang
                sebenarnya akan gagal.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6">
      <header className="mb-8">
        <p className="label-editorial">Settings</p>
        <h1 className="font-serif text-3xl text-ink mt-2">AI &amp; Models</h1>
        <p className="text-ink-soft text-sm mt-2 max-w-2xl leading-relaxed">
          Pilih provider, model, dan API key untuk semua fitur AI — SEO metadata, draf konten, alt-text media, dan
          penyempurnaan schema. Tidak perlu menyentuh env deployment: begitu disimpan di sini, seluruh endpoint AI
          memakainya.
        </p>
      </header>

      {error && (
        <div className="border border-accent bg-paper px-4 py-3 mb-6 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-accent leading-relaxed">{error}</p>
        </div>
      )}
      {notice && !error && (
        <div className="border border-rule bg-wash px-4 py-3 mb-6 flex items-start gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 text-ink-soft shrink-0 mt-0.5" />
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-ink-soft leading-relaxed">{notice}</p>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-ink-soft">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="font-mono text-[10px] uppercase tracking-[0.2em]">Memuat pengaturan…</span>
        </div>
      ) : !state ? (
        <div className="card-editorial p-6 text-ink-soft font-mono text-[10px] uppercase tracking-[0.2em]">
          Pengaturan tidak tersedia.
        </div>
      ) : (
        <div className="space-y-8">
          {/* ---- What is in effect right now ---- */}
          <section className="card-editorial">
            <div className="border-b border-rule px-5 py-3 flex items-center justify-between gap-3">
              <p className="label-editorial">Yang berlaku sekarang</p>
              <button
                type="button"
                onClick={() => void load()}
                className="btn-editorial inline-flex items-center gap-1.5"
                title="Muat ulang status"
              >
                <RefreshCw className="w-3 h-3" />
                <span className="font-mono text-[10px] uppercase tracking-[0.18em]">Muat ulang</span>
              </button>
            </div>
            <div className="divide-rule">
              <div className="px-5 py-4 flex flex-wrap items-baseline gap-x-6 gap-y-2">
                <div>
                  <p className="label-editorial">Provider</p>
                  <p className="font-serif text-xl text-ink mt-1">
                    {state.active.provider === 'none' ? 'Belum ada' : state.active.provider}
                  </p>
                </div>
                <div>
                  <p className="label-editorial">Model</p>
                  <p className="font-mono text-sm text-ink mt-1">{state.active.model || '—'}</p>
                </div>
                <div className="min-w-0">
                  <p className="label-editorial">Endpoint</p>
                  <p className="font-mono text-[11px] text-ink-soft mt-1 truncate" title={state.active.base || ''}>
                    {state.active.base || '—'}
                  </p>
                </div>
                <div>
                  <p className="label-editorial">Sumber</p>
                  <p className="font-mono text-[11px] text-ink-soft mt-1 uppercase tracking-[0.14em]">
                    {sourceLabel(state.active.source)}
                  </p>
                </div>
                <div>
                  <p className="label-editorial">Status</p>
                  <p
                    className={`font-mono text-[11px] mt-1 uppercase tracking-[0.14em] ${state.active.ready ? 'text-ink' : 'text-accent'
                      }`}
                  >
                    {state.active.ready ? 'Siap dipakai' : 'Tidak aktif — fitur AI memakai fallback lokal'}
                  </p>
                </div>
              </div>

              {state.problem && (
                <div className="px-5 py-4 flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
                  <p className="text-ink-soft text-sm leading-relaxed">{state.problem}</p>
                </div>
              )}

              <div className="px-5 py-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="label-editorial mb-2 flex items-center gap-1.5">
                    <Cpu className="w-3 h-3" /> Tersimpan di sini
                  </p>
                  {state.stored ? (
                    <ul className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft space-y-1.5">
                      <li>provider · {state.stored.provider}</li>
                      <li>model · {state.stored.model || '—'}</li>
                      <li>
                        endpoint ·{' '}
                        {state.stored.base || (selected?.defaultBase ? 'bawaan provider' : '—')}
                      </li>
                      <li>
                        key ·{' '}
                        {state.stored.keyState === 'unreadable'
                          ? 'tidak bisa dibuka'
                          : state.stored.keySet
                            ? `tersimpan ••••${state.stored.keyHint}`
                            : 'belum ada'}
                      </li>
                      <li>
                        diubah · {state.stored.updatedBy || '—'} ·{' '}
                        {state.stored.updatedAt ? new Date(state.stored.updatedAt).toLocaleString('id-ID') : '—'}
                      </li>
                    </ul>
                  ) : (
                    <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-faint">
                      Belum ada konfigurasi di database
                    </p>
                  )}
                </div>
                <div>
                  <p className="label-editorial mb-2 flex items-center gap-1.5">
                    <KeyRound className="w-3 h-3" /> Dari environment
                  </p>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft">
                    {state.environment.provider === 'none'
                      ? 'tidak ada key di environment'
                      : `${state.environment.provider} · ${state.environment.model} · key ${state.environment.keySet ? 'ada' : 'tidak ada'}`}
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* ---- The form ---- */}
          <section className="card-editorial">
            <div className="border-b border-rule px-5 py-3">
              <p className="label-editorial">Konfigurasi</p>
            </div>
            <div className="px-5 py-5 space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <label className="block">
                  <span className="label-editorial block mb-2">Provider</span>
                  <select
                    value={provider}
                    onChange={(e) => {
                      setProvider(e.target.value);
                      setModel('');
                      // A base URL belongs to the provider it was typed for;
                      // carrying Qwen's endpoint into Cloudflare (or back)
                      // would save a credential against the wrong host.
                      if (e.target.value !== state.stored?.provider) {
                        setBase('');
                        setAccountId('');
                      }
                      setModels(null);
                      setTestResult(null);
                    }}
                    className="input-editorial w-full"
                  >
                    {state.providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="label-editorial block mb-2">Model</span>
                  <input
                    type="text"
                    list="ai-model-suggestions"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    placeholder={selected?.defaultModel || 'model-id'}
                    className="input-editorial w-full"
                  />
                  <datalist id="ai-model-suggestions">
                    {suggestions.map((id) => (
                      <option key={id} value={id} />
                    ))}
                  </datalist>
                </label>
              </div>

              <div>
                <span className="label-editorial block mb-2">API key</span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  autoComplete="off"
                  placeholder={
                    state.stored?.keySet && state.stored.keyState === 'ok'
                      ? `Tersimpan ••••${state.stored.keyHint} — biarkan kosong untuk mempertahankannya`
                      : `${selected?.keyPrefix || ''}…`
                  }
                  className="input-editorial w-full"
                />
                <p className="text-ink-faint text-xs mt-2 leading-relaxed">
                  Disimpan terenkripsi dengan kunci turunan <code className="font-mono">JWT_SECRET</code> — dump atau
                  backup database tidak memuat key ini. Konsekuensinya: merotasi{' '}
                  <code className="font-mono">JWT_SECRET</code> membuat key tersimpan tidak terbaca, dan layar ini akan
                  memintanya lagi.
                  {selected?.keyUrl && (
                    <>
                      {' '}
                      Key {selected.label} dibuat di{' '}
                      <a
                        href={selected.keyUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="underline decoration-accent underline-offset-2"
                      >
                        {selected.keyUrl.replace(/^https?:\/\//, '')}
                      </a>
                      .
                    </>
                  )}
                </p>
              </div>

              {provider === 'cloudflare' && (
                <div>
                  <span className="label-editorial block mb-2">Cloudflare Account ID</span>
                  <input
                    type="text"
                    value={accountId}
                    onChange={(e) => setAccountId(e.target.value)}
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="mis. 0123456789abcdef0123456789abcdef"
                    className="input-editorial w-full font-mono"
                  />
                  <p className="text-ink-faint text-xs mt-2 leading-relaxed">
                    Workers AI terikat ke akun: endpoint-nya dibangun dari Account ID ini
                    (dashboard Cloudflare → Workers &amp; Pages). API token di atas harus punya izin Workers AI.
                    {accountId.trim() && (
                      <>
                        {' '}Endpoint: <code className="font-mono">{effectiveBase}</code>
                      </>
                    )}
                  </p>
                </div>
              )}

              <div>
                <span className="label-editorial block mb-2">Base URL</span>
                <input
                  type="text"
                  value={base}
                  onChange={(e) => setBase(e.target.value)}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={selected?.defaultBase || 'https://…'}
                  className="input-editorial w-full font-mono"
                />
                <p className="text-ink-faint text-xs mt-2 leading-relaxed">
                  {provider === 'cloudflare'
                    ? 'Kosongkan — endpoint dibangun dari Account ID di atas. Isi hanya untuk proksi/gateway sendiri.'
                    : 'Kosongkan untuk memakai endpoint bawaan provider. Isi hanya kalau key Anda dari wilayah atau workspace lain, atau Anda melewatkan trafik lewat proksi.'}
                  {selected?.baseNote && provider !== 'cloudflare' && <> {selected.baseNote}</>}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-rule pt-5">
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={saving || !provider}
                  className="btn-primary-editorial inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span className="font-mono text-[10px] uppercase tracking-[0.18em]">Simpan</span>
                </button>
                <button
                  type="button"
                  onClick={() => void test()}
                  disabled={testing || !provider}
                  className="btn-editorial inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlugZap className="w-3.5 h-3.5" />}
                  <span className="font-mono text-[10px] uppercase tracking-[0.18em]">Uji koneksi</span>
                </button>
                <button
                  type="button"
                  onClick={() => void loadModels()}
                  disabled={loadingModels || !provider}
                  className="btn-editorial inline-flex items-center gap-2 disabled:opacity-50"
                >
                  {loadingModels ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  <span className="font-mono text-[10px] uppercase tracking-[0.18em]">Muat daftar model</span>
                </button>
                {state.stored && (
                  <button
                    type="button"
                    onClick={() => void removeStored()}
                    disabled={removing}
                    className="btn-editorial inline-flex items-center gap-2 text-accent disabled:opacity-50 ml-auto"
                  >
                    {removing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    <span className="font-mono text-[10px] uppercase tracking-[0.18em]">Hapus key tersimpan</span>
                  </button>
                )}
              </div>

              {models && (
                <div className="border-t border-rule pt-4">
                  <p className="label-editorial mb-2">
                    Daftar model · {models.note}
                    {models.live ? ' · dari provider' : ' · saran bawaan'}
                  </p>
                  <p className="font-mono text-[10px] text-ink-faint uppercase tracking-[0.14em]">
                    {models.models.length} model tersedia · default {models.default}
                  </p>
                </div>
              )}

              {testResult && (
                <div
                  className={`border px-4 py-3 ${testResult.ok ? 'border-ink bg-wash' : 'border-accent bg-paper'
                    }`}
                >
                  <p className="label-editorial mb-1.5">
                    {testResult.ok ? 'Koneksi berhasil' : 'Koneksi gagal'}
                  </p>
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-soft leading-relaxed">
                    {testResult.provider} · {testResult.model} · {testResult.latencyMs} ms
                  </p>
                  {testResult.error && (
                    <p className="text-ink-soft text-sm mt-2 leading-relaxed">{testResult.error}</p>
                  )}
                </div>
              )}
            </div>
          </section>

          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-faint leading-relaxed">
            Prioritas: konfigurasi tersimpan di sini mengalahkan environment. Kalau key tersimpan tidak bisa dibuka,
            deployment kembali memakai environment dan masalahnya dilaporkan di atas — bukan gagal diam-diam.
          </p>

          <McpSection />

          <BackupSection />
        </div>
      )}
    </div>
  );
};

/**
 * MCP server: this CMS already speaks the Model Context Protocol, but until
 * now nothing in the studio said so. The endpoint is derived from the
 * address the studio itself was reached at, so the snippets below are
 * copy-paste correct for this deployment; only the API key is the
 * operator's to fill in, from API & Keys.
 */
const MCP_TOOLS = [
  'cms_status', 'list_collections', 'list_content', 'get_content', 'list_media',
  'create_content', 'update_content', 'publish_content', 'delete_content', 'optimize_seo', 'upload_media', 'translate_content'
];

const McpSection: React.FC = () => {
  const [copied, setCopied] = useState<string | null>(null);
  const origin = window.location.origin;
  const endpoint = `${origin}/api/mcp`;

  const snippets: { id: string; title: string; body: string }[] = [
    {
      id: 'http',
      title: 'HTTP — agent remote (header x-api-key)',
      body: endpoint
    },
    {
      id: 'claude-code',
      title: 'Claude Code — stdio, satu perintah',
      body: `claude mcp add apex-cms -e CMS_URL=${origin} -e CMS_API_KEY=cms_live_… -- /path/ke/cms-mcp`
    },
    {
      id: 'antigravity',
      title: 'Google Antigravity — ~/.gemini/config/mcp_config.json',
      body: JSON.stringify({
        mcpServers: {
          'apex-cms': {
            serverUrl: endpoint,
            headers: { 'x-api-key': 'cms_live_…' }
          }
        }
      }, null, 2)
    },
    {
      id: 'stdio',
      title: 'Cursor / Claude Desktop — stdio (mcpServers)',
      body: JSON.stringify({
        mcpServers: {
          'apex-cms': {
            command: '/path/ke/cms-mcp',
            env: { CMS_URL: origin, CMS_API_KEY: 'cms_live_…' }
          }
        }
      }, null, 2)
    }
  ];

  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };

  return (
    <section className="card-editorial">
      <div className="border-b border-rule px-5 py-3 flex items-center gap-2">
        <Bot className="w-4 h-4 text-ink-soft" />
        <p className="label-editorial">MCP Server — sambungkan agent AI</p>
      </div>
      <div className="px-5 py-4 space-y-4">
        <p className="text-ink-soft text-sm leading-relaxed max-w-2xl">
          CMS ini adalah MCP server: agent seperti Claude Code, Cursor, Claude Desktop, atau Google Antigravity bisa membaca dan
          mengubah konten langsung. Buat API key dulu di <strong className="text-ink">API &amp; Keys</strong> (role
          Editor bila agent boleh menulis, batasi koleksinya seperlunya), lalu pakai salah satu jalur di bawah.
          Endpoint HTTP hanya menerima API key — token login ditolak — dan setiap panggilan tool tunduk pada
          role, scope koleksi, dan rate limit key tersebut.
        </p>

        <div className="flex flex-wrap gap-1.5">
          {MCP_TOOLS.map(tool => (
            <span key={tool} className="font-mono text-[10px] px-2 py-0.5 border border-rule text-ink-soft">
              {tool}
            </span>
          ))}
        </div>

        {snippets.map(snippet => (
          <div key={snippet.id}>
            <div className="flex items-center justify-between gap-3 mb-1.5">
              <p className="label-editorial">{snippet.title}</p>
              <button
                type="button"
                onClick={() => void copy(snippet.id, snippet.body)}
                className="btn-editorial inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copied === snippet.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span className="font-mono text-[10px] uppercase tracking-[0.18em]">
                  {copied === snippet.id ? 'Tersalin' : 'Salin'}
                </span>
              </button>
            </div>
            <pre className="bg-wash border border-rule p-3 font-mono text-[11px] text-ink overflow-x-auto whitespace-pre-wrap break-all">{snippet.body}</pre>
          </div>
        ))}

        <p className="text-ink-faint text-xs leading-relaxed">
          Binary stdio dibangun dari repo: <code className="font-mono">cd cms-go &amp;&amp; go build -o cms-mcp ./cmd/cms-mcp</code>,
          lalu ganti <code className="font-mono">/path/ke/cms-mcp</code> dan <code className="font-mono">cms_live_…</code> di
          snippet dengan path dan key-mu. Uji dengan meminta agent menjalankan <code className="font-mono">cms_status</code>.
        </p>
      </div>
    </section>
  );
};

/**
 * Backup workspace: satu dokumen JSON berisi skema koleksi, seluruh konten,
 * dan metadata media. Import bersifat merge dan tidak pernah menghapus,
 * jadi file yang sama aman diimpor dua kali. Rahasia tidak ikut: tidak ada
 * user, API key, secret webhook, atau key AI di dalam backup.
 */
const BackupSection: React.FC = () => {
  const { authFetch } = useAuth();
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const exportBackup = async () => {
    setBusy('export'); setMessage(null); setError(null);
    try {
      const res = await authFetch('/api/backup/export');
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Export gagal');
      const blob = new Blob([JSON.stringify(payload.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `apex-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      const c = payload.counts || {};
      setMessage(`Backup terunduh: ${c.collections ?? 0} koleksi, ${c.content ?? 0} konten, ${c.media ?? 0} media.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export gagal');
    } finally {
      setBusy(null);
    }
  };

  const importBackup = async (file: File) => {
    setBusy('import'); setMessage(null); setError(null);
    try {
      const text = await file.text();
      JSON.parse(text);
      const res = await authFetch('/api/backup/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: text
      });
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Import gagal');
      const c = payload.data?.imported || {};
      setMessage(`Import selesai: ${c.collections ?? 0} koleksi, ${c.contentCreated ?? 0} konten baru, ${c.contentUpdated ?? 0} diperbarui, ${c.media ?? 0} media, ${c.skipped ?? 0} dilewati. Muat ulang halaman untuk melihat hasilnya.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import gagal');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card-editorial">
      <div className="border-b border-rule px-5 py-3 flex items-center gap-2">
        <Bot className="w-4 h-4 text-ink-soft" />
        <p className="label-editorial">Backup &amp; Restore Workspace</p>
      </div>
      <div className="px-5 py-4 space-y-4">
        <p className="text-ink-soft text-sm leading-relaxed max-w-2xl">
          Unduh seluruh workspace — skema koleksi, konten, dan metadata media — sebagai satu file JSON,
          atau impor file backup untuk memulihkan/migrasi. Import bersifat merge dan tidak pernah menghapus
          data yang sudah ada. File media tetap di storage; yang berpindah adalah metadata dan URL-nya.
          Rahasia (user, API key, key AI) tidak ikut dalam backup.
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy !== null} onClick={() => void exportBackup()} className="btn-editorial cursor-pointer disabled:opacity-50">
            <span className="font-mono text-[10px] uppercase tracking-[0.18em]">{busy === 'export' ? 'Mengunduh…' : 'Download Backup JSON'}</span>
          </button>
          <label className="btn-editorial cursor-pointer">
            <span className="font-mono text-[10px] uppercase tracking-[0.18em]">{busy === 'import' ? 'Mengimpor…' : 'Import Backup JSON'}</span>
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              disabled={busy !== null}
              onChange={e => { const f = e.target.files?.[0]; if (f) void importBackup(f); e.target.value = ''; }}
            />
          </label>
        </div>
        {message && <p className="text-ink-soft text-sm leading-relaxed">{message}</p>}
        {error && <p className="text-accent text-sm leading-relaxed">{error}</p>}
      </div>
    </section>
  );
};
