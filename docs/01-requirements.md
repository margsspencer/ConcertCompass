# Concert Compass — Requirements Document

Team: Never Banana (Margaret Spencer, Malcolm Raupp) · CSC 331 · Source: *Project Report 1 – Requirement Analysis* (six user interviews)

## 1. Problem

Concert information is scattered across artist sites, venues, ticketing sites and social media. Fans usually learn about a show *after* tickets go on sale, when prices have risen or the show has sold out. No tool combines a fan's **listening history**, **location** and **ticket-sale timing**. Interviewees also said too many notifications would make them quit, so any solution must be selective.

## 2. Target users

| User | Needs |
|---|---|
| Regular concert-goer (primary) | Know the moment tickets go on sale for artists they follow or stream |
| Occasional concert-goer | Track shows for artists they stream but don't follow on social media |
| Student / budget fan | Early notice and a price ceiling so alerts are affordable |
| Secondary: small venues & artists | Reach fans whose listening history matches their shows |

## 3. Pain points → features (from interviews)

| Pain point | Feature that answers it |
|---|---|
| Finding out late means paying more | Immediate on-sale alert (not a digest) |
| Find a show, forget to buy, return to a higher price | Save a show + reminder with configurable lead time |
| Too many notifications → quit | Only flagged artists trigger alerts; recommendations live in their own tab |
| Discovery only via artists they follow | Link Spotify/Apple Music; flag top artists automatically |
| Typing every favorite artist is tedious | Streaming-account import |
| Alerts outside budget are noise | Price ceiling filter |

## 4. Scope of this prototype

In scope: every functional requirement below, running end-to-end on Cloudflare Workers + D1, with a mobile-first web UI.

Simulated (clearly isolated behind interfaces so they can be swapped for real services):
- **Concert data service** — now real: Ticketmaster Discovery API (`src/providers/ticketmaster.js`) when `TICKETMASTER_API_KEY` is set. The fictional demo shows (`src/providers/mock.js`) remain for the live demo controls (`DEMO_MODE`). The seller check re-reads the live Ticketmaster listing before every alert (risk 6). Until Ticketmaster partner access is approved, real shows come from JamBase (`src/providers/jambase.js`, `JAMBASE_API_KEY`); JamBase has no on-sale dates, so those shows are listed with real ticket links but never alert (NFR1: never alert on unverified data).
- **Streaming link** — real Spotify sign-in (OAuth with PKCE, `src/spotify.js`) when `SPOTIFY_CLIENT_ID` is set; reads top artists once and stores no tokens. Without it, a demo link imports sample artists. Apple Music remains demo-only.
- **Email** — alert emails are written to the server log and the alert record (`email_status = logged`), not sent.
- **Apple Music** — offered as a provider option using the same demo path (the report ranks it second after Spotify).
- **Browser push** — out of scope (report: "email first, push later").

## 5. Functional requirements

| ID | Requirement |
|---|---|
| FR1 | Users can register, log in and log out. |
| FR2 | Users can link/unlink Spotify or Apple Music; linking flags the user's top artists. |
| FR3 | Users can add, remove and edit artists and genres manually. |
| FR4 | Users can set a preferred city, a travel radius (miles) and an optional price ceiling. |
| FR5 | Every concert listing shows venue, date, city, distance and a ticket link. |
| FR6 | The alert engine creates an alert **only** for flagged artists, once per user per concert, when tickets are confirmed on sale. |
| FR7 | The price ceiling applies to all alerts. If price is not yet posted, the alert is sent with a "price not posted" note. |
| FR8 | Recommendations (similar-genre shows, small local venues) appear in their own tab and never trigger alerts. |
| FR9 | Users can save a concert and get a reminder N days before the show (N configurable). |
| FR10 | Users can turn email alerts off; alerts then appear only on the dashboard. |
| FR11 | Users can unflag an artist and alerts for that artist stop. |
| FR12 | Users can report a broken ticket link from an alert; the system re-checks the seller listing and updates the link. |
| FR13 | If a saved concert is cancelled or postponed, the user gets an update alert; unsaved flagged concerts get nothing. |
| FR14 | The system keeps a history of all alerts sent. |

### Alert decision rules (use case "Receive an On-Sale Alert")

An alert is created only if **all** hold:
1. Concert status is *scheduled* (not cancelled/postponed).
2. An on-sale date is confirmed and has passed (1b: no date → no alert).
3. The on-sale happened *after* the user flagged the artist (no flood of old shows on signup).
4. Venue is within the user's radius (3a).
5. Ticket price ≤ ceiling (4a); price unknown → send with note (4b).
6. The ticket seller confirms availability (5a: unreachable → hold and retry next run; no record is written).
7. No alert already exists for this user + concert.

## 6. Non-functional requirements

Each NFR is a quality attribute with a target we can test.

| ID | Requirement (target) | How the prototype meets it / how we verify |
|---|---|---|
| NFR1 | **Accuracy.** Fewer than 1 in 100 on-sale alerts are sent for a show that is not actually on sale. | Every alert passes the 7 decision rules below and a seller check; rules are unit tested. Measured against live listings once real concert data is connected. |
| NFR2 | **Mobile usability.** Every screen is usable at 375px width with touch targets of at least 44px. | Single-column layout, bottom tab bar, 44px minimum button height. Checked in browser device mode. |
| NFR3 | **Credential safety.** Streaming-service passwords are never seen or stored by Concert Compass. | Linking uses the provider's own sign-in; only artist names are stored. |
| NFR4 | **Freshness.** Concert data is refreshed at least once an hour, and an alert goes out within 1 hour of a verified on-sale (24 hours at most). | Cron trigger `0 * * * *` runs refresh, then the alert engine. |
| NFR5 | **Privacy.** Imported listening data is used only for matching and is deleted as soon as the user disconnects the service. | Unlinking deletes every artist imported from that provider (end-to-end tested). |
| NFR6 | **Availability.** 99.5% uptime during on-sale windows; a failed or repeated engine run never creates duplicate alerts. | Stateless Workers scale automatically; the engine is idempotent (unique per user, concert, kind; tested). |
| NFR7 | **Password security.** User passwords are stored only as salted hashes (PBKDF2-SHA256, 100,000 iterations); session tokens are stored only as SHA-256 hashes in HttpOnly, SameSite cookies. | `src/auth.js`. Weak passwords (under 8 characters) are rejected. |

### Constraints (not quality attributes)

- Hosted on Cloudflare (Workers, D1, static assets) on the free tier.
- Concert data, streaming link, email and the ticket-seller check sit behind swappable interfaces; the prototype uses mock implementations.
- Most major ticket sellers do not offer a public availability-check API. Until one is available, the seller check (rule 6) will cross-check the on-sale date against a second source (the seller's public event listing) and alert only when both agree.

## 7. Expected system behavior

**Happy path.** Malcolm registers → links Spotify (top artists flagged) → sets city Winston-Salem, radius 50 mi, ceiling $120 → at the next hourly run an artist he flagged is on sale 40 miles away → the system verifies with the seller, saves one alert, "sends" one email → he opens the alert (with artist, date, venue, city, distance, price, link) and buys.

**Edge behavior.**

| Situation | Behavior |
|---|---|
| Concert data service down | Keep last saved data; retry at next refresh |
| On-sale date unknown | No alert |
| Outside radius / over price ceiling | No alert |
| Price not posted | Alert with note |
| Seller unreachable | No alert recorded; retried next run |
| Alerts turned off | Alert appears on dashboard only |
| Engine runs twice | No duplicate alerts |
| Broken link reported | Link re-resolved from the provider and alert updated |

## 8. Domain model

`User` 1—* `UserArtist` *—1 `Artist` 1—* `Concert` *—1 `Venue` *—1 `City`
`User` 1—* `SavedConcert` *—1 `Concert` · `User` 1—* `Alert` *—1 `Concert`

## 9. Architecture

```
Browser (static SPA in /public)  ──fetch /api/*──▶  Cloudflare Worker (src/index.js)
                                                      ├─ routes, auth (src/auth.js)
                                                      ├─ alert engine (src/alerts.js)
                                                      ├─ concert providers (src/providers/: ticketmaster.js, mock.js)
                                                      └─ D1 database (migrations/0001_init.sql)
          cron: hourly ─▶ refresh concerts ─▶ run alert engine
```

## 10. Acceptance criteria

1. A new user can register, set preferences, flag artists and see nearby concerts with distance and ticket links.
2. Simulating an on-sale for a flagged in-range concert creates exactly one alert; re-running creates none.
3. Out-of-radius, over-ceiling, unflagged-artist and unconfirmed-date concerts create none.
4. Turning email off yields dashboard-only alerts.
5. Unlinking a streaming service removes the imported artists.
6. The UI is usable at 375px width.
