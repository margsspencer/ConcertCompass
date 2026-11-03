# Project Prompt (workflow step: "Discuss requirements")

Use this with the "Building Product" workflow (enable `/pstack:potato-mode`, then paste, answer the AI's questions, then iterate on the UI).

```
Discuss requirements: I need to build Concert Compass, a personalized concert
discovery and on-sale alert web app.

[Users] Regular and occasional concert-goers, including students on a budget,
who stream music (Spotify / Apple Music) but miss ticket sales because they
only see shows from artists they follow on social media.

[Problem] Concert info is scattered; fans hear about shows after prices rise or
tickets sell out; too many notifications make them quit.

[Functional Requirements]
- Register / log in / log out.
- Link or unlink a streaming service (top artists get flagged); add, remove and
  edit flagged artists and genres manually.
- Set preferred city, travel radius (miles) and optional price ceiling.
- Browse concert listings showing venue, date, city, distance and ticket link.
- Alert engine: create ONE alert per user per concert, only for flagged artists,
  only when tickets are confirmed on sale, the on-sale date is known, the venue
  is within the radius and the price is within the ceiling. If the price is not
  posted, alert with a "price not posted" note. If the seller is unreachable,
  hold and retry. Cancelled/postponed shows never alert; if the user saved the
  show, send an update instead.
- Users can turn email alerts off; alerts then show on the dashboard only.
- Save a concert and get a reminder N days before (configurable).
- A separate Recommendations tab (similar genres + small local venues) that
  never triggers alerts.
- Report a broken ticket link; the system re-checks and fixes it.
- Keep a history of every alert.

[Non-functional Requirements]
- Alerts must be accurate (verify with the seller before alerting).
- Mobile-first; usable at 375px wide.
- Never store streaming passwords; delete imported listening data on disconnect.
- Passwords hashed (PBKDF2), sessions in HttpOnly cookies.
- Deploy on Cloudflare: Workers for the API, D1 for the database, static assets
  for the frontend; hourly cron refreshes concert data and runs the alert engine.
- Concert data, streaming link and email sit behind swappable interfaces
  (mock implementations for the prototype).
- The alert engine is idempotent and unit tested.

[Expected behavior] Happy path: register -> link Spotify -> set city/radius/
ceiling -> hourly run finds a flagged in-range show on sale -> one alert is
recorded and emailed -> user opens it and follows the ticket link.
Edge cases: data service down, unknown on-sale date, out of radius, over price,
seller down, alerts off, duplicate runs, broken link.

[Deliverable] Working full-stack prototype: static SPA frontend + Worker API +
D1 schema, runnable locally with `npm run dev`, with a demo panel to simulate
an on-sale or cancellation so the alert flow can be shown live.
```
