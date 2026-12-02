import {
  TRUSTED_SOURCES,
  type OpportunityCategory,
  type TrustedSource,
} from "@/config/sources";
import { FriendlyApiError } from "@/lib/errors";
import {
  extractOpportunitiesFromPage,
  triageSearchResults,
  understandUserIntent,
} from "@/lib/gemini";
import {
  tinyFetchPages,
  tinySearch,
  type FetchPageOutcome,
} from "@/lib/tinyfish";
import type {
  OpportunityItem,
  RadarRequestInput,
  RadarSSEEvent,
  SourceStatusReport,
  SourceStatusState,
  TinySearchResultItem,
} from "@/lib/types";

const OPEN_WEB_EXCLUDED_DOMAINS = [
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "linkedin.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
  "quora.com",
  "medium.com",
];

const MAX_RESULTS_PER_DOMAIN = 3;
const MAX_RETURNED_OPPORTUNITIES = 30;
const MIN_EXTRACTABLE_CHARS = 150;

function getTodayIsoIST(): string {
  // Format YYYY-MM-DD in Asia/Kolkata
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function getDateDaysAgoIso(daysAgo: number): string {
  const d = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function normalizeUrlForDedupe(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = "";
    const pathname = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.protocol}//${u.hostname.replace(/^www\./, "")}${pathname}${u.search}`;
  } catch {
    return rawUrl.trim();
  }
}

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function slugifyKeyword(keyword: string): string {
  return keyword
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function resolveSourceForUrl(
  url: string,
  activeSources: TrustedSource[]
): { name: string; domain: string; isTrustedListing: boolean } {
  const normalizedUrl = normalizeUrlForDedupe(url);
  for (const src of activeSources) {
    if (normalizeUrlForDedupe(src.url) === normalizedUrl) {
      return { name: src.name, domain: src.domain, isTrustedListing: true };
    }
  }

  const host = getHostname(url);
  for (const src of TRUSTED_SOURCES) {
    const srcDomain = src.domain.replace(/^www\./, "").toLowerCase();
    if (host === srcDomain || host.endsWith(`.${srcDomain}`)) {
      return { name: src.name, domain: src.domain, isTrustedListing: false };
    }
  }

  return {
    name: host || "Web",
    domain: host || "web",
    isTrustedListing: false,
  };
}

function mergeAndDedupeSearchResults(
  batches: TinySearchResultItem[][]
): TinySearchResultItem[] {
  const seenUrls = new Set<string>();
  const domainCounts = new Map<string, number>();
  const merged: TinySearchResultItem[] = [];

  for (const batch of batches) {
    for (const item of batch) {
      const normUrl = normalizeUrlForDedupe(item.url);
      if (seenUrls.has(normUrl)) continue;

      const host = getHostname(item.url);
      const count = domainCounts.get(host) ?? 0;
      if (count >= MAX_RESULTS_PER_DOMAIN) continue;

      seenUrls.add(normUrl);
      domainCounts.set(host, count + 1);
      merged.push(item);
    }
  }

  return merged;
}

function normalizeTextKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function infoRichnessScore(item: OpportunityItem): number {
  let score = item.fit_score * 2;
  if (item.deadline_iso) score += 5;
  if (item.stipend_or_prize) score += 3;
  if (item.evidence) score += 2;
  if (item.mode !== "Unknown") score += 1;
  score += Math.min(item.keyword_matches.length, 4);
  return score;
}

export function validateAndRankOpportunities(
  rawItems: OpportunityItem[],
  todayIso: string
): {
  opportunities: OpportunityItem[];
  droppedExpired: number;
} {
  let droppedExpired = 0;
  const activeItems: OpportunityItem[] = [];

  for (const item of rawItems) {
    if (item.deadline_iso && item.deadline_iso < todayIso) {
      droppedExpired += 1;
      continue;
    }

    activeItems.push({
      ...item,
      deadline_label: item.deadline_iso
        ? undefined
        : "Deadline not listed - check link",
    });
  }

  // Dedupe by normalized title + organization, keeping the richer item
  const dedupedMap = new Map<string, OpportunityItem>();
  for (const item of activeItems) {
    const key = `${normalizeTextKey(item.title)}::${normalizeTextKey(item.organization)}`;
    const existing = dedupedMap.get(key);
    if (!existing || infoRichnessScore(item) > infoRichnessScore(existing)) {
      dedupedMap.set(key, item);
    }
  }

  const ranked = Array.from(dedupedMap.values()).sort((a, b) => {
    if (b.fit_score !== a.fit_score) {
      return b.fit_score - a.fit_score;
    }
    if (a.deadline_iso && b.deadline_iso) {
      return a.deadline_iso.localeCompare(b.deadline_iso);
    }
    if (a.deadline_iso) return -1;
    if (b.deadline_iso) return 1;
    return 0;
  });

  return {
    opportunities: ranked.slice(0, MAX_RETURNED_OPPORTUNITIES),
    droppedExpired,
  };
}

export async function runRadarPipeline(
  input: RadarRequestInput,
  emit: (event: RadarSSEEvent) => void
): Promise<void> {
  const todayIso = getTodayIsoIST();
  const afterDate = getDateDaysAgoIso(60);

  console.log(`\n[Radar] ===== New Search (${todayIso}) =====`);
  console.log(`[Radar] lookingFor: "${input.lookingFor}"`);
  console.log(
    `[Radar] categories: ${
      input.categories && input.categories.length > 0
        ? input.categories.join(", ")
        : "All (AI decides)"
    }`
  );

  // STEP 1 - UNDERSTAND (Gemini)
  emit({
    type: "stage",
    stage: "understand",
    message: "Understanding your profile and preferences...",
  });

  const intent = await understandUserIntent({
    lookingFor: input.lookingFor,
    profile: input.profile,
    selectedCategories: input.categories,
    todayIso,
  });

  console.log("[Step 1 - Understand] Categories:", intent.categories);
  console.log("[Step 1 - Understand] Keywords:", intent.keywords);
  console.log("[Step 1 - Understand] Search queries:", intent.search_queries);

  emit({ type: "understood", intent });

  const activeCategorySet = new Set<OpportunityCategory>(intent.categories);
  const activeSources = TRUSTED_SOURCES.filter((s) =>
    activeCategorySet.has(s.category)
  );
  const activeDomains = Array.from(new Set(activeSources.map((s) => s.domain)));

  // STEP 2 - GATHER (A and B in parallel)
  emit({
    type: "stage",
    stage: "search",
    message: `Searching ${activeSources.length} trusted sites and the live web...`,
  });

  const searchPurpose = `Find currently open ${intent.categories.join(", ")} for an Indian college student looking for ${input.lookingFor}`;

  const gatherPartA = async (): Promise<TinySearchResultItem[]> => {
    const trustedSearches = intent.search_queries.map((query) =>
      tinySearch({
        query,
        location: "IN",
        language: "en",
        afterDate,
        includeDomains: activeDomains,
        purpose: searchPurpose,
      }).catch((err) => {
        if (
          err instanceof FriendlyApiError &&
          (err.status === 401 ||
            err.status === 403 ||
            err.status === 402 ||
            err.status === 429)
        ) {
          throw err;
        }
        console.warn(`[Step 2A] Search failed for "${query}":`, err);
        return [] as TinySearchResultItem[];
      })
    );

    const openWebBestQuery = intent.search_queries[0] ?? input.lookingFor;
    const openWebSearch = tinySearch({
      query: openWebBestQuery,
      location: "IN",
      language: "en",
      afterDate,
      excludeDomains: OPEN_WEB_EXCLUDED_DOMAINS,
      purpose: searchPurpose,
    }).catch((err) => {
      if (
        err instanceof FriendlyApiError &&
        (err.status === 401 ||
          err.status === 403 ||
          err.status === 402 ||
          err.status === 429)
      ) {
        throw err;
      }
      console.warn(`[Step 2A] Open-web search failed:`, err);
      return [] as TinySearchResultItem[];
    });

    const allBatches = await Promise.all([...trustedSearches, openWebSearch]);
    const merged = mergeAndDedupeSearchResults(allBatches);
    console.log(
      `[Step 2A - Gather] Raw search hits: ${allBatches.reduce((n, b) => n + b.length, 0)}, merged/deduped: ${merged.length}`
    );
    return merged;
  };

  const gatherPartB = async (): Promise<{
    listingUrls: string[];
    internshalaKeywordUrls: string[];
  }> => {
    const listingUrls = activeSources.map((s) => s.url);
    const internshalaKeywordUrls: string[] = [];

    const hasInternships = activeSources.some(
      (s) => s.domain === "internshala.com"
    );
    if (hasInternships) {
      for (const kw of intent.keywords.slice(0, 2)) {
        const slug = slugifyKeyword(kw);
        if (slug) {
          internshalaKeywordUrls.push(
            `https://internshala.com/internships/${slug}-internship/`
          );
        }
      }
    }

    console.log(
      `[Step 2B - Gather] Listing URLs: ${listingUrls.length}, Internshala keyword URLs: ${internshalaKeywordUrls.length}`
    );
    return { listingUrls, internshalaKeywordUrls };
  };

  const [searchResults, partB] = await Promise.all([
    gatherPartA(),
    gatherPartB(),
  ]);

  // STEP 3 - TRIAGE SEARCH RESULTS (Gemini)
  const triaged = await triageSearchResults({
    results: searchResults,
    keywords: intent.keywords,
    todayIso,
  });

  console.log(`[Step 3 - Triage] Picked ${triaged.length} URLs:`);
  for (const t of triaged) {
    console.log(`  - ${t.url} (${t.reason})`);
  }

  emit({
    type: "search_stats",
    queriesCount: intent.search_queries.length + 1,
    rawResultsCount: searchResults.length,
    triagedCount: triaged.length,
  });

  // STEP 4 - FETCH (listing pages + Internshala keyword URLs + triaged URLs, max 10 per call)
  emit({
    type: "stage",
    stage: "fetch",
    message: "Reading live opportunity pages...",
  });

  const internshalaKwSet = new Set(partB.internshalaKeywordUrls);
  const allUrlsToFetch = Array.from(
    new Set([
      ...partB.listingUrls,
      ...partB.internshalaKeywordUrls,
      ...triaged.map((t) => t.url),
    ])
  );

  for (const url of allUrlsToFetch) {
    const resolved = resolveSourceForUrl(url, activeSources);
    emit({
      type: "page_status",
      url,
      label: resolved.name,
      status: "fetching",
    });
  }

  const fetchedMap: Map<string, FetchPageOutcome> = await tinyFetchPages(
    allUrlsToFetch,
    {
      purpose: "Extract currently open student opportunities and deadlines",
      onPageComplete: (outcome) => {
        const resolved = resolveSourceForUrl(outcome.url, activeSources);
        emit({
          type: "page_status",
          url: outcome.url,
          label: resolved.name,
          status: outcome.status,
          chars: outcome.text.trim().length,
          cached: outcome.cached,
        });
      },
    }
  );

  // STEP 5 - EXTRACT AND MATCH (Gemini, max 4 parallel)
  emit({
    type: "stage",
    stage: "extract",
    message: "Matching opportunities against your profile...",
  });

  const pagesToExtract = Array.from(fetchedMap.values()).filter((page) => {
    const len = page.text.trim().length;
    if (page.status === "failed") return false;
    // Prompt: for Internshala keyword URLs, ignore if failed or returns thin text
    if (internshalaKwSet.has(page.url) && page.status === "thin") {
      console.log(
        `[Step 5] Ignoring thin Internshala keyword URL (${len} chars): ${page.url}`
      );
      return false;
    }
    return len >= MIN_EXTRACTABLE_CHARS;
  });

  const extractedPerPage = await Promise.all(
    pagesToExtract.map(async (page) => {
      const resolved = resolveSourceForUrl(page.url, activeSources);
      const items = await extractOpportunitiesFromPage({
        text: page.text,
        url: page.finalUrl || page.url,
        sourceName: resolved.name,
        sourceDomain: resolved.domain,
        todayIso,
        keywords: intent.keywords,
        profile: input.profile,
        lookingFor: input.lookingFor,
      });
      console.log(
        `[Step 5 - Extract] ${resolved.name} (${page.url}) -> ${items.length} raw items`
      );
      return items;
    })
  );

  const allExtracted = extractedPerPage.flat();

  // STEP 6 - VALIDATE AND RANK (in code)
  const { opportunities, droppedExpired } = validateAndRankOpportunities(
    allExtracted,
    todayIso
  );

  console.log(
    `[Step 6 - Validate] Extracted: ${allExtracted.length}, Dropped expired: ${droppedExpired}, Final returned: ${opportunities.length}`
  );

  // Build status report for all 20 trusted sources
  const opportunityCountBySource = new Map<string, number>();
  for (const opp of opportunities) {
    opportunityCountBySource.set(
      opp.source_name,
      (opportunityCountBySource.get(opp.source_name) ?? 0) + 1
    );
  }

  const sourcesReport: SourceStatusReport[] = TRUSTED_SOURCES.map((src) => {
    const isActive = activeCategorySet.has(src.category);
    if (!isActive) {
      return {
        ...src,
        status: "unused" as SourceStatusState,
        opportunitiesFound: 0,
      };
    }

    const fetchOutcome = fetchedMap.get(src.url);
    const status: SourceStatusState = fetchOutcome?.status ?? "failed";
    return {
      ...src,
      status,
      chars: fetchOutcome ? fetchOutcome.text.trim().length : 0,
      opportunitiesFound: opportunityCountBySource.get(src.name) ?? 0,
    };
  });

  emit({
    type: "stage",
    stage: "done",
    message: `Done! Found ${opportunities.length} active opportunities.`,
  });

  emit({
    type: "result",
    opportunities,
    sources: sourcesReport,
    meta: {
      todayIso,
      totalExtracted: allExtracted.length,
      droppedExpired,
      returnedCount: opportunities.length,
    },
  });
}
