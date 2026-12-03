// Real "Link Spotify": OAuth 2.0 Authorization Code with PKCE.
// https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow
// We read the fan's top artists once, flag them, and throw the access token away (NFR3/NFR5):
// no Spotify password or token is ever stored. Re-linking refreshes the list.

const ACCOUNTS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
const SCOPES = 'user-top-read user-follow-read';
const STATE_TTL_MS = 10 * 60 * 1000;
export const CALLBACK_PATH = '/api/auth/spotify/callback';

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = (n) => b64url(crypto.getRandomValues(new Uint8Array(n)));
export const challengeFor = async (verifier) => b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));

const urls = (env) => ({ accounts: env.SPOTIFY_ACCOUNTS_URL || ACCOUNTS, api: env.SPOTIFY_API_URL || API }); // overrides are for local tests only

/**
 * Spotify only accepts http redirects on a loopback IP (127.0.0.1), never "localhost".
 * So a local sign-in started on localhost goes out via 127.0.0.1 and comes back to where it started.
 */
export function redirectUriFor(origin) {
  const u = new URL(origin);
  if (u.hostname === 'localhost') u.hostname = '127.0.0.1';
  return `${u.origin}${CALLBACK_PATH}`;
}

/** Step 1: remember a one-time state + PKCE verifier and send the fan to Spotify's consent screen. */
export async function startUrl(env, db, userId, origin, now) {
  const state = randomString(24);
  const verifier = randomString(48); // 64 chars, within PKCE's 43–128
  const redirectUri = redirectUriFor(origin);
  await db.prepare('DELETE FROM oauth_states WHERE created_at < ?').bind(now - STATE_TTL_MS).run();
  await db.prepare('INSERT INTO oauth_states (state, user_id, verifier, redirect_uri, return_to, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(state, userId, verifier, redirectUri, origin, now).run();
  const q = new URLSearchParams({
    response_type: 'code', client_id: env.SPOTIFY_CLIENT_ID, scope: SCOPES, redirect_uri: redirectUri,
    state, code_challenge_method: 'S256', code_challenge: await challengeFor(verifier),
  });
  return `${urls(env).accounts}/authorize?${q}`;
}

class LinkError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function api(env, token, path) {
  const res = await fetch(`${urls(env).api}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 403) throw new LinkError('not-allowed', 'This Spotify account is not on the app\'s user list yet.');
  if (!res.ok) throw new LinkError('error', `Spotify ${path} → HTTP ${res.status}`);
  return res.json();
}

/** Top artists, falling back to followed artists for brand-new accounts with no listening history. */
export async function fetchArtists(env, token) {
  const pick = (items) => (items ?? []).filter((a) => a?.name).map((a) => ({ name: a.name.slice(0, 80), genre: a.genres?.[0]?.toLowerCase().slice(0, 40) ?? null }));
  for (const range of ['medium_term', 'short_term', 'long_term']) {
    const list = pick((await api(env, token, `/me/top/artists?limit=20&time_range=${range}`)).items);
    if (list.length) return list;
  }
  return pick((await api(env, token, '/me/following?type=artist&limit=20')).artists?.items);
}

/**
 * Step 2: Spotify redirects back with ?code&state (or ?error). Returns
 * { userId, returnTo, artists } on success; throws LinkError otherwise (with returnTo when known).
 */
export async function finish(env, db, params, now) {
  const state = params.get('state') ?? '';
  const row = await db.prepare('SELECT * FROM oauth_states WHERE state = ?').bind(state).first();
  if (row) await db.prepare('DELETE FROM oauth_states WHERE state = ?').bind(state).run(); // single use
  if (!row || now - row.created_at > STATE_TTL_MS) throw new LinkError('expired', 'That Spotify sign-in expired. Please try again.');
  const fail = (code, msg) => Object.assign(new LinkError(code, msg), { returnTo: row.return_to });

  if (params.get('error')) throw fail('denied', 'Spotify access was not granted.');
  const code = params.get('code');
  if (!code) throw fail('error', 'Spotify did not return a code.');

  const res = await fetch(`${urls(env).accounts}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: row.redirect_uri, client_id: env.SPOTIFY_CLIENT_ID, code_verifier: row.verifier }),
  });
  if (!res.ok) throw fail('error', `Spotify token exchange failed (HTTP ${res.status}).`);
  const { access_token: token } = await res.json();
  try {
    return { userId: row.user_id, returnTo: row.return_to, artists: await fetchArtists(env, token) };
  } catch (err) {
    throw Object.assign(err, { returnTo: row.return_to });
  }
}
