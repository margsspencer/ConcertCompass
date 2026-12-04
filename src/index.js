import { hashPassword, timingSafeEqual, createSession, userFromRequest, destroySession, sessionCookie, clearCookie } from './auth.js';
import { runAlertEngine, refreshConcerts } from './alerts.js';
import { haversineMiles } from './geo.js';
import { getSources, resolveTicketUrl, sourceOf, mock } from './providers/index.js';
import * as spotify from './spotify.js';

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const fail = (status, error) => json({ error }, status);

const SMALL_VENUE_CAPACITY = 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---- shared queries --------------------------------------------------------

const CONCERT_SELECT = `
  SELECT c.id, c.external_id, c.starts_at, c.onsale_at, c.status, c.price_min, c.ticket_url,
         a.id AS artist_id, a.name AS artist, a.genre, v.name AS venue, v.capacity, ct.name AS city, ct.state,
         COALESCE(v.lat, ct.lat) AS lat, COALESCE(v.lon, ct.lon) AS lon,
         EXISTS (SELECT 1 FROM user_artists ua WHERE ua.user_id = :uid AND ua.artist_id = a.id) AS flagged,
         (SELECT remind_days FROM saved_concerts s WHERE s.user_id = :uid AND s.concert_id = c.id) AS saved_remind_days
  FROM concerts c JOIN artists a ON a.id = c.artist_id JOIN venues v ON v.id = c.venue_id JOIN cities ct ON ct.id = v.city_id`;

async function userCity(db, user) {
  return user.city_id ? db.prepare('SELECT * FROM cities WHERE id = ?').bind(user.city_id).first() : null;
}

/** Loads all upcoming concerts shaped for the client, with distance from the user's city. */
async function loadConcerts(db, user, now) {
  // D1 has no named params with reuse; inline the uid as an integer (it comes from our own session row).
  const sql = CONCERT_SELECT.replaceAll(':uid', String(Number(user.id))) + ' WHERE c.starts_at > ? ORDER BY c.starts_at';
  const { results } = await db.prepare(sql).bind(now).all();
  const home = await userCity(db, user);
  return results.map((r) => ({
    id: r.id, artist: r.artist, artist_id: r.artist_id, genre: r.genre, venue: r.venue, small_venue: r.capacity != null && r.capacity < SMALL_VENUE_CAPACITY,
    city: `${r.city}, ${r.state}`, starts_at: r.starts_at, onsale_at: r.onsale_at, status: r.status,
    on_sale: r.onsale_at != null && r.onsale_at <= now && r.status === 'scheduled',
    price_min: r.price_min, ticket_url: r.ticket_url, flagged: !!r.flagged, saved: r.saved_remind_days != null,
    remind_days: r.saved_remind_days, source: sourceOf(r.external_id),
    distance_miles: home ? Math.round(haversineMiles(home.lat, home.lon, r.lat, r.lon)) : null,
  }));
}

const publicUser = async (db, u) => ({
  id: u.id, email: u.email, city_id: u.city_id, radius_miles: u.radius_miles, price_ceiling: u.price_ceiling,
  email_alerts: !!u.email_alerts, streaming_provider: u.streaming_provider,
});

async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}

// ---- artists ---------------------------------------------------------------

async function flagArtist(db, userId, name, genre, source, now) {
  await db.prepare('INSERT OR IGNORE INTO artists (name, genre) VALUES (?, ?)').bind(name, genre || null).run();
  const artist = await db.prepare('SELECT * FROM artists WHERE name = ?').bind(name).first();
  if (genre && !artist.genre) await db.prepare('UPDATE artists SET genre = ? WHERE id = ?').bind(genre, artist.id).run();
  await db.prepare('INSERT OR IGNORE INTO user_artists (user_id, artist_id, source, created_at) VALUES (?, ?, ?, ?)')
    .bind(userId, artist.id, source, now).run();
  return artist;
}

/** Flags many artists in one D1 batch (the free plan allows 50 queries per request). */
async function flagArtists(db, userId, artists, source, now) {
  const stmts = [];
  for (const a of artists) {
    stmts.push(db.prepare('INSERT OR IGNORE INTO artists (name, genre) VALUES (?, ?)').bind(a.name, a.genre ?? null));
    if (a.genre) stmts.push(db.prepare('UPDATE artists SET genre = ? WHERE name = ? AND genre IS NULL').bind(a.genre, a.name));
    stmts.push(db.prepare(
      `INSERT OR IGNORE INTO user_artists (user_id, artist_id, source, created_at)
       VALUES (?, (SELECT id FROM artists WHERE name = ?), ?, ?)`).bind(userId, a.name, source, now));
  }
  stmts.push(db.prepare('UPDATE users SET streaming_provider = ? WHERE id = ?').bind(source, userId));
  await db.batch(stmts);
}

const listUserArtists = async (db, userId) =>
  (await db.prepare(
    `SELECT a.id, a.name, a.genre, ua.source FROM user_artists ua JOIN artists a ON a.id = ua.artist_id
     WHERE ua.user_id = ? ORDER BY a.name`).bind(userId).all()).results;

// ---- router ----------------------------------------------------------------

async function handle(request, env, now, ctx) {
  const db = env.DB;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const secure = url.protocol === 'https:';
  const m = (re) => re.exec(path);

  if (path === '/api/health') return json({ ok: true });

  // Seed concert data on first use so a fresh database works immediately.
  const seeded = await db.prepare('SELECT 1 FROM concerts LIMIT 1').first();
  if (!seeded) await refreshConcerts(env, now);

  // ---- auth (public)
  if (path === '/api/auth/register' && method === 'POST') {
    const b = await readBody(request);
    if (!b || !EMAIL_RE.test((b.email ?? '').trim())) return fail(400, 'Enter a valid email address.');
    if (typeof b.password !== 'string' || b.password.length < 8) return fail(400, 'Password must be at least 8 characters.');
    const email = b.email.trim().toLowerCase();
    if (await db.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) return fail(409, 'An account with that email already exists.');
    const { hash, salt } = await hashPassword(b.password);
    const { meta } = await db.prepare('INSERT INTO users (email, password_hash, salt, created_at) VALUES (?, ?, ?, ?)')
      .bind(email, hash, salt, now).run();
    const token = await createSession(db, meta.last_row_id, now);
    return json({ ok: true }, 201, { 'Set-Cookie': sessionCookie(token, secure) });
  }
  if (path === '/api/auth/login' && method === 'POST') {
    const b = await readBody(request);
    const user = b && typeof b.email === 'string' && typeof b.password === 'string'
      ? await db.prepare('SELECT * FROM users WHERE email = ?').bind(b.email.trim().toLowerCase()).first() : null;
    // Always hash so response time doesn't reveal whether the email exists.
    const { hash } = await hashPassword(b?.password ?? '', user?.salt);
    if (!user || !timingSafeEqual(hash, user.password_hash)) return fail(401, 'Incorrect email or password.');
    const token = await createSession(db, user.id, now);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(token, secure) });
  }
  // Spotify sends the fan back here. Public route: the one-time state identifies the user, because
  // locally the sign-in returns on 127.0.0.1 where the localhost session cookie isn't sent.
  if (path === spotify.CALLBACK_PATH && method === 'GET') {
    const back = (origin, query) => Response.redirect(`${origin}/?${new URLSearchParams(query)}#artists`, 302);
    try {
      const { userId, returnTo, artists } = await spotify.finish(env, db, url.searchParams, now);
      await flagArtists(db, userId, artists, 'spotify', now);
      if (artists.length && getSources(env).live) ctx.waitUntil(refreshConcerts(env, Date.now(), { artists: artists.map((a) => a.name) }).catch((e) => console.error(e)));
      return back(returnTo, { spotify: 'linked', n: String(artists.length) });
    } catch (err) {
      console.error('spotify link failed:', err.message);
      return back(err.returnTo ?? url.origin, { spotify: err.code ?? 'error' });
    }
  }
  if (path === '/api/cities' && method === 'GET') {
    return json((await db.prepare('SELECT id, name, state, population FROM cities ORDER BY name').all()).results);
  }

  // ---- everything below requires a session
  const session = await userFromRequest(db, request, now);
  if (!session) return fail(401, 'Please log in.');
  const user = session.user;

  if (path === '/api/auth/logout' && method === 'POST') {
    await destroySession(db, session.token);
    return json({ ok: true }, 200, { 'Set-Cookie': clearCookie(secure) });
  }
  if (path === '/api/me' && method === 'GET') {
    return json({ user: await publicUser(db, user), artists: await listUserArtists(db, user.id), features: { spotify_oauth: !!env.SPOTIFY_CLIENT_ID, concert_source: getSources(env).live?.name ?? null } });
  }
  // Fetch real shows right away instead of waiting for the hourly run (no-op without a Ticketmaster key).
  const fetchSoon = (only) => { if (getSources(env).live) ctx.waitUntil(refreshConcerts(env, Date.now(), only).catch((e) => console.error(e))); };

  if (path === '/api/me/preferences' && method === 'PATCH') {
    const b = await readBody(request);
    if (!b) return fail(400, 'Invalid request.');
    const next = { city_id: user.city_id, radius_miles: user.radius_miles, price_ceiling: user.price_ceiling, email_alerts: user.email_alerts };
    if ('city_id' in b) {
      if (!(await db.prepare('SELECT 1 FROM cities WHERE id = ?').bind(b.city_id).first())) return fail(400, 'Unknown city.');
      next.city_id = b.city_id;
    }
    if ('radius_miles' in b) {
      if (!Number.isInteger(b.radius_miles) || b.radius_miles < 1 || b.radius_miles > 3000) return fail(400, 'Radius must be 1–3000 miles.');
      next.radius_miles = b.radius_miles;
    }
    if ('price_ceiling' in b) {
      if (b.price_ceiling !== null && !(typeof b.price_ceiling === 'number' && b.price_ceiling >= 0)) return fail(400, 'Price ceiling must be a positive number or empty.');
      next.price_ceiling = b.price_ceiling;
    }
    if ('email_alerts' in b) next.email_alerts = b.email_alerts ? 1 : 0;
    await db.prepare('UPDATE users SET city_id = ?, radius_miles = ?, price_ceiling = ?, email_alerts = ? WHERE id = ?')
      .bind(next.city_id, next.radius_miles, next.price_ceiling, next.email_alerts, user.id).run();
    if (next.city_id && (next.city_id !== user.city_id || next.radius_miles !== user.radius_miles)) {
      const c = await db.prepare('SELECT lat, lon FROM cities WHERE id = ?').bind(next.city_id).first();
      fetchSoon({ cities: [{ lat: c.lat, lon: c.lon, radius: next.radius_miles }] });
    }
    return json({ user: await publicUser(db, { ...user, ...next }) });
  }

  // ---- flagged artists
  if (path === '/api/me/artists' && method === 'POST') {
    const b = await readBody(request);
    const name = typeof b?.name === 'string' ? b.name.trim().slice(0, 80) : '';
    if (!name) return fail(400, 'Artist name is required.');
    const genre = typeof b.genre === 'string' ? b.genre.trim().toLowerCase().slice(0, 40) : null;
    await flagArtist(db, user.id, name, genre, 'manual', now);
    fetchSoon({ artists: [name] });
    return json({ artists: await listUserArtists(db, user.id) }, 201);
  }
  let r;
  if ((r = m(/^\/api\/me\/artists\/(\d+)$/))) {
    const id = Number(r[1]);
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM user_artists WHERE user_id = ? AND artist_id = ?').bind(user.id, id).run();
      return json({ artists: await listUserArtists(db, user.id) });
    }
    if (method === 'PATCH') {
      const b = await readBody(request);
      const genre = typeof b?.genre === 'string' ? b.genre.trim().toLowerCase().slice(0, 40) : null;
      if (!(await db.prepare('SELECT 1 FROM user_artists WHERE user_id = ? AND artist_id = ?').bind(user.id, id).first())) return fail(404, 'Not found.');
      await db.prepare('UPDATE artists SET genre = ? WHERE id = ?').bind(genre, id).run();
      return json({ artists: await listUserArtists(db, user.id) });
    }
  }

  // Autocomplete for adding an artist: names we already know, plus Ticketmaster's when a key is set.
  if (path === '/api/artists/search' && method === 'GET') {
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
    if (q.length < 2) return json([]);
    const { results } = await db.prepare("SELECT name FROM artists WHERE name LIKE ? ORDER BY name LIKE ? DESC, name LIMIT 6")
      .bind(`%${q}%`, `${q}%`).all();
    const names = results.map((a) => a.name);
    const { tm } = getSources(env);
    if (tm && names.length < 6) {
      try { names.push(...(await tm.searchArtists(q))); } catch (err) { console.error('artist search:', err.message); }
    }
    const seen = new Set();
    return json(names.filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase())).slice(0, 6));
  }

  // ---- streaming
  // Real Spotify sign-in when SPOTIFY_CLIENT_ID is set; the POST below is the demo link (Apple Music, or no client id).
  if (path === '/api/me/streaming/spotify/start' && method === 'GET') {
    if (!env.SPOTIFY_CLIENT_ID) return fail(404, 'Spotify sign-in is not configured.');
    return Response.redirect(await spotify.startUrl(env, db, user.id, url.origin, now), 302);
  }
  if (path === '/api/me/streaming' && method === 'POST') {
    const b = await readBody(request);
    if (!['spotify', 'apple'].includes(b?.provider)) return fail(400, 'Unknown streaming service.');
    const top = mock.topArtists(b.provider);
    await flagArtists(db, user.id, top, b.provider, now);
    fetchSoon({ artists: top.map((a) => a.name) });
    return json({ artists: await listUserArtists(db, user.id), streaming_provider: b.provider });
  }
  if (path === '/api/me/streaming' && method === 'DELETE') {
    // Listening data is used only for matching: delete everything imported on disconnect.
    await db.prepare("DELETE FROM user_artists WHERE user_id = ? AND source != 'manual'").bind(user.id).run();
    await db.prepare('UPDATE users SET streaming_provider = NULL WHERE id = ?').bind(user.id).run();
    return json({ artists: await listUserArtists(db, user.id), streaming_provider: null });
  }

  // ---- concerts
  if (path === '/api/concerts' && method === 'GET') {
    let list = await loadConcerts(db, user, now);
    if (url.searchParams.get('scope') !== 'all') {
      list = list.filter((c) => c.distance_miles != null && c.distance_miles <= user.radius_miles);
    }
    return json(list.filter((c) => c.status !== 'cancelled' || c.saved));
  }
  if (path === '/api/recommendations' && method === 'GET') {
    const [all, mine] = [await loadConcerts(db, user, now), await listUserArtists(db, user.id)];
    const genres = new Set(mine.map((a) => a.genre).filter(Boolean));
    const nearby = all.filter((c) => c.status === 'scheduled' && c.distance_miles != null && c.distance_miles <= user.radius_miles && !c.flagged);
    return json({
      similar: nearby.filter((c) => genres.has(c.genre)),
      small_venues: nearby.filter((c) => c.small_venue),
    });
  }

  // ---- saved concerts
  if (path === '/api/saved' && method === 'GET') {
    return json((await loadConcerts(db, user, now)).filter((c) => c.saved));
  }
  if ((r = m(/^\/api\/saved\/(\d+)$/))) {
    const id = Number(r[1]);
    if (method === 'PUT') {
      const b = (await readBody(request)) ?? {};
      const days = b.remind_days ?? 7;
      if (!Number.isInteger(days) || days < 1 || days > 90) return fail(400, 'Reminder lead time must be 1–90 days.');
      if (!(await db.prepare('SELECT 1 FROM concerts WHERE id = ?').bind(id).first())) return fail(404, 'Concert not found.');
      await db.prepare(
        `INSERT INTO saved_concerts (user_id, concert_id, remind_days) VALUES (?, ?, ?)
         ON CONFLICT(user_id, concert_id) DO UPDATE SET remind_days = excluded.remind_days`).bind(user.id, id, days).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await db.prepare('DELETE FROM saved_concerts WHERE user_id = ? AND concert_id = ?').bind(user.id, id).run();
      return json({ ok: true });
    }
  }

  // ---- alerts
  if (path === '/api/alerts' && method === 'GET') {
    const { results } = await db.prepare(
      `SELECT al.id, al.kind, al.distance_miles, al.price_note, al.ticket_url, al.email_status, al.link_reported, al.created_at,
              a.name AS artist, v.name AS venue, ct.name || ', ' || ct.state AS city, c.starts_at, c.status
       FROM alerts al JOIN concerts c ON c.id = al.concert_id JOIN artists a ON a.id = c.artist_id
       JOIN venues v ON v.id = c.venue_id JOIN cities ct ON ct.id = v.city_id
       WHERE al.user_id = ? ORDER BY al.created_at DESC, al.id DESC`).bind(user.id).all();
    return json(results);
  }
  if ((r = m(/^\/api\/alerts\/(\d+)\/report-link$/)) && method === 'POST') {
    const alert = await db.prepare(
      'SELECT al.id, al.concert_id, c.external_id FROM alerts al JOIN concerts c ON c.id = al.concert_id WHERE al.id = ? AND al.user_id = ?')
      .bind(Number(r[1]), user.id).first();
    if (!alert) return fail(404, 'Alert not found.');
    let fresh;
    try { fresh = await resolveTicketUrl(getSources(env), alert.external_id); }
    catch { return fail(502, 'Could not reach the ticket seller. Try again later.'); }
    await db.prepare('UPDATE concerts SET ticket_url = ? WHERE id = ?').bind(fresh, alert.concert_id).run();
    await db.prepare('UPDATE alerts SET ticket_url = ?, link_reported = 1 WHERE concert_id = ?').bind(fresh, alert.concert_id).run();
    return json({ ticket_url: fresh });
  }

  // ---- demo controls
  if (path.startsWith('/api/dev/')) {
    if (env.DEMO_MODE !== 'true') return fail(404, 'Not found.');
    if (path === '/api/dev/status' && method === 'GET') return json({ demo: true, ticketmaster: !!getSources(env).tm, jambase: !!getSources(env).jb });
    if (path === '/api/dev/run-engine' && method === 'POST') return json(await runAlertEngine(env, now));
    if (path === '/api/dev/refresh' && method === 'POST') return json(await refreshConcerts(env, now));
    if (path === '/api/dev/simulate' && method === 'POST') {
      const b = await readBody(request);
      const id = Number(b?.concert_id);
      const concert = await db.prepare('SELECT external_id FROM concerts WHERE id = ?').bind(id).first();
      if (!concert) return fail(404, 'Concert not found.');
      if (b.action === 'onsale') await db.prepare("UPDATE concerts SET onsale_at = ?, status = 'scheduled' WHERE id = ?").bind(now, id).run();
      else if (b.action === 'cancel') await db.prepare("UPDATE concerts SET status = 'cancelled' WHERE id = ?").bind(id).run();
      else if (b.action === 'price-posted') await db.prepare('UPDATE concerts SET price_min = 45 WHERE id = ? AND price_min IS NULL').bind(id).run();
      else if (b.action === 'seller-down') await db.prepare("INSERT INTO meta (key, value) VALUES ('seller_down', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(concert.external_id).run();
      else if (b.action === 'seller-up') await db.prepare("DELETE FROM meta WHERE key = 'seller_down'").run();
      else return fail(400, 'Unknown action.');
      return json({ stats: await runAlertEngine(env, now) });
    }
  }

  return fail(404, 'Not found.');
}

export default {
  async fetch(request, env, ctx) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await handle(request, env, Date.now(), ctx);
    } catch (err) {
      console.error(err);
      return fail(500, 'Something went wrong.');
    }
  },
  // Hourly cron: refresh concert data, then run the alert engine.
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      console.log('refresh', await refreshConcerts(env));
      console.log('alert engine', await runAlertEngine(env));
    })());
  },
};
