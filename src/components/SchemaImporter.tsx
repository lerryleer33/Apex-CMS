import React, { useMemo, useState } from 'react';
import {
  ScanLine,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  X,
  Plus,
  Info,
  Sparkles,
  Database,
  ArrowRight,
  Link2,
  ShieldAlert,
  Trash2,
  Layers
} from 'lucide-react';
import {
  CollectionSchema,
  ContentItem,
  FieldType,
  IntrospectCollection,
  IntrospectField,
  IntrospectProposal,
  IntrospectSeedItem
} from '../types';
import { useAuth } from '../context/AuthContext';
import { ActiveTab } from './Navbar';

interface SchemaImporterProps {
  collections: CollectionSchema[];
  onCreateCollection: (collectionData: Partial<CollectionSchema> & { seedItems?: ContentItem[] }) => Promise<void> | void;
  onNavigateTab?: (tab: ActiveTab, collectionSlug?: string) => void;
}

/** Field types the CMS accepts, with the labels the schema builder uses. */
const FIELD_TYPE_OPTIONS: Array<{ value: FieldType; label: string }> = [
  { value: 'text', label: 'String (Single Line)' },
  { value: 'textarea', label: 'Textarea (Multi Line)' },
  { value: 'markdown', label: 'Markdown / Rich Text' },
  { value: 'number', label: 'Number (Integer/Float)' },
  { value: 'boolean', label: 'Boolean (True/False)' },
  { value: 'image', label: 'Media / Image URL' },
  { value: 'slug', label: 'URL Slug' },
  { value: 'date', label: 'Date & Time' },
  { value: 'select', label: 'Dropdown Select' },
  { value: 'json', label: 'JSON Code Block' }
];

interface DraftField extends IntrospectField {
  include: boolean;
}

interface DraftCollection {
  include: boolean;
  slug: string;
  name: string;
  description: string;
  icon: string;
  confidence: number;
  evidence: string[];
  fields: DraftField[];
  seedItems: IntrospectSeedItem[];
  includeSeed: boolean;
  showEvidence: boolean;
}

interface ApplyReport {
  created: string[];
  skipped: string[];
  failed: Array<{ slug: string; reason: string }>;
  seedCount: number;
}

const confidenceTone = (confidence: number): string => {
  if (confidence >= 0.85) return 'bg-ink text-paper border-ink';
  if (confidence >= 0.6) return 'border-ink text-ink bg-paper';
  return 'border-rule text-ink-faint bg-paper';
};

const toDraft = (collection: IntrospectCollection): DraftCollection => ({
  include: true,
  slug: collection.slug,
  name: collection.name,
  description: collection.description,
  icon: collection.icon || 'Database',
  confidence: collection.confidence,
  evidence: collection.evidence ?? [],
  fields: (collection.fields ?? []).map((field) => ({ ...field, include: true })),
  seedItems: collection.seedItems ?? [],
  includeSeed: (collection.seedItems ?? []).length > 0,
  showEvidence: false
});

/**
 * Import a schema from a deployed frontend.
 *
 * The scanner never writes anything: it proposes collections and fields, this
 * screen shows the evidence behind each one, and only what the user ticks is
 * sent to POST /api/collections. The review step is the point of the feature —
 * a proposal is a starting point, not a verdict.
 */
export const SchemaImporter: React.FC<SchemaImporterProps> = ({
  collections,
  onCreateCollection,
  onNavigateTab
}) => {
  const { permissions, setShowRoleModal, authFetch } = useAuth();

  const [expanded, setExpanded] = useState(false);
  const [url, setUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<IntrospectProposal | null>(null);
  const [drafts, setDrafts] = useState<DraftCollection[]>([]);
  const [showSignals, setShowSignals] = useState(false);
  const [applying, setApplying] = useState(false);
  const [report, setReport] = useState<ApplyReport | null>(null);

  const existingSlugs = useMemo(
    () => new Set(collections.map((c) => c.slug)),
    [collections]
  );
  const selected = drafts.filter((d) => d.include);
  const willSkip = selected.filter((d) => existingSlugs.has(d.slug));

  const reset = () => {
    setProposal(null);
    setDrafts([]);
    setError(null);
    setReport(null);
    setShowSignals(false);
  };

  const scan = async () => {
    if (!url.trim()) return;
    setScanning(true);
    setError(null);
    setReport(null);
    try {
      const res = await authFetch('/api/introspect/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() })
      });
      const body = await res.json();
      if (!res.ok || !body.success) {
        setError(body?.error || `Pemindaian gagal (HTTP ${res.status}).`);
        setProposal(null);
        setDrafts([]);
        return;
      }
      const result = body.data as IntrospectProposal;
      // Lists are normalized once, here, so no render branch has to remember to
      // guard: a server that answers `null` for an empty list (Go marshals a nil
      // slice that way) must still produce a readable screen, not a blank one.
      const scanned: IntrospectProposal = {
        ...result,
        collections: result.collections ?? [],
        signals: result.signals ?? [],
        warnings: result.warnings ?? []
      };
      setProposal(scanned);
      setDrafts(scanned.collections.map(toDraft));
      if (scanned.collections.length === 0) {
        setError('Tidak ada koleksi yang bisa disimpulkan dari URL ini.');
      }
    } catch (e) {
      setError('Tidak bisa menghubungi pemindai. Cek koneksi lalu coba lagi.');
      console.warn(e);
    } finally {
      setScanning(false);
    }
  };

  const patchCollection = (index: number, patch: Partial<DraftCollection>) => {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
  };

  const patchField = (collectionIndex: number, fieldIndex: number, patch: Partial<DraftField>) => {
    setDrafts((prev) =>
      prev.map((d, i) =>
        i === collectionIndex
          ? { ...d, fields: d.fields.map((f, fi) => (fi === fieldIndex ? { ...f, ...patch } : f)) }
          : d
      )
    );
  };

  const removeField = (collectionIndex: number, fieldIndex: number) => {
    setDrafts((prev) =>
      prev.map((d, i) =>
        i === collectionIndex ? { ...d, fields: d.fields.filter((_, fi) => fi !== fieldIndex) } : d
      )
    );
  };

  const addField = (collectionIndex: number) => {
    setDrafts((prev) =>
      prev.map((d, i) => {
        if (i !== collectionIndex) return d;
        const stamp = Date.now();
        return {
          ...d,
          fields: [
            ...d.fields,
            {
              id: `f_manual_${stamp}`,
              name: 'New Field',
              key: `field_${d.fields.length + 1}`,
              type: 'text' as FieldType,
              required: false,
              confidence: 1,
              evidence: ['Added by hand during review'],
              include: true
            }
          ]
        };
      })
    );
  };

  const apply = async () => {
    const targets = drafts.filter((d) => d.include && !existingSlugs.has(d.slug));
    if (targets.length === 0) return;
    setApplying(true);
    setReport(null);

    const created: string[] = [];
    const failed: Array<{ slug: string; reason: string }> = [];
    let seedCount = 0;

    for (const draft of targets) {
      const fields = draft.fields
        .filter((f) => f.include)
        .map(({ include: _include, confidence: _confidence, evidence: _evidence, ...field }) => field);
      if (fields.length === 0) {
        failed.push({ slug: draft.slug, reason: 'tidak ada field yang dipilih' });
        continue;
      }

      // Seed values were read for the scanned field keys: keep only the ones
      // that survived the review, so a renamed or removed field cannot smuggle
      // unmatched keys into the document.
      const keys = new Set(fields.map((f) => f.key));
      const seedItems: ContentItem[] = draft.includeSeed
        ? draft.seedItems.map((seed) => {
            const data: ContentItem['data'] = {};
            Object.entries(seed.data ?? {}).forEach(([key, value]) => {
              if (keys.has(key)) data[key] = value;
            });
            return {
              id: `seed_${draft.slug}_${seed.slug}`,
              collectionSlug: draft.slug,
              status: seed.status ?? 'draft',
              slug: seed.slug,
              data,
              seo: { metaTitle: '', metaDescription: '', focusKeyword: '' },
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString()
            };
          })
        : [];

      try {
        await onCreateCollection({
          name: draft.name,
          slug: draft.slug,
          description: draft.description,
          icon: draft.icon,
          fields,
          seedItems
        });
        created.push(draft.slug);
        seedCount += seedItems.length;
      } catch (e) {
        failed.push({ slug: draft.slug, reason: 'permintaan gagal' });
        console.warn(e);
      }
    }

    // onCreateCollection keeps its own state; ask the API what actually landed
    // so the report reflects the server, not optimism.
    try {
      const res = await authFetch('/api/collections');
      const body = await res.json();
      if (body?.success && Array.isArray(body.data)) {
        const landed = new Set<string>(body.data.map((c: CollectionSchema) => c.slug));
        for (const slug of created) {
          if (!landed.has(slug)) failed.push({ slug, reason: 'tidak tersimpan di server' });
        }
      }
    } catch (e) {
      console.warn(e);
    }

    setReport({
      created: created.filter((slug) => !failed.some((f) => f.slug === slug)),
      skipped: willSkip.map((d) => d.slug),
      failed,
      seedCount
    });
    setApplying(false);
  };

  if (!permissions.canManageCollections) {
    return (
      <div className="border border-rule bg-wash p-5 flex items-start gap-3">
        <ShieldAlert className="w-5 h-5 text-accent shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h4 className="text-sm font-bold text-ink">Schema import requires an Admin session</h4>
          <p className="text-xs text-ink-soft">
            Pemindai frontend membuat koleksi, jadi hanya Admin yang boleh menjalankannya. Anda masuk
            sebagai Viewer atau Editor.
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
    );
  }

  return (
    <div className="border border-ink bg-paper">
      {/* Header */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-4 p-5 text-left cursor-pointer hover:bg-wash transition-colors"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-ink text-paper flex items-center justify-center shrink-0">
            <ScanLine className="w-5 h-5 text-accent" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-ink flex items-center gap-2">
              Import schema from a deployed frontend
              <span className="bg-accent text-paper text-[10px] px-2 py-0.5 font-bold">NEW</span>
            </h3>
            <p className="text-xs text-ink-soft">
              Tempel URL frontend Anda (Vercel, Netlify, domain sendiri). CMS memindai halaman,
              sitemap, dan bundle JS-nya, lalu mengusulkan koleksi beserta field-nya untuk Anda
              setujui.
            </p>
          </div>
        </div>
        {expanded ? (
          <ChevronDown className="w-5 h-5 text-ink-soft shrink-0" />
        ) : (
          <ChevronRight className="w-5 h-5 text-ink-soft shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-rule p-5 space-y-5 animate-in fade-in duration-200">
          {/* URL input */}
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void scan();
                }}
                placeholder="https://project-anda.vercel.app"
                className="w-full pl-9 pr-3 py-2.5 bg-paper border border-ink text-ink text-xs font-mono focus:outline-hidden focus:border-accent"
              />
            </div>
            <button
              type="button"
              onClick={() => void scan()}
              disabled={scanning || !url.trim()}
              className="px-4 py-2.5 bg-ink hover:bg-accent disabled:opacity-40 disabled:hover:bg-ink text-paper text-xs font-semibold cursor-pointer disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2 shrink-0"
            >
              {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <ScanLine className="w-4 h-4" />}
              <span>{scanning ? 'Memindai...' : 'Scan URL'}</span>
            </button>
            {(proposal || error) && (
              <button
                type="button"
                onClick={reset}
                className="px-3 py-2.5 border border-rule hover:border-ink text-ink-soft text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>

          {!proposal && !scanning && (
            <div className="flex items-start gap-2 text-[11px] text-ink-faint">
              <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              <span>
                Pemindai hanya membaca halaman publik: HTML head, JSON-LD, sitemap, dan file JS yang
                disajikan. Tidak ada schema yang dibuat sebelum Anda menekan tombol buat.
              </span>
            </div>
          )}

          {error && (
            <div className="border border-accent bg-wash p-4 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-accent shrink-0 mt-0.5" />
              <p className="text-xs text-ink">{error}</p>
            </div>
          )}

          {/* Scan summary */}
          {proposal && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[
                  { label: 'Framework', value: proposal.framework || 'unknown' },
                  { label: 'Koleksi ditemukan', value: String(proposal.collections.length) },
                  { label: 'Halaman contoh', value: `${proposal.pagesFetched} halaman / ${proposal.bundlesFetched} bundle` },
                  { label: 'Yakni dari', value: proposal.strategy }
                ].map((cell) => (
                  <div key={cell.label} className="border border-rule p-3">
                    <div className="text-[10px] uppercase tracking-wide text-ink-faint font-semibold">
                      {cell.label}
                    </div>
                    <div className="text-xs text-ink font-mono mt-1 break-words">{cell.value}</div>
                  </div>
                ))}
              </div>

              {proposal.warnings.length > 0 && (
                <div className="border border-rule bg-wash p-4 space-y-1.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-ink">
                    <AlertTriangle className="w-3.5 h-3.5 text-accent" />
                    <span>Catatan pemindaian</span>
                  </div>
                  <ul className="space-y-1">
                    {proposal.warnings.map((warning, i) => (
                      <li key={i} className="text-[11px] text-ink-soft flex gap-2">
                        <span className="text-accent">•</span>
                        <span>{warning}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Raw signals, for when a proposal looks wrong */}
              <div className="border border-rule">
                <button
                  type="button"
                  onClick={() => setShowSignals((v) => !v)}
                  className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-semibold text-ink cursor-pointer hover:bg-wash transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Layers className="w-3.5 h-3.5 text-accent" />
                    <span>Bukti mentah yang dibaca ({proposal.signals.length} sinyal)</span>
                  </span>
                  {showSignals ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>
                {showSignals && (
                  <div className="border-t border-rule max-h-64 overflow-y-auto divide-y divide-rule">
                    {proposal.signals.map((signal, i) => (
                      <div key={i} className="px-4 py-2 text-[11px] font-mono flex gap-3">
                        <span className="text-ink-faint shrink-0 w-20">{signal.kind}</span>
                        <span className="text-ink break-all">{signal.detail}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Review */}
              {drafts.length > 0 && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-ink">
                      Review sebelum dibuat
                    </h4>
                    <span className="text-[11px] text-ink-faint">
                      {selected.length} dari {drafts.length} koleksi dipilih
                    </span>
                  </div>

                  {drafts.map((draft, index) => (
                    <div
                      key={`${draft.slug}-${index}`}
                      className={`border ${draft.include ? 'border-ink' : 'border-rule opacity-60'} bg-paper`}
                    >
                      {/* Collection header */}
                      <div className="p-4 space-y-3 border-b border-rule">
                        <div className="flex flex-wrap items-start gap-3">
                          <label className="flex items-center gap-2 cursor-pointer shrink-0 mt-1">
                            <input
                              type="checkbox"
                              checked={draft.include}
                              onChange={(e) => patchCollection(index, { include: e.target.checked })}
                              className="w-4 h-4 accent-current cursor-pointer"
                            />
                          </label>
                          <input
                            value={draft.name}
                            onChange={(e) => patchCollection(index, { name: e.target.value })}
                            className="flex-1 min-w-[160px] bg-paper border border-rule focus:border-ink text-ink text-sm font-semibold px-2 py-1 focus:outline-hidden"
                          />
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-ink-faint font-mono">/api/content/</span>
                            <input
                              value={draft.slug}
                              onChange={(e) => patchCollection(index, { slug: e.target.value })}
                              className="w-32 bg-paper border border-rule focus:border-ink text-ink text-xs font-mono px-2 py-1 focus:outline-hidden"
                            />
                          </div>
                          <span
                            className={`text-[10px] font-bold px-2 py-1 border ${confidenceTone(draft.confidence)}`}
                          >
                            {Math.round(draft.confidence * 100)}% yakin
                          </span>
                          {existingSlugs.has(draft.slug) && (
                            <span className="text-[10px] font-bold px-2 py-1 border border-accent text-accent">
                              sudah ada — akan dilewati
                            </span>
                          )}
                        </div>

                        <input
                          value={draft.description}
                          onChange={(e) => patchCollection(index, { description: e.target.value })}
                          placeholder="Deskripsi koleksi"
                          className="w-full bg-paper border border-rule focus:border-ink text-xs text-ink-soft px-2 py-1 focus:outline-hidden"
                        />

                        {draft.evidence.length > 0 && (
                          <button
                            type="button"
                            onClick={() => patchCollection(index, { showEvidence: !draft.showEvidence })}
                            className="text-[11px] text-ink-soft hover:text-accent cursor-pointer flex items-center gap-1.5"
                          >
                            {draft.showEvidence ? (
                              <ChevronDown className="w-3 h-3" />
                            ) : (
                              <ChevronRight className="w-3 h-3" />
                            )}
                            <span>Kenapa koleksi ini diusulkan ({draft.evidence.length} bukti)</span>
                          </button>
                        )}
                        {draft.showEvidence && (
                          <ul className="space-y-1 pl-4">
                            {draft.evidence.map((item, i) => (
                              <li key={i} className="text-[11px] text-ink-soft font-mono break-all">
                                {item}
                              </li>
                            ))}
                          </ul>
                        )}

                        {draft.seedItems.length > 0 && (
                          <label className="flex items-center gap-2 text-[11px] text-ink cursor-pointer">
                            <input
                              type="checkbox"
                              checked={draft.includeSeed}
                              onChange={(e) => patchCollection(index, { includeSeed: e.target.checked })}
                              className="w-3.5 h-3.5 accent-current cursor-pointer"
                            />
                            <span>
                              Impor {draft.seedItems.length} contoh item sebagai <code className="font-mono">draft</code>{' '}
                              (dibaca dari halaman aslinya)
                            </span>
                          </label>
                        )}
                      </div>

                      {/* Fields */}
                      <div className="divide-y divide-rule">
                        {draft.fields.map((field, fieldIndex) => (
                          <div key={`${field.key}-${fieldIndex}`} className="p-3 flex flex-wrap items-center gap-2">
                            <input
                              type="checkbox"
                              checked={field.include}
                              onChange={(e) => patchField(index, fieldIndex, { include: e.target.checked })}
                              className="w-3.5 h-3.5 accent-current cursor-pointer shrink-0"
                            />
                            <input
                              value={field.name}
                              onChange={(e) => patchField(index, fieldIndex, { name: e.target.value })}
                              className="w-40 bg-paper border border-rule focus:border-ink text-xs text-ink px-2 py-1 focus:outline-hidden"
                            />
                            <span className="text-[11px] font-mono text-ink-faint w-28 truncate" title={field.key}>
                              {field.key}
                            </span>
                            <select
                              value={field.type}
                              onChange={(e) =>
                                patchField(index, fieldIndex, { type: e.target.value as FieldType })
                              }
                              className="bg-paper border border-rule focus:border-ink text-[11px] text-ink px-1.5 py-1 focus:outline-hidden"
                            >
                              {FIELD_TYPE_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                            <label className="flex items-center gap-1.5 text-[11px] text-ink-soft cursor-pointer">
                              <input
                                type="checkbox"
                                checked={!!field.required}
                                disabled={field.isTitleField}
                                onChange={(e) =>
                                  patchField(index, fieldIndex, { required: e.target.checked })
                                }
                                className="w-3 h-3 accent-current cursor-pointer disabled:cursor-not-allowed"
                              />
                              <span>wajib</span>
                            </label>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 border ${confidenceTone(field.confidence)}`}
                            >
                              {Math.round(field.confidence * 100)}%
                            </span>
                            <span
                              className="text-[10px] text-ink-faint flex-1 min-w-[120px] truncate"
                              title={(field.evidence ?? []).join(' · ')}
                            >
                              {(field.evidence ?? [])[0] || 'default field'}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeField(index, fieldIndex)}
                              className="text-ink-faint hover:text-accent cursor-pointer p-1"
                              title="Hapus field ini"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => addField(index)}
                          className="w-full text-left px-3 py-2 text-[11px] text-ink-soft hover:text-accent hover:bg-wash cursor-pointer transition-colors flex items-center gap-1.5"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Tambah field manual</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Apply */}
              {drafts.length > 0 && !report && (
                <div className="border border-ink p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="text-[11px] text-ink-soft">
                    <div className="flex items-center gap-2 text-ink font-semibold text-xs">
                      <Database className="w-3.5 h-3.5 text-accent" />
                      <span>
                        {selected.length - willSkip.length} koleksi akan dibuat
                        {willSkip.length > 0 ? ` · ${willSkip.length} dilewati (sudah ada)` : ''}
                      </span>
                    </div>
                    <p className="mt-1">
                      Setiap koleksi langsung aktif di <code className="font-mono">/api/content/&lt;slug&gt;</code>.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setDrafts((prev) => prev.map((d) => ({ ...d, include: false })))}
                      className="px-3 py-2 border border-rule hover:border-ink text-ink-soft text-xs font-semibold cursor-pointer transition-colors"
                    >
                      Batalkan pilihan
                    </button>
                    <button
                      type="button"
                      onClick={() => void apply()}
                      disabled={applying || selected.length - willSkip.length === 0}
                      className="px-4 py-2 bg-accent hover:bg-ink disabled:opacity-40 text-paper text-xs font-semibold cursor-pointer disabled:cursor-not-allowed transition-colors flex items-center gap-2"
                    >
                      {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                      <span>{applying ? 'Membuat...' : 'Buat koleksi terpilih'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Report */}
              {report && (
                <div className="border border-ink p-4 space-y-3 bg-wash">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-accent" />
                    <h4 className="text-xs font-bold text-ink">
                      Import selesai: {report.created.length} koleksi dibuat
                      {report.seedCount > 0 ? `, ${report.seedCount} contoh item` : ''}
                      {report.skipped.length > 0 ? `, ${report.skipped.length} dilewati` : ''}
                      {report.failed.length > 0 ? `, ${report.failed.length} gagal` : ''}
                    </h4>
                  </div>
                  <div className="space-y-1 text-[11px] font-mono">
                    {report.created.map((slug) => (
                      <div key={slug} className="text-ink">
                        ✓ /api/content/{slug}
                      </div>
                    ))}
                    {report.skipped.map((slug) => (
                      <div key={slug} className="text-ink-faint">
                        – /api/content/{slug} (sudah ada)
                      </div>
                    ))}
                    {report.failed.map((item) => (
                      <div key={item.slug} className="text-accent">
                        ✗ /api/content/{item.slug} — {item.reason}
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {report.created.length > 0 && onNavigateTab && (
                      <>
                        <button
                          type="button"
                          onClick={() => onNavigateTab('schema', report.created[0])}
                          className="px-3 py-1.5 bg-paper border border-ink hover:bg-ink hover:text-paper text-ink text-[11px] font-semibold cursor-pointer transition-colors flex items-center gap-1.5"
                        >
                          <Database className="w-3.5 h-3.5" />
                          <span>Buka Data Studio</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigateTab('content', report.created[0])}
                          className="px-3 py-1.5 bg-ink hover:bg-accent text-paper text-[11px] font-semibold cursor-pointer transition-colors flex items-center gap-1.5"
                        >
                          <span>Isi konten</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={reset}
                      className="px-3 py-1.5 border border-rule hover:border-ink text-ink-soft text-[11px] font-semibold cursor-pointer transition-colors"
                    >
                      Pindai URL lain
                    </button>
                  </div>
                  {proposal?.aiRefined && (
                    <p className="text-[10px] text-ink-faint flex items-center gap-1.5">
                      <Sparkles className="w-3 h-3 text-accent" />
                      Nama dan tipe field dirapikan oleh AI; field-nya sendiri tetap datang dari hasil
                      pemindaian.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
