// Ticketmaster Discovery API v2 provider. Same interface as mock.js, but async.
// Docs: https://developer.ticketmaster.com/products-and-docs/apis/discovery-api/v2/
// Default key quota: 5000 calls/day, 5 requests/second. The key is a query parameter, so
// these calls only ever run in the Worker (never the browser) to keep the key private.

const BASE = 'https://app.ticketmaster.com/discovery/v2';
const SPACING_MS = 220; // stay under 5 requests/second

// TM wants UTC without milliseconds: 2026-12-02T15:00:00Z
export const tmDate = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

const GEO_CHARS = '0123456789bcdefghjkmnpqrstuvwxyz';
/** Standard geohash encode; TM's geoPoint parameter takes a geohash, not lat,long. */
export function geohash(lat, lon, precision = 7) {
  let [latLo, latHi, lonLo, lonHi] = [-90, 90, -180, 180];
  let hash = '', bit = 0, ch = 0, even = true;
  while (hash.length < precision) {
    if (even) { const mid = (lonLo + lonHi) / 2; if (lon >= mid) { ch = (ch << 1) | 1; lonLo = mid; } else { ch <<= 1; lonHi = mid; } }
    else { const mid = (latLo + latHi) / 2; if (lat >= mid) { ch = (ch << 1) | 1; latLo = mid; } else { ch <<= 1; latHi = mid; } }
    even = !even;
    if (++bit === 5) { hash += GEO_CHARS[ch]; bit = 0; ch = 0; }
  }
  return hash;
}

const STATUS = { canceled: 'cancelled', postponed: 'postponed' }; // onsale/offsale/rescheduled → scheduled
const norm = (s) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Maps one Discovery event to our show shape, or null if it can't be used
 * (no date, no venue location, no ticket link). `artistName` is the flagged artist we
 * searched for; when given, the event must list that artist as an attraction so a keyword
 * hit like a tribute band doesn't count.
 */
export function mapEvent(ev, artistName) {
  const venue = ev?._embedded?.venues?.[0];
  const attractions = ev?._embedded?.attractions ?? [];
  const lat = Number(venue?.location?.latitude), lon = Number(venue?.location?.longitude);
  if (!ev?.url || !venue?.name || !venue.city?.name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  let artist;
  if (artistName) {
    if (!attractions.some((a) => norm(a.name) === norm(artistName))) return null;
    artist = artistName;
  } else {
    artist = attractions[0]?.name;
    if (!artist) return null;
  }

  const start = ev.dates?.start;
  const starts_at = start?.dateTime ? Date.parse(start.dateTime)
    : start?.localDate ? Date.parse(`${start.localDate}T20:00:00Z`) : NaN;
  if (!Number.isFinite(starts_at)) return null;

  const pub = ev.sales?.public;
  const onsale = pub && !pub.startTBD && !pub.startTBA && pub.startDateTime ? Date.parse(pub.startDateTime) : NaN;
  const genre = ev.classifications?.find((c) => c.primary)?.genre?.name ?? ev.classifications?.[0]?.genre?.name;
  const min = ev.priceRanges?.[0]?.min;

  return {
    external_id: `tm-${ev.id}`,
    artist,
    genre: genre && genre !== 'Undefined' ? genre.toLowerCase() : null,
    venue: venue.name,
    venue_external_id: `tm-venue-${venue.id ?? norm(venue.name + venue.city.name)}`,
    city: venue.city.name,
    state: venue.state?.stateCode ?? venue.country?.countryCode ?? '',
    lat, lon,
    capacity: null, // Discovery doesn't publish capacity
    starts_at,
    onsale_at: Number.isFinite(onsale) ? onsale : null, // null = on-sale date not announced (1b)
    status: STATUS[ev.dates?.status?.code] ?? 'scheduled',
    price_min: typeof min === 'number' ? Math.round(min) : null,
    ticket_url: ev.url,
  };
}

export function createTicketmaster(apiKey, { baseUrl = BASE, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let last = 0;
  async function get(path, params = {}) {
    const wait = last + SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const qs = new URLSearchParams({ ...params, apikey: apiKey });
    const res = await fetchImpl(`${baseUrl}${path}?${qs}`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Ticketmaster ${path} → HTTP ${res.status}`);
    return res.json();
  }

  const common = (now) => ({ classificationName: 'music', countryCode: 'US', startDateTime: tmDate(now), sort: 'date,asc' });

  return {
    name: 'ticketmaster',

    /** Upcoming US shows for one flagged artist (one API call). */
    async eventsForArtist(artistName, now) {
      const data = await get('/events.json', { ...common(now), keyword: artistName, size: '50' });
      return (data?._embedded?.events ?? []).map((e) => mapEvent(e, artistName)).filter(Boolean);
    },

    /** Artist names for the "add an artist" autocomplete (one API call). */
    async searchArtists(keyword) {
      const data = await get('/attractions.json', { keyword, classificationName: 'music', size: '6' });
      return (data?._embedded?.attractions ?? []).map((a) => a.name).filter(Boolean);
    },

    /** Upcoming music near a point, for browsing and Discover (one API call). */
    async eventsNear(lat, lon, radiusMiles, now, size = 50) {
      const data = await get('/events.json', {
        ...common(now), geoPoint: geohash(lat, lon), radius: String(Math.min(Math.max(radiusMiles, 1), 500)), unit: 'miles', size: String(size),
      });
      return (data?._embedded?.events ?? []).map((e) => mapEvent(e)).filter(Boolean);
    },

    /**
     * The seller check (NFR1, risk 6). Re-reads the live event and only confirms when the
     * listing itself says it's on sale and the public sale has started. Network/HTTP errors
     * mean "unreachable", so the engine holds the alert and retries next run.
     */
    async confirmAvailability(externalId, now = Date.now()) {
      const id = externalId.replace(/^tm-/, '');
      try {
        const ev = await get(`/events/${encodeURIComponent(id)}.json`);
        const started = Date.parse(ev?.sales?.public?.startDateTime ?? '');
        const onSale = ev?.dates?.status?.code === 'onsale' && Number.isFinite(started) && started <= now;
        return { reachable: true, available: onSale, url: ev?.url };
      } catch {
        return { reachable: false, available: false };
      }
    },

    /** Used when a fan reports a broken link: fetch the canonical listing URL again. */
    async resolveTicketUrl(externalId) {
      const ev = await get(`/events/${encodeURIComponent(externalId.replace(/^tm-/, ''))}.json`);
      if (!ev?.url) throw new Error('No ticket link on the listing');
      return ev.url;
    },
  };
}
