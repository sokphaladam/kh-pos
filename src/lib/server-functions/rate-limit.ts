const hits = new Map<string, { count: number; resetAt: number }>();
const MAX_KEYS = 10_000;

/**
 * Fixed-window limiter kept in this process's memory: enough to slow down
 * abuse of a public endpoint, not a guarantee across several instances.
 * Returns false once `key` has used up its `limit` for the window.
 */
export function allowRequest(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const entry = hits.get(key);
  if (entry && entry.resetAt > now) {
    entry.count += 1;
    return entry.count <= limit;
  }

  if (hits.size >= MAX_KEYS) {
    hits.forEach((value, k) => {
      if (value.resetAt <= now) hits.delete(k);
    });
    if (hits.size >= MAX_KEYS) hits.clear();
  }
  hits.set(key, { count: 1, resetAt: now + windowMs });
  return true;
}
