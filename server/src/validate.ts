import type { ColumnDef, PageDef } from '../../src/app/core/models';
import { badRequest } from './errors';

type Value = string | number | boolean;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks a record against its page's column definitions (the same ones that drive the app's forms)
 * and returns clean data: known fields only, numbers as numbers, ids left to the server.
 * Problems are returned per field so the app can highlight them.
 */
export function cleanRecord(def: PageDef, input: unknown, existing?: Record<string, Value>): Record<string, Value> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('Send the record as a JSON object.');
  const src = input as Record<string, unknown>;
  const out: Record<string, Value> = {};
  const fields: Record<string, string> = {};

  for (const c of def.columns) {
    if (c.type === 'id') continue; // numbers are assigned by the server and never change
    // Read-only (computed) fields keep their stored value on update.
    if (c.readonly && existing && c.key in existing) { out[c.key] = existing[c.key]; continue; }
    const raw = c.key in src ? src[c.key] : existing?.[c.key];
    const res = coerce(c, raw);
    if (typeof res === 'object') fields[c.key] = res.error;
    else out[c.key] = res;
  }
  if (Object.keys(fields).length) {
    const first = Object.values(fields)[0];
    throw badRequest(Object.keys(fields).length === 1 ? first : `Fix ${Object.keys(fields).length} fields: ${first}`, { fields });
  }
  return out;
}

function coerce(c: ColumnDef, raw: unknown): Value | { error: string } {
  const empty = raw === undefined || raw === null || raw === '';
  if (c.required && empty) return { error: `${c.label} is required.` };
  switch (c.type) {
    case 'money': case 'number': case 'percent': {
      if (empty) return 0;
      const n = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(n)) return { error: `${c.label} must be a number.` };
      if (n < 0) return { error: `${c.label} can't be negative.` };
      if (c.type === 'percent' && n > 100) return { error: `${c.label} can't exceed 100.` };
      return c.type === 'money' ? Math.round(n * 100) / 100 : n;
    }
    case 'bool':
      if (empty) return false;
      if (typeof raw === 'boolean') return raw;
      if (raw === 'true' || raw === 'false') return raw === 'true';
      return { error: `${c.label} must be true or false.` };
    case 'date': {
      if (empty) return '';
      const s = String(raw);
      if (!DATE.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) return { error: `${c.label} must be a date (YYYY-MM-DD).` };
      return s;
    }
    default: {
      if (empty) return '';
      if (typeof raw === 'object') return { error: `${c.label} must be text.` };
      const s = String(raw).trim();
      if (s.length > 500) return { error: `${c.label} is too long (500 characters at most).` };
      if (c.options?.length && !c.options.includes(s)) return { error: `${c.label} must be one of: ${c.options.join(', ')}.` };
      return s;
    }
  }
}
