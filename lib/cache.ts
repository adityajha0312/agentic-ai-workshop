export interface CachedPage {
  url: string;
  finalUrl?: string;
  title: string;
  text: string;
  status: "ok" | "thin" | "failed";
  fetchedAt: number;
}

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

const globalForCache = globalThis as typeof globalThis & {
  __opportunityRadarPageCache?: Map<string, CachedPage>;
};

const pageCache =
  globalForCache.__opportunityRadarPageCache ??
  new Map<string, CachedPage>();

globalForCache.__opportunityRadarPageCache = pageCache;

export function getCachedPage(url: string): CachedPage | null {
  const entry = pageCache.get(url);
  if (!entry) return null;

  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    pageCache.delete(url);
    return null;
  }

  return entry;
}

export function setCachedPage(entry: CachedPage): void {
  // Only cache non-failed fetches for 30 minutes to save API calls while allowing transient failures to retry
  if (entry.status === "failed") return;
  pageCache.set(entry.url, entry);
}

export function getCacheStats(): { size: number } {
  return { size: pageCache.size };
}
