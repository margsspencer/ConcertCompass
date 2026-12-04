// Concert Compass SPA. DOM is built with h() (textContent only) so API data is never parsed as HTML.
const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const state = { me: null, artists: [], cities: [], features: {}, tab: 'concerts', concertScope: 'nearby', alertCount: 0 };

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
};

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.me) { state.me = null; render(); }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const fmtDateTime = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const money = (n) => (n == null ? 'Price not posted' : `from $${n}`);

// ---- auth screen -----------------------------------------------------------

function authView() {
  let mode = 'login';
  const err = h('div', { class: 'err', role: 'alert' });
  const email = h('input', { type: 'email', id: 'email', autocomplete: 'email', required: true });
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true, minlength: 8 });
  const submit = h('button', { class: 'primary', type: 'submit' }, 'Log in');
  const toggle = h('button', { type: 'button', class: 'small' }, 'Create an account');
  toggle.onclick = () => {
    mode = mode === 'login' ? 'register' : 'login';
    submit.textContent = mode === 'login' ? 'Log in' : 'Create account';
    toggle.textContent = mode === 'login' ? 'Create an account' : 'I already have an account';
    pw.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    err.textContent = '';
  };
  const form = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; submit.disabled = true;
    try {
      await api(`/api/auth/${mode}`, { method: 'POST', body: { email: email.value, password: pw.value } });
      await boot();
    } catch (x) { err.textContent = x.message; } finally { submit.disabled = false; }
  } },
    h('h2', {}, 'Never miss an on-sale again'),
    h('p', { class: 'meta' }, 'Link your music, set your city and budget, and get one alert the moment tickets drop for artists you actually listen to.'),
    h('label', { for: 'email' }, 'Email'), email,
    h('label', { for: 'pw' }, 'Password'), pw,
    h('div', { class: 'field-hint' }, 'At least 8 characters.'),
    err,
    h('div', { class: 'row between', style: 'margin-top:12px' }, toggle, submit));
  return form;
}

// ---- cards -----------------------------------------------------------------

function concertCard(c, { showFlag = true } = {}) {
  const badges = [];
  if (c.status !== 'scheduled') badges.push(h('span', { class: 'badge bad' }, c.status));
  else if (c.on_sale) badges.push(h('span', { class: 'badge ok' }, 'On sale'));
  else if (c.onsale_at) badges.push(h('span', { class: 'badge warn' }, `On sale ${fmtDate(c.onsale_at)}`));
  else if (c.source !== 'jambase') badges.push(h('span', { class: 'badge' }, 'On-sale date TBA')); // JamBase never lists on-sale dates
  // JamBase shows have a real ticket link but no on-sale date, so link straight to the seller.
  const ticketsLink = c.status === 'scheduled' && (c.on_sale || c.source === 'jambase');
  if (showFlag && c.flagged) badges.push(h('span', { class: 'badge brand' }, 'Flagged'));
  if (c.small_venue) badges.push(h('span', { class: 'badge' }, 'Small venue'));

  const actions = [];
  if (ticketsLink) actions.push(h('a', { class: 'btn primary small', href: c.ticket_url, target: '_blank', rel: 'noopener noreferrer' }, 'Tickets'));
  actions.push(c.saved
    ? h('button', { class: 'small', onclick: guard(async () => { await api(`/api/saved/${c.id}`, { method: 'DELETE' }); toast('Removed from saved'); render(); }) }, 'Unsave')
    : h('button', { class: 'small', onclick: guard(async () => { await api(`/api/saved/${c.id}`, { method: 'PUT', body: { remind_days: 7 } }); toast('Saved — we’ll remind you 7 days before'); render(); }) }, 'Save'));

  return h('article', { class: 'card' },
    h('div', { class: 'row between' }, h('h4', {}, c.artist), h('div', { class: 'row' }, badges)),
    h('div', { class: 'meta' }, `${c.venue} · ${c.city}`),
    h('div', { class: 'meta' }, `${fmtDate(c.starts_at)}${c.distance_miles != null ? ` · ${c.distance_miles} mi away` : ''} · ${c.source === 'jambase' && c.price_min == null ? 'via JamBase' : money(c.price_min)}`),
    c.saved && c.remind_days ? h('div', { class: 'meta' }, `Reminder ${c.remind_days} days before`) : null,
    h('div', { class: 'row', style: 'margin-top:10px' }, actions));
}

const emptyState = (msg) => h('p', { class: 'empty' }, msg);
// JamBase's terms require attribution wherever its data is shown.
const credit = () => state.features.concert_source === 'jambase'
  ? h('p', { class: 'meta credit' }, 'Concert data from ', h('a', { href: 'https://www.jambase.com', target: '_blank', rel: 'noopener noreferrer' }, 'JamBase'))
  : null;
const needsSetup = () => !state.me.city_id
  ? h('div', { class: 'card' }, h('strong', {}, 'Set your city first. '), 'We use it to show nearby concerts and distance. ',
      h('button', { class: 'small', onclick: () => go('settings') }, 'Open settings'))
  : null;

// ---- tabs ------------------------------------------------------------------

async function concertsTab() {
  const list = await api(`/api/concerts?scope=${state.concertScope}`);
  const seg = h('div', { class: 'seg' },
    ['nearby', 'all'].map((s) => h('button', { 'aria-pressed': String(state.concertScope === s), onclick: () => { state.concertScope = s; render(); } },
      s === 'nearby' ? `Within ${state.me.radius_miles} mi` : 'Everywhere')));
  return [h('h2', {}, 'Concerts'), needsSetup(), seg,
    list.length ? list.map((c) => concertCard(c)) : emptyState('No concerts match your radius. Try a larger radius in Settings.'), credit()];
}

async function alertsTab() {
  const alerts = await api('/api/alerts');
  const label = { onsale: 'Tickets on sale', reminder: 'Reminder', update: 'Show update' };
  return [h('h2', {}, 'Alerts'),
    h('p', { class: 'meta' }, 'One alert per show, only for artists you flag. Recommendations never appear here.'),
    alerts.length ? alerts.map((a) => h('article', { class: 'card' },
      h('div', { class: 'row between' }, h('h4', {}, a.artist),
        h('span', { class: `badge ${a.kind === 'update' ? 'bad' : 'ok'}` }, label[a.kind])),
      h('div', { class: 'meta' }, `${a.venue} · ${a.city}`),
      h('div', { class: 'meta' }, `${fmtDate(a.starts_at)}${a.distance_miles != null ? ` · ${a.distance_miles} mi` : ''}${a.price_note ? ` · ${a.price_note}` : ''}`),
      h('div', { class: 'meta' }, `Sent ${fmtDateTime(a.created_at)} · email ${a.email_status === 'logged' ? 'logged (demo)' : 'off (dashboard only)'}`),
      h('div', { class: 'row', style: 'margin-top:10px' },
        a.kind !== 'update' ? h('a', { class: 'btn primary small', href: a.ticket_url, target: '_blank', rel: 'noopener noreferrer' }, 'Open tickets') : null,
        a.kind !== 'update' ? h('button', { class: 'small', onclick: guard(async () => { await api(`/api/alerts/${a.id}/report-link`, { method: 'POST' }); toast('Thanks — we re-checked the seller listing and updated the link'); render(); }) },
          a.link_reported ? 'Link re-checked' : 'Link broken?') : null)))
      : emptyState('No alerts yet. Flag some artists in Settings, then use the Demo panel to simulate an on-sale.')];
}

async function savedTab() {
  const list = await api('/api/saved');
  return [h('h2', {}, 'Saved shows'), list.length ? list.map((c) => {
    const card = concertCard(c);
    const sel = h('select', { 'aria-label': 'Reminder lead time', onchange: guard(async (e) => {
      await api(`/api/saved/${c.id}`, { method: 'PUT', body: { remind_days: Number(e.target.value) } }); toast('Reminder updated'); render(); }) },
      [1, 3, 7, 14, 30].map((d) => h('option', { value: d, selected: d === c.remind_days }, `Remind me ${d} day${d > 1 ? 's' : ''} before`)));
    card.append(h('div', { style: 'margin-top:10px' }, sel));
    return card;
  }) : emptyState('Nothing saved yet. Save a show and we’ll remind you before it’s too late.')];
}

async function discoverTab() {
  const { similar, small_venues } = await api('/api/recommendations');
  return [h('h2', {}, 'Discover'), h('p', { class: 'meta' }, 'Suggestions only — these never send alerts.'), needsSetup(),
    h('h3', {}, 'Similar to what you listen to'),
    similar.length ? similar.map((c) => concertCard(c, { showFlag: false })) : emptyState('Flag artists with genres to see similar shows.'),
    h('h3', {}, 'Small venues near you'),
    small_venues.length ? small_venues.map((c) => concertCard(c, { showFlag: false })) : emptyState('No small-venue shows in range.'), credit()];
}

async function settingsTab() {
  const { user } = await api('/api/me');
  const me = state.me;
  const city = h('select', { id: 'city' }, h('option', { value: '' }, 'Choose a city…'),
    state.cities.map((c) => h('option', { value: c.id, selected: c.id === me.city_id }, `${c.name}, ${c.state}`)));
  const radius = h('input', { id: 'radius', type: 'number', min: 1, max: 3000, value: me.radius_miles, inputmode: 'numeric' });
  const price = h('input', { id: 'price', type: 'number', min: 0, step: 1, placeholder: 'No limit', value: me.price_ceiling ?? '', inputmode: 'numeric' });
  const emailOn = h('input', { id: 'emailon', type: 'checkbox', checked: me.email_alerts });
  const save = guard(async () => {
    const body = { radius_miles: Number(radius.value), price_ceiling: price.value === '' ? null : Number(price.value), email_alerts: emailOn.checked };
    if (city.value) body.city_id = Number(city.value);
    state.me = { ...state.me, ...(await api('/api/me/preferences', { method: 'PATCH', body })).user };
    toast('Preferences saved');
  });

  const artistName = h('input', { id: 'aname', placeholder: 'Artist name', maxlength: 80 });
  const artistGenre = h('input', { id: 'agenre', placeholder: 'Genre (optional)', maxlength: 40 });
  const addArtist = guard(async () => {
    if (!artistName.value.trim()) return;
    state.artists = (await api('/api/me/artists', { method: 'POST', body: { name: artistName.value, genre: artistGenre.value } })).artists;
    render();
  });
  const chips = state.artists.map((a) => h('span', { class: 'chip' },
    `${a.name}${a.genre ? ` · ${a.genre}` : ''}${a.source !== 'manual' ? ` (${a.source})` : ''}`,
    h('button', { 'aria-label': `Unflag ${a.name}`, onclick: guard(async () => {
      state.artists = (await api(`/api/me/artists/${a.id}`, { method: 'DELETE' })).artists; render(); }) }, '×')));

  const linked = me.streaming_provider;
  const stream = linked
    ? h('div', {}, h('p', { class: 'meta' }, `Linked to ${linked === 'spotify' ? 'Spotify' : 'Apple Music'}. Disconnecting deletes the artists it imported.`),
        h('button', { class: 'danger', onclick: guard(async () => {
          const r = await api('/api/me/streaming', { method: 'DELETE' }); state.artists = r.artists; state.me.streaming_provider = null; toast('Disconnected and imported artists deleted'); render(); }) }, 'Disconnect'))
    : h('div', { class: 'row' }, ['spotify', 'apple'].map((p) => h('button', { onclick: guard(async () => {
        // Real Spotify: leave for Spotify's own sign-in page; we come back to #settings.
        if (p === 'spotify' && state.features.spotify_oauth) { location.href = '/api/me/streaming/spotify/start'; return; }
        const r = await api('/api/me/streaming', { method: 'POST', body: { provider: p } }); state.artists = r.artists; state.me.streaming_provider = p; toast('Linked (demo) — sample artists flagged'); render(); }) },
        p === 'spotify' ? `Link Spotify${state.features.spotify_oauth ? '' : ' (demo)'}` : 'Link Apple Music (demo)')));

  return [h('h2', {}, 'Settings'),
    h('section', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Where and how much'),
      h('label', { for: 'city' }, 'Home city'), city,
      h('label', { for: 'radius' }, 'Travel radius (miles)'), radius,
      h('label', { for: 'price' }, 'Price ceiling ($)'), price,
      h('div', { class: 'field-hint' }, 'Alerts above this price are skipped. Leave empty for no limit.'),
      h('label', { class: 'toggle', for: 'emailon' }, h('span', {}, 'Email me alerts'), emailOn),
      h('div', { class: 'field-hint' }, 'Off = alerts appear in the Alerts tab only.'),
      h('div', { style: 'margin-top:12px' }, h('button', { class: 'primary', onclick: save }, 'Save preferences'))),
    h('section', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Music account'),
      h('p', { class: 'meta' }, state.features.spotify_oauth
        ? 'You sign in on Spotify’s own page, so we never see your password. We read your top artists once and keep no Spotify login.'
        : 'Demo: linking imports sample top artists. Real Spotify sign-in turns on when the app is configured.'), stream),
    h('section', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'Flagged artists'),
      h('p', { class: 'meta' }, 'You get an immediate alert only for these artists.'),
      h('div', { class: 'chips' }, chips.length ? chips : h('span', { class: 'meta' }, 'None yet')),
      h('div', { class: 'row' }, artistName, artistGenre), h('div', { style: 'margin-top:8px' }, h('button', { onclick: addArtist }, 'Add artist'))),
    await demoPanel()];
}

async function demoPanel() {
  let concerts;
  // Probe availability with the read-only status endpoint (404 when DEMO_MODE is off).
  // Never call /api/dev/refresh here: it re-imports provider data and would undo simulated changes.
  try { await api('/api/dev/status'); concerts = await api('/api/concerts?scope=all'); } catch { return null; }
  return h('section', { class: 'card demo' }, h('h3', { style: 'margin-top:0' }, 'Demo controls'),
    h('p', { class: 'meta' }, 'Simulate the concert data service, then run the alert engine (normally hourly).'),
    (() => {
      const pick = h('select', { 'aria-label': 'Concert' }, concerts.filter((c) => c.status === 'scheduled').map((c) => h('option', { value: c.id }, `${c.artist} — ${c.city}${c.on_sale ? ' (on sale)' : ''}`)));
      const act = (action) => guard(async () => {
        const r = await api('/api/dev/simulate', { method: 'POST', body: { concert_id: Number(pick.value), action } });
        const s = r.stats; toast(`Engine: ${s.onsale} alert(s), ${s.held} held, ${s.reminders} reminder(s), ${s.updates} update(s)`); refreshBadge();
      });
      return h('div', {}, pick, h('div', { class: 'row' },
        h('button', { class: 'small', onclick: act('onsale') }, 'Put on sale now'),
        h('button', { class: 'small', onclick: act('price-posted') }, 'Post price'),
        h('button', { class: 'small', onclick: act('cancel') }, 'Cancel show'),
        h('button', { class: 'small', onclick: act('seller-down') }, 'Seller down'),
        h('button', { class: 'small', onclick: act('seller-up') }, 'Seller up')));
    })());
}

// ---- shell -----------------------------------------------------------------

const TABS = [['concerts', 'Concerts', concertsTab], ['alerts', 'Alerts', alertsTab], ['saved', 'Saved', savedTab], ['discover', 'Discover', discoverTab], ['settings', 'Settings', settingsTab]];
const ICON = { concerts: '♫', alerts: '\u{1F514}', saved: '★', discover: '✦', settings: '⚙' };

function go(tab) { location.hash = tab; }

async function refreshBadge() {
  try { state.alertCount = (await api('/api/alerts')).length; } catch { return; }
  const dot = document.querySelector('#tabs .dot');
  if (dot) { dot.textContent = state.alertCount; dot.hidden = !state.alertCount; }
}

function renderTabs() {
  const nav = $('#tabs'); nav.hidden = false; nav.replaceChildren(...TABS.map(([id, label]) =>
    h('button', { 'aria-current': state.tab === id ? 'page' : null, onclick: () => go(id) },
      h('span', { 'aria-hidden': 'true' }, ICON[id]), label,
      id === 'alerts' ? h('span', { class: 'dot', hidden: !state.alertCount }, String(state.alertCount)) : null)));
}

async function render() {
  const logout = $('#logout');
  if (!state.me) { $('#tabs').hidden = true; logout.hidden = true; view.replaceChildren(authView()); return; }
  logout.hidden = false;
  const tab = TABS.find((t) => t[0] === state.tab) ?? TABS[0];
  renderTabs();
  try { view.replaceChildren(...[await tab[2]()].flat(Infinity).filter(Boolean)); }
  catch (e) { if (state.me) view.replaceChildren(h('p', { class: 'empty' }, e.message)); } // 401 already showed the login form
  refreshBadge();
}

async function boot() {
  try {
    const [me, cities] = await Promise.all([api('/api/me'), api('/api/cities')]);
    state.me = me.user; state.artists = me.artists; state.cities = cities; state.features = me.features ?? {};
    // Keep the URL in step, or tapping Concerts from #concerts wouldn't fire hashchange.
    if (!state.me.city_id) { state.tab = 'settings'; history.replaceState(null, '', '#settings'); }
  } catch { state.me = null; }
  render();
}

// Coming back from Spotify's sign-in: show the result once, then clean the URL.
const SPOTIFY_MSG = {
  linked: (n) => (Number(n) ? `Spotify linked — ${n} artists flagged` : 'Spotify linked, but it had no top artists yet. Add some by hand below.'),
  denied: () => 'Spotify link cancelled.',
  expired: () => 'That Spotify sign-in expired. Please try again.',
  'not-allowed': () => 'This Spotify account isn’t on the app’s tester list yet. Ask the team to add your Spotify email.',
  error: () => 'Couldn’t link Spotify. Please try again.',
};
{
  const q = new URLSearchParams(location.search);
  const result = q.get('spotify');
  if (result) {
    history.replaceState(null, '', location.pathname + location.hash);
    setTimeout(() => toast((SPOTIFY_MSG[result] ?? SPOTIFY_MSG.error)(q.get('n'))), 300);
  }
}

window.addEventListener('hashchange', () => { state.tab = location.hash.slice(1) || 'concerts'; if (state.me) render(); });
$('#logout').addEventListener('click', async () => { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); state.me = null; render(); });
state.tab = location.hash.slice(1) || 'concerts';
boot();
