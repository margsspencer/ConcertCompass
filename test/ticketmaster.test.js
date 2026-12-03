import { test, assert } from 'vitest';
import { mapEvent, geohash, tmDate, createTicketmaster } from '../src/providers/ticketmaster.js';

const NOW = Date.parse('2026-12-02T12:00:00Z');

// Shaped like a Discovery API v2 event.
const event = (over = {}) => ({
  id: 'G5vYZ9abc',
  url: 'https://www.ticketmaster.com/event/G5vYZ9abc',
  dates: { start: { localDate: '2027-02-14', dateTime: '2027-02-15T01:00:00Z' }, status: { code: 'onsale' } },
  sales: { public: { startDateTime: '2026-11-20T15:00:00Z', startTBD: false } },
  priceRanges: [{ type: 'standard', currency: 'USD', min: 39.5, max: 89 }],
  classifications: [{ primary: true, genre: { name: 'Rock' } }],
  _embedded: {
    venues: [{ id: 'KovZpZA7AAEA', name: 'The Ritz', city: { name: 'Raleigh' }, state: { stateCode: 'NC' }, location: { latitude: '35.79', longitude: '-78.70' } }],
    attractions: [{ id: 'K8vZ917', name: 'Phoebe Bridgers' }],
  },
  ...over,
});

test('maps a Discovery event to our show shape', () => {
  const s = mapEvent(event(), 'Phoebe Bridgers');
  assert.strictEqual(s.external_id, 'tm-G5vYZ9abc');
  assert.strictEqual(s.artist, 'Phoebe Bridgers');
  assert.strictEqual(s.genre, 'rock');
  assert.strictEqual(s.venue, 'The Ritz');
  assert.strictEqual(s.venue_external_id, 'tm-venue-KovZpZA7AAEA');
  assert.deepStrictEqual([s.city, s.state, s.lat, s.lon], ['Raleigh', 'NC', 35.79, -78.7]);
  assert.strictEqual(s.starts_at, Date.parse('2027-02-15T01:00:00Z'));
  assert.strictEqual(s.onsale_at, Date.parse('2026-11-20T15:00:00Z'));
  assert.strictEqual(s.status, 'scheduled');
  assert.strictEqual(s.price_min, 40);
  assert.strictEqual(s.ticket_url, 'https://www.ticketmaster.com/event/G5vYZ9abc');
});

test('keyword hits for other acts (tribute bands) are dropped', () => {
  const tribute = event({ _embedded: { ...event()._embedded, attractions: [{ name: 'Phoebe Bridgers Tribute Night' }] } });
  assert.strictEqual(mapEvent(tribute, 'Phoebe Bridgers'), null);
  assert.ok(mapEvent(event(), 'phoebe bridgers'), 'name match ignores case');
});

test('on-sale date TBD → null (no alert, rule 1b)', () => {
  assert.strictEqual(mapEvent(event({ sales: { public: { startTBD: true } } }), 'Phoebe Bridgers').onsale_at, null);
  assert.strictEqual(mapEvent(event({ sales: undefined }), 'Phoebe Bridgers').onsale_at, null);
});

test('status mapping: canceled → cancelled, postponed kept, offsale/rescheduled → scheduled', () => {
  const st = (code) => mapEvent(event({ dates: { ...event().dates, status: { code } } }), 'Phoebe Bridgers').status;
  assert.strictEqual(st('canceled'), 'cancelled');
  assert.strictEqual(st('postponed'), 'postponed');
  assert.strictEqual(st('offsale'), 'scheduled');
  assert.strictEqual(st('rescheduled'), 'scheduled');
});

test('no price posted → null; date-only events still usable', () => {
  const s = mapEvent(event({ priceRanges: undefined, dates: { start: { localDate: '2027-03-01' }, status: { code: 'onsale' } } }), 'Phoebe Bridgers');
  assert.strictEqual(s.price_min, null);
  assert.ok(Number.isFinite(s.starts_at));
});

test('unusable events (no venue location, no link, no date) are skipped', () => {
  const v = event()._embedded.venues[0];
  assert.strictEqual(mapEvent(event({ _embedded: { ...event()._embedded, venues: [{ ...v, location: undefined }] } }), 'Phoebe Bridgers'), null);
  assert.strictEqual(mapEvent(event({ url: undefined }), 'Phoebe Bridgers'), null);
  assert.strictEqual(mapEvent(event({ dates: { start: { dateTBA: true }, status: { code: 'onsale' } } }), 'Phoebe Bridgers'), null);
});

test('geohash matches the reference value', () => {
  assert.strictEqual(geohash(57.64911, 10.40744, 11), 'u4pruydqqvj');
});

test('tmDate drops milliseconds', () => {
  assert.strictEqual(tmDate(Date.parse('2026-12-02T12:34:56.789Z')), '2026-12-02T12:34:56Z');
});

// ---- client, against a fake fetch -------------------------------------------------

function fakeApi(handler) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(new URL(url));
    const { status = 200, body = {} } = handler(new URL(url)) ?? {};
    return { ok: status < 400, status, json: async () => body };
  };
  return { calls, tm: createTicketmaster('KEY', { fetchImpl, sleep: async () => {} }) };
}

test('artist search sends the right query and keeps only that artist', async () => {
  const { calls, tm } = fakeApi(() => ({ body: { _embedded: { events: [event(), event({ id: 'x', _embedded: { ...event()._embedded, attractions: [{ name: 'Someone Else' }] } })] } } }));
  const shows = await tm.eventsForArtist('Phoebe Bridgers', NOW);
  assert.strictEqual(shows.length, 1);
  const q = calls[0].searchParams;
  assert.strictEqual(calls[0].pathname, '/discovery/v2/events.json');
  assert.strictEqual(q.get('keyword'), 'Phoebe Bridgers');
  assert.strictEqual(q.get('classificationName'), 'music');
  assert.strictEqual(q.get('startDateTime'), '2026-12-02T12:00:00Z');
  assert.strictEqual(q.get('apikey'), 'KEY');
});

test('nearby search uses geoPoint + radius in miles', async () => {
  const { calls, tm } = fakeApi(() => ({ body: {} }));
  assert.deepStrictEqual(await tm.eventsNear(36.0999, -80.2442, 50, NOW), []);
  const q = calls[0].searchParams;
  assert.strictEqual(q.get('geoPoint'), geohash(36.0999, -80.2442));
  assert.strictEqual(q.get('radius'), '50');
  assert.strictEqual(q.get('unit'), 'miles');
});

test('seller check: confirms only a live on-sale listing', async () => {
  const live = (body) => fakeApi(() => ({ body })).tm.confirmAvailability('tm-G5vYZ9abc', NOW);
  assert.deepStrictEqual(await live(event()), { reachable: true, available: true, url: event().url });
  assert.strictEqual((await live(event({ dates: { status: { code: 'offsale' } } }))).available, false);
  assert.strictEqual((await live(event({ sales: { public: { startDateTime: '2026-12-25T15:00:00Z' } } }))).available, false, 'sale not started yet');
});

test('seller check: API down → unreachable, so the alert is held', async () => {
  const { tm } = fakeApi(() => ({ status: 503 }));
  assert.deepStrictEqual(await tm.confirmAvailability('tm-abc', NOW), { reachable: false, available: false });
});
