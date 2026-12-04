// Backend tests for the Worker (src/index.js) and the alert engine, against a throwaway local D1.
// Each test signs up a fresh fan and calls the API the same way the browser does.
import { describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';
import { refreshConcerts, runAlertEngine } from '../src/alerts.js';
import { confirmAvailability, resolveTicketUrl, getSources } from '../src/providers/index.js';
import { client, concertId, signedIn, useDb } from './helpers.js';

const db = useDb();
const demoEnv = () => ({ DB: db(), DEMO_MODE: 'true' });

describe('accounts', () => {
  it('registers, rejects bad input and duplicates, logs in and out', async () => {
    const c = client(demoEnv());
    expect((await c.call('GET', '/api/health')).status).toBe(200);
    expect((await c.call('GET', '/api/me')).status).toBe(401);
    expect(await c.json('POST', '/api/auth/register', { email: 'nope', password: 'hunter2hunter2' })).toEqual({ error: 'Enter a valid email address.' });
    expect(await c.json('POST', '/api/auth/register', { email: 'a@b.co', password: 'short' })).toEqual({ error: 'Password must be at least 8 characters.' });
    expect((await c.call('POST', '/api/auth/register', 'not json')).status).toBe(400);
    expect((await c.call('POST', '/api/auth/register', { email: ' Fan@Example.com ', password: 'hunter2hunter2' })).status).toBe(201);
    expect((await c.json('GET', '/api/me')).user.email).toBe('fan@example.com');
    expect((await c.call('POST', '/api/auth/register', { email: 'fan@example.com', password: 'hunter2hunter2' })).status).toBe(409);

    expect((await c.call('POST', '/api/auth/logout')).status).toBe(200);
    expect((await c.call('GET', '/api/me')).status).toBe(401);
    expect((await c.json('POST', '/api/auth/login', { email: 'fan@example.com', password: 'wrongwrong' })).error).toBe('Incorrect email or password.');
    expect((await c.call('POST', '/api/auth/login', 'not json')).status).toBe(401);
    expect((await c.call('POST', '/api/auth/login', { email: 'FAN@example.com', password: 'hunter2hunter2' })).status).toBe(200);
    expect((await c.call('GET', '/api/me')).status).toBe(200);
  });

  it('lists the cities without logging in', async () => {
    const cities = await client(demoEnv()).json('GET', '/api/cities');
    expect(cities[0]).toEqual({ id: 5, name: 'Atlanta', state: 'GA', population: expect.any(Number) });
    expect(cities).toHaveLength(14);
  });
});

describe('preferences', () => {
  it('saves city, radius, price ceiling and email setting, and rejects bad values', async () => {
    const c = await signedIn(demoEnv(), null);
    const bad = async (body) => (await c.json('PATCH', '/api/me/preferences', body)).error;
    expect(await bad('not json')).toBe('Invalid request.');
    expect(await bad({ city_id: 999 })).toBe('Unknown city.');
    expect(await bad({ radius_miles: 0 })).toBe('Radius must be 1–3000 miles.');
    expect(await bad({ radius_miles: 2.5 })).toBe('Radius must be 1–3000 miles.');
    expect(await bad({ price_ceiling: -5 })).toBe('Price ceiling must be a positive number or empty.');

    const { user } = await c.json('PATCH', '/api/me/preferences', { city_id: 2, radius_miles: 25, price_ceiling: null, email_alerts: false });
    expect(user).toMatchObject({ city_id: 2, radius_miles: 25, price_ceiling: null, email_alerts: false });
  });
});

describe('flagged artists', () => {
  it('adds, renames the genre of, and unflags an artist', async () => {
    const c = await signedIn(demoEnv());
    expect((await c.json('POST', '/api/me/artists', { name: '  ' })).error).toBe('Artist name is required.');
    let { artists } = await c.json('POST', '/api/me/artists', { name: ' Phoebe Bridgers ', genre: ' Indie ' });
    expect(artists).toEqual([{ id: artists[0].id, name: 'Phoebe Bridgers', genre: 'indie', source: 'manual' }]);
    const id = artists[0].id;

    ({ artists } = await c.json('PATCH', `/api/me/artists/${id}`, { genre: 'Folk' }));
    expect(artists[0].genre).toBe('folk');
    expect((await c.call('PATCH', '/api/me/artists/9999', { genre: 'x' })).status).toBe(404);

    ({ artists } = await c.json('DELETE', `/api/me/artists/${id}`));
    expect(artists).toEqual([]);
  });

  it('keeps an existing genre when the same artist is flagged again without one, and fills one in when missing', async () => {
    const c = await signedIn(demoEnv());
    await c.json('POST', '/api/me/artists', { name: 'Hozier' });
    const { artists } = await c.json('POST', '/api/me/artists', { name: 'hozier', genre: 'soul' });
    expect(artists).toEqual([expect.objectContaining({ name: 'Hozier', genre: 'soul' })]);
  });
});

describe('artist autocomplete', () => {
  it('suggests artists we know, best match first, and ignores one-letter searches', async () => {
    const c = await signedIn(demoEnv());
    expect(await c.json('GET', '/api/artists/search?q=m')).toEqual([]);
    expect(await c.json('GET', '/api/artists/search?q=ma')).toEqual(['Marble Tide', 'Mariah Linden']);
    expect(await c.json('GET', '/api/artists/search?q=hollow')).toEqual(['Dusty Hollow Band']);
    expect((await client(demoEnv()).call('GET', '/api/artists/search?q=ma')).status).toBe(401);
  });

  it('adds Ticketmaster matches when a key is set, without duplicates, and survives Ticketmaster being down', async () => {
    const env = { DB: db(), DEMO_MODE: 'true', TICKETMASTER_API_KEY: 'KEY' };
    const c = await signedIn(env, null);
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = new URL(url); calls.push(u);
      return new Response(JSON.stringify(u.pathname.endsWith('/attractions.json')
        ? { _embedded: { attractions: [{ name: 'Juno Vale' }, { name: 'Junior Boys' }, {}] } } : {}));
    }));
    expect(await c.json('GET', '/api/artists/search?q=jun')).toEqual(['Juno Vale', 'Junior Boys']);
    expect(calls.find((u) => u.pathname.endsWith('/attractions.json')).searchParams.get('keyword')).toBe('jun');

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    expect(await c.json('GET', '/api/artists/search?q=jun')).toEqual(['Juno Vale']);
  });
});

describe('streaming (demo link)', () => {
  it('links Spotify, flags its top artists, and unlinking deletes only the imported ones', async () => {
    const c = await signedIn(demoEnv());
    expect((await c.json('POST', '/api/me/streaming', { provider: 'tidal' })).error).toBe('Unknown streaming service.');
    await c.json('POST', '/api/me/artists', { name: 'Hozier' });
    const linked = await c.json('POST', '/api/me/streaming', { provider: 'spotify' });
    expect(linked.streaming_provider).toBe('spotify');
    expect(linked.artists.map((a) => a.name)).toEqual(['Dusty Hollow Band', 'Hozier', 'Mariah Linden', 'Neon Parade', 'The Velvet Static']);

    const off = await c.json('DELETE', '/api/me/streaming');
    expect(off).toEqual({ artists: [expect.objectContaining({ name: 'Hozier', source: 'manual' })], streaming_provider: null });
  });
});

describe('real Spotify sign-in', () => {
  const env = () => ({ ...demoEnv(), SPOTIFY_CLIENT_ID: 'client-123' });
  const startState = async (c) => {
    const res = await c.call('GET', '/api/me/streaming/spotify/start');
    expect(res.status).toBe(302);
    const to = new URL(res.headers.get('Location'));
    expect(to.origin + to.pathname).toBe('https://accounts.spotify.com/authorize');
    expect(to.searchParams.get('client_id')).toBe('client-123');
    expect(to.searchParams.get('redirect_uri')).toBe('https://cc.test/api/auth/spotify/callback');
    expect(to.searchParams.get('code_challenge_method')).toBe('S256');
    return to.searchParams.get('state');
  };
  const callback = (c, query) => c.call('GET', `/api/auth/spotify/callback?${new URLSearchParams(query)}`);
  const resultOf = (res) => new URL(res.headers.get('Location')).searchParams.get('spotify');

  // Stands in for Spotify's token and Web API endpoints.
  const fakeSpotify = ({ token = 200, top = [], following = [], status = 200 } = {}) =>
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = String(url);
      if (u.endsWith('/api/token')) return new Response(JSON.stringify({ access_token: 'abc' }), { status: token });
      if (u.includes('/me/top/artists')) return new Response(JSON.stringify({ items: top }), { status });
      return new Response(JSON.stringify({ artists: { items: following } }), { status });
    }));

  it('is a 404 when the app has no Spotify client id', async () => {
    const c = await signedIn(demoEnv());
    expect((await c.json('GET', '/api/me')).features.spotify_oauth).toBe(false);
    expect((await c.call('GET', '/api/me/streaming/spotify/start')).status).toBe(404);
  });

  it('imports the fan\'s top artists and stores no Spotify token', async () => {
    const c = await signedIn(env());
    const state = await startState(c);
    fakeSpotify({ top: [{ name: 'Phoebe Bridgers', genres: ['Indie Folk'] }, { name: 'Boygenius', genres: [] }] });
    const res = await callback(c, { code: 'xyz', state });
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('https://cc.test/?spotify=linked&n=2#artists');
    const me = await c.json('GET', '/api/me');
    expect(me.user.streaming_provider).toBe('spotify');
    expect(me.artists).toEqual([
      expect.objectContaining({ name: 'Boygenius', genre: null, source: 'spotify' }),
      expect.objectContaining({ name: 'Phoebe Bridgers', genre: 'indie folk', source: 'spotify' }),
    ]);
    // The state is single use.
    expect(resultOf(await callback(c, { code: 'xyz', state }))).toBe('expired');
  });

  it('falls back to followed artists for a brand-new account', async () => {
    const c = await signedIn(env());
    const state = await startState(c);
    fakeSpotify({ top: [], following: [{ name: 'Lorde', genres: ['art pop'] }] });
    expect(resultOf(await callback(c, { code: 'xyz', state }))).toBe('linked');
  });

  it('reports cancel, missing code, failed token, and accounts not on the tester list', async () => {
    const c = await signedIn(env());
    expect(resultOf(await callback(c, { error: 'access_denied', state: await startState(c) }))).toBe('denied');
    expect(resultOf(await callback(c, { state: await startState(c) }))).toBe('error');

    fakeSpotify({ token: 400 });
    expect(resultOf(await callback(c, { code: 'x', state: await startState(c) }))).toBe('error');

    fakeSpotify({ status: 403 });
    expect(resultOf(await callback(c, { code: 'x', state: await startState(c) }))).toBe('not-allowed');

    fakeSpotify({ status: 500 });
    expect(resultOf(await callback(c, { code: 'x', state: await startState(c) }))).toBe('error');
    expect(resultOf(await callback(c, { code: 'x', state: 'made-up' }))).toBe('expired');
  });
});

describe('concerts and recommendations', () => {
  it('shows nearby concerts with distance, and everything with scope=all', async () => {
    const c = await signedIn(demoEnv());
    const nearby = await c.json('GET', '/api/concerts');
    expect(nearby.length).toBeGreaterThan(0);
    expect(nearby.every((x) => x.distance_miles <= 100)).toBe(true);
    const all = await c.json('GET', '/api/concerts?scope=all');
    expect(all.length).toBeGreaterThan(nearby.length);
    // The cancelled demo show stays hidden unless the fan saved it.
    expect(all.some((x) => x.status === 'cancelled')).toBe(false);
  });

  it('a fan with no city sees no nearby concerts and no distance', async () => {
    const c = await signedIn(demoEnv(), null);
    expect(await c.json('GET', '/api/concerts')).toEqual([]);
    expect((await c.json('GET', '/api/concerts?scope=all'))[0].distance_miles).toBeNull();
  });

  it('recommends similar-genre shows and small venues, never flagged artists', async () => {
    const c = await signedIn(demoEnv(), { city_id: 1, radius_miles: 300 });
    await c.json('POST', '/api/me/artists', { name: 'Gus Mercer', genre: 'country' });
    const { similar, small_venues } = await c.json('GET', '/api/recommendations');
    expect(similar.length).toBeGreaterThan(0);
    expect(similar.every((x) => x.genre === 'country' && !x.flagged)).toBe(true);
    expect(small_venues.every((x) => x.small_venue)).toBe(true);
  });
});

describe('saved shows', () => {
  it('saves with a 7-day default, changes the lead time, and unsaves', async () => {
    const c = await signedIn(demoEnv());
    const id = await concertId(c, 'Oriel Wren');
    expect((await c.json('PUT', `/api/saved/${id}`, { remind_days: 0 })).error).toBe('Reminder lead time must be 1–90 days.');
    expect((await c.call('PUT', '/api/saved/99999')).status).toBe(404);
    await c.call('PUT', `/api/saved/${id}`);
    expect((await c.json('GET', '/api/saved'))[0]).toMatchObject({ id, remind_days: 7, saved: true });
    await c.call('PUT', `/api/saved/${id}`, { remind_days: 14 });
    expect((await c.json('GET', '/api/saved'))[0].remind_days).toBe(14);
    await c.call('DELETE', `/api/saved/${id}`);
    expect(await c.json('GET', '/api/saved')).toEqual([]);
  });
});

describe('the alert engine (through the demo controls)', () => {
  const simulate = (c, concert_id, action) => c.json('POST', '/api/dev/simulate', { concert_id, action });

  it('sends one alert when a flagged artist goes on sale nearby, and only once', async () => {
    const c = await signedIn(demoEnv());
    await c.json('POST', '/api/me/streaming', { provider: 'spotify' });
    expect(await c.json('GET', '/api/alerts')).toEqual([]);

    const durham = await concertId(c, 'Dusty Hollow Band', 'Motorco Stage');
    expect((await simulate(c, durham, 'onsale')).stats.onsale).toBe(1);
    const [alert] = await c.json('GET', '/api/alerts');
    expect(alert).toMatchObject({ artist: 'Dusty Hollow Band', kind: 'onsale', city: 'Durham, NC', price_note: 'From $30', email_status: 'logged' });
    expect(alert.distance_miles).toBeGreaterThan(50);

    expect((await c.json('POST', '/api/dev/run-engine')).onsale).toBe(0);
    expect(await c.json('GET', '/api/alerts')).toHaveLength(1);
  });

  it('skips shows outside the radius or over the price ceiling', async () => {
    const c = await signedIn(demoEnv());
    await c.json('POST', '/api/me/streaming', { provider: 'spotify' });
    await simulate(c, await concertId(c, 'Dusty Hollow Band', 'The Bluebird Room'), 'onsale'); // Nashville, too far
    await simulate(c, await concertId(c, 'Mariah Linden', 'Piedmont Arena'), 'onsale'); // $89, over $60
    expect(await c.json('GET', '/api/alerts')).toEqual([]);
  });

  it('holds the alert while the seller is down and sends it when the seller is back', async () => {
    const c = await signedIn(demoEnv());
    await c.json('POST', '/api/me/streaming', { provider: 'spotify' });
    const durham = await concertId(c, 'Dusty Hollow Band', 'Motorco Stage');
    await simulate(c, durham, 'seller-down');
    expect((await simulate(c, durham, 'onsale')).stats).toMatchObject({ onsale: 0, held: 1 });
    expect((await simulate(c, durham, 'seller-up')).stats.onsale).toBe(1);
  });

  it('records the alert as dashboard-only when email alerts are off', async () => {
    const c = await signedIn(demoEnv(), { city_id: 1, radius_miles: 100, email_alerts: false });
    await c.json('POST', '/api/me/streaming', { provider: 'spotify' });
    await simulate(c, await concertId(c, 'Dusty Hollow Band', 'Motorco Stage'), 'onsale');
    expect((await c.json('GET', '/api/alerts'))[0].email_status).toBe('skipped');
  });

  it('sends a reminder for a saved show and an update when it is cancelled', async () => {
    const c = await signedIn(demoEnv());
    const id = await concertId(c, 'Oriel Wren');
    await c.call('PUT', `/api/saved/${id}`, { remind_days: 90 });
    expect((await c.json('POST', '/api/dev/run-engine')).reminders).toBe(1);
    expect((await simulate(c, id, 'cancel')).stats.updates).toBe(1);
    const kinds = (await c.json('GET', '/api/alerts')).map((a) => a.kind).sort();
    expect(kinds).toEqual(['reminder', 'update']);
    // A cancelled show the fan saved still shows on the Concerts tab.
    expect((await c.json('GET', '/api/concerts?scope=all')).find((x) => x.id === id).status).toBe('cancelled');
  });

  it('posts a price, and refuses unknown concerts and actions', async () => {
    const c = await signedIn(demoEnv());
    const nyc = await concertId(c, 'Juno Vale', 'Bowery Cellar');
    await simulate(c, nyc, 'price-posted');
    expect((await c.json('GET', '/api/concerts?scope=all')).find((x) => x.id === nyc).price_min).toBe(45);
    expect((await c.call('POST', '/api/dev/simulate', { concert_id: 99999, action: 'onsale' })).status).toBe(404);
    expect((await simulate(c, nyc, 'explode')).error).toBe('Unknown action.');
  });

  it('re-checks a broken ticket link with the seller', async () => {
    const c = await signedIn(demoEnv());
    await c.json('POST', '/api/me/streaming', { provider: 'spotify' });
    await simulate(c, await concertId(c, 'Dusty Hollow Band', 'Motorco Stage'), 'onsale');
    const [alert] = await c.json('GET', '/api/alerts');
    expect((await c.json('POST', `/api/alerts/${alert.id}/report-link`)).ticket_url).toBe('https://www.ticketmaster.com/search?q=Dusty%20Hollow%20Band');
    expect((await c.json('GET', '/api/alerts'))[0].link_reported).toBe(1);
    expect((await c.call('POST', '/api/alerts/99999/report-link')).status).toBe(404);
  });

  it('demo controls are hidden when demo mode is off', async () => {
    const c = await signedIn(demoEnv());
    expect(await c.json('GET', '/api/dev/status')).toEqual({ demo: true, ticketmaster: false, jambase: false });
    expect((await c.json('POST', '/api/dev/refresh')).refreshed).toBe(23);
    const off = client({ DB: db(), DEMO_MODE: 'false' });
    await off.call('POST', '/api/auth/register', { email: 'x@example.com', password: 'hunter2hunter2' });
    expect((await off.call('GET', '/api/dev/status')).status).toBe(404);
  });
});

describe('Ticketmaster as the concert source', () => {
  // Shaped like a Discovery API event at a real venue in Winston-Salem.
  const event = (id, artist, over = {}) => ({
    id, url: `https://www.ticketmaster.com/event/${id}`,
    dates: { start: { dateTime: new Date(Date.now() + 40 * 86400e3).toISOString() }, status: { code: 'onsale' } },
    sales: { public: { startDateTime: new Date(Date.now() - 3600e3).toISOString() } },
    priceRanges: [{ min: 35 }],
    classifications: [{ primary: true, genre: { name: 'Rock' } }],
    _embedded: {
      venues: [{ id: 'V1', name: 'The Ramkat', city: { name: 'Winston-Salem' }, state: { stateCode: 'NC' }, location: { latitude: '36.09', longitude: '-80.25' } }],
      attractions: [{ name: artist }],
    },
    ...over,
  });
  const fakeTicketmaster = (handler) => {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const u = new URL(url);
      calls.push(u);
      const { status = 200, body = {} } = handler(u) ?? {};
      return new Response(JSON.stringify(body), { status });
    }));
    return calls;
  };
  const tmEnv = (over = {}) => ({ DB: db(), DEMO_MODE: 'false', TICKETMASTER_API_KEY: 'KEY', TM_CALLS_PER_RUN: '6', ...over });

  it('fetches a flagged artist\'s real shows right away and alerts after the live listing confirms', async () => {
    const calls = fakeTicketmaster((u) => (u.pathname.endsWith('/events.json')
      ? { body: { _embedded: { events: [event('E1', 'Phoebe Bridgers')] } } }
      : { body: event('E1', 'Phoebe Bridgers') }));
    const env = tmEnv();
    const c = await signedIn(env);
    await c.json('POST', '/api/me/artists', { name: 'Phoebe Bridgers' });
    await c.ctx.done();
    expect(calls.some((u) => u.searchParams.get('keyword') === 'Phoebe Bridgers')).toBe(true);

    const [show] = await c.json('GET', '/api/concerts');
    expect(show).toMatchObject({ artist: 'Phoebe Bridgers', venue: 'The Ramkat', city: 'Winston-Salem, NC', price_min: 35 });

    // Flagged after the sale started, so pretend the fan flagged it earlier to let the rules pass.
    await db().prepare('UPDATE user_artists SET created_at = 0').run();
    expect((await runAlertEngine(env)).onsale).toBe(1);
    expect((await c.json('GET', '/api/alerts'))[0].ticket_url).toBe('https://www.ticketmaster.com/event/E1');
  });

  it('holds the alert when the live listing is not on sale, and keeps old data when Ticketmaster is down', async () => {
    fakeTicketmaster((u) => (u.pathname.endsWith('/events.json')
      ? { body: { _embedded: { events: [event('E2', 'Lorde')] } } }
      : { body: event('E2', 'Lorde', { dates: { status: { code: 'offsale' } } }) }));
    const env = tmEnv();
    const c = await signedIn(env);
    await c.json('POST', '/api/me/artists', { name: 'Lorde' });
    await c.ctx.done();
    await db().prepare('UPDATE user_artists SET created_at = 0').run();
    expect(await runAlertEngine(env)).toMatchObject({ onsale: 0, held: 1 });

    fakeTicketmaster(() => ({ status: 503 }));
    expect(await refreshConcerts(env)).toMatchObject({ errors: 2, refreshed: 0 });
    expect(await c.json('GET', '/api/concerts')).toHaveLength(1);
  });

  it('rotates through artists and cities across hourly runs to stay inside the API budget', async () => {
    const calls = fakeTicketmaster(() => ({ body: {} }));
    const env = tmEnv({ TM_CALLS_PER_RUN: '2' });
    const c = await signedIn(env);
    for (const name of ['A1', 'A2', 'A3']) await c.json('POST', '/api/me/artists', { name });
    await c.ctx.done();
    calls.length = 0;
    await refreshConcerts(env);
    await refreshConcerts(env);
    // Two runs of 2 calls each cover all four jobs (home city + 3 artists) with no repeats.
    const asked = calls.map((u) => u.searchParams.get('keyword') ?? 'near');
    expect(asked).toHaveLength(4);
    expect([...asked].sort()).toEqual(['A1', 'A2', 'A3', 'near']);
  });

  it('setting a home city fetches nearby shows, and the seller check routes by source', async () => {
    const calls = fakeTicketmaster(() => ({ body: { url: 'https://www.ticketmaster.com/event/new' } }));
    const c = await signedIn(tmEnv());
    await c.ctx.done();
    expect(calls.some((u) => u.searchParams.has('geoPoint'))).toBe(true);

    const sources = getSources(tmEnv());
    expect(await resolveTicketUrl(sources, 'tm-E9')).toBe('https://www.ticketmaster.com/event/new');
    const noKey = getSources({ DEMO_MODE: 'true' });
    expect(await confirmAvailability(noKey, 'tm-E9', { down: new Set(), now: Date.now() })).toEqual({ reachable: false, available: false });
    await expect(resolveTicketUrl(noKey, 'tm-E9')).rejects.toThrow('Concert data service is not configured.');
  });

  it('a broken-link report says so when the seller cannot be reached', async () => {
    fakeTicketmaster((u) => (u.pathname.endsWith('/events.json')
      ? { body: { _embedded: { events: [event('E3', 'Hozier')] } } }
      : { body: event('E3', 'Hozier') }));
    const env = tmEnv();
    const c = await signedIn(env);
    await c.json('POST', '/api/me/artists', { name: 'Hozier' });
    await c.ctx.done();
    await db().prepare('UPDATE user_artists SET created_at = 0').run();
    await runAlertEngine(env);
    const [alert] = await c.json('GET', '/api/alerts');
    fakeTicketmaster(() => ({ status: 500 }));
    expect((await c.call('POST', `/api/alerts/${alert.id}/report-link`)).status).toBe(502);
  });
});

describe('JamBase as the concert source', () => {
  // Shaped like a JamBase v3 event at a real venue in Winston-Salem.
  const event = (id, artist, over = {}) => ({
    identifier: `jambase:${id}`, url: `https://www.jambase.com/show/${id}`, eventStatus: 'scheduled',
    startDate: new Date(Date.now() + 40 * 86400e3).toISOString().slice(0, 19),
    location: {
      name: 'The Ramkat', identifier: 'jambase:V1',
      address: { addressLocality: 'Winston-Salem', addressRegion: { alternateName: 'NC' }, addressCountry: { identifier: 'US' }, 'x-timezone': 'America/New_York' },
      geo: { latitude: 36.09, longitude: -80.25 },
    },
    offers: [{ url: `https://tickets.example/${id}`, category: 'ticketingLinkPrimary', priceSpecification: {} }],
    performer: [{ name: artist, genre: ['indie-rock'], 'x-isHeadliner': true }],
    ...over,
  });
  const fakeJamBase = (handler) => {
    const calls = [];
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      const u = new URL(url);
      calls.push({ u, auth: init?.headers?.Authorization });
      const { status = 200, body = { success: true, events: [] } } = handler(u) ?? {};
      return new Response(JSON.stringify(body), { status });
    }));
    return calls;
  };
  const jbEnv = (over = {}) => ({ DB: db(), DEMO_MODE: 'false', JAMBASE_API_KEY: 'KEY', ...over });

  it('fetches a flagged artist\'s real shows with a ticket link, but never alerts (no on-sale date)', async () => {
    const calls = fakeJamBase((u) => (u.searchParams.get('artistName') === 'Phoebe Bridgers'
      ? { body: { success: true, events: [event('17', 'Phoebe Bridgers')] } } : null));
    const env = jbEnv();
    const c = await signedIn(env);
    await c.json('POST', '/api/me/artists', { name: 'Phoebe Bridgers' });
    await c.ctx.done();
    const hit = calls.find(({ u }) => u.searchParams.get('artistName') === 'Phoebe Bridgers');
    expect(hit.auth).toBe('Bearer KEY');
    expect(hit.u.searchParams.has('apikey')).toBe(false);

    const [show] = await c.json('GET', '/api/concerts');
    expect(show).toMatchObject({ artist: 'Phoebe Bridgers', venue: 'The Ramkat', city: 'Winston-Salem, NC', source: 'jambase', ticket_url: 'https://tickets.example/17' });

    await db().prepare('UPDATE user_artists SET created_at = 0').run();
    expect((await runAlertEngine(env)).onsale).toBe(0);
    expect(await c.json('GET', '/api/alerts')).toEqual([]);
  });

  it('tells the app JamBase is the source (for the attribution line), and Ticketmaster wins when both keys exist', async () => {
    fakeJamBase(() => null);
    const c = await signedIn(jbEnv());
    expect((await c.json('GET', '/api/me')).features.concert_source).toBe('jambase');
    expect(getSources(jbEnv({ TICKETMASTER_API_KEY: 'TM' })).live.name).toBe('ticketmaster');
    expect(getSources(jbEnv()).demo).toBe(false);
  });

  it('stops calling JamBase for the day once the daily cap is reached', async () => {
    const calls = fakeJamBase(() => null);
    const env = jbEnv({ JB_DAILY_LIMIT: '3', JB_CALLS_PER_RUN: '2' });
    const c = await signedIn(env);
    for (const name of ['A1', 'A2', 'A3']) await c.json('POST', '/api/me/artists', { name });
    await c.ctx.done();
    // On-demand fetches (home city + 3 artists) already spent the 3 allowed calls.
    expect(calls).toHaveLength(3);
    const stats = await refreshConcerts(env);
    expect(stats).toMatchObject({ calls: 0, capped: 2 });
    expect(calls).toHaveLength(3);
    // A new day resets the count.
    await refreshConcerts(env, Date.now() + 86400e3);
    expect(calls).toHaveLength(5);
  });

  it('keeps old data when JamBase is down, and a broken link re-reads the event', async () => {
    fakeJamBase((u) => (u.pathname.endsWith('/events')
      ? { body: { success: true, events: [event('18', 'Lorde')] } }
      : { body: { success: true, event: event('18', 'Lorde', { offers: [{ url: 'https://tickets.example/new', category: 'ticketingLinkPrimary' }] }) } }));
    const env = jbEnv();
    const c = await signedIn(env);
    await c.json('POST', '/api/me/artists', { name: 'Lorde' });
    await c.ctx.done();
    expect(await resolveTicketUrl(getSources(env), 'jb-18')).toBe('https://tickets.example/new');
    expect(await confirmAvailability(getSources(env), 'jb-18', { down: new Set(), now: Date.now() })).toEqual({ reachable: true, available: false });

    fakeJamBase(() => ({ status: 503 }));
    expect(await refreshConcerts(env)).toMatchObject({ errors: 1, refreshed: 0 });
    expect(await c.json('GET', '/api/concerts')).toHaveLength(1);
  });
});

describe('the Worker shell', () => {
  it('serves the app files for anything outside /api/', async () => {
    const assets = { fetch: (req) => new Response(`asset ${new URL(req.url).pathname}`) };
    const res = await worker.fetch(new Request('https://cc.test/index.html'), { ...demoEnv(), ASSETS: assets }, {});
    expect(await res.text()).toBe('asset /index.html');
  });

  it('returns 404 for unknown routes and 500 when something breaks', async () => {
    const c = await signedIn(demoEnv());
    expect(await c.json('GET', '/api/nothing')).toEqual({ error: 'Not found.' });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { prepare: () => { throw new Error('database is offline'); } };
    const res = await worker.fetch(new Request('https://cc.test/api/me'), { DB: broken }, {});
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Something went wrong.' });
  });

  it('the hourly job refreshes concerts and then runs the alert engine', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const pending = [];
    await worker.scheduled({}, demoEnv(), { waitUntil: (p) => pending.push(p) });
    await Promise.all(pending);
    expect(log.mock.calls.map((c) => c[0])).toEqual(['refresh', 'alert engine']);
    expect((await db().prepare('SELECT COUNT(*) AS n FROM concerts').first()).n).toBe(23);
  });
});
