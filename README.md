# ConcertCompass

Personalized concert discovery and on-sale alerts. Cloudflare Workers + D1, plain HTML/CSS/JS front end.
Requirements: [docs/01-requirements.md](docs/01-requirements.md).

## Run locally

```bash
npm install
npm run dev          # applies migrations, serves http://localhost:8787
npm test             # unit tests
bash scripts/smoke.sh   # end-to-end checks against the running dev server (demo data)
```

## Concert data

- **Demo shows** (fictional, `src/providers/mock.js`) load when `DEMO_MODE = "true"` in `wrangler.toml`,
  and power the Demo controls in Settings.
- **Ticketmaster** (`src/providers/ticketmaster.js`) turns on when `TICKETMASTER_API_KEY` is set.
  1. Create a free account at https://developer.ticketmaster.com, open **My Apps**, copy the **Consumer Key**.
  2. Local: `cp .dev.vars.example .dev.vars` and paste the key after `TICKETMASTER_API_KEY=`.
  3. Deployed: `npx wrangler secret put TICKETMASTER_API_KEY`.

  Real shows are fetched right after a fan flags an artist or sets a home city, and by the hourly job.
  Each run uses a small API budget and rotates through artists and cities, to fit Ticketmaster's
  5,000 calls/day and Cloudflare's free-plan limits (50 outbound requests per run).
  Before any alert is sent, the engine re-reads the live Ticketmaster listing and only alerts when it says
  tickets are on sale; otherwise the alert is held and retried next run.

- **JamBase** (`src/providers/jambase.js`) turns on when `JAMBASE_API_KEY` is set and there is no
  Ticketmaster key. It gives real upcoming US shows with real ticket links, with no partner approval needed.
  1. Get a free Developer key at https://data.jambase.com (1,000 calls/month, non-commercial, attribution required).
  2. Local: put it after `JAMBASE_API_KEY=` in `.dev.vars`.
  3. Deployed: `npx wrangler secret put JAMBASE_API_KEY`.

  JamBase has no on-sale dates or prices, so its shows appear in Concerts and Discover but **never trigger
  an on-sale alert** (rule 2 needs a confirmed on-sale date). The app shows "Concert data from JamBase" as
  the required credit. To stay inside the free quota (going over is billed), the hourly job makes 1 call,
  on-demand fetches make at most 5, and all JamBase calls stop at 25 a day (`JB_DAILY_LIMIT`).
  Note: each `scripts/smoke.sh` run against a server with the key uses about 5 calls.

Ticketmaster wins when both keys are set, since only it has on-sale dates. Demo shows can run alongside either.

## Spotify

"Link Spotify" uses Spotify's own sign-in (Authorization Code with PKCE, `src/spotify.js`) when
`SPOTIFY_CLIENT_ID` is set; otherwise it's a demo link that imports sample artists.

1. https://developer.spotify.com/dashboard → **Create app**, check **Web API**.
2. Redirect URIs: `http://127.0.0.1:8787/api/auth/spotify/callback` (local; Spotify rejects `localhost`)
   and `https://<your-worker>.workers.dev/api/auth/spotify/callback` once deployed.
3. Put the **Client ID** in `.dev.vars` (local) or `[vars]` in `wrangler.toml` (deployed). No client secret is used.
4. **User Management**: add every tester's Spotify email; development-mode apps only work for listed users.

We read the fan's top artists once (falling back to followed artists) and store no Spotify tokens.
Disconnecting deletes every artist that was imported.
