import { GoogleGenAI } from "@google/genai";
import {
  OPPORTUNITY_CATEGORIES,
  type OpportunityCategory,
} from "@/config/sources";
import { createLimiter } from "@/lib/concurrency";
import { FriendlyApiError } from "@/lib/errors";
import type {
  OpportunityItem,
  OpportunityMode,
  OpportunityType,
  TinySearchResultItem,
  TriagedUrl,
  UnderstoodIntent,
} from "@/lib/types";

const DEFAULT_GEMINI_MODEL = "gemini-3-flash-preview";
const MAX_PAGE_CHARS_FOR_EXTRACTION = 20_000;

// Max 4 parallel Gemini extraction calls in Step 5
const geminiLimiter = createLimiter(4);

function getGeminiClient(): { ai: GoogleGenAI; model: string } {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new FriendlyApiError({
      message: "GEMINI_API_KEY is not configured",
      userMessage: "Your API key looks wrong",
      provider: "gemini",
      status: 401,
    });
  }
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return {
    ai: new GoogleGenAI({ apiKey }),
    model,
  };
}

function parseJsonSafely<T>(raw: string | undefined): T {
  const text = (raw ?? "").trim();
  if (!text) {
    throw new Error("Gemini returned an empty response");
  }

  const cleaned = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  return JSON.parse(cleaned) as T;
}

function wrapGeminiError(err: unknown): never {
  if (err instanceof FriendlyApiError) throw err;

  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (
    lower.includes("api key") ||
    lower.includes("api_key_invalid") ||
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("permission_denied")
  ) {
    throw new FriendlyApiError({
      message: `Gemini auth error: ${msg}`,
      userMessage: "Your API key looks wrong",
      provider: "gemini",
      status: 401,
    });
  }
  if (
    lower.includes("429") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit")
  ) {
    throw new FriendlyApiError({
      message: `Gemini rate limit: ${msg}`,
      userMessage: "Too many requests, wait a minute",
      provider: "gemini",
      status: 429,
    });
  }
  if (lower.includes("quota") || lower.includes("402")) {
    throw new FriendlyApiError({
      message: `Gemini quota error: ${msg}`,
      userMessage: "Daily free limit reached",
      provider: "gemini",
      status: 402,
    });
  }

  throw new FriendlyApiError({
    message: `Gemini error: ${msg}`,
    userMessage: "Gemini had trouble analyzing the results. Please try again.",
    provider: "gemini",
  });
}

async function generateJson<T>(prompt: string): Promise<T> {
  const { ai, model } = getGeminiClient();

  try {
    const response = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.2,
      },
    });

    return parseJsonSafely<T>(response.text);
  } catch (err) {
    wrapGeminiError(err);
  }
}

export async function understandUserIntent(params: {
  lookingFor: string;
  profile: string;
  selectedCategories?: OpportunityCategory[];
  todayIso: string;
}): Promise<UnderstoodIntent> {
  const { lookingFor, profile, selectedCategories, todayIso } = params;
  const hasExplicitCategories =
    selectedCategories && selectedCategories.length > 0;

  const prompt = `You are helping an Indian college student find currently open opportunities.
Today's date: ${todayIso}

Student's goal ("lookingFor"):
${lookingFor}

Student's profile:
${profile || "Indian college student (details not specified)"}

${
  hasExplicitCategories
    ? `User explicitly selected these categories: ${selectedCategories.join(", ")}. Stick to these categories.`
    : `Choose the most relevant categories from ONLY this exact list: ${OPPORTUNITY_CATEGORIES.join(", ")}.`
}

Return a JSON object with this exact schema:
{
  "categories": ["...from the 6 valid categories..."],
  "keywords": ["5-8 specific keywords, e.g. machine learning, NLP, Python, stipend"],
  "skills": ["extracted technical or domain skills"],
  "level": "1st year | 2nd year | 3rd year | final year | graduate",
  "location_preference": "remote | <city> | any",
  "search_queries": [
    "5 short, specific search queries combining keywords with opportunity words like 'internship apply', 'hackathon registration open', 'scholarship 2026-27 last date', 'fellowship 2027 apply'"
  ]
}`;

  const raw = await generateJson<Partial<UnderstoodIntent>>(prompt);

  const validCategorySet = new Set<string>(OPPORTUNITY_CATEGORIES);
  const parsedCategories = Array.isArray(raw.categories)
    ? raw.categories.filter((c): c is OpportunityCategory =>
        validCategorySet.has(c)
      )
    : [];

  const finalCategories: OpportunityCategory[] = hasExplicitCategories
    ? selectedCategories
    : parsedCategories.length > 0
      ? parsedCategories
      : [...OPPORTUNITY_CATEGORIES];

  const keywords = Array.isArray(raw.keywords)
    ? raw.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 8)
    : [];

  const skills = Array.isArray(raw.skills)
    ? raw.skills.map((s) => String(s).trim()).filter(Boolean).slice(0, 10)
    : [];

  const searchQueries = Array.isArray(raw.search_queries)
    ? raw.search_queries
        .map((q) => String(q).trim())
        .filter(Boolean)
        .slice(0, 5)
    : [];

  if (searchQueries.length === 0) {
    searchQueries.push(`${lookingFor} India apply ${todayIso.slice(0, 4)}`);
  }

  return {
    categories: finalCategories,
    keywords,
    skills,
    level: typeof raw.level === "string" && raw.level.trim() ? raw.level.trim() : "3rd year",
    location_preference:
      typeof raw.location_preference === "string" && raw.location_preference.trim()
        ? raw.location_preference.trim()
        : "any",
    search_queries: searchQueries,
  };
}

export async function triageSearchResults(params: {
  results: TinySearchResultItem[];
  keywords: string[];
  todayIso: string;
}): Promise<TriagedUrl[]> {
  if (params.results.length === 0) return [];

  const compactResults = params.results.map((r, index) => ({
    index,
    title: r.title,
    snippet: r.snippet,
    url: r.url,
    date: r.date ?? null,
  }));

  const prompt = `Today's date: ${params.todayIso}
Student keywords: ${params.keywords.join(", ")}

Search results:
${JSON.stringify(compactResults, null, 2)}

Pick up to 8 of the most promising URLs that look like a SPECIFIC opportunity page or a live listing page for Indian college students.
REJECT:
- Listicles ("top 10", "best", "how to", "tips", "guide")
- News recaps, blogs, press releases, or winners/results announcements
- Anything clearly past its deadline or from an expired cycle relative to ${params.todayIso}

Return ONLY a JSON array of up to 8 objects:
[
  { "url": "exact url from the input list", "reason": "short reason why this looks live and specific" }
]`;

  try {
    const raw = await generateJson<unknown>(prompt);
    if (!Array.isArray(raw)) return [];

    const allowedUrls = new Set(params.results.map((r) => r.url));
    const triaged: TriagedUrl[] = [];
    const seen = new Set<string>();

    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const obj = item as { url?: unknown; reason?: unknown };
      const url = typeof obj.url === "string" ? obj.url.trim() : "";
      if (!url || !allowedUrls.has(url) || seen.has(url)) continue;
      seen.add(url);
      triaged.push({
        url,
        reason:
          typeof obj.reason === "string" && obj.reason.trim()
            ? obj.reason.trim()
            : "Relevant live opportunity",
      });
      if (triaged.length >= 8) break;
    }

    return triaged;
  } catch (err) {
    if (err instanceof FriendlyApiError && err.status && err.status >= 400) {
      throw err;
    }
    console.warn("[Gemini Triage] Non-fatal triage parse failure:", err);
    return [];
  }
}

const VALID_TYPES = new Set<OpportunityType>([
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
]);

const VALID_MODES = new Set<OpportunityMode>([
  "Online",
  "In-person",
  "Hybrid",
  "Remote",
  "Unknown",
]);

interface RawExtractedItem {
  title?: unknown;
  organization?: unknown;
  type?: unknown;
  mode?: unknown;
  location?: unknown;
  deadline_text?: unknown;
  deadline_iso?: unknown;
  eligibility?: unknown;
  stipend_or_prize?: unknown;
  link?: unknown;
  evidence?: unknown;
  keyword_matches?: unknown;
  fit_score?: unknown;
  why_it_fits?: unknown;
}

function normalizeIsoDate(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const parsed = Date.parse(`${trimmed}T00:00:00Z`);
  return Number.isNaN(parsed) ? null : trimmed;
}

function normalizeSafeUrl(candidate: unknown, fallbackUrl: string): string {
  if (typeof candidate !== "string") return fallbackUrl;
  const trimmed = candidate.trim();
  if (!trimmed) return fallbackUrl;
  try {
    const parsed = new URL(trimmed, fallbackUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    // fallback below
  }
  return fallbackUrl;
}

export async function extractOpportunitiesFromPage(params: {
  text: string;
  url: string;
  sourceName: string;
  sourceDomain: string;
  todayIso: string;
  keywords: string[];
  profile: string;
  lookingFor: string;
}): Promise<OpportunityItem[]> {
  const truncatedText = params.text.slice(0, MAX_PAGE_CHARS_FOR_EXTRACTION);

  const prompt = `Today's date: ${params.todayIso}
Source name: ${params.sourceName}
Page URL: ${params.url}

Student is looking for: ${params.lookingFor}
Student profile: ${params.profile || "Indian college student"}
Keywords: ${params.keywords.join(", ")}

Page content (first ${MAX_PAGE_CHARS_FOR_EXTRACTION} characters):
"""
${truncatedText}
"""

Extract ONLY real, specific opportunities that are currently open or upcoming as of today (${params.todayIso}). Ignore ads, navigation, and expired items. If the page only shows past dates or the program is between cycles, return an empty array. NEVER invent or guess deadlines. Return a JSON array, max 10 items:
[
  {
    "title": "string",
    "organization": "string",
    "type": "Internship|Hackathon|Competition|Scholarship|Fellowship|Open Source",
    "mode": "Online|In-person|Hybrid|Remote|Unknown",
    "location": "string",
    "deadline_text": "string",
    "deadline_iso": "YYYY-MM-DD or null",
    "eligibility": "one line",
    "stipend_or_prize": "string or null",
    "link": "the specific opportunity URL if present in the page, otherwise the page URL",
    "evidence": "short quote from the page showing the deadline or open status",
    "keyword_matches": ["which user keywords it matches"],
    "fit_score": 1,
    "why_it_fits": "one sentence written directly to the student"
  }
]`;

  return geminiLimiter(async () => {
    try {
      const raw = await generateJson<unknown>(prompt);
      if (!Array.isArray(raw)) return [];

      const items: OpportunityItem[] = [];
      for (let i = 0; i < raw.length && items.length < 10; i++) {
        const entry = raw[i];
        if (!entry || typeof entry !== "object") continue;
        const r = entry as RawExtractedItem;

        const title = typeof r.title === "string" ? r.title.trim() : "";
        if (!title) continue;

        const organization =
          typeof r.organization === "string" && r.organization.trim()
            ? r.organization.trim()
            : params.sourceName;

        const type: OpportunityType = VALID_TYPES.has(r.type as OpportunityType)
          ? (r.type as OpportunityType)
          : "Internship";

        const mode: OpportunityMode = VALID_MODES.has(r.mode as OpportunityMode)
          ? (r.mode as OpportunityMode)
          : "Unknown";

        const rawScore = Number(r.fit_score);
        const fit_score = Number.isFinite(rawScore)
          ? Math.max(1, Math.min(10, Math.round(rawScore)))
          : 5;

        const deadline_iso = normalizeIsoDate(r.deadline_iso);
        const deadline_text =
          typeof r.deadline_text === "string" && r.deadline_text.trim()
            ? r.deadline_text.trim()
            : deadline_iso ?? "Not specified";

        items.push({
          id: `${params.sourceDomain}-${i}-${Buffer.from(title).toString("base64url").slice(0, 12)}`,
          title,
          organization,
          type,
          mode,
          location:
            typeof r.location === "string" && r.location.trim()
              ? r.location.trim()
              : "India / Online",
          deadline_text,
          deadline_iso,
          eligibility:
            typeof r.eligibility === "string" && r.eligibility.trim()
              ? r.eligibility.trim()
              : "Check link for eligibility",
          stipend_or_prize:
            typeof r.stipend_or_prize === "string" && r.stipend_or_prize.trim()
              ? r.stipend_or_prize.trim()
              : null,
          link: normalizeSafeUrl(r.link, params.url),
          evidence:
            typeof r.evidence === "string" && r.evidence.trim()
              ? r.evidence.trim()
              : "",
          keyword_matches: Array.isArray(r.keyword_matches)
            ? r.keyword_matches.map((k) => String(k).trim()).filter(Boolean)
            : [],
          fit_score,
          why_it_fits:
            typeof r.why_it_fits === "string" && r.why_it_fits.trim()
              ? r.why_it_fits.trim()
              : "Matches your profile and search preferences.",
          source_name: params.sourceName,
          source_domain: params.sourceDomain,
        });
      }

      return items;
    } catch (err) {
      if (
        err instanceof FriendlyApiError &&
        (err.status === 401 ||
          err.status === 403 ||
          err.status === 402 ||
          err.status === 429)
      ) {
        throw err;
      }
      console.warn(
        `[Gemini Extract] Skipping page due to extraction error (${params.url}):`,
        err
      );
      return [];
    }
  });
}
