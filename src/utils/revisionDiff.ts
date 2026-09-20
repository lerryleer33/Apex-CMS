import { ContentRevision, ContentItem, FieldValue, SeoMetadata } from '../types';

export interface FieldDiff {
  field: string;
  before: string | null; // null = field absent
  after: string | null;
  changed: boolean;
}

/**
 * Field-level diff between a revision snapshot and the comparison target
 * (usually the current editor state). Union of top-level field names from
 * both sides; values compared via a stable shallow serializer so strings,
 * numbers and booleans diff cleanly, objects/arrays by JSON key order.
 */
export function diffRevision(
  revision: Pick<ContentRevision, 'data' | 'seo'>,
  current: Pick<ContentItem, 'data' | 'seo'>
): FieldDiff[] {
  const revData = revision.data || {};
  const curData = current.data || {};
  const fields = Array.from(new Set([...Object.keys(revData), ...Object.keys(curData)])).sort();

  const diffs: FieldDiff[] = fields.map((field) => {
    const before = field in revData ? serializeValue(revData[field]) : null;
    const after = field in curData ? serializeValue(curData[field]) : null;
    return { field, before, after, changed: before !== after };
  });

  // SEO fields appended at the end — they are metadata, not body content.
  const revSeo = revision.seo || ({} as Partial<SeoMetadata>);
  const curSeo = current.seo || ({} as Partial<SeoMetadata>);
  const seoFields = Array.from(new Set([...Object.keys(revSeo), ...Object.keys(curSeo)])).sort();
  for (const f of seoFields) {
    const before = f in revSeo ? String((revSeo as any)[f] ?? '') : null;
    const after = f in curSeo ? String((curSeo as any)[f] ?? '') : null;
    if (before !== after) diffs.push({ field: `seo.${f}`, before, after, changed: true });
  }

  return diffs;
}

function serializeValue(v: FieldValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Human summary of a diff, e.g. "3 fields changed". */
export function diffSummary(diffs: FieldDiff[]): string {
  const changed = diffs.filter((d) => d.changed);
  if (changed.length === 0) return 'Identical to current';
  if (changed.length === 1) return '1 field changed';
  return `${changed.length} fields changed`;
}
