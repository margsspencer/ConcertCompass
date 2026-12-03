import * as mock from './mock.js';
import { createTicketmaster } from './ticketmaster.js';

/**
 * Which concert sources are active:
 *  - Ticketmaster when TICKETMASTER_API_KEY is set (a secret; .dev.vars locally)
 *  - the fictional demo shows when DEMO_MODE is "true", or when there is no key at all
 * Both can run together: demo shows keep the live-demo controls working next to real data.
 */
export function getSources(env) {
  const tm = env.TICKETMASTER_API_KEY
    ? createTicketmaster(env.TICKETMASTER_API_KEY, env.TICKETMASTER_BASE_URL ? { baseUrl: env.TICKETMASTER_BASE_URL } : {})
    : null; // TICKETMASTER_BASE_URL is only for local testing against a fake server
  return { tm, demo: env.DEMO_MODE === 'true' || !tm };
}

/** Seller check, routed by where the concert came from. */
export async function confirmAvailability(sources, externalId, { down, now }) {
  if (mock.isMockId(externalId)) return mock.confirmAvailability(externalId, down);
  if (sources.tm) return sources.tm.confirmAvailability(externalId, now);
  return { reachable: false, available: false }; // real concert but no key: hold, never guess
}

export async function resolveTicketUrl(sources, externalId) {
  if (mock.isMockId(externalId)) return mock.resolveTicketUrl(externalId);
  if (sources.tm) return sources.tm.resolveTicketUrl(externalId);
  throw new Error('Concert data service is not configured.');
}

export { mock };
