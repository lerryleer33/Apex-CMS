import { CollectionSchema, FieldDefinition, FieldValue } from '../types';

/**
 * The display-order field of a collection, when it has one: a field named
 * Number/Order (or keyed number/order/sortOrder/displayOrder, or described
 * as display order). Dragging the content list renumbers this field, and a
 * new item starts at the next number instead of a blank the editor fills
 * by hand and gets wrong.
 */
export function findOrderField(collection?: CollectionSchema): FieldDefinition | undefined {
  return collection?.fields.find(f =>
    (f.type === 'text' || f.type === 'number') && (
      ['number', 'order', 'sortorder', 'displayorder', 'sort_order', 'display_order'].includes(f.key.toLowerCase())
      || /^(number|order|display order|sort order)$/i.test(f.name.trim())
      || /display order/i.test(f.helpText || '')
    ));
}

export function orderValue(value: FieldValue | undefined): number {
  const n = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

/** "01", "02", … for text fields; a plain number for number fields. */
export function formatOrder(field: FieldDefinition, position: number, total: number): FieldValue {
  if (field.type === 'number') return position;
  return String(position).padStart(Math.max(2, String(total).length), '0');
}
