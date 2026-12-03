import { test, assert } from 'vitest';
import { decideOnSale } from '../src/alerts.js';
import { haversineMiles } from '../src/geo.js';

const NOW = 1_800_000_000_000;
// User in Winston-Salem, venue in Raleigh (~100 mi), on sale an hour ago, flagged last week.
const base = {
  status: 'scheduled', onsale_at: NOW - 3600e3, flagged_at: NOW - 7 * 86400e3, price_min: 50,
  user_lat: 36.0999, user_lon: -80.2442, venue_lat: 35.7796, venue_lon: -78.6382,
  radius_miles: 150, price_ceiling: 100,
};

test('sends when every rule passes', () => {
  const d = decideOnSale(base, NOW);
  assert.strictEqual(d.send, true);
  assert.ok(d.distance > 80 && d.distance < 120, `distance ${d.distance}`);
  assert.strictEqual(d.priceNote, 'From $50');
});

test('cancelled / postponed never alert', () => {
  assert.strictEqual(decideOnSale({ ...base, status: 'cancelled' }, NOW).send, false);
  assert.strictEqual(decideOnSale({ ...base, status: 'postponed' }, NOW).send, false);
});

test('unconfirmed on-sale date → no alert (1b)', () => {
  assert.strictEqual(decideOnSale({ ...base, onsale_at: null }, NOW).reason, 'onsale-date-unconfirmed');
});

test('future on-sale → no alert yet', () => {
  assert.strictEqual(decideOnSale({ ...base, onsale_at: NOW + 1 }, NOW).reason, 'not-on-sale-yet');
});

test('on-sale that predates flagging does not alert', () => {
  assert.strictEqual(decideOnSale({ ...base, flagged_at: NOW }, NOW).reason, 'on-sale-before-flagged');
});

test('outside radius → no alert (3a)', () => {
  assert.strictEqual(decideOnSale({ ...base, radius_miles: 50 }, NOW).reason, 'outside-radius');
});

test('over price ceiling → no alert (4a); at the ceiling is allowed', () => {
  assert.strictEqual(decideOnSale({ ...base, price_ceiling: 49 }, NOW).reason, 'over-price-ceiling');
  assert.strictEqual(decideOnSale({ ...base, price_ceiling: 50 }, NOW).send, true);
});

test('no ceiling set → price never blocks', () => {
  assert.strictEqual(decideOnSale({ ...base, price_ceiling: null, price_min: 999 }, NOW).send, true);
});

test('price not posted → alert with note (4b), even under a ceiling', () => {
  const d = decideOnSale({ ...base, price_min: null }, NOW);
  assert.strictEqual(d.send, true);
  assert.strictEqual(d.priceNote, 'Price not posted yet');
});

test('user without a city gets no alert', () => {
  assert.strictEqual(decideOnSale({ ...base, user_lat: null, user_lon: null }, NOW).reason, 'no-location');
});

test('haversine: Winston-Salem → Raleigh is roughly 100 miles', () => {
  const d = haversineMiles(36.0999, -80.2442, 35.7796, -78.6382);
  assert.ok(d > 90 && d < 110);
  assert.strictEqual(haversineMiles(10, 10, 10, 10), 0);
});
