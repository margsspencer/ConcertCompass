import { haversineMiles } from './geo.js';
import { getSources, confirmAvailability, mock } from './providers/index.js';

const DAY = 86400000;
// Cloudflare free plan: 50 outbound fetches per invocation, 10 ms CPU per cron run.
// Each run spends a small budget and rotates through artists and cities across runs.
const TM_CALLS_PER_RUN = 6;
const TM_VERIFY_PER_RUN = 10;
const TM_PAGE_SIZE = 20;
// JamBase's free plan is 1,000 calls/month and bills overage, so cap calls per day (≈750/month)
// and spend at most one call per hourly run on the rotation.
const JB_DAILY_LIMIT = 25;
const JB_CALLS_PER_RUN = 1;
const JB_ON_DEMAND_MAX = 5;
const BATCH_CHUNK = 400;

/**
 * Pure on-sale decision for one (user, concert) pair. Mirrors the use case rules.
 * `row` needs: status, onsale_at, flagged_at, price_min, user_lat/lon, venue_lat/lon,
 * radius_miles, price_ceiling.
 * Returns { send, reason, distance?, priceNote? }.
 */
export function decideOnSale(row, now) {
  if (row.status !== 'scheduled') return { send: false, reason: 'not-scheduled' };
  if (row.onsale_at == null) return { send: false, reason: 'onsale-date-unconfirmed' }; // 1b
  if (row.onsale_at > now) return { send: false, reason: 'not-on-sale-yet' };
  if (row.onsale_at <= row.flagged_at) return { send: false, reason: 'on-sale-before-flagged' };
  if (row.user_lat == null) return { send: false, reason: 'no-location' };
  const distance = Math.round(haversineMiles(row.user_lat, row.user_lon, row.venue_lat, row.venue_lon));
  if (distance > row.radius_miles) return { send: false, reason: 'outside-radius' }; // 3a
  if (row.price_min == null) return { send: true, reason: 'ok', distance, priceNote: 'Price not posted yet' }; // 4b
  if (row.price_ceiling != null && row.price_min > row.price_ceiling) return { send: false, reason: 'over-price-ceiling' }; // 4a
  return { send: true, reason: 'ok', distance, priceNote: `From $${row.price_min}` };
}

/** Sends (logs) an email when the user has email alerts on; returns the stored status. */
function deliver(user, subject, url) {
  if (!user.email_alerts) return 'skipped';
  console.log(`[email] to=${user.email} subject="${subject}" link=${url}`);
  return 'logged';
}

const CANDIDATES_SQL = `
  SELECT c.id AS concert_id, c.external_id, c.status, c.onsale_at, c.starts_at, c.price_min, c.ticket_url,
         a.name AS artist, v.name AS venue, ct.name AS venue_city,
         COALESCE(v.lat, ct.lat) AS venue_lat, COALESCE(v.lon, ct.lon) AS venue_lon,
         u.id AS user_id, u.email, u.email_alerts, u.radius_miles, u.price_ceiling,
         uc.lat AS user_lat, uc.lon AS user_lon, ua.created_at AS flagged_at
  FROM concerts c
  JOIN artists a ON a.id = c.artist_id
  JOIN venues v ON v.id = c.venue_id
  JOIN cities ct ON ct.id = v.city_id
  JOIN user_artists ua ON ua.artist_id = c.artist_id
  JOIN users u ON u.id = ua.user_id
  LEFT JOIN cities uc ON uc.id = u.city_id
  WHERE c.status = 'scheduled' AND c.onsale_at IS NOT NULL AND c.onsale_at <= ? AND c.starts_at > ?
    AND NOT EXISTS (SELECT 1 FROM alerts x WHERE x.user_id = u.id AND x.concert_id = c.id AND x.kind = 'onsale')`;

const insertAlert = (db, a) =>
  db.prepare(`INSERT OR IGNORE INTO alerts (user_id, concert_id, kind, distance_miles, price_note, ticket_url, email_status, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(a.user_id, a.concert_id, a.kind, a.distance ?? null, a.priceNote ?? null, a.ticket_url, a.email_status, a.now).run();

/** Idempotent: safe to run any number of times. Returns counts for logging/demo. */
export async function runAlertEngine(env, now = Date.now()) {
  const db = env.DB;
  const sources = getSources(env);
  let verifyBudget = Number(env.TM_VERIFY_PER_RUN ?? TM_VERIFY_PER_RUN);
  const stats = { onsale: 0, held: 0, skipped: 0, reminders: 0, updates: 0 };
  const down = new Set(
    ((await db.prepare("SELECT value FROM meta WHERE key = 'seller_down'").first())?.value ?? '').split(',').filter(Boolean));

  // 1. On-sale alerts. Verify each concert with the seller once per run.
  const { results: rows } = await db.prepare(CANDIDATES_SQL).bind(now, now).all();
  const verified = new Map();
  for (const row of rows) {
    const d = decideOnSale(row, now);
    if (!d.send) { stats.skipped++; continue; }
    if (!verified.has(row.external_id)) {
      const isMock = mock.isMockId(row.external_id);
      if (!isMock && verifyBudget <= 0) { stats.held++; continue; } // out of API budget: check next run
      if (!isMock) verifyBudget--;
      verified.set(row.external_id, await confirmAvailability(sources, row.external_id, { down, now }));
    }
    const seller = verified.get(row.external_id);
    if (!seller.reachable || !seller.available) { stats.held++; continue; } // 5a: hold, retry next run
    const url = seller.url ?? row.ticket_url;
    const status = deliver(row, `Tickets on sale: ${row.artist}`, url);
    await insertAlert(db, { ...row, ticket_url: url, kind: 'onsale', distance: d.distance, priceNote: d.priceNote, email_status: status, now });
    stats.onsale++;
  }

  // 2. Reminders for saved concerts.
  const { results: due } = await db.prepare(
    `SELECT s.user_id, s.concert_id, c.ticket_url, c.starts_at, a.name AS artist, u.email, u.email_alerts
     FROM saved_concerts s JOIN concerts c ON c.id = s.concert_id JOIN artists a ON a.id = c.artist_id
     JOIN users u ON u.id = s.user_id
     WHERE c.status = 'scheduled' AND c.starts_at > ? AND c.starts_at - s.remind_days * ? <= ?
       AND NOT EXISTS (SELECT 1 FROM alerts x WHERE x.user_id = s.user_id AND x.concert_id = s.concert_id AND x.kind = 'reminder')`)
    .bind(now, DAY, now).all();
  for (const r of due) {
    await insertAlert(db, { ...r, kind: 'reminder', email_status: deliver(r, `Reminder: ${r.artist} is coming up`, r.ticket_url), now });
    stats.reminders++;
  }

  // 3. Cancellation / postponement updates, only for users who saved the show (5b).
  const { results: changed } = await db.prepare(
    `SELECT s.user_id, s.concert_id, c.ticket_url, a.name AS artist, c.status, u.email, u.email_alerts
     FROM saved_concerts s JOIN concerts c ON c.id = s.concert_id JOIN artists a ON a.id = c.artist_id
     JOIN users u ON u.id = s.user_id
     WHERE c.status != 'scheduled'
       AND NOT EXISTS (SELECT 1 FROM alerts x WHERE x.user_id = s.user_id AND x.concert_id = s.concert_id AND x.kind = 'update')`)
    .all();
  for (const r of changed) {
    await insertAlert(db, { ...r, kind: 'update', priceNote: `Show ${r.status}`, email_status: deliver(r, `${r.artist} show ${r.status}`, r.ticket_url), now });
    stats.updates++;
  }
  return stats;
}

/** Turns provider shows into one de-duplicated list of upsert statements. */
function upsertStatements(db, shows) {
  const stmts = [];
  const seen = new Set();
  const once = (key) => (seen.has(key) ? false : (seen.add(key), true));
  for (const s of shows) {
    if (!s.state || !s.city) continue; // can't place it; skip rather than fail the whole batch
    if (s.lat != null && once(`c|${s.city}|${s.state}`)) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO cities (name, state, lat, lon) VALUES (?, ?, ?, ?)').bind(s.city, s.state, s.lat, s.lon));
    }
    if (once(`a|${s.artist.toLowerCase()}`)) {
      stmts.push(db.prepare('INSERT OR IGNORE INTO artists (name, genre) VALUES (?, ?)').bind(s.artist, s.genre ?? null));
      if (s.genre) stmts.push(db.prepare('UPDATE artists SET genre = ? WHERE name = ? AND genre IS NULL').bind(s.genre, s.artist));
    }
    if (once(`v|${s.venue_external_id}`)) {
      stmts.push(db.prepare(
        `INSERT INTO venues (external_id, name, city_id, capacity, lat, lon)
         VALUES (?, ?, (SELECT id FROM cities WHERE name = ? AND state = ?), ?, ?, ?)
         ON CONFLICT(external_id) DO UPDATE SET name = excluded.name, lat = excluded.lat, lon = excluded.lon`)
        .bind(s.venue_external_id, s.venue, s.city, s.state, s.capacity ?? null, s.lat, s.lon));
    }
    if (once(`e|${s.external_id}`)) {
      stmts.push(db.prepare(
        `INSERT INTO concerts (external_id, artist_id, venue_id, starts_at, onsale_at, status, price_min, ticket_url)
         VALUES (?, (SELECT id FROM artists WHERE name = ?), (SELECT id FROM venues WHERE external_id = ?), ?, ?, ?, ?, ?)
         ON CONFLICT(external_id) DO UPDATE SET starts_at = excluded.starts_at, onsale_at = excluded.onsale_at,
           status = excluded.status, price_min = excluded.price_min, ticket_url = excluded.ticket_url`)
        .bind(s.external_id, s.artist, s.venue_external_id, s.starts_at, s.onsale_at, s.status, s.price_min, s.ticket_url));
    }
  }
  return stmts;
}

/** What to ask Ticketmaster this run: every flagged real artist and every user's home city, rotated. */
async function rotationTasks(db, budget, cursorKey) {
  const mockNames = new Set(mock.knownArtists().map((a) => a.name.toLowerCase()));
  const { results: artists } = await db.prepare(
    'SELECT DISTINCT a.name FROM user_artists ua JOIN artists a ON a.id = ua.artist_id ORDER BY a.id').all();
  const { results: cities } = await db.prepare(
    `SELECT ct.lat, ct.lon, MAX(u.radius_miles) AS radius FROM users u JOIN cities ct ON ct.id = u.city_id
     GROUP BY ct.id ORDER BY ct.id`).all();
  const all = [
    ...cities.map((c) => ({ kind: 'near', lat: c.lat, lon: c.lon, radius: c.radius })),
    ...artists.filter((a) => !mockNames.has(a.name.toLowerCase())).map((a) => ({ kind: 'artist', name: a.name })),
  ];
  if (all.length <= budget) return { tasks: all, next: 0 };
  const cursor = Number((await db.prepare('SELECT value FROM meta WHERE key = ?').bind(cursorKey).first())?.value ?? 0) % all.length;
  const tasks = Array.from({ length: budget }, (_, i) => all[(cursor + i) % all.length]);
  return { tasks, next: (cursor + budget) % all.length };
}

/**
 * Pulls concert data and upserts it. On provider failure keeps the last saved data (1a).
 * `only` limits a run to specific work, e.g. { artists: ['Phoebe Bridgers'] } right after a fan
 * flags someone, or { cities: [{lat, lon, radius}] } after they set a home city.
 */
export async function refreshConcerts(env, now = Date.now(), only = null) {
  const db = env.DB;
  const { live, demo } = getSources(env);
  const shows = [];
  const stats = { refreshed: 0, calls: 0, errors: 0 };

  if (demo && !only) {
    // Demo dates are relative to an anchor day. Roll it forward every two weeks so the
    // fictional calendar never ages into the past (shows 3–12 weeks out stay upcoming).
    let anchor = (await db.prepare("SELECT value FROM meta WHERE key = 'anchor'").first())?.value;
    if (!anchor || now - Number(anchor) > 14 * DAY) {
      anchor = String(now);
      await db.prepare("INSERT INTO meta (key, value) VALUES ('anchor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(anchor).run();
    }
    shows.push(...mock.fetchConcerts(Number(anchor)));
  }

  if (live) {
    const isJb = live.name === 'jambase';
    const cursorKey = isJb ? 'jb_cursor' : 'tm_cursor';
    let tasks, next = null;
    if (only) {
      tasks = [...(only.cities ?? []).map((c) => ({ kind: 'near', ...c })), ...(only.artists ?? []).map((name) => ({ kind: 'artist', name }))]
        .slice(0, isJb ? JB_ON_DEMAND_MAX : 10);
    } else {
      const budget = isJb ? Number(env.JB_CALLS_PER_RUN ?? JB_CALLS_PER_RUN) : Number(env.TM_CALLS_PER_RUN ?? TM_CALLS_PER_RUN);
      ({ tasks, next } = await rotationTasks(db, budget, cursorKey));
    }

    // JamBase daily cap, so the free monthly quota is never exceeded (overage is billed, not blocked).
    let day;
    if (isJb) {
      day = new Date(now).toISOString().slice(0, 10);
      const [d, n] = ((await db.prepare("SELECT value FROM meta WHERE key = 'jb_calls'").first())?.value ?? '').split(':');
      const used = d === day ? Number(n) || 0 : 0;
      const left = Math.max(0, Number(env.JB_DAILY_LIMIT ?? JB_DAILY_LIMIT) - used);
      if (tasks.length > left) { stats.capped = tasks.length - left; tasks = tasks.slice(0, left); next = null; }
    }

    for (const t of tasks) {
      try {
        stats.calls++;
        shows.push(...(t.kind === 'artist'
          ? await live.eventsForArtist(t.name, now)
          : await live.eventsNear(t.lat, t.lon, t.radius, now, isJb ? 40 : TM_PAGE_SIZE)));
      } catch (err) {
        stats.errors++;
        console.error(`${live.name} unavailable, keeping last saved data:`, err.message);
      }
    }
    if (next != null) await db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(cursorKey, String(next)).run();
    // Atomic add, so background fetches finishing at the same time don't lose each other's counts.
    if (isJb && stats.calls) {
      await db.prepare(`INSERT INTO meta (key, value) VALUES ('jb_calls', ?1 || ':' || CAST(?2 AS INTEGER))
        ON CONFLICT(key) DO UPDATE SET value = CASE WHEN substr(value, 1, 10) = ?1
          THEN ?1 || ':' || CAST(CAST(substr(value, 12) AS INTEGER) + ?2 AS INTEGER) ELSE excluded.value END`).bind(day, stats.calls).run();
    }
  }

  const stmts = upsertStatements(db, shows);
  for (let i = 0; i < stmts.length; i += BATCH_CHUNK) await db.batch(stmts.slice(i, i + BATCH_CHUNK)); // a batch = one D1 query
  stats.refreshed = shows.length;
  return stats;
}
