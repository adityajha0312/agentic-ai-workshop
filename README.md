# Opportunity Radar

**Opportunity Radar** helps Indian college students discover **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data.

It combines:
- **TinyFish Search & Fetch** (`api.search.tinyfish.ai` and `api.fetch.tinyfish.ai`) to search India-relevant trusted portals and extract clean page text in real time.
- **Google Gemini (`@google/genai`)** with structured JSON output to understand your profile, triage live search results, and extract active opportunities without guessing deadlines.
- **Next.js App Router + Server-Sent Events (SSE)** to stream progress live to the browser while keeping all API keys strictly on the server.

---

## Setup in 4 Steps

### 1. Install dependencies

```bash
npm install
```

### 2. Add your API keys to `.env.local`

Copy `.env.example` to `.env.local` (or edit the existing `.env.local`) and fill in your two keys:

```env
TINYFISH_API_KEY=your_tinyfish_api_key_here
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3-flash-preview
```

> All TinyFish and Gemini requests run inside server-side API routes (`app/api/radar/route.ts`). Your API keys never reach the browser.

### 3. Test the 20 trusted sources

Verify which portals return full text vs. thin text with your TinyFish key:

```bash
npm run test:sources
```

This fetches all 20 URLs in `config/sources.ts` using TinyFish Fetch and prints a status table (`OK`, `THIN`, or `FAILED`, character count, and a 120-character preview).

### 4. Start the app

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

---

## Adding or Removing Trusted Sources

All 20 curated portals live in [`config/sources.ts`](./config/sources.ts). Each entry follows:

```ts
{
  name: "Devfolio",
  url: "https://devfolio.co/hackathons",
  domain: "devfolio.co",
  category: "Hackathons", // Internships | Hackathons | Competitions | Scholarships | Fellowships | Open Source
  jsHeavy: false,
}
```

Add, edit, or remove entries in `TRUSTED_SOURCES`—both the live pipeline and `npm run test:sources` read directly from this file.

---

## Note on `jsHeavy` Sources

Portals marked `jsHeavy: true` (such as Hack2skill, DoraHacks, Unstop, Kaggle, and Buddy4Study) rely heavily on client-side JavaScript rendering or anti-bot protections. With **TinyFish Fetch**, they may sometimes return `thin` text (`< 500` characters) or fail to render dynamic listings.

In Opportunity Radar, keyword searches via **TinyFish Search** still discover individual event pages on those domains, and `jsHeavy: true` portals are flagged in the UI's **Sources** panel—making them prime candidates for upgrading to the **TinyFish Agent API** in a future version.
