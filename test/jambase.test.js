import { test, assert, expect } from 'vitest';
import { mapEvent, localToEpoch, ticketLink, createJamBase } from '../src/providers/jambase.js';

const NOW = Date.parse('2026-12-04T12:00:00Z');

// Shaped like a real JamBase v3 event (trimmed from an actual response).
const event = (over = {}) => ({
  '@type': 'Concert',
  name: 'Phoebe Bridgers at Moda Center',
  identifier: 'jambase:17400767',
  url: 'https://www.jambase.com/show/phoebe-bridgers-moda-center-20270217',
  eventStatus: 'scheduled',
  startDate: '2027-02-17T19:30:00',
  location: {
    name: 'Moda Center', identifier: 'jambase:62371', maximumAttendeeCapacity: null,
    address: {
      addressLocality: 'Portland',
      addressRegion: { identifier: 'US-OR', alternateName: 'OR' },
      addressCountry: { identifier: 'US' },
      'x-timezone': 'America/Los_Angeles',
    },
    geo: { latitude: 45.5316, longitude: -122.6673 },
  },
  offers: [
    { url: 'https://ticketmaster.example/primary', category: 'ticketingLinkPrimary', priceSpecification: {} },
    { url: 'https://gametime.example/resale', category: 'ticketingLinkSecondary', priceSpecification: {} },
  ],
  performer: [
    { name: 'Phoebe Bridgers', genre: ['indie', 'indie-rock'], 'x-isHeadliner': true },
    { name: 'Grouper', genre: ['edm'], 'x-isHeadliner': false },
  ],
  ...over,
});

test('maps a JamBase event to our show shape', () => {
  const s = mapEvent(event(), 'Phoebe Bridgers');
  assert.strictEqual(s.external_id, 'jb-17400767');
  assert.strictEqual(s.artist, 'Phoebe Bridgers');
  assert.strictEqual(s.genre, 'indie');
  assert.strictEqual(s.venue, 'Moda Center');
  assert.strictEqual(s.venue_external_id, 'jb-venue-62371');
  assert.deepStrictEqual([s.city, s.state, s.lat, s.lon], ['Portland', 'OR', 45.5316, -122.6673]);
  assert.strictEqual(s.starts_at, Date.parse('2027-02-18T03:30:00Z'), '7:30 PM Pacific');
  assert.strictEqual(s.onsale_at, null, 'JamBase has no on-sale date, so it can never alert');
  assert.strictEqual(s.price_min, null);
  assert.strictEqual(s.status, 'scheduled');
  assert.strictEqual(s.ticket_url, 'https://ticketmaster.example/primary', 'official seller, not resale');
});

test('the support act also matches, but a tribute night does not', () => {
  assert.strictEqual(mapEvent(event(), 'grouper').artist, 'grouper');
  assert.strictEqual(mapEvent(event({ performer: [{ name: 'Phoebe Bridgers Tribute' }] }), 'Phoebe Bridgers'), null);
});

test('nearby search takes the headliner', () => {
  assert.strictEqual(mapEvent(event()).artist, 'Phoebe Bridgers');
  assert.strictEqual(mapEvent(event({ performer: [{ name: 'Opener' }] })).artist, 'Opener', 'first performer when none is marked headliner');
});

test('shows outside the US, without a location, date or link are skipped', () => {
  const addr = event().location.address;
  assert.strictEqual(mapEvent(event({ location: { ...event().location, address: { ...addr, addressCountry: { identifier: 'GB' } } } })), null);
  assert.strictEqual(mapEvent(event({ location: { ...event().location, geo: undefined } })), null);
  assert.strictEqual(mapEvent(event({ startDate: undefined })), null);
  assert.strictEqual(mapEvent(event({ offers: [], url: undefined })), null);
  assert.strictEqual(mapEvent(event({ performer: [] })), null);
});

test('status, prices, ticket link fallbacks, and state from the region code', () => {
  assert.strictEqual(mapEvent(event({ eventStatus: 'cancelled' })).status, 'cancelled');
  assert.strictEqual(mapEvent(event({ eventStatus: 'postponed' })).status, 'postponed');
  assert.strictEqual(mapEvent(event({ eventStatus: 'rescheduled' })).status, 'scheduled');
  assert.strictEqual(mapEvent(event({ offers: [{ url: 'u', priceSpecification: { minPrice: 39.5 } }] })).price_min, 40);
  assert.strictEqual(ticketLink(event({ offers: [{ url: 'https://only.example' }] })), 'https://only.example');
  assert.strictEqual(ticketLink(event({ offers: undefined })), event().url, 'falls back to the JamBase page');
  const loc = event().location;
  assert.strictEqual(mapEvent(event({ location: { ...loc, address: { ...loc.address, addressRegion: { identifier: 'US-OR' } } } })).state, 'OR');
});

test('local times convert with the venue time zone, including daylight saving', () => {
  assert.strictEqual(localToEpoch('2027-07-04T20:00:00', 'America/New_York'), Date.parse('2027-07-05T00:00:00Z'), 'EDT is UTC-4');
  assert.strictEqual(localToEpoch('2027-01-04T20:00:00', 'America/New_York'), Date.parse('2027-01-05T01:00:00Z'), 'EST is UTC-5');
  assert.strictEqual(localToEpoch('2027-01-04', 'America/Chicago'), Date.parse('2027-01-05T02:00:00Z'), 'date only → 8 PM local');
  assert.strictEqual(localToEpoch('2027-01-04T20:00:00', 'Not/AZone'), Date.parse('2027-01-04T20:00:00Z'), 'unknown zone → as UTC');
  assert.strictEqual(localToEpoch('2027-01-04T20:00:00'), Date.parse('2027-01-04T20:00:00Z'));
});

// ---- client, against a fake fetch -------------------------------------------------

function fakeApi(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: new URL(url), auth: init.headers.Authorization });
    const { status = 200, body = { success: true, events: [] } } = handler(new URL(url)) ?? {};
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, jb: createJamBase('KEY', { fetchImpl }) };
}

test('artist search: Bearer key, US only, keeps upcoming shows of that artist', async () => {
  const past = event({ identifier: 'jambase:1', startDate: '2026-11-01T20:00:00' });
  const { calls, jb } = fakeApi(() => ({ body: { success: true, events: [event(), past] } }));
  const shows = await jb.eventsForArtist('Phoebe Bridgers', NOW);
  assert.deepStrictEqual(shows.map((s) => s.external_id), ['jb-17400767']);
  const { url, auth } = calls[0];
  assert.strictEqual(url.origin + url.pathname, 'https://api.data.jambase.com/v3/events');
  assert.strictEqual(url.searchParams.get('artistName'), 'Phoebe Bridgers');
  assert.strictEqual(url.searchParams.get('geoCountryIso2'), 'US');
  assert.strictEqual(auth, 'Bearer KEY');
  assert.strictEqual(url.searchParams.has('apikey'), false, 'key never goes in the URL');
});

test('nearby search uses latitude, longitude and a radius in miles (capped)', async () => {
  const { calls, jb } = fakeApi(() => null);
  assert.deepStrictEqual(await jb.eventsNear(36.0999, -80.2442, 3000, NOW), []);
  const q = calls[0].url.searchParams;
  assert.deepStrictEqual([q.get('geoLatitude'), q.get('geoLongitude'), q.get('geoRadiusAmount'), q.get('geoRadiusUnits')], ['36.0999', '-80.2442', '250', 'mi']);
});

test('errors are reported (HTTP and success:false) so the last saved data is kept', async () => {
  await expect(fakeApi(() => ({ status: 429 })).jb.eventsForArtist('X', NOW)).rejects.toThrow(/HTTP 429/);
  await expect(fakeApi(() => ({ body: { success: false, errors: [{ message: 'bad key' }] } })).jb.eventsForArtist('X', NOW)).rejects.toThrow(/bad key/);
});

test('seller check never confirms (no on-sale data); broken link re-reads the event', async () => {
  const { calls, jb } = fakeApi(() => ({ body: { success: true, event: event() } }));
  assert.deepStrictEqual(await jb.confirmAvailability('jb-17400767'), { reachable: true, available: false });
  assert.strictEqual(await jb.resolveTicketUrl('jb-17400767'), 'https://ticketmaster.example/primary');
  assert.strictEqual(calls[0].url.pathname, '/v3/events/id/jambase:17400767');
  await expect(fakeApi(() => ({ body: { success: true, event: {} } })).jb.resolveTicketUrl('jb-1')).rejects.toThrow(/No ticket link/);
});
