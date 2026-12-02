import type { OpportunityCategory } from "@/config/sources";

export type OpportunityType =
  | "Internship"
  | "Hackathon"
  | "Competition"
  | "Scholarship"
  | "Fellowship"
  | "Open Source";

export type OpportunityMode =
  | "Online"
  | "In-person"
  | "Hybrid"
  | "Remote"
  | "Unknown";

export interface RadarRequestInput {
  lookingFor: string;
  profile: string;
  categories?: OpportunityCategory[]; // Empty or undefined => "All"
}

export interface UnderstoodIntent {
  categories: OpportunityCategory[];
  keywords: string[];
  skills: string[];
  level: string;
  location_preference: string;
  search_queries: string[];
}

export interface TinySearchResultItem {
  position?: number;
  title: string;
  snippet: string;
  url: string;
  site_name?: string;
  date?: string;
}

export interface TriagedUrl {
  url: string;
  reason: string;
}

export type SourceStatusState = "ok" | "thin" | "failed" | "unused";

export interface SourceStatusReport {
  name: string;
  url: string;
  domain: string;
  category: OpportunityCategory;
  jsHeavy: boolean;
  status: SourceStatusState;
  opportunitiesFound: number;
  chars?: number;
}

export interface OpportunityItem {
  id: string;
  title: string;
  organization: string;
  type: OpportunityType;
  mode: OpportunityMode;
  location: string;
  deadline_text: string;
  deadline_iso: string | null;
  deadline_label?: string;
  eligibility: string;
  stipend_or_prize: string | null;
  link: string;
  evidence: string;
  keyword_matches: string[];
  fit_score: number;
  why_it_fits: string;
  source_name: string;
  source_domain: string;
}

export type PipelineStage =
  | "understand"
  | "search"
  | "fetch"
  | "extract"
  | "done";

export type RadarSSEEvent =
  | {
      type: "stage";
      stage: PipelineStage;
      message: string;
    }
  | {
      type: "understood";
      intent: UnderstoodIntent;
    }
  | {
      type: "search_stats";
      queriesCount: number;
      rawResultsCount: number;
      triagedCount: number;
    }
  | {
      type: "page_status";
      url: string;
      label: string;
      status: "fetching" | "ok" | "thin" | "failed";
      chars?: number;
      cached?: boolean;
    }
  | {
      type: "result";
      opportunities: OpportunityItem[];
      sources: SourceStatusReport[];
      meta: {
        todayIso: string;
        totalExtracted: number;
        droppedExpired: number;
        returnedCount: number;
      };
    }
  | {
      type: "error";
      message: string;
    };
