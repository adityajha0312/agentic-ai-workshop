import fs from "node:fs";
import path from "node:path";
import { TRUSTED_SOURCES } from "../config/sources";
import { tinyFetchPages } from "../lib/tinyfish";

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const rawVal = trimmed.slice(eqIndex + 1).trim();
    const val = rawVal.replace(/^["']|["']$/g, "");
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function pad(value: string, width: number): string {
  return value.length >= width
    ? `${value.slice(0, width - 1)}…`
    : value.padEnd(width, " ");
}

async function main() {
  loadEnvLocal();

  if (!process.env.TINYFISH_API_KEY) {
    console.error(
      "Missing TINYFISH_API_KEY. Please add it to .env.local before running npm run test:sources."
    );
    process.exit(1);
  }

  console.log(
    `Testing ${TRUSTED_SOURCES.length} trusted sources with TinyFish Fetch...\n`
  );

  const outcomes = await tinyFetchPages(
    TRUSTED_SOURCES.map((s) => s.url),
    {
      purpose: "Verify live readability of trusted student opportunity portals",
      bypassCache: true,
    }
  );

  const header = `${pad("Source", 32)} | ${pad("Status", 8)} | ${pad("Chars", 8)} | First 120 chars`;
  console.log(header);
  console.log("-".repeat(120));

  for (const source of TRUSTED_SOURCES) {
    const res = outcomes.get(source.url);
    const status = res?.status ?? "failed";
    const text = (res?.text ?? "").replace(/\s+/g, " ").trim();
    const chars = String(text.length);
    const preview =
      status === "failed"
        ? `[ERROR] ${res?.errorReason ?? "Failed to fetch"}`
        : text.slice(0, 120);

    console.log(
      `${pad(source.name, 32)} | ${pad(status.toUpperCase(), 8)} | ${pad(chars, 8)} | ${preview}`
    );
  }
}

main().catch((err) => {
  console.error("Source test failed:", err);
  process.exit(1);
});
