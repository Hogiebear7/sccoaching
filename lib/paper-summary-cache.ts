// A short-lived, per-process memory of summaries already written, so two members opening the same paper do not both spend AI allowance. Nothing is
// written to the datastore: it is lost on restart, which only means a summary is written again.

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 300;

const cache = new Map<string, { text: string; at: number }>();

export function getCachedSummary(id: string, now: number = Date.now()): string | null {
  const hit = cache.get(id);
  if (!hit) return null;
  if (hit.at + TTL_MS <= now) {
    cache.delete(id);
    return null;
  }
  // Re-insert so the least recently used entry is always first.
  cache.delete(id);
  cache.set(id, hit);
  return hit.text;
}

export function setCachedSummary(id: string, text: string, now: number = Date.now()): void {
  cache.delete(id);
  cache.set(id, { text, at: now });
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function clearSummaryCache(): void {
  cache.clear();
}
