/**
 * Browser storage wrapper. Storage can be unavailable (private windows,
 * blocked site data, sandboxed previews), so every call is guarded and the
 * app behaves correctly with in-memory defaults.
 */
const PREFIX = 'infinity.';

export function readPref<T>(key: string, fallback: T): T {
  try {
    const raw = globalThis.localStorage?.getItem(PREFIX + key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writePref(key: string, value: unknown): void {
  try {
    globalThis.localStorage?.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage unavailable — preference lives for this session only */
  }
}
