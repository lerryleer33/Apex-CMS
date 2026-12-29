import React, { useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { ContentItem } from '../types';
import { useAuth } from '../context/AuthContext';

interface Props {
  items: ContentItem[];
  onSelectItem: (item: ContentItem) => void;
  onRescheduled: () => void;
}

const DAY_NAMES = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

function titleOf(item: ContentItem): string {
  const t = item.data?.title ?? item.data?.name;
  return typeof t === 'string' && t.trim() !== '' ? t : item.slug;
}

function dateOf(item: ContentItem): Date | null {
  if (item.status === 'draft' && !item.publishAt) return null;
  const raw = item.status === 'draft' && item.publishAt
    ? item.publishAt
    : item.publishedAt || item.createdAt;
  const d = raw ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Content calendar: published items sit on their publish date, scheduled
 * drafts on their publishAt. Dragging a scheduled draft to another day
 * moves its schedule (keeping the time of day); clicking any item opens
 * the editor. Published items are history and do not drag.
 */
export const ContentCalendar: React.FC<Props> = ({ items, onSelectItem, onRescheduled }) => {
  const { authFetch, permissions } = useAuth();
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [dragId, setDragId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cells = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const lead = (first.getDay() + 6) % 7; // Monday-first
    const start = new Date(first);
    start.setDate(first.getDate() - lead);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [cursor]);

  const byDay = useMemo(() => {
    const map = new Map<string, ContentItem[]>();
    for (const item of items) {
      if (item.status === 'archived') continue;
      const d = dateOf(item);
      if (!d) continue;
      const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
      const list = map.get(key) || [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [items]);

  const scheduled = items.filter(i => i.status === 'draft' && i.publishAt);
  const drafts = items.filter(i => i.status === 'draft' && !i.publishAt);

  const moveMonth = (delta: number) =>
    setCursor(c => new Date(c.getFullYear(), c.getMonth() + delta, 1));

  const reschedule = async (item: ContentItem, day: Date) => {
    if (!item.publishAt) return;
    const when = new Date(item.publishAt);
    when.setFullYear(day.getFullYear(), day.getMonth(), day.getDate());
    setError(null);
    try {
      const res = await authFetch(`/api/content/${item.collectionSlug}/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'draft', publishAt: when.toISOString() }),
      });
      const payload = await res.json();
      if (!res.ok || !payload.success) throw new Error(payload.error || 'Gagal memindahkan jadwal');
      onRescheduled();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memindahkan jadwal');
    }
  };

  const chip = (item: ContentItem) => {
    const isScheduled = item.status === 'draft' && !!item.publishAt;
    const time = isScheduled
      ? new Date(item.publishAt as string).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : null;
    return (
      <button
        key={item.id}
        type="button"
        draggable={isScheduled && permissions.canWriteContent}
        onDragStart={(e) => { e.dataTransfer.setData('text/plain', item.id); setDragId(item.id); }}
        onDragEnd={() => setDragId(null)}
        onClick={() => onSelectItem(item)}
        title={`${titleOf(item)} · ${item.collectionSlug} · ${item.status}${time ? ` · ${time}` : ''}`}
        className={`w-full text-left px-1.5 py-1 border text-[11px] leading-tight truncate cursor-pointer ${
          isScheduled
            ? 'border-accent text-accent hover:bg-wash'
            : 'border-rule text-ink-soft hover:bg-wash'
        }`}
      >
        {time && <span className="font-mono text-[10px] mr-1">{time}</span>}
        {titleOf(item)}
      </button>
    );
  };

  return (
    <div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-4">
      <section className="card-editorial">
        <div className="border-b border-rule px-5 py-3 flex flex-wrap items-center gap-2">
          <CalendarDays className="w-4 h-4 text-ink-soft" />
          <p className="label-editorial">Kalender Konten</p>
          <span className="font-mono text-[10px] text-ink-faint">
            {scheduled.length} terjadwal · {drafts.length} draft tanpa jadwal
          </span>
          <span className="ml-auto flex items-center gap-1.5">
            <button type="button" onClick={() => moveMonth(-1)} className="btn-editorial cursor-pointer" aria-label="Bulan sebelumnya">
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-ink min-w-36 text-center">
              {cursor.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}
            </span>
            <button type="button" onClick={() => moveMonth(1)} className="btn-editorial cursor-pointer" aria-label="Bulan berikutnya">
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => { const n = new Date(); setCursor(new Date(n.getFullYear(), n.getMonth(), 1)); }}
              className="btn-editorial cursor-pointer"
            >
              <span className="font-mono text-[10px] uppercase tracking-[0.14em]">Hari ini</span>
            </button>
          </span>
        </div>
        <div className="px-5 py-3">
          <p className="text-ink-soft text-sm leading-relaxed">
            Item published tampil di tanggal terbitnya. Draft terjadwal berwarna aksen — seret ke hari lain
            untuk memindahkan jadwalnya (jamnya tetap), klik untuk membuka editor.
          </p>
          {error && <p className="text-accent text-sm mt-2">{error}</p>}
        </div>
        <div className="grid grid-cols-7 border-t border-rule">
          {DAY_NAMES.map(d => (
            <div key={d} className="px-2 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-faint border-b border-rule">
              {d}
            </div>
          ))}
          {cells.map(day => {
            const key = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
            const dayItems = byDay.get(key) || [];
            const inMonth = day.getMonth() === cursor.getMonth();
            const isToday = sameDay(day, new Date());
            return (
              <div
                key={key}
                onDragOver={e => { if (dragId && day >= new Date(new Date().setHours(0, 0, 0, 0))) e.preventDefault(); }}
                onDrop={e => {
                  e.preventDefault();
                  const item = items.find(i => i.id === dragId);
                  setDragId(null);
                  if (item) void reschedule(item, day);
                }}
                className={`min-h-24 border-b border-r border-rule p-1.5 space-y-1 ${inMonth ? '' : 'opacity-40'} ${isToday ? 'bg-wash' : ''}`}
              >
                <div className={`font-mono text-[11px] ${isToday ? 'text-accent font-bold' : 'text-ink-faint'}`}>
                  {day.getDate()}
                </div>
                {dayItems.slice(0, 4).map(chip)}
                {dayItems.length > 4 && (
                  <div className="font-mono text-[10px] text-ink-faint px-1">+{dayItems.length - 4} lagi</div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {drafts.length > 0 && (
        <section className="card-editorial">
          <div className="border-b border-rule px-5 py-3">
            <p className="label-editorial">Draft tanpa jadwal ({drafts.length})</p>
          </div>
          <div className="px-5 py-3 flex flex-wrap gap-1.5">
            {drafts.slice(0, 30).map(item => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item)}
                className="px-2 py-1 border border-rule text-ink-soft text-[11px] hover:bg-wash cursor-pointer"
              >
                {titleOf(item)} <span className="font-mono text-[10px] text-ink-faint">· {item.collectionSlug}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
