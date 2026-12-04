// Mock concert + streaming provider. Stands in for a real concert API (Ticketmaster,
// Bandsintown) and Spotify/Apple Music. Artists, venues and shows are fictional.
// Used in demo mode (DEMO_MODE=true) alongside, or instead of, Ticketmaster.

const DAY = 86400000;

const ARTISTS = {
  'The Velvet Static': 'indie rock', 'Marble Tide': 'indie rock', 'The Paper Lanterns': 'indie rock',
  'Mariah Linden': 'country', 'Dusty Hollow Band': 'country', 'Sable Roads': 'country', 'Gus Mercer': 'country',
  'Neon Parade': 'pop', 'Juno Vale': 'pop',
  'Cinder & Salt': 'folk', 'Oriel Wren': 'folk', 'Hollis Beck': 'folk',
  'Rook Hayes': 'hip-hop', 'Kestrel Kane': 'hip-hop',
  'Pulse Cartel': 'electronic', 'Lowtide Echo': 'electronic',
};

// name, city, capacity
const VENUES = {
  zig: ['Ziggy\'s Basement', 'Winston-Salem', 300], joel: ['Piedmont Arena', 'Winston-Salem', 14000],
  lin: ['Lincoln Theatre', 'Raleigh', 750], red: ['Red Oak Amphitheater', 'Raleigh', 6000],
  nbr: ['Neighborhood Hall', 'Charlotte', 800], spec: ['Spectrum Center Hall', 'Charlotte', 19000],
  mot: ['Motorco Stage', 'Durham', 400],
  ter: ['Terminal Ballroom', 'Atlanta', 3500],
  blu: ['The Bluebird Room', 'Nashville', 200], cum: ['Cumberland Hall', 'Nashville', 2300],
  bow: ['Bowery Cellar', 'New York', 500], lak: ['Lakeview Music Hall', 'Chicago', 1500],
  dc9: ['Anacostia Club', 'Washington', 450],
};

// artist, venue, startDay, onsaleDay (relative to anchor; null = date unannounced), price (null = not posted), status
const SHOWS = [
  ['The Velvet Static', 'zig', 34, -9, 28], ['The Velvet Static', 'lin', 40, -9, 32],
  ['Mariah Linden', 'joel', 55, -20, 89], ['Mariah Linden', 'cum', 62, -20, 95],
  ['Dusty Hollow Band', 'blu', 28, -14, 25], ['Dusty Hollow Band', 'mot', 47, 5, 30],
  ['Neon Parade', 'spec', 70, -30, 140], ['Neon Parade', 'ter', 76, 6, 150],
  ['Juno Vale', 'red', 66, 3, 75], ['Juno Vale', 'bow', 52, null, null],
  ['Cinder & Salt', 'nbr', 31, -4, 35], ['Cinder & Salt', 'dc9', 38, 2, null],
  ['Oriel Wren', 'zig', 45, -2, 22], ['Hollis Beck', 'mot', 58, 8, 27],
  ['Rook Hayes', 'ter', 41, -11, 60], ['Kestrel Kane', 'lak', 49, 4, 55],
  ['Pulse Cartel', 'spec', 83, -6, 110], ['Lowtide Echo', 'lin', 36, -1, 38],
  ['Marble Tide', 'nbr', 44, 9, 34], ['The Paper Lanterns', 'bow', 29, -3, 30],
  ['Sable Roads', 'cum', 60, 1, 70], ['Gus Mercer', 'blu', 33, -8, 20],
  ['Marble Tide', 'zig', 24, -12, 18, 'cancelled'],
];

// Demo "top artists" each streaming service would return.
const TOP = {
  spotify: ['The Velvet Static', 'Mariah Linden', 'Dusty Hollow Band', 'Neon Parade'],
  apple: ['Cinder & Salt', 'Oriel Wren', 'Juno Vale', 'Lowtide Echo'],
};

export const topArtists = (provider) =>
  (TOP[provider] ?? []).map((name) => ({ name, genre: ARTISTS[name] }));

export const knownArtists = () => Object.entries(ARTISTS).map(([name, genre]) => ({ name, genre }));
export const venueList = () => Object.values(VENUES).map(([name, city, capacity]) => ({ name, city, capacity }));

const STATE = { 'Winston-Salem': 'NC', Raleigh: 'NC', Charlotte: 'NC', Durham: 'NC', Atlanta: 'GA', Nashville: 'TN', 'New York': 'NY', Chicago: 'IL', Washington: 'DC' };

export const isMockId = (externalId) => externalId.startsWith('mock-');

export function fetchConcerts(anchorMs) {
  return SHOWS.map(([artist, vk, start, onsale, price, status = 'scheduled'], i) => {
    const [venue, city, capacity] = VENUES[vk];
    const externalId = `mock-${i + 1}`;
    return {
      external_id: externalId, artist, genre: ARTISTS[artist], venue, venue_external_id: `mock-venue-${venue}`,
      city, state: STATE[city], lat: null, lon: null, capacity,
      starts_at: anchorMs + start * DAY,
      onsale_at: onsale === null ? null : anchorMs + onsale * DAY,
      status, price_min: price,
      ticket_url: ticketUrl(externalId),
    };
  });
}

// Demo shows aren't real listings, so their ticket button opens a real Ticketmaster search for the artist.
export const ticketUrl = (externalId) => {
  const show = SHOWS[Number(String(externalId).replace('mock-', '')) - 1];
  return `https://www.ticketmaster.com/search?q=${encodeURIComponent(show ? show[0] : '')}`;
};

// The "ticket seller" check. `down` is a Set of external ids whose seller is unreachable.
export function confirmAvailability(externalId, down = new Set()) {
  if (down.has(externalId)) return { reachable: false, available: false };
  return { reachable: true, available: true };
}

// Used when a fan reports a broken link: ask the seller for the canonical listing again.
export const resolveTicketUrl = (externalId) => ticketUrl(externalId);
