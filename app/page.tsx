"use client";

import {
  AlertCircle,
  Clock,
  Compass,
  Loader2,
  Radar,
  Search,
  Sparkles,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { OpportunityCard, daysUntilIso } from "@/components/OpportunityCard";
import { ProgressTracker, type PagePill } from "@/components/ProgressTracker";
import { SourcesPanel } from "@/components/SourcesPanel";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  OPPORTUNITY_CATEGORIES,
  type OpportunityCategory,
} from "@/config/sources";
import type {
  OpportunityItem,
  OpportunityType,
  PipelineStage,
  RadarSSEEvent,
  SourceStatusReport,
  UnderstoodIntent,
} from "@/lib/types";

const EXAMPLE_PRESETS: Array<{
  label: string;
  lookingFor: string;
  profile: string;
  categories: OpportunityCategory[];
}> = [
  {
    label: "Paid AI/ML internship, 3rd year B.Tech",
    lookingFor: "Paid AI/ML or data science internship, remote or Bengaluru",
    profile:
      "B.Tech CSE, 3rd year, Pune.\nSkills: Python, PyTorch, scikit-learn, SQL, FastAPI.\nBuilt 2 NLP projects and looking for hands-on industry experience.",
    categories: ["Internships"],
  },
  {
    label: "Hackathons for beginners in web dev",
    lookingFor: "Beginner-friendly web development or AI hackathons online or in India",
    profile:
      "B.Tech IT, 2nd year, Delhi NCR.\nSkills: React, Next.js, TypeScript, Tailwind CSS, Node.js.\nFirst-time hackathon participant looking to build and ship projects.",
    categories: ["Hackathons"],
  },
  {
    label: "Scholarships for engineering students",
    lookingFor: "Merit or need-based scholarships and fellowships for engineering undergraduates",
    profile:
      "B.E. Electronics & Communication, 2nd year, Chennai, 8.7 CGPA.\nInterested in embedded systems, robotics, and research funding.",
    categories: ["Scholarships", "Fellowships"],
  },
];

const ALL_RESULT_TYPES: OpportunityType[] = [
  "Internship",
  "Hackathon",
  "Competition",
  "Scholarship",
  "Fellowship",
  "Open Source",
];

export default function HomePage() {
  const [lookingFor, setLookingFor] = useState("");
  const [profile, setProfile] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<
    OpportunityCategory[]
  >([]);

  const [isRunning, setIsRunning] = useState(false);
  const [currentStage, setCurrentStage] = useState<PipelineStage | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [intent, setIntent] = useState<UnderstoodIntent | null>(null);
  const [pages, setPages] = useState<PagePill[]>([]);
  const [searchStats, setSearchStats] = useState<{
    queriesCount: number;
    rawResultsCount: number;
    triagedCount: number;
  } | null>(null);

  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [sources, setSources] = useState<SourceStatusReport[]>([]);
  const [todayIso, setTodayIso] = useState<string>(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [hasCompletedSearch, setHasCompletedSearch] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Result filters
  const [typeFilter, setTypeFilter] = useState<OpportunityType | "All">("All");
  const [closingSoonOnly, setClosingSoonOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"best" | "deadline">("best");

  const abortRef = useRef<AbortController | null>(null);

  const toggleCategory = (cat: OpportunityCategory) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const applyPreset = (preset: (typeof EXAMPLE_PRESETS)[number]) => {
    setLookingFor(preset.lookingFor);
    setProfile(preset.profile);
    setSelectedCategories(preset.categories);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedGoal = lookingFor.trim();
    if (!trimmedGoal) {
      setErrorMsg("Please tell us what opportunities you are looking for.");
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setErrorMsg(null);
    setCurrentStage("understand");
    setStatusMessage("Connecting to Opportunity Radar...");
    setIntent(null);
    setPages([]);
    setSearchStats(null);
    setOpportunities([]);
    setSources([]);
    setHasCompletedSearch(false);
    setTypeFilter("All");
    setClosingSoonOnly(false);

    try {
      const response = await fetch("/api/radar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lookingFor: trimmedGoal,
          profile: profile.trim(),
          categories: selectedCategories,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errJson = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(
          errJson?.error ?? "Couldn't start search right now. Please try again."
        );
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("Live stream could not be opened.");
      }

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const rawEvent of events) {
          const line = rawEvent
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          let parsed: RadarSSEEvent;
          try {
            parsed = JSON.parse(line.slice(6)) as RadarSSEEvent;
          } catch {
            continue;
          }

          if (parsed.type === "stage") {
            setCurrentStage(parsed.stage);
            setStatusMessage(parsed.message);
          } else if (parsed.type === "understood") {
            setIntent(parsed.intent);
          } else if (parsed.type === "search_stats") {
            setSearchStats({
              queriesCount: parsed.queriesCount,
              rawResultsCount: parsed.rawResultsCount,
              triagedCount: parsed.triagedCount,
            });
          } else if (parsed.type === "page_status") {
            setPages((prev) => {
              const existingIdx = prev.findIndex((p) => p.url === parsed.url);
              const nextItem: PagePill = {
                url: parsed.url,
                label: parsed.label,
                status: parsed.status,
                chars: parsed.chars,
                cached: parsed.cached,
              };
              if (existingIdx >= 0) {
                const copy = [...prev];
                copy[existingIdx] = nextItem;
                return copy;
              }
              return [...prev, nextItem];
            });
          } else if (parsed.type === "result") {
            setOpportunities(parsed.opportunities);
            setSources(parsed.sources);
            setTodayIso(parsed.meta.todayIso);
            setHasCompletedSearch(true);
          } else if (parsed.type === "error") {
            setErrorMsg(parsed.message);
            setCurrentStage(null);
          }
        }
      }
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Couldn't reach Opportunity Radar. Please try again.";
      setErrorMsg(msg);
    } finally {
      setIsRunning(false);
    }
  };

  const filteredOpportunities = useMemo(() => {
    let list = opportunities;

    if (typeFilter !== "All") {
      list = list.filter((item) => item.type === typeFilter);
    }

    if (closingSoonOnly) {
      list = list.filter((item) => {
        if (!item.deadline_iso) return false;
        const d = daysUntilIso(item.deadline_iso, todayIso);
        return d !== null && d >= 0 && d <= 7;
      });
    }

    return [...list].sort((a, b) => {
      if (sortBy === "deadline") {
        if (a.deadline_iso && b.deadline_iso) {
          const cmp = a.deadline_iso.localeCompare(b.deadline_iso);
          if (cmp !== 0) return cmp;
        } else if (a.deadline_iso) {
          return -1;
        } else if (b.deadline_iso) {
          return 1;
        }
        return b.fit_score - a.fit_score;
      }

      if (b.fit_score !== a.fit_score) return b.fit_score - a.fit_score;
      if (a.deadline_iso && b.deadline_iso) {
        return a.deadline_iso.localeCompare(b.deadline_iso);
      }
      if (a.deadline_iso) return -1;
      if (b.deadline_iso) return 1;
      return 0;
    });
  }, [opportunities, typeFilter, closingSoonOnly, sortBy, todayIso]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-indigo-50/50 via-slate-50 to-slate-50 dark:from-slate-950 dark:via-slate-950 dark:to-slate-900">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 pt-6 sm:px-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200/70 bg-white/80 px-3 py-1 text-xs font-medium text-indigo-700 shadow-xs backdrop-blur-xs dark:border-indigo-900 dark:bg-slate-900/80 dark:text-indigo-300">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          Live Web Radar · India
        </div>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 pb-20 pt-8 sm:px-6">
        {/* Hero */}
        <section className="text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/20">
            <Radar className="h-6 w-6" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-white">
            Opportunity Radar
          </h1>
          <p className="mx-auto mt-2.5 max-w-xl text-sm text-slate-600 sm:text-base dark:text-slate-400">
            Live opportunities from 20 trusted sources, matched to you
          </p>
        </section>

        {/* Search Form */}
        <section className="mx-auto max-w-3xl rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm sm:p-7 dark:border-slate-800 dark:bg-slate-900/90">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="lookingFor"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                What are you looking for?
              </label>
              <input
                id="lookingFor"
                type="text"
                value={lookingFor}
                onChange={(e) => setLookingFor(e.target.value)}
                placeholder="e.g. paid ML internship, remote, or AI hackathons"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:bg-slate-800"
              />
            </div>

            <div>
              <label
                htmlFor="profile"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
              >
                About you{" "}
                <span className="font-normal text-slate-400">
                  (course, year, college/city, skills, interests)
                </span>
              </label>
              <textarea
                id="profile"
                rows={3}
                value={profile}
                onChange={(e) => setProfile(e.target.value)}
                placeholder="e.g. B.Tech CSE 3rd year in Bengaluru. Skills: Python, PyTorch, React. Interested in applied AI internships and hackathons."
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50/50 px-4 py-2.5 text-sm text-slate-900 placeholder-slate-400 transition focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-100 dark:placeholder-slate-500 dark:focus:bg-slate-800"
              />
            </div>

            {/* Category chips */}
            <div>
              <span className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Categories
              </span>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCategories([])}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    selectedCategories.length === 0
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  All (Let AI decide)
                </button>
                {OPPORTUNITY_CATEGORIES.map((category) => {
                  const active = selectedCategories.includes(category);
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => toggleCategory(category)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        active
                          ? "bg-indigo-600 text-white shadow-xs"
                          : "border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {category}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3 Example Buttons */}
            <div>
              <span className="block text-xs font-medium text-slate-400 dark:text-slate-500">
                Try an example:
              </span>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {EXAMPLE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:border-indigo-600 dark:hover:text-indigo-300"
                  >
                    <Sparkles className="h-3 w-3 text-indigo-500" />
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={isRunning}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70 dark:bg-indigo-500 dark:hover:bg-indigo-600 dark:focus:ring-offset-slate-900"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Scanning live opportunities...</span>
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  <span>Find opportunities</span>
                </>
              )}
            </button>
          </form>
        </section>

        {/* Friendly Error Banner */}
        {errorMsg && (
          <div className="mx-auto flex max-w-3xl items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <p>{errorMsg}</p>
          </div>
        )}

        {/* Live Progress Tracker */}
        <ProgressTracker
          currentStage={currentStage}
          statusMessage={statusMessage}
          isRunning={isRunning}
          intent={intent}
          pages={pages}
          searchStats={searchStats}
        />

        {/* Results Section */}
        {hasCompletedSearch && !errorMsg && (
          <section className="space-y-5">
            {/* Filters Bar */}
            <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900/90">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTypeFilter("All")}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    typeFilter === "All"
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  All ({opportunities.length})
                </button>
                {ALL_RESULT_TYPES.map((t) => {
                  const count = opportunities.filter((o) => o.type === t).length;
                  if (count === 0) return null;
                  return (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTypeFilter(t)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        typeFilter === t
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                      }`}
                    >
                      {t} ({count})
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setClosingSoonOnly((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    closingSoonOnly
                      ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                      : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  Closing soon
                </button>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                  <span>Sort:</span>
                  <select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as "best" | "deadline")
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <option value="best">Best match</option>
                    <option value="deadline">Deadline</option>
                  </select>
                </label>
              </div>
            </div>

            {/* Cards Grid or Friendly Empty State */}
            {filteredOpportunities.length > 0 ? (
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                {filteredOpportunities.map((item) => (
                  <OpportunityCard
                    key={item.id}
                    item={item}
                    todayIso={todayIso}
                  />
                ))}
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white/80 p-10 text-center dark:border-slate-700 dark:bg-slate-900/60">
                <Compass className="mx-auto h-8 w-8 text-slate-400" />
                <h3 className="mt-3 text-base font-semibold text-slate-800 dark:text-slate-200">
                  No currently open opportunities matched these filters
                </h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                  We automatically hide expired deadlines. Try broadening your
                  keywords, switching categories to All, or toggling off &quot;Closing
                  soon&quot;.
                </p>
              </div>
            )}
          </section>
        )}

        {/* Collapsible Sources Panel */}
        <SourcesPanel sources={sources} />
      </main>
    </div>
  );
}
