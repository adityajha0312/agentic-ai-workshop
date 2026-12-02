"use client";

import {
  Award,
  Calendar,
  ExternalLink,
  GraduationCap,
  MapPin,
} from "lucide-react";
import type { OpportunityItem, OpportunityType } from "@/lib/types";

interface OpportunityCardProps {
  item: OpportunityItem;
  todayIso: string;
}

const TYPE_BADGE_STYLES: Record<OpportunityType, string> = {
  Internship:
    "bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800",
  Hackathon:
    "bg-purple-50 text-purple-700 ring-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:ring-purple-800",
  Competition:
    "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-800",
  Scholarship:
    "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800",
  Fellowship:
    "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800",
  "Open Source":
    "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:ring-teal-800",
};

export function daysUntilIso(deadlineIso: string, todayIso: string): number | null {
  const target = Date.parse(`${deadlineIso}T00:00:00Z`);
  const today = Date.parse(`${todayIso}T00:00:00Z`);
  if (Number.isNaN(target) || Number.isNaN(today)) return null;
  return Math.round((target - today) / (1000 * 60 * 60 * 24));
}

export function OpportunityCard({ item, todayIso }: OpportunityCardProps) {
  const daysLeft = item.deadline_iso
    ? daysUntilIso(item.deadline_iso, todayIso)
    : null;
  const isUrgent = daysLeft !== null && daysLeft >= 0 && daysLeft <= 7;

  const scoreStyles =
    item.fit_score >= 8
      ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
      : item.fit_score >= 5
        ? "border-amber-500 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
        : "border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300";

  return (
    <article className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:border-indigo-200 hover:shadow-md dark:border-slate-800 dark:bg-slate-900/90 dark:hover:border-indigo-800">
      <div>
        {/* Top row: type badge + fit score circle */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${TYPE_BADGE_STYLES[item.type]}`}
            >
              {item.type}
            </span>
            <span className="text-xs text-slate-400 dark:text-slate-500">
              via {item.source_name}
            </span>
          </div>

          <div
            title={`Profile fit score: ${item.fit_score}/10`}
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold ${scoreStyles}`}
          >
            {item.fit_score}
          </div>
        </div>

        {/* Title & organization */}
        <h3 className="mt-3 text-base font-semibold leading-snug text-slate-900 dark:text-slate-100">
          {item.title}
        </h3>
        <p className="mt-0.5 text-sm font-medium text-slate-600 dark:text-slate-400">
          {item.organization}
        </p>

        {/* Key metadata */}
        <div className="mt-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-center gap-2">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>
              {item.mode}
              {item.location ? ` · ${item.location}` : ""}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Calendar
              className={`h-3.5 w-3.5 shrink-0 ${
                isUrgent ? "text-rose-500" : "text-slate-400"
              }`}
            />
            {item.deadline_iso ? (
              <span
                className={
                  isUrgent
                    ? "font-semibold text-rose-600 dark:text-rose-400"
                    : "text-slate-700 dark:text-slate-200"
                }
              >
                Deadline: {item.deadline_text}
                {daysLeft === 0
                  ? " (Today!)"
                  : daysLeft === 1
                    ? " (Tomorrow)"
                    : isUrgent
                      ? ` (${daysLeft} days left)`
                      : ""}
              </span>
            ) : (
              <span className="text-slate-400 dark:text-slate-500">
                {item.deadline_label ?? "Deadline not listed - check link"}
              </span>
            )}
          </div>

          {item.stipend_or_prize && (
            <div className="flex items-center gap-2">
              <Award className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {item.stipend_or_prize}
              </span>
            </div>
          )}

          <div className="flex items-start gap-2">
            <GraduationCap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span className="line-clamp-2">{item.eligibility}</span>
          </div>
        </div>

        {/* Why it fits */}
        <p className="mt-3.5 rounded-xl bg-slate-50 px-3 py-2 text-xs italic leading-relaxed text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
          {item.why_it_fits}
        </p>

        {/* Matched keyword chips */}
        {item.keyword_matches.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {item.keyword_matches.slice(0, 5).map((kw) => (
              <span
                key={kw}
                className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
              >
                {kw}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Footer CTA */}
      <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
        <a
          href={item.link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 dark:bg-indigo-500 dark:hover:bg-indigo-600 dark:focus:ring-offset-slate-900"
        >
          <span>Apply / View</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </article>
  );
}
