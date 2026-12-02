import { NextRequest } from "next/server";
import {
  OPPORTUNITY_CATEGORIES,
  type OpportunityCategory,
} from "@/config/sources";
import { toFriendlyErrorMessage } from "@/lib/errors";
import { runRadarPipeline } from "@/lib/pipeline";
import type { RadarSSEEvent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const VALID_CATEGORIES = new Set<string>(OPPORTUNITY_CATEGORIES);

export async function POST(req: NextRequest) {
  let body: {
    lookingFor?: unknown;
    profile?: unknown;
    categories?: unknown;
  };

  try {
    body = await req.json();
  } catch {
    return Response.json(
      { error: "Please provide a valid JSON request." },
      { status: 400 }
    );
  }

  const lookingFor =
    typeof body.lookingFor === "string" ? body.lookingFor.trim() : "";
  const profile = typeof body.profile === "string" ? body.profile.trim() : "";
  const categories = Array.isArray(body.categories)
    ? body.categories.filter(
        (c): c is OpportunityCategory =>
          typeof c === "string" && VALID_CATEGORIES.has(c)
      )
    : [];

  if (!lookingFor) {
    return Response.json(
      { error: "Please tell us what opportunities you are looking for." },
      { status: 400 }
    );
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;

      const send = (event: RadarSSEEvent) => {
        if (closed || req.signal.aborted) return;
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      try {
        await runRadarPipeline(
          {
            lookingFor,
            profile,
            categories,
          },
          send
        );
      } catch (err) {
        console.error("[/api/radar] Pipeline error:", err);
        send({
          type: "error",
          message: toFriendlyErrorMessage(err),
        });
      } finally {
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // Stream already closed
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
