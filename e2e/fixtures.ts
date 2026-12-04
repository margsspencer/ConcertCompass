import type { Route } from "@playwright/test";
// The fake uses the real distance math and the real on-sale rules, so alerts look exactly like the real API.
import { haversineMiles } from "../src/geo.js";
import { decideOnSale } from "../src/alerts.js";

/** The browser clock is pinned here so "on sale" and dates never drift. Noon in New York on Dec 4, 2026. */
export const NOW = new Date("2026-12-04T17:00:00Z");
const T = NOW.getTime();
const DAY = 86400000;

export const PASSWORD = "hunter2hunter2";
export const EMAIL = "fan@example.com";

type City = { id: number; name: string; state: string; lat: number; lon: number; population: number };
type Show = {
  id: number; artist: string; genre: string; venue: string; capacity: number; city_id: number;
  starts_at: number; onsale_at: number | null; status: string; price_min: number | null;
};
type Artist = { id: number; name: string; genre: string | null; source: string };
type Alert = {
  id: number; concert_id: number; kind: string; distance_miles: number | null; price_note: string | null;
  email_status: string; link_reported: number; created_at: number;
};

const CITIES: City[] = [
  { id: 1, name: "Winston-Salem", state: "NC", lat: 36.0999, lon: -80.2442, population: 249545 },
  { id: 2, name: "Raleigh", state: "NC", lat: 35.7796, lon: -78.6382, population: 467665 },
  { id: 3, name: "Charlotte", state: "NC", lat: 35.2271, lon: -80.8431, population: 874579 },
  { id: 4, name: "Durham", state: "NC", lat: 35.994, lon: -78.8986, population: 283506 },
  { id: 6, name: "Nashville", state: "TN", lat: 36.1627, lon: -86.7816, population: 692587 },
  { id: 20, name: "Portland", state: "ME", lat: 43.6591, lon: -70.2568, population: 66881 },
  { id: 21, name: "Portland", state: "OR", lat: 45.5152, lon: -122.6784, population: 652503 },
];

const GENRES: Record<string, string> = {
  "The Velvet Static": "indie rock", "Mariah Linden": "country", "Dusty Hollow Band": "country", "Neon Parade": "pop",
  "Cinder & Salt": "folk", "Oriel Wren": "folk", "Juno Vale": "pop", "Lowtide Echo": "electronic", "Gus Mercer": "country",
};
const TOP: Record<string, string[]> = {
  spotify: ["The Velvet Static", "Mariah Linden", "Dusty Hollow Band", "Neon Parade"],
  apple: ["Cinder & Salt", "Oriel Wren", "Juno Vale", "Lowtide Echo"],
};

/** Eight demo shows: on sale, coming up, TBA, too far, too pricey, a small venue and one cancelled. */
export function defaultShows(): Show[] {
  const show = (id: number, artist: string, venue: string, capacity: number, city_id: number, start: number, onsale: number | null, price: number | null, status = "scheduled") =>
    ({ id, artist, genre: GENRES[artist] ?? "indie rock", venue, capacity, city_id, starts_at: T + start * DAY, onsale_at: onsale == null ? null : T + onsale * DAY, status, price_min: price });
  return [
    show(1, "The Velvet Static", "Ziggy's Basement", 300, 1, 34, -9, 28),
    show(2, "Dusty Hollow Band", "Motorco Stage", 400, 4, 47, 5, 30),
    show(3, "Mariah Linden", "Piedmont Arena", 14000, 1, 55, -20, 89),
    show(4, "Dusty Hollow Band", "The Bluebird Room", 200, 6, 28, -14, 25),
    show(5, "Gus Mercer", "Neighborhood Hall", 800, 3, 33, -8, 20),
    show(6, "Oriel Wren", "Lincoln Theatre", 750, 2, 45, null, null),
    show(7, "Neon Parade", "Spectrum Center Hall", 19000, 3, 70, -30, 140),
    show(8, "Marble Tide", "Ziggy's Basement", 300, 1, 24, -12, 18, "cancelled"),
  ];
}

type Failure = { status: number; message: string };

/** A stateful stand-in for src/index.js. Signing in, flagging, saving and the demo controls change what later calls return. */
export class FakeApi {
  shows = defaultShows();
  accounts = new Map([[EMAIL, PASSWORD]]);
  signedIn = false;
  user = { id: 1, email: EMAIL, city_id: 1 as number | null, radius_miles: 100, price_ceiling: 60 as number | null, email_alerts: true, streaming_provider: null as string | null };
  artists: Artist[] = [];
  saved = new Map<number, number>();
  alerts: Alert[] = [];
  sellerDown = new Set<number>();
  spotifyOauth = false;
  demo = true;
  requests: string[] = [];
  unhandled: string[] = [];
  private failures = new Map<string, Failure>();
  private nextId = 100;

  /** Make every call to a route fail with this error, e.g. fail("GET /api/concerts", "Something went wrong."). */
  fail(key: string, message: string, status = 500) {
    this.failures.set(key, { status, message });
  }

  /** Start the test already logged in, as a fan who has not picked a city yet when `newFan` is set. */
  logIn({ newFan = false } = {}) {
    this.signedIn = true;
    if (newFan) this.user.city_id = null;
  }

  flag(name: string, source = "manual") {
    if (this.artists.some((a) => a.name.toLowerCase() === name.toLowerCase())) return;
    this.artists.push({ id: this.nextId++, name, genre: GENRES[name] ?? null, source });
    this.artists.sort((a, b) => a.name.localeCompare(b.name));
  }

  private city(id: number | null) {
    return CITIES.find((c) => c.id === id) ?? null;
  }

  /** Same shape as loadConcerts() in src/index.js. */
  private concerts() {
    const home = this.city(this.user.city_id);
    return this.shows.filter((s) => s.starts_at > T).sort((a, b) => a.starts_at - b.starts_at).map((s) => {
      const c = this.city(s.city_id)!;
      return {
        id: s.id, artist: s.artist, artist_id: s.id, genre: s.genre, venue: s.venue, small_venue: s.capacity < 1000,
        city: `${c.name}, ${c.state}`, starts_at: s.starts_at, onsale_at: s.onsale_at, status: s.status,
        on_sale: s.onsale_at != null && s.onsale_at <= T && s.status === "scheduled",
        price_min: s.price_min, ticket_url: `https://tickets.example.com/event/mock-${s.id}`,
        flagged: this.artists.some((a) => a.name === s.artist), saved: this.saved.has(s.id), remind_days: this.saved.get(s.id) ?? null,
        distance_miles: home ? Math.round(haversineMiles(home.lat, home.lon, c.lat, c.lon)) : null,
      };
    });
  }

  /** The alert engine, run with the real decideOnSale() rules. Flagged an hour before "now". */
  private runEngine() {
    const stats = { onsale: 0, held: 0, skipped: 0, reminders: 0, updates: 0 };
    const home = this.city(this.user.city_id);
    const has = (id: number, kind: string) => this.alerts.some((a) => a.concert_id === id && a.kind === kind);
    const add = (s: Show, kind: string, distance: number | null, note: string | null) => {
      this.alerts.push({ id: this.nextId++, concert_id: s.id, kind, distance_miles: distance, price_note: note, email_status: this.user.email_alerts ? "logged" : "skipped", link_reported: 0, created_at: T });
    };
    for (const s of this.shows) {
      if (!this.artists.some((a) => a.name === s.artist) || has(s.id, "onsale") || s.status !== "scheduled") continue;
      const venue = this.city(s.city_id)!;
      const d = decideOnSale({
        status: s.status, onsale_at: s.onsale_at, flagged_at: T - 3600e3, price_min: s.price_min,
        user_lat: home?.lat ?? null, user_lon: home?.lon ?? null, venue_lat: venue.lat, venue_lon: venue.lon,
        radius_miles: this.user.radius_miles, price_ceiling: this.user.price_ceiling,
      }, T);
      if (!d.send) { stats.skipped++; continue; }
      if (this.sellerDown.has(s.id)) { stats.held++; continue; }
      add(s, "onsale", d.distance ?? null, d.priceNote ?? null);
      stats.onsale++;
    }
    for (const [id, days] of this.saved) {
      const s = this.shows.find((x) => x.id === id)!;
      if (s.status === "scheduled" && s.starts_at - days * DAY <= T && !has(id, "reminder")) { add(s, "reminder", null, null); stats.reminders++; }
      if (s.status !== "scheduled" && !has(id, "update")) { add(s, "update", null, `Show ${s.status}`); stats.updates++; }
    }
    return stats;
  }

  private route(method: string, path: string, url: URL, body: any): [number, unknown] {
    if (path === "/api/cities" && method === "GET") return [200, CITIES.map(({ id, name, state, population }) => ({ id, name, state, population })).sort((a, b) => a.name.localeCompare(b.name))];

    if ((path === "/api/auth/login" || path === "/api/auth/register") && method === "POST") {
      const email = String(body.email ?? "").trim().toLowerCase();
      if (path.endsWith("register")) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return [400, { error: "Enter a valid email address." }];
        if (String(body.password ?? "").length < 8) return [400, { error: "Password must be at least 8 characters." }];
        if (this.accounts.has(email)) return [409, { error: "An account with that email already exists." }];
        this.accounts.set(email, body.password);
        this.user = { ...this.user, email, city_id: null };
      } else if (this.accounts.get(email) !== body.password) {
        return [401, { error: "Incorrect email or password." }];
      }
      this.signedIn = true;
      return [200, { ok: true }];
    }

    if (!this.signedIn) return [401, { error: "Please log in." }];

    if (path === "/api/auth/logout" && method === "POST") { this.signedIn = false; return [200, { ok: true }]; }
    if (path === "/api/me" && method === "GET") return [200, { user: this.user, artists: this.artists, features: { spotify_oauth: this.spotifyOauth } }];
    if (path === "/api/me/preferences" && method === "PATCH") {
      if ("radius_miles" in body && (!Number.isInteger(body.radius_miles) || body.radius_miles < 1 || body.radius_miles > 3000)) return [400, { error: "Radius must be 1–3000 miles." }];
      this.user = { ...this.user, ...body };
      return [200, { user: this.user }];
    }
    if (path === "/api/artists/search" && method === "GET") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const known = [...new Set([...Object.keys(GENRES), ...this.shows.map((s) => s.artist)])].sort();
      return [200, q.length < 2 ? [] : known.filter((n) => n.toLowerCase().includes(q)).slice(0, 6)];
    }
    if (path === "/api/me/artists" && method === "POST") {
      this.flag(String(body.name).trim());
      if (body.genre) this.artists.find((a) => a.name === String(body.name).trim())!.genre = String(body.genre).trim().toLowerCase();
      return [201, { artists: this.artists }];
    }
    const artist = path.match(/^\/api\/me\/artists\/(\d+)$/);
    if (artist && method === "DELETE") {
      this.artists = this.artists.filter((a) => a.id !== Number(artist[1]));
      return [200, { artists: this.artists }];
    }
    if (path === "/api/me/streaming" && method === "POST") {
      for (const name of TOP[body.provider]) this.flag(name, body.provider);
      this.user.streaming_provider = body.provider;
      return [200, { artists: this.artists, streaming_provider: body.provider }];
    }
    if (path === "/api/me/streaming" && method === "DELETE") {
      this.artists = this.artists.filter((a) => a.source === "manual");
      this.user.streaming_provider = null;
      return [200, { artists: this.artists, streaming_provider: null }];
    }

    if (path === "/api/concerts" && method === "GET") {
      let list = this.concerts();
      if (url.searchParams.get("scope") !== "all") list = list.filter((c) => c.distance_miles != null && c.distance_miles <= this.user.radius_miles);
      return [200, list.filter((c) => c.status !== "cancelled" || c.saved)];
    }
    if (path === "/api/recommendations" && method === "GET") {
      const genres = new Set(this.artists.map((a) => a.genre).filter(Boolean));
      const nearby = this.concerts().filter((c) => c.status === "scheduled" && c.distance_miles != null && c.distance_miles <= this.user.radius_miles && !c.flagged);
      return [200, { similar: nearby.filter((c) => genres.has(c.genre)), small_venues: nearby.filter((c) => c.small_venue) }];
    }
    if (path === "/api/saved" && method === "GET") return [200, this.concerts().filter((c) => c.saved)];
    const saved = path.match(/^\/api\/saved\/(\d+)$/);
    if (saved && method === "PUT") { this.saved.set(Number(saved[1]), body.remind_days ?? 7); return [200, { ok: true }]; }
    if (saved && method === "DELETE") { this.saved.delete(Number(saved[1])); return [200, { ok: true }]; }

    if (path === "/api/alerts" && method === "GET") {
      return [200, [...this.alerts].reverse().map((a) => {
        const c = this.concerts().find((x) => x.id === a.concert_id)!;
        return { ...a, artist: c.artist, venue: c.venue, city: c.city, starts_at: c.starts_at, status: c.status, ticket_url: c.ticket_url };
      })];
    }
    const report = path.match(/^\/api\/alerts\/(\d+)\/report-link$/);
    if (report && method === "POST") {
      const alert = this.alerts.find((a) => a.id === Number(report[1]))!;
      alert.link_reported = 1;
      return [200, { ticket_url: `https://tickets.example.com/event/mock-${alert.concert_id}` }];
    }

    if (path === "/api/dev/status" && method === "GET") return this.demo ? [200, { demo: true, ticketmaster: false }] : [404, { error: "Not found." }];
    if (path === "/api/dev/simulate" && method === "POST") {
      const s = this.shows.find((x) => x.id === body.concert_id)!;
      if (body.action === "onsale") { s.onsale_at = T; s.status = "scheduled"; }
      if (body.action === "cancel") s.status = "cancelled";
      if (body.action === "price-posted" && s.price_min == null) s.price_min = 45;
      if (body.action === "seller-down") this.sellerDown.add(s.id);
      if (body.action === "seller-up") this.sellerDown.clear();
      return [200, { stats: this.runEngine() }];
    }
    return [0, null];
  }

  /** Route handler for every request under /api/. Anything it does not know is recorded and answered with 500. */
  handle = async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const key = `${req.method()} ${url.pathname}`;
    const reply = (status: number, body: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    this.requests.push(key);
    const failure = this.failures.get(key);
    if (failure) return reply(failure.status, { error: failure.message });
    // Real Spotify sign-in leaves the app for Spotify and comes back to #artists; skip straight to the return trip.
    if (key === "GET /api/me/streaming/spotify/start") {
      for (const name of ["Phoebe Bridgers", "Boygenius", "Lorde"]) this.flag(name, "spotify");
      this.user.streaming_provider = "spotify";
      return route.fulfill({ status: 302, headers: { location: "/?spotify=linked&n=3#artists" } });
    }
    const [status, body] = this.route(req.method(), url.pathname, url, req.postDataJSON() ?? {});
    if (status === 0) {
      this.unhandled.push(key);
      return reply(500, { error: `fake API has no handler for ${key}` });
    }
    return reply(status, body);
  };
}
