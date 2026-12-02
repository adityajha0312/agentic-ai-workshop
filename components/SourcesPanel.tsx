"use client";

import { ChevronDown, ChevronUp, ExternalLink, Globe } from "lucide-react";
import { useState } from "react";
import type { SourceStatusReport, SourceStatusState } from "@/lib/types";

interface SourcesPanelProps {
  sources: SourceStatusReport[];
}

const STATUS_DOT: Record<SourceStatusState, { color: string; label: string }> = {
  ok: { color: "bg-emerald-500", label: "OK" },
  thin: { color: "bg-amber-500", label: "Thin text" },
  failed: { color: "bg-rose-500", label: "Failed" },
  unused: { color: "bg-slate-300 dark:bg-slate-600", label: "Not used" },
};

export function SourcesPanel({ sources }: SourcesPanelProps) {
  const [open, setOpen] = useState(false);

  if (sources.length === 0) return null;

  const okCount = sources.filter((s) => s.status === "ok").length;
  const thinCount = sources.filter((s) => s.status === "thin").length;
  const failedCount = sources.filter((s) => s.status === "failed").length;

  return (
    <section className="rounded-2xl border border-slate-200/90 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between px-5 py-4 text-left transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
      >
        <div className="flex items-center gap-3">
          <Globe className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Sources ({sources.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {okCount} ok · {thinCount} thin · {failedCount} failed
            </p>
          </div>
        </div>
        {open ? (
          <ChevronUp className="h-4 w-4 text-slate-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-400" />
        )}
      </button>

      {open && (
        <div className="border-t border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="mb-3 flex flex-wrap gap-4 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> OK
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Thin (&lt;500 chars)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> Failed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-slate-300 dark:bg-slate-600" /> Not used
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {sources.map((src) => {
              const dot = STATUS_DOT[src.status];
              return (
                <div
                  key={src.name}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-800/50"
                >
                  <div className="min-w-0 pr-2">
                    <div className="flex items-center gap-2">
                      <span
                        title={dot.label}
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot.color}`}
                      />
                      <a
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 truncate text-xs font-medium text-slate-800 hover:text-indigo-600 dark:text-slate-200 dark:hover:text-indigo-400"
                      >
                        <span className="truncate">{src.name}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                      </a>
                    </div>
                    <p className="mt-0.5 pl-4.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {src.category}
                      {src.jsHeavy ? " · JS-heavy" : ""}
                    </p>
                  </div>

                  <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
                    {src.opportunitiesFound}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
