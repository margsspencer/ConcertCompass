import { haversineMiles } from './geo.js';
import * as provider from './providers/mock.js';

const DAY = 86400000;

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
         a.name AS artist, v.name AS venue, ct.name AS venue_city, ct.lat AS venue_lat, ct.lon AS venue_lon,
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
export async function runAlertEngine(db, now = Date.now()) {
  const stats = { onsale: 0, held: 0, skipped: 0, reminders: 0, updates: 0 };
  const down = new Set(
    ((await db.prepare("SELECT value FROM meta WHERE key = 'seller_down'").first())?.value ?? '').split(',').filter(Boolean));

  // 1. On-sale alerts. Verify each concert with the seller once per run.
  const { results: rows } = await db.prepare(CANDIDATES_SQL).bind(now, now).all();
  const verified = new Map();
  for (const row of rows) {
    const d = decideOnSale(row, now);
    if (!d.send) { stats.skipped++; continue; }
    if (!verified.has(row.external_id)) verified.set(row.external_id, provider.confirmAvailability(row.external_id, down));
    const seller = verified.get(row.external_id);
    if (!seller.reachable || !seller.available) { stats.held++; continue; } // 5a: hold, retry next run
    const status = deliver(row, `Tickets on sale: ${row.artist}`, row.ticket_url);
    await insertAlert(db, { ...row, kind: 'onsale', distance: d.distance, priceNote: d.priceNote, email_status: status, now });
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

/** Upserts provider data. On provider failure keeps last saved data (1a). */
export async function refreshConcerts(db, now = Date.now()) {
  let shows;
  try {
    let anchor = (await db.prepare("SELECT value FROM meta WHERE key = 'anchor'").first())?.value;
    if (!anchor) {
      anchor = String(now);
      await db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('anchor', ?)").bind(anchor).run();
    }
    shows = provider.fetchConcerts(Number(anchor));
  } catch (err) {
    console.error('concert provider unavailable, keeping last saved data', err);
    return { refreshed: 0, error: true };
  }
  const cities = new Map((await db.prepare('SELECT id, name FROM cities').all()).results.map((c) => [c.name, c.id]));
  for (const s of shows) {
    await db.prepare('INSERT OR IGNORE INTO artists (name, genre) VALUES (?, ?)').bind(s.artist, s.genre).run();
    await db.prepare('INSERT OR IGNORE INTO venues (name, city_id, capacity) VALUES (?, ?, ?)').bind(s.venue, cities.get(s.city), s.capacity).run();
    await db.prepare(
      `INSERT INTO concerts (external_id, artist_id, venue_id, starts_at, onsale_at, status, price_min, ticket_url)
       VALUES (?, (SELECT id FROM artists WHERE name = ?), (SELECT id FROM venues WHERE name = ?), ?, ?, ?, ?, ?)
       ON CONFLICT(external_id) DO UPDATE SET starts_at = excluded.starts_at, onsale_at = excluded.onsale_at,
         status = excluded.status, price_min = excluded.price_min, ticket_url = excluded.ticket_url`)
      .bind(s.external_id, s.artist, s.venue, s.starts_at, s.onsale_at, s.status, s.price_min, s.ticket_url).run();
  }
  return { refreshed: shows.length };
}
