"use client";

import {
  Check,
  FileText,
  Loader2,
  Search,
  Sparkles,
  Target,
} from "lucide-react";
import type { PipelineStage, UnderstoodIntent } from "@/lib/types";

export interface PagePill {
  url: string;
  label: string;
  status: "fetching" | "ok" | "thin" | "failed";
  chars?: number;
  cached?: boolean;
}

interface ProgressTrackerProps {
  currentStage: PipelineStage | null;
  statusMessage: string;
  isRunning: boolean;
  intent: UnderstoodIntent | null;
  pages: PagePill[];
  searchStats: {
    queriesCount: number;
    rawResultsCount: number;
    triagedCount: number;
  } | null;
}

const STEPS: Array<{
  id: PipelineStage;
  label: string;
  icon: typeof Sparkles;
}> = [
  { id: "understand", label: "Understanding you", icon: Sparkles },
  { id: "search", label: "Searching trusted sites", icon: Search },
  { id: "fetch", label: "Reading pages", icon: FileText },
  { id: "extract", label: "Matching", icon: Target },
  { id: "done", label: "Done", icon: Check },
];

const STAGE_ORDER: Record<PipelineStage, number> = {
  understand: 0,
  search: 1,
  fetch: 2,
  extract: 3,
  done: 4,
};

export function ProgressTracker({
  currentStage,
  statusMessage,
  isRunning,
  intent,
  pages,
  searchStats,
}: ProgressTrackerProps) {
  if (!currentStage) return null;

  const activeIdx = STAGE_ORDER[currentStage];

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
      {/* Stepper */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {STEPS.map((step, idx) => {
          const isCompleted =
            activeIdx > idx || (currentStage === "done" && idx === 4);
          const isActive = activeIdx === idx && currentStage !== "done";
          const Icon = step.icon;

          return (
            <div key={step.id} className="flex items-center gap-2.5">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-full border text-xs font-semibold transition-all ${
                  isCompleted
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : isActive
                      ? "border-indigo-600 bg-indigo-50 text-indigo-600 dark:border-indigo-400 dark:bg-indigo-950/60 dark:text-indigo-300"
                      : "border-slate-200 bg-slate-50 text-slate-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500"
                }`}
              >
                {isCompleted ? (
                  <Check className="h-4 w-4" />
                ) : isActive && isRunning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Icon className="h-4 w-4" />
                )}
              </div>
              <span
                className={`text-sm font-medium ${
                  isCompleted
                    ? "text-slate-900 dark:text-slate-100"
                    : isActive
                      ? "text-indigo-600 dark:text-indigo-400"
                      : "text-slate-400 dark:text-slate-500"
                }`}
              >
                {step.label}
              </span>
              {idx < STEPS.length - 1 && (
                <div className="hidden h-px w-6 bg-slate-200 sm:block lg:w-10 dark:bg-slate-700" />
              )}
            </div>
          );
        })}
      </div>

      {statusMessage && (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {statusMessage}
          {searchStats
            ? ` · ${searchStats.queriesCount} searches, ${searchStats.rawResultsCount} results, ${searchStats.triagedCount} top pages picked`
            : ""}
        </p>
      )}

      {/* Extracted Keywords */}
      {intent && intent.keywords.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>AI understood:</span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {intent.level}
            </span>
            <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              Location: {intent.location_preference}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {intent.keywords.map((kw) => (
              <span
                key={kw}
                className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 ring-1 ring-indigo-200/70 ring-inset dark:bg-indigo-950/60 dark:text-indigo-300 dark:ring-indigo-800/70"
              >
                {kw}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Page Reading Pills */}
      {pages.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
          <p className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            Pages ({pages.filter((p) => p.status !== "fetching").length}/
            {pages.length} read)
          </p>
          <div className="flex flex-wrap gap-1.5">
            {pages.map((page) => {
              const dotClass =
                page.status === "ok"
                  ? "bg-emerald-500"
                  : page.status === "thin"
                    ? "bg-amber-500"
                    : page.status === "failed"
                      ? "bg-rose-500"
                      : "bg-indigo-500 animate-pulse";

              return (
                <span
                  key={page.url}
                  title={`${page.url}${page.chars !== undefined ? ` (${page.chars} chars)` : ""}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300"
                >
                  <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                  <span className="max-w-[160px] truncate">{page.label}</span>
                  {page.cached && (
                    <span className="text-[10px] text-slate-400">cached</span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
