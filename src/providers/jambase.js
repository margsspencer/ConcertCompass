// JamBase Data API v3 provider: real upcoming shows without Ticketmaster partner approval.
// https://data.jambase.com/api/docs/getting-started  ·  Developer plan: 1,000 calls/month, non-commercial,
// attribution required ("Concert data from JamBase" is shown in the app).
//
// What JamBase does NOT give us: an on-sale date or a price. So JamBase shows appear in Concerts and
// Discover with real ticket links, but never trigger an on-sale alert: rule 2 (confirmed on-sale date)
// keeps them out, which is the "never alert unverified" requirement working as intended.

const BASE = 'https://api.data.jambase.com/v3';
const norm = (s) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const stripId = (id) => String(id ?? '').replace(/^jambase:/, '');

/**
 * JamBase gives local wall-clock times ("2027-02-17T19:30:00") plus the venue's time zone.
 * Converts that to epoch milliseconds. Falls back to treating it as UTC if the zone is unknown.
 */
export function localToEpoch(local, timeZone) {
  const asUtc = Date.parse(`${local.length === 10 ? `${local}T20:00:00` : local.slice(0, 19)}Z`);
  if (!Number.isFinite(asUtc) || !timeZone) return asUtc;
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(asUtc)).map((p) => [p.type, p.value]));
    const zoned = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - (zoned - asUtc); // shift by the zone's offset at that moment
  } catch {
    return asUtc;
  }
}

const STATUS = (s = '') => (/cancel/i.test(s) ? 'cancelled' : /postpon/i.test(s) ? 'postponed' : 'scheduled');

/** The official primary ticket link, else any ticket link, else the JamBase event page. */
export const ticketLink = (ev) =>
  ev?.offers?.find((o) => o.category === 'ticketingLinkPrimary')?.url ?? ev?.offers?.find((o) => o.url)?.url ?? ev?.url;

/**
 * Maps one JamBase event to our show shape, or null if unusable here (outside the US, no location,
 * no date, no link). `artistName`, when given, must be one of the event's performers, so a keyword
 * hit for a tribute act doesn't count.
 */
export function mapEvent(ev, artistName) {
  const loc = ev?.location;
  const addr = loc?.address;
  const lat = Number(loc?.geo?.latitude), lon = Number(loc?.geo?.longitude);
  const country = addr?.addressCountry?.identifier ?? addr?.addressCountry;
  const state = addr?.addressRegion?.alternateName ?? addr?.addressRegion?.identifier?.replace(/^US-/, '');
  if (country !== 'US' || !loc?.name || !addr?.addressLocality || !state || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const performers = ev.performer ?? [];
  const performer = artistName
    ? performers.find((p) => norm(p.name) === norm(artistName))
    : performers.find((p) => p['x-isHeadliner']) ?? performers[0];
  if (!performer?.name) return null;

  const starts_at = ev.startDate ? localToEpoch(ev.startDate, addr['x-timezone']) : NaN;
  const url = ticketLink(ev);
  if (!Number.isFinite(starts_at) || !url) return null;

  const min = Number(ev.offers?.find((o) => o.priceSpecification?.minPrice != null)?.priceSpecification?.minPrice);
  return {
    external_id: `jb-${stripId(ev.identifier)}`,
    artist: artistName ?? performer.name,
    genre: performer.genre?.[0]?.toLowerCase().replace(/-/g, ' ') ?? null,
    venue: loc.name,
    venue_external_id: `jb-venue-${stripId(loc.identifier) || norm(loc.name + addr.addressLocality)}`,
    city: addr.addressLocality,
    state,
    lat, lon,
    capacity: loc.maximumAttendeeCapacity ?? null,
    starts_at,
    onsale_at: null, // JamBase has no on-sale date → never alerts (rule 2)
    status: STATUS(ev.eventStatus),
    price_min: Number.isFinite(min) ? Math.round(min) : null,
    ticket_url: url,
  };
}

export function createJamBase(apiKey, { baseUrl = BASE, fetchImpl = fetch } = {}) {
  async function get(path, params = {}) {
    const qs = new URLSearchParams(params);
    const res = await fetchImpl(`${baseUrl}${path}${qs.size ? `?${qs}` : ''}`, {
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`JamBase ${path} → HTTP ${res.status}`);
    const body = await res.json();
    if (body?.success === false) throw new Error(`JamBase ${path} → ${JSON.stringify(body.errors ?? body).slice(0, 200)}`);
    return body;
  }
  const upcoming = (events, now, artistName) =>
    (events ?? []).map((e) => mapEvent(e, artistName)).filter((s) => s && s.starts_at > now);

  return {
    name: 'jambase',

    /** Upcoming US shows for one flagged artist (one API call). */
    async eventsForArtist(artistName, now) {
      const data = await get('/events', { artistName, geoCountryIso2: 'US', perPage: '40' });
      return upcoming(data.events, now, artistName);
    },

    /** Upcoming shows near a point, for browsing and Discover (one API call). */
    async eventsNear(lat, lon, radiusMiles, now, size = 40) {
      const data = await get('/events', {
        geoLatitude: String(lat), geoLongitude: String(lon), geoRadiusAmount: String(Math.min(Math.max(radiusMiles, 1), 250)),
        geoRadiusUnits: 'mi', perPage: String(size),
      });
      return upcoming(data.events, now);
    },

    /** No on-sale data, so a JamBase show can never be confirmed on sale: hold, never guess. */
    async confirmAvailability() {
      return { reachable: true, available: false };
    },

    /** Broken-link report: look the event up again and take its current ticket link. */
    async resolveTicketUrl(externalId) {
      const data = await get(`/events/id/jambase:${encodeURIComponent(externalId.replace(/^jb-/, ''))}`);
      const url = ticketLink(data?.event);
      if (!url) throw new Error('No ticket link on the listing');
      return url;
    },
  };
}
