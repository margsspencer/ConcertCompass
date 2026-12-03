import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import worker from '../src/index.js';

// A local in-memory D1 (workerd SQLite). Nothing is saved to disk and the real database is never touched.
export async function openDb() {
  const proxy = await getPlatformProxy({ persist: false, remoteBindings: false, envFiles: [] });
  const db = proxy.env.DB;
  const dir = join(import.meta.dirname, '..', 'migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, file), 'utf8').replace(/--.*$/gm, '').replace(/\n/g, ' ');
    await db.exec(sql);
  }
  return { db, dispose: () => proxy.dispose() };
}

// Empty every table except cities (the migration seeds those), so each test starts from the same state.
export async function resetDb(db) {
  const tables = ['alerts', 'saved_concerts', 'oauth_states', 'sessions', 'user_artists', 'concerts', 'venues', 'artists', 'users', 'meta'];
  await db.batch([...tables.map((t) => db.prepare(`DELETE FROM ${t}`)), db.prepare('DELETE FROM cities WHERE id > 14')]);
}

// One local D1 per test file, emptied before every test. Mocks are undone after every test.
export function useDb() {
  let ctx;
  beforeAll(async () => { ctx = await openDb(); });
  afterAll(() => ctx.dispose());
  beforeEach(() => resetDb(ctx.db));
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  return () => ctx.db;
}

// waitUntil work (background Ticketmaster fetches) is collected so a test can wait for it.
export function makeCtx() {
  const pending = [];
  return { waitUntil: (p) => pending.push(p), done: () => Promise.all(pending) };
}

/** A browser stand-in: keeps the session cookie between calls like a real browser would. */
export function client(env, origin = 'https://cc.test') {
  let cookie = '';
  const ctx = makeCtx();
  const call = async (method, path, body) => {
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const res = await worker.fetch(new Request(origin + path, {
      method, headers, redirect: 'manual',
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }), env, ctx);
    const set = res.headers.get('Set-Cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    return res;
  };
  return { call, ctx, json: async (...a) => (await call(...a)).json() };
}

/** Registers a fan and sets their city (Winston-Salem), radius and price ceiling. */
export async function signedIn(env, prefs = { city_id: 1, radius_miles: 100, price_ceiling: 60 }) {
  const c = client(env);
  await c.call('POST', '/api/auth/register', { email: `fan${Math.random().toString(36).slice(2)}@example.com`, password: 'hunter2hunter2' });
  if (prefs) await c.call('PATCH', '/api/me/preferences', prefs);
  return c;
}

/** Finds a demo concert by artist and venue from the "everywhere" list. */
export async function concertId(c, artist, venue) {
  const all = await c.json('GET', '/api/concerts?scope=all');
  return all.find((x) => x.artist === artist && (!venue || x.venue === venue))?.id;
}
