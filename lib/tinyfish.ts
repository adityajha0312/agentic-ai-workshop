import { getCachedPage, setCachedPage, type CachedPage } from "@/lib/cache";
import { createLimiter, sleep } from "@/lib/concurrency";
import {
  FriendlyApiError,
  mapHttpStatusToFriendlyError,
} from "@/lib/errors";
import type { TinySearchResultItem } from "@/lib/types";

const TINYFISH_SEARCH_URL = "https://api.search.tinyfish.ai";
const TINYFISH_FETCH_URL = "https://api.fetch.tinyfish.ai";

const SEARCH_TIMEOUT_MS = 15_000;
const FETCH_TIMEOUT_MS = 150_000;
const MAX_FETCH_BATCH_SIZE = 10;
const RETRY_429_DELAY_MS = 3_000;
const OK_TEXT_MIN_CHARS = 500;

// Enforce TinyFish concurrency limit (max 4 parallel calls) across Search & Fetch
const tinyFishLimiter = createLimiter(4);

let hasLoggedFirstSearchResponse = false;

function getTinyFishApiKey(): string {
  const key = process.env.TINYFISH_API_KEY?.trim();
  if (!key) {
    throw new FriendlyApiError({
      message: "TINYFISH_API_KEY is not configured",
      userMessage: "Your API key looks wrong",
      provider: "tinyfish",
      status: 401,
    });
  }
  return key;
}

async function tinyFishRequest(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const apiKey = getTinyFishApiKey();

  return tinyFishLimiter(async () => {
    const attempt = async (): Promise<Response> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(url, {
          ...init,
          headers: {
            "X-API-Key": apiKey,
            ...(init.headers ?? {}),
          },
          signal: controller.signal,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[TinyFish] Network/timeout error calling ${url}:`, msg);
        throw new FriendlyApiError({
          message: `TinyFish network error: ${msg}`,
          userMessage: "Couldn't reach TinyFish",
          provider: "tinyfish",
        });
      } finally {
        clearTimeout(timer);
      }
    };

    let response = await attempt();

    if (response.status === 429) {
      console.warn(
        `[TinyFish] 429 rate limit on ${url}; retrying once after ${RETRY_429_DELAY_MS}ms...`
      );
      await sleep(RETRY_429_DELAY_MS);
      response = await attempt();
    }

    if (!response.ok) {
      const bodyText = await response.text().catch(() => "");
      console.error(
        `[TinyFish] HTTP ${response.status} from ${url}: ${bodyText.slice(0, 300)}`
      );
      throw mapHttpStatusToFriendlyError(response.status, "tinyfish", bodyText);
    }

    return response;
  });
}

export interface TinySearchParams {
  query: string;
  location?: string;
  language?: string;
  afterDate?: string; // YYYY-MM-DD
  includeDomains?: string[];
  excludeDomains?: string[];
  purpose?: string;
}

interface RawTinySearchResponse {
  results?: Array<{
    position?: number;
    title?: string;
    snippet?: string;
    url?: string;
    site_name?: string;
    date?: string;
  }>;
}

export async function tinySearch(
  params: TinySearchParams
): Promise<TinySearchResultItem[]> {
  const url = new URL(TINYFISH_SEARCH_URL);
  url.searchParams.set("query", params.query);
  url.searchParams.set("location", params.location ?? "IN");
  url.searchParams.set("language", params.language ?? "en");

  if (params.afterDate) {
    url.searchParams.set("after_date", params.afterDate);
  }
  if (params.includeDomains && params.includeDomains.length > 0) {
    url.searchParams.set("include_domains", params.includeDomains.join(","));
  }
  if (params.excludeDomains && params.excludeDomains.length > 0) {
    url.searchParams.set("exclude_domains", params.excludeDomains.join(","));
  }
  if (params.purpose) {
    url.searchParams.set("purpose", params.purpose);
  }

  const response = await tinyFishRequest(
    url.toString(),
    { method: "GET" },
    SEARCH_TIMEOUT_MS
  );

  const rawText = await response.text();

  if (!hasLoggedFirstSearchResponse) {
    hasLoggedFirstSearchResponse = true;
    console.log(
      "[TinyFish Search] Raw response of first call:",
      rawText.slice(0, 4000)
    );
  }

  let data: RawTinySearchResponse;
  try {
    data = JSON.parse(rawText) as RawTinySearchResponse;
  } catch (err) {
    console.error("[TinyFish Search] Failed to parse JSON response:", err);
    return [];
  }

  const results = Array.isArray(data.results) ? data.results : [];
  return results
    .filter((item): item is Required<Pick<TinySearchResultItem, "url">> & TinySearchResultItem =>
      typeof item.url === "string" && item.url.startsWith("http")
    )
    .map((item) => ({
      position: item.position,
      title: item.title ?? "",
      snippet: item.snippet ?? "",
      url: item.url,
      site_name: item.site_name,
      date: item.date,
    }));
}

interface RawTinyFetchResponse {
  results?: Array<{
    url?: string;
    final_url?: string;
    title?: string;
    text?: string;
  }>;
  errors?: Array<{
    url?: string;
    error?: string;
    message?: string;
  }>;
}

export interface FetchPageOutcome extends CachedPage {
  cached: boolean;
  errorReason?: string;
}

export interface FetchBatchOptions {
  purpose?: string;
  bypassCache?: boolean;
  onPageComplete?: (outcome: FetchPageOutcome) => void;
}

export async function tinyFetchPages(
  urls: string[],
  options: FetchBatchOptions = {}
): Promise<Map<string, FetchPageOutcome>> {
  const uniqueUrls = Array.from(new Set(urls.filter((u) => u.startsWith("http"))));
  const outcomes = new Map<string, FetchPageOutcome>();
  const urlsToFetch: string[] = [];

  for (const url of uniqueUrls) {
    if (!options.bypassCache) {
      const cached = getCachedPage(url);
      if (cached) {
        const outcome: FetchPageOutcome = { ...cached, cached: true };
        outcomes.set(url, outcome);
        console.log(
          `[TinyFish Fetch] Cache HIT (${cached.status}, ${cached.text.length} chars): ${url}`
        );
        options.onPageComplete?.(outcome);
        continue;
      }
    }
    urlsToFetch.push(url);
  }

  // Batch into groups of max 10 URLs per TinyFish Fetch call
  const batches: string[][] = [];
  for (let i = 0; i < urlsToFetch.length; i += MAX_FETCH_BATCH_SIZE) {
    batches.push(urlsToFetch.slice(i, i + MAX_FETCH_BATCH_SIZE));
  }

  await Promise.all(
    batches.map(async (batch) => {
      try {
        const payload: {
          urls: string[];
          format: "markdown";
          purpose?: string;
        } = {
          urls: batch,
          format: "markdown",
        };
        if (options.purpose) {
          payload.purpose = options.purpose;
        }

        const response = await tinyFishRequest(
          TINYFISH_FETCH_URL,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify(payload),
          },
          FETCH_TIMEOUT_MS
        );

        const raw = (await response.json()) as RawTinyFetchResponse;
        const results = Array.isArray(raw.results) ? raw.results : [];
        const errors = Array.isArray(raw.errors) ? raw.errors : [];

        const seenInBatch = new Set<string>();

        for (const item of results) {
          const url = item.url;
          if (!url) continue;
          seenInBatch.add(url);

          const text = typeof item.text === "string" ? item.text : "";
          const trimmedLen = text.trim().length;
          const status: "ok" | "thin" =
            trimmedLen >= OK_TEXT_MIN_CHARS ? "ok" : "thin";

          const page: CachedPage = {
            url,
            finalUrl: item.final_url ?? url,
            title: typeof item.title === "string" ? item.title : "",
            text,
            status,
            fetchedAt: Date.now(),
          };
          setCachedPage(page);

          const outcome: FetchPageOutcome = { ...page, cached: false };
          outcomes.set(url, outcome);
          console.log(
            `[TinyFish Fetch] ${status.toUpperCase()} (${trimmedLen} chars): ${url}`
          );
          options.onPageComplete?.(outcome);
        }

        for (const errItem of errors) {
          const url = errItem.url;
          if (!url) continue;
          seenInBatch.add(url);

          const reason = errItem.message || errItem.error || "Fetch failed";
          const outcome: FetchPageOutcome = {
            url,
            title: "",
            text: "",
            status: "failed",
            fetchedAt: Date.now(),
            cached: false,
            errorReason: reason,
          };
          outcomes.set(url, outcome);
          console.warn(`[TinyFish Fetch] FAILED (${reason}): ${url}`);
          options.onPageComplete?.(outcome);
        }

        // Any URL neither in results nor errors is marked failed so callers never hang/crash
        for (const url of batch) {
          if (!seenInBatch.has(url)) {
            const outcome: FetchPageOutcome = {
              url,
              title: "",
              text: "",
              status: "failed",
              fetchedAt: Date.now(),
              cached: false,
              errorReason: "No result returned by TinyFish Fetch",
            };
            outcomes.set(url, outcome);
            console.warn(`[TinyFish Fetch] MISSING IN RESPONSE: ${url}`);
            options.onPageComplete?.(outcome);
          }
        }
      } catch (err) {
        // Surface fatal auth/quota/rate errors immediately
        if (
          err instanceof FriendlyApiError &&
          (err.status === 401 ||
            err.status === 403 ||
            err.status === 402 ||
            err.status === 429)
        ) {
          throw err;
        }
        // For non-fatal batch failures, record batch URLs as failed rather than crashing the whole run
        const reason = err instanceof Error ? err.message : String(err);
        for (const url of batch) {
          const outcome: FetchPageOutcome = {
            url,
            title: "",
            text: "",
            status: "failed",
            fetchedAt: Date.now(),
            cached: false,
            errorReason: reason,
          };
          outcomes.set(url, outcome);
          options.onPageComplete?.(outcome);
        }
      }
    })
  );

  return outcomes;
}
