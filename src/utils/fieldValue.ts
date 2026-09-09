import { FieldValue } from '../types';

/**
 * Coerce a dynamic content-field value into a display/search string.
 * Returns '' for nullish, arrays and objects; String() for primitives.
 */
export function fieldText(value: FieldValue | undefined | null): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

/**
 * Coerce a dynamic content-field value into a URL string for image fields.
 * Returns undefined for nullish/non-string values so <img src> stays valid.
 */
export function fieldUrl(value: FieldValue | undefined | null): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}
