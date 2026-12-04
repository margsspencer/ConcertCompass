import * as mock from './mock.js';
import { createTicketmaster } from './ticketmaster.js';
import { createJamBase } from './jambase.js';

/**
 * Which concert sources are active:
 *  - Ticketmaster when TICKETMASTER_API_KEY is set (a secret; .dev.vars locally)
 *  - otherwise JamBase when JAMBASE_API_KEY is set (no on-sale dates, so its shows never alert)
 *  - the fictional demo shows when DEMO_MODE is "true", or when there is no key at all
 * `live` is the real source in use (Ticketmaster preferred, since only it has on-sale dates).
 * Demo shows can run next to it so the live-demo controls keep working.
 * *_BASE_URL overrides are only for local testing against a fake server.
 */
export function getSources(env) {
  const tm = env.TICKETMASTER_API_KEY
    ? createTicketmaster(env.TICKETMASTER_API_KEY, env.TICKETMASTER_BASE_URL ? { baseUrl: env.TICKETMASTER_BASE_URL } : {})
    : null;
  const jb = !tm && env.JAMBASE_API_KEY
    ? createJamBase(env.JAMBASE_API_KEY, env.JAMBASE_BASE_URL ? { baseUrl: env.JAMBASE_BASE_URL } : {})
    : null;
  const live = tm ?? jb;
  return { tm, jb, live, demo: env.DEMO_MODE === 'true' || !live };
}

/** Where a concert came from, from its id. */
export const sourceOf = (externalId) =>
  (mock.isMockId(externalId) ? 'demo' : externalId.startsWith('jb-') ? 'jambase' : 'ticketmaster');

const providerFor = (sources, externalId) => {
  const src = sourceOf(externalId);
  return src === 'jambase' ? sources.jb : src === 'ticketmaster' ? sources.tm : null;
};

/** Seller check, routed by where the concert came from. */
export async function confirmAvailability(sources, externalId, { down, now }) {
  if (mock.isMockId(externalId)) return mock.confirmAvailability(externalId, down);
  const p = providerFor(sources, externalId);
  if (p) return p.confirmAvailability(externalId, now);
  return { reachable: false, available: false }; // real concert but no key: hold, never guess
}

export async function resolveTicketUrl(sources, externalId) {
  if (mock.isMockId(externalId)) return mock.resolveTicketUrl(externalId);
  const p = providerFor(sources, externalId);
  if (p) return p.resolveTicketUrl(externalId);
  throw new Error('Concert data service is not configured.');
}

export { mock };
