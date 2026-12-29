import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface Summary {
  days: number;
  views: number;
  uniques: number;
  series: { day: string; views: number; uniques: number }[];
  topPages: { path: string; collection?: string; itemSlug?: string; views: number }[];
  referrers: { host: string; views: number }[];
}

const RANGES = [7, 30, 90] as const;

/**
 * Content analytics from the CMS's own beacon: no cookies, no raw IPs,
 * daily uniques from a rotating hash. The website records a view with one
 * fetch on page load.
 */
export const Analytics: React.FC = () => {
  const { authFetch, currentUser } = useAuth();
  const [days, setDays] = useState<number>(30);
  const [summary, setSummary] = useState<Summary | null>(null);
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
      const res = await authFetch(`/api/analytics/summary?days=${days}`);
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Gagal memuat analytics');
      if (seq !== loadSeq.current) return;
      setSummary(payload.data);
    } catch (e) {
      if (seq === loadSeq.current) setError(e instanceof Error ? e.message : 'Gagal memuat analytics');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [authFetch, days]);

  useEffect(() => { void load(); }, [load]);

  const maxViews = Math.max(1, ...(summary?.series.map(s => s.views) || [1]));
  const beacon = `fetch('${origin}/api/analytics/view${wsParam}', {\n  method: 'POST',\n  headers: { 'Content-Type': 'application/json' },\n  body: JSON.stringify({ path: location.pathname, referrer: document.referrer })\n})`;

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-4">
      <section className="card-editorial">
        <div className="border-b border-rule px-5 py-3 flex flex-wrap items-center gap-2">
          <BarChart3 className="w-4 h-4 text-ink-soft" />
          <p className="label-editorial">Analytics Konten</p>
          <span className="ml-auto flex items-center gap-1.5">
            {RANGES.map(r => (
              <button
                key={r}
                type="button"
                onClick={() => setDays(r)}
                className={`font-mono text-[10px] uppercase tracking-[0.14em] px-2.5 py-1 border cursor-pointer ${days === r ? 'bg-ink text-paper border-ink' : 'border-rule text-ink-soft hover:bg-wash'}`}
              >
                {r} hari
              </button>
            ))}
            <button type="button" onClick={() => void load()} className="btn-editorial inline-flex items-center gap-1.5 cursor-pointer">
              <RefreshCw className="w-3 h-3" />
              <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Muat ulang</span>
            </button>
          </span>
        </div>

        <div className="px-5 py-4 space-y-4">
          {error && <p className="text-accent text-sm">{error}</p>}
          {loading && <p className="text-ink-faint text-sm">Memuat…</p>}

          {summary && !loading && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="border border-rule p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-faint">Pageviews</p>
                  <p className="text-ink text-2xl font-semibold mt-1">{summary.views.toLocaleString('id-ID')}</p>
                </div>
                <div className="border border-rule p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-faint">Unik harian terakumulasi</p>
                  <p className="text-ink text-2xl font-semibold mt-1">{summary.uniques.toLocaleString('id-ID')}</p>
                </div>
                <div className="border border-rule p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-faint">Rata-rata / hari</p>
                  <p className="text-ink text-2xl font-semibold mt-1">{Math.round(summary.views / summary.days).toLocaleString('id-ID')}</p>
                </div>
                <div className="border border-rule p-3">
                  <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-faint">Halaman teratas</p>
                  <p className="text-ink text-sm font-medium mt-2 truncate">{summary.topPages[0]?.path || '—'}</p>
                </div>
              </div>

              <div>
                <p className="label-editorial mb-2">Pageviews per hari</p>
                <div className="flex items-end gap-[2px] h-32 border-b border-rule">
                  {summary.series.map(point => (
                    <div
                      key={point.day}
                      title={`${point.day}: ${point.views} views, ${point.uniques} unik`}
                      className="flex-1 bg-ink/70 hover:bg-accent min-h-[2px]"
                      style={{ height: `${Math.max(2, (point.views / maxViews) * 100)}%` }}
                    />
                  ))}
                </div>
                <div className="flex justify-between font-mono text-[10px] text-ink-faint mt-1">
                  <span>{summary.series[0]?.day}</span>
                  <span>{summary.series[summary.series.length - 1]?.day}</span>
                </div>
              </div>

              {summary.views === 0 && (
                <p className="text-ink-soft text-sm leading-relaxed max-w-2xl">
                  Belum ada data. Pasang beacon ini di website (sekali per page load), lalu data mulai masuk.
                  Tanpa cookie dan tanpa menyimpan IP mentah — pengunjung unik dihitung dari hash harian.
                </p>
              )}
              <pre className="bg-wash border border-rule p-3 font-mono text-[11px] text-ink-soft overflow-x-auto whitespace-pre">{beacon}</pre>
            </>
          )}
        </div>
      </section>

      {summary && !loading && !error && summary.topPages.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="card-editorial">
            <div className="border-b border-rule px-5 py-3">
              <p className="label-editorial">Halaman teratas</p>
            </div>
            <div className="px-5 py-3 space-y-1.5">
              {summary.topPages.map(page => (
                <div key={`${page.path}-${page.itemSlug}`} className="flex items-center gap-2 text-sm">
                  <span className="text-ink truncate">{page.path}</span>
                  {page.collection && (
                    <span className="font-mono text-[10px] text-ink-faint shrink-0">{page.collection}/{page.itemSlug}</span>
                  )}
                  <span className="ml-auto font-mono text-[11px] text-ink-soft shrink-0">{page.views.toLocaleString('id-ID')}</span>
                </div>
              ))}
            </div>
          </section>
          <section className="card-editorial">
            <div className="border-b border-rule px-5 py-3">
              <p className="label-editorial">Sumber kunjungan</p>
            </div>
            <div className="px-5 py-3 space-y-1.5">
              {summary.referrers.length === 0 && <p className="text-ink-faint text-sm">Belum ada referrer tercatat.</p>}
              {summary.referrers.map(ref => (
                <div key={ref.host} className="flex items-center gap-2 text-sm">
                  <span className="text-ink truncate">{ref.host}</span>
                  <span className="ml-auto font-mono text-[11px] text-ink-soft shrink-0">{ref.views.toLocaleString('id-ID')}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
