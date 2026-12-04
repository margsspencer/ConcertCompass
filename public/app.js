// Concert Compass SPA. DOM is built with h() (textContent only) so API data is never parsed as HTML.
const $ = (sel) => document.querySelector(sel);
const view = $('#view');
const state = { me: null, artists: [], cities: [], features: {}, tab: 'home', exploreScope: 'nearby', alertCount: 0, demo: false, onboarding: 0 };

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

// One icon family (24px, 2px stroke, round joins), drawn inline so it takes the text color.
const ICONS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  compass: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5z',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  heart: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z',
  user: 'M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10z',
  music: 'M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  ticket: 'M3 9a3 3 0 0 0 0 6v3a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-3a3 3 0 0 0 0-6V6a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1zM13 5v2M13 17v2M13 11v2',
  zap: 'M13 2 3 14h9l-1 8 10-12h-9z',
  x: 'M18 6 6 18M6 6l12 12',
  check: 'M20 6 9 17l-5-5',
  plus: 'M12 5v14M5 12h14',
  back: 'M15 18l-6-6 6-6',
  out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
};
const icon = (name, { size = 22, fill = false } = {}) => {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: fill ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon' })) svg.setAttribute(k, v);
  const p = document.createElementNS(ns, 'path'); p.setAttribute('d', ICONS[name]); svg.append(p);
  return svg;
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
const fmtShort = (ms) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtDateTime = (ms) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtMonth = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const money = (n) => (n == null ? 'Price not posted' : `from $${n}`);
const cityName = (id) => { const c = state.cities.find((x) => x.id === id); return c ? `${c.name}, ${c.state}` : ''; };

// ---- welcome / auth ----------------------------------------------------------

function authView() {
  let mode = 'register';
  const err = h('div', { class: 'err', role: 'alert' });
  const email = h('input', { type: 'email', id: 'email', autocomplete: 'email', required: true });
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'new-password', required: true, minlength: 8 });
  const hint = h('div', { class: 'field-hint' }, 'At least 8 characters.');
  const submit = h('button', { class: 'primary block', type: 'submit' }, 'Create account');
  const toggle = h('button', { type: 'button', class: 'link-btn' }, 'I already have an account');
  toggle.onclick = () => {
    mode = mode === 'login' ? 'register' : 'login';
    submit.textContent = mode === 'login' ? 'Log in' : 'Create account';
    toggle.textContent = mode === 'login' ? 'Create an account' : 'I already have an account';
    pw.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    hint.hidden = mode === 'login';
    err.textContent = '';
  };
  const form = h('form', { class: 'auth-card', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = ''; submit.disabled = true;
    try {
      await api(`/api/auth/${mode}`, { method: 'POST', body: { email: email.value, password: pw.value } });
      await boot();
    } catch (x) { err.textContent = x.message; } finally { submit.disabled = false; }
  } },
    h('label', { for: 'email' }, 'Email'), email,
    h('label', { for: 'pw' }, 'Password'), pw, hint,
    err, submit, h('div', { class: 'center' }, toggle));

  const step = (n, title, text) => h('li', {}, h('span', { class: 'step-num' }, String(n)), h('div', {}, h('strong', {}, title), h('span', { class: 'muted' }, text)));
  return h('div', { class: 'welcome' },
    h('section', { class: 'hero' },
      h('h2', {}, 'Never miss an on-sale again'),
      h('p', { class: 'lead' }, 'One alert the moment tickets drop for artists you actually listen to, near you and under your budget.'),
      h('ol', { class: 'steps' },
        step(1, 'Pick your city', 'and how far you’ll travel'),
        step(2, 'Add your artists', 'from Spotify or by name'),
        step(3, 'Get one alert', 'only once tickets are really on sale'))),
    form);
}

// ---- onboarding: three short steps for a first-time fan ---------------------------

function chipGroup(options, current, onPick, label) {
  return h('div', { class: 'choice-row', role: 'radiogroup', 'aria-label': label }, options.map(([value, text]) =>
    h('button', { type: 'button', class: 'choice', role: 'radio', 'aria-checked': String(value === current), onclick: () => onPick(value) }, text)));
}

function onboardingView() {
  const step = state.onboarding;
  const dots = h('div', { class: 'dots', 'aria-label': `Step ${step} of 3` }, [1, 2, 3].map((n) => h('span', { class: n <= step ? 'on' : '' })));
  const draft = state.draft ?? (state.draft = { city_id: state.me.city_id, radius_miles: state.me.radius_miles, price_ceiling: state.me.price_ceiling, email_alerts: state.me.email_alerts });
  const next = h('button', { class: 'primary block' }, step === 3 ? 'Finish' : 'Continue');
  let body;

  if (step === 1) {
    const city = cityPicker(draft.city_id, (id) => { draft.city_id = id; next.disabled = !id; });
    next.disabled = !draft.city_id;
    body = [h('h2', {}, 'Where are you?'), h('p', { class: 'muted' }, 'We show concerts near your home city and alert you only inside your radius.'),
      h('label', { for: 'city' }, 'Home city'), city,
      h('label', {}, 'How far will you travel?'),
      chipGroup([[25, '25 mi'], [50, '50 mi'], [100, '100 mi'], [250, '250 mi']], draft.radius_miles, (v) => { draft.radius_miles = v; render(); }, 'Travel radius')];
    next.onclick = guard(async () => {
      state.me = { ...state.me, ...(await api('/api/me/preferences', { method: 'PATCH', body: { city_id: draft.city_id, radius_miles: draft.radius_miles } })).user };
      state.onboarding = 2; render();
    });
  } else if (step === 2) {
    body = [h('h2', {}, 'Who do you listen to?'), h('p', { class: 'muted' }, 'You get an alert only for artists on this list.'),
      streamingButtons(), h('div', { class: 'or' }, 'or add them by name'), artistAdder(), artistChips()];
    next.textContent = state.artists.length ? 'Continue' : 'Skip for now';
    next.onclick = () => { state.onboarding = 3; render(); };
  } else {
    body = [h('h2', {}, 'What’s your limit?'), h('p', { class: 'muted' }, 'Shows above this price never alert you.'),
      chipGroup([[30, '$30'], [60, '$60'], [100, '$100'], [null, 'No limit']], draft.price_ceiling, (v) => { draft.price_ceiling = v; render(); }, 'Price ceiling'),
      h('label', { class: 'toggle', for: 'emailon' }, h('span', {}, 'Email me alerts'),
        h('input', { id: 'emailon', type: 'checkbox', checked: draft.email_alerts, onchange: (e) => { draft.email_alerts = e.target.checked; } })),
      h('div', { class: 'field-hint' }, 'Off = alerts show in the app only.')];
    next.onclick = guard(async () => {
      state.me = { ...state.me, ...(await api('/api/me/preferences', { method: 'PATCH', body: { price_ceiling: draft.price_ceiling, email_alerts: draft.email_alerts } })).user };
      state.onboarding = 0; state.draft = null; sessionStorage.removeItem('cc_onboarding');
      toast('You’re set. We’ll alert you when tickets drop.');
      if (location.hash === '#home') render(); else go('home');
    });
  }
  const back = step > 1 ? h('button', { class: 'icon-btn', 'aria-label': 'Back', onclick: () => { state.onboarding = step - 1; render(); } }, icon('back')) : h('span', { class: 'spacer' });
  return h('section', { class: 'onboard' }, h('div', { class: 'row between' }, back, dots, h('span', { class: 'spacer' })), ...body, next);
}

// ---- shared pieces ---------------------------------------------------------------

// Type-ahead over every US city we know; bigger cities first. Calls onPick(id) when one is chosen.
function cityPicker(currentId, onPick) {
  const input = h('input', { id: 'city', placeholder: 'Start typing your city', autocomplete: 'off', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'city-list', value: cityName(currentId) });
  const list = h('ul', { id: 'city-list', class: 'suggest wide', role: 'listbox', hidden: true });
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const choose = (c) => { input.value = `${c.name}, ${c.state}`; close(); onPick(c.id); };
  input.oninput = () => {
    const q = input.value.trim().toLowerCase().replace(/,.*/, '');
    onPick(null);
    if (!q) return close();
    const score = (c) => (c.name.toLowerCase().startsWith(q) ? 0 : 1);
    const hits = state.cities.filter((c) => c.name.toLowerCase().includes(q))
      .sort((a, b) => score(a) - score(b) || (b.population ?? 0) - (a.population ?? 0)).slice(0, 8);
    list.replaceChildren(...hits.map((c) => h('li', { role: 'option', onmousedown: (e) => { e.preventDefault(); choose(c); } }, c.name, h('span', { class: 'muted' }, c.state))));
    list.hidden = !hits.length; input.setAttribute('aria-expanded', String(!!hits.length));
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const first = list.querySelector('li'); if (first && !list.hidden) first.dispatchEvent(new MouseEvent('mousedown')); }
    if (e.key === 'Escape') close();
  };
  input.onblur = () => setTimeout(close, 150);
  return h('div', { class: 'adder' }, input, list);
}

// Spotify only (Apple Music has no real integration yet). With a Spotify app configured this is the real
// sign-in; without one it imports sample artists so the demo still works.
function streamingButtons() {
  if (state.me.streaming_provider) {
    return h('div', { class: 'linked' }, icon('check', { size: 18 }), `Linked to ${state.me.streaming_provider === 'spotify' ? 'Spotify' : 'Apple Music'}`);
  }
  return h('button', { class: 'spotify block', onclick: guard(async () => {
    if (state.features.spotify_oauth) {
      // Leave for Spotify's own sign-in page; we come back to this same screen afterwards.
      if (state.onboarding) sessionStorage.setItem('cc_onboarding', '2');
      location.href = '/api/me/streaming/spotify/start'; return;
    }
    const r = await api('/api/me/streaming', { method: 'POST', body: { provider: 'spotify' } });
    state.artists = r.artists; state.me.streaming_provider = 'spotify'; toast('Linked (demo). Sample artists flagged'); render();
  }) }, icon('music', { size: 20 }), state.features.spotify_oauth ? 'Link Spotify' : 'Link Spotify (demo)');
}

function artistAdder() {
  const input = h('input', { id: 'aname', placeholder: 'Search for an artist', 'aria-label': 'Artist name', maxlength: 80, autocomplete: 'off', role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': 'suggest' });
  const list = h('ul', { id: 'suggest', class: 'suggest', role: 'listbox', hidden: true });
  const add = guard(async (name) => {
    name = (name ?? input.value).trim();
    if (!name) return;
    state.artists = (await api('/api/me/artists', { method: 'POST', body: { name } })).artists;
    toast(`${name} added`); render();
    setTimeout(() => $('#aname')?.focus(), 0);
  });
  let timer, seq = 0;
  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  input.oninput = () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return close();
    timer = setTimeout(async () => {
      const mine = ++seq;
      let names = [];
      try { names = await api(`/api/artists/search?q=${encodeURIComponent(q)}`); } catch { return; }
      if (mine !== seq) return; // a newer keystroke already asked again
      const flagged = new Set(state.artists.map((a) => a.name.toLowerCase()));
      const options = names.filter((n) => !flagged.has(n.toLowerCase()));
      list.replaceChildren(...options.map((n) => h('li', { role: 'option', onmousedown: (e) => { e.preventDefault(); add(n); } }, icon('plus', { size: 16 }), n)));
      list.hidden = !options.length; input.setAttribute('aria-expanded', String(!!options.length));
    }, 250);
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } if (e.key === 'Escape') close(); };
  input.onblur = () => setTimeout(close, 150);
  return h('div', { class: 'adder' }, h('div', { class: 'row nowrap' }, input, h('button', { class: 'primary square', 'aria-label': 'Add artist', onclick: () => add() }, icon('plus', { size: 20 }))), list);
}

function artistChips() {
  if (!state.artists.length) return h('p', { class: 'muted small chips-empty' }, 'No artists yet.');
  return h('div', { class: 'chips' }, state.artists.map((a) => h('span', { class: 'chip' },
    h('span', {}, a.name, a.source !== 'manual' ? h('span', { class: 'chip-src' }, a.source === 'spotify' ? 'Spotify' : 'Apple') : null),
    h('button', { 'aria-label': `Unflag ${a.name}`, onclick: guard(async () => {
      state.artists = (await api(`/api/me/artists/${a.id}`, { method: 'DELETE' })).artists; render(); }) }, icon('x', { size: 14 })))));
}

// One concert row: date tile, artist, where, and the numbers that decide an alert.
function concertCard(c, { showFlag = true } = {}) {
  const d = new Date(c.starts_at);
  const badges = [];
  if (c.status !== 'scheduled') badges.push(h('span', { class: 'badge bad' }, c.status));
  else if (c.on_sale) badges.push(h('span', { class: 'badge ok' }, 'On sale'));
  else if (c.onsale_at) badges.push(h('span', { class: 'badge warn' }, `On sale ${fmtShort(c.onsale_at)}`));
  else if (c.source !== 'jambase') badges.push(h('span', { class: 'badge' }, 'On-sale date TBA')); // JamBase never lists on-sale dates
  // JamBase shows have a real ticket link but no on-sale date, so link straight to the seller.
  const ticketsLink = c.status === 'scheduled' && (c.on_sale || c.source === 'jambase');
  if (showFlag && c.flagged) badges.push(h('span', { class: 'badge brand' }, 'Your artist'));
  if (c.small_venue) badges.push(h('span', { class: 'badge' }, 'Small venue'));

  const save = h('button', { class: `icon-btn heart${c.saved ? ' on' : ''}`, 'aria-label': c.saved ? `Unsave ${c.artist}` : `Save ${c.artist}`, 'aria-pressed': String(c.saved),
    onclick: guard(async () => {
      if (c.saved) { await api(`/api/saved/${c.id}`, { method: 'DELETE' }); toast('Removed from saved'); }
      else { await api(`/api/saved/${c.id}`, { method: 'PUT', body: { remind_days: 7 } }); toast('Saved. We’ll remind you 7 days before'); }
      render();
    }) }, icon('heart', { fill: c.saved }));

  return h('article', { class: 'card concert' },
    h('div', { class: 'date-tile', 'aria-hidden': 'true' }, h('span', {}, d.toLocaleDateString(undefined, { month: 'short' })), h('strong', {}, String(d.getDate()))),
    h('div', { class: 'grow' },
      h('h4', {}, c.artist),
      h('div', { class: 'meta' }, `${c.venue} · ${c.city}`),
      h('div', { class: 'meta small' }, `${fmtDate(c.starts_at)}${c.distance_miles != null ? ` · ${c.distance_miles} mi away` : ''} · ${c.source === 'jambase' && c.price_min == null ? 'via JamBase' : money(c.price_min)}`),
      c.saved && c.remind_days ? h('div', { class: 'meta small' }, `Reminder ${c.remind_days} days before`) : null,
      h('div', { class: 'row badges' }, badges,
        ticketsLink ? h('a', { class: 'pill', href: c.ticket_url, target: '_blank', rel: 'noopener noreferrer' }, icon('ticket', { size: 14 }), 'Tickets') : null)),
    save);
}

// Lists read best grouped under month headers.
function byMonth(list) {
  const out = []; let last = '';
  for (const c of list) {
    const m = fmtMonth(c.starts_at);
    if (m !== last) { out.push(h('h3', { class: 'month' }, m)); last = m; }
    out.push(concertCard(c));
  }
  return out;
}

const emptyState = (title, text, action) => h('div', { class: 'empty' }, h('strong', {}, title), h('p', {}, text), action ?? null);
// JamBase's terms require attribution wherever its data is shown.
const credit = () => state.features?.concert_source === 'jambase'
  ? h('p', { class: 'meta small credit' }, 'Concert data from ', h('a', { href: 'https://www.jambase.com', target: '_blank', rel: 'noopener noreferrer' }, 'JamBase'))
  : null;
const needsSetup = () => !state.me.city_id
  ? emptyState('Set your city first', 'We use it to show nearby concerts and distance.', h('button', { class: 'primary', onclick: () => go('settings') }, 'Open settings'))
  : null;

// ---- tabs ------------------------------------------------------------------

// Home: your artists' shows near you, the ones about to go on sale first.
async function homeTab() {
  const list = await api('/api/concerts');
  const rank = (c) => (c.status !== 'scheduled' ? 3 : c.on_sale ? 0 : c.onsale_at ? 1 : 2);
  // On sale now (soonest show first), then upcoming on-sales (soonest sale first), then dates not announced.
  const key = (c) => (rank(c) === 1 ? c.onsale_at : c.starts_at);
  const mine = list.filter((c) => c.flagged).sort((a, b) => rank(a) - rank(b) || key(a) - key(b));
  const more = list.filter((c) => !c.flagged && c.status === 'scheduled').slice(0, 4);
  const where = state.me.city_id ? `Within ${state.me.radius_miles} mi of ${cityName(state.me.city_id)}` : '';
  // The one thing to watch: the soonest on-sale among your artists' shows.
  const next = mine.filter((c) => c.status === 'scheduled' && c.onsale_at && !c.on_sale).sort((a, b) => a.onsale_at - b.onsale_at)[0];
  const days = next ? Math.max(1, Math.ceil((next.onsale_at - Date.now()) / 86400000)) : 0;
  const featured = next ? h('section', { class: 'featured', 'aria-label': 'Next on-sale' },
    h('div', { class: 'row between' }, h('span', { class: 'eyebrow' }, 'Next on-sale'), h('span', { class: 'countdown' }, days === 1 ? 'Tomorrow' : `In ${days} days`)),
    h('h3', {}, next.artist),
    h('p', {}, `${next.venue} · ${next.city}`),
    h('p', { class: 'small' }, `Tickets drop ${fmtDateTime(next.onsale_at)} · show ${fmtShort(next.starts_at)}${next.distance_miles != null ? ` · ${next.distance_miles} mi` : ''}`),
    h('div', { class: 'row nowrap promise' }, icon('bell', { size: 16 }), h('span', {}, 'We’ll alert you the moment tickets are really on sale'))) : null;
  return [
    h('div', { class: 'page-head' }, h('h2', {}, 'Your artists nearby'), h('p', { class: 'muted' }, where)),
    needsSetup(),
    featured,
    featured && mine.length > 1 ? h('h3', { class: 'month' }, 'All your shows') : null,
    state.me.city_id ? (mine.length ? mine.filter((c) => c !== next).map((c) => concertCard(c, { showFlag: false }))
      : emptyState(state.artists.length ? 'None of your artists are playing nearby yet' : 'Add the artists you listen to',
        state.artists.length ? 'We’ll alert you the moment one of them goes on sale near you.' : 'You get alerts only for artists on your list.',
        h('button', { class: 'primary', onclick: () => go(state.artists.length ? 'settings' : 'artists') }, state.artists.length ? 'Widen your radius' : 'Add artists'))) : null,
    state.me.city_id && more.length ? [h('div', { class: 'row between section-head' }, h('h3', {}, 'More near you'),
      h('button', { class: 'link-btn', onclick: () => go('explore') }, 'See all')), more.map((c) => concertCard(c))] : null,
    credit(),
  ];
}

// Explore: everything nearby or everywhere, plus suggestions that never alert (FR8).
async function exploreTab() {
  const scopes = [['nearby', 'Nearby'], ['all', 'Everywhere'], ['picks', 'For you']];
  const seg = h('div', { class: 'seg' }, scopes.map(([s, label]) =>
    h('button', { 'aria-pressed': String(state.exploreScope === s), onclick: () => { state.exploreScope = s; render(); } }, label)));
  const where = state.me.city_id ? `Within ${state.me.radius_miles} mi of ${cityName(state.me.city_id)}` : '';
  const head = [h('div', { class: 'page-head' }, h('h2', {}, 'Explore'), h('p', { class: 'muted' }, state.exploreScope === 'nearby' ? where : state.exploreScope === 'all' ? 'Every show we know about' : 'Picked from the genres you listen to')), needsSetup(), seg];
  if (state.exploreScope === 'picks') {
    const { similar, small_venues } = await api('/api/recommendations');
    return [...head, h('p', { class: 'muted small' }, 'Suggestions only. These never send alerts.'),
      h('h3', { class: 'month' }, 'Similar to what you listen to'),
      similar.length ? similar.map((c) => concertCard(c, { showFlag: false })) : emptyState('Nothing similar yet', 'Flag artists with genres to see similar shows.'),
      h('h3', { class: 'month' }, 'Small venues near you'),
      small_venues.length ? small_venues.map((c) => concertCard(c, { showFlag: false })) : emptyState('No small venues in range', 'Try a larger radius in Settings.'), credit()];
  }
  const list = await api(`/api/concerts?scope=${state.exploreScope === 'all' ? 'all' : 'nearby'}`);
  return [...head, list.length ? byMonth(list) : emptyState('No concerts in your radius', 'Try a larger radius in Settings.'), credit()];
}

async function alertsTab() {
  const alerts = await api('/api/alerts');
  const label = { onsale: 'Tickets on sale', reminder: 'Reminder', update: 'Show update' };
  return [h('div', { class: 'page-head' }, h('h2', {}, 'Alerts'), h('p', { class: 'muted' }, 'One alert per show, only for your artists.')),
    alerts.length ? alerts.map((a) => h('article', { class: `card alert ${a.kind}` },
      h('div', { class: 'row between' }, h('span', { class: `badge ${a.kind === 'update' ? 'bad' : 'ok'}` }, label[a.kind]), h('span', { class: 'meta small' }, `Sent ${fmtDateTime(a.created_at)}`)),
      h('h4', {}, a.artist),
      h('div', { class: 'meta' }, `${a.venue} · ${a.city}`),
      h('div', { class: 'meta small' }, `${fmtDate(a.starts_at)}${a.distance_miles != null ? ` · ${a.distance_miles} mi` : ''}${a.price_note ? ` · ${a.price_note}` : ''}`),
      h('div', { class: 'meta small' }, `Email ${a.email_status === 'logged' ? 'logged (demo)' : 'off (dashboard only)'}`),
      a.kind !== 'update' ? h('div', { class: 'row actions' },
        h('a', { class: 'btn primary small', href: a.ticket_url, target: '_blank', rel: 'noopener noreferrer' }, icon('ticket', { size: 16 }), 'Open tickets'),
        h('button', { class: 'small', onclick: guard(async () => { await api(`/api/alerts/${a.id}/report-link`, { method: 'POST' }); toast('Thanks. We re-checked the seller listing and updated the link'); render(); }) },
          a.link_reported ? 'Link re-checked' : 'Link broken?')) : null))
      : emptyState('No alerts yet', 'When one of your artists goes on sale near you, it shows up here.', h('button', { class: 'primary', onclick: () => go('home') }, 'See your artists'))];
}

async function savedTab() {
  const list = await api('/api/saved');
  return [h('div', { class: 'page-head' }, h('h2', {}, 'Saved shows'), h('p', { class: 'muted' }, 'We remind you before each one.')),
    list.length ? list.map((c) => {
      const card = concertCard(c);
      const sel = h('select', { 'aria-label': 'Reminder lead time', class: 'compact', onchange: guard(async (e) => {
        await api(`/api/saved/${c.id}`, { method: 'PUT', body: { remind_days: Number(e.target.value) } }); toast('Reminder updated'); render(); }) },
        [1, 3, 7, 14, 30].map((d) => h('option', { value: d, selected: d === c.remind_days }, `Remind me ${d} day${d > 1 ? 's' : ''} before`)));
      card.querySelector('.grow').append(sel);
      return card;
    }) : emptyState('Nothing saved yet', 'Tap the heart on a show and we’ll remind you before it’s too late.', h('button', { class: 'primary', onclick: () => go('explore') }, 'Explore concerts'))];
}

// Artists: who you follow (the only artists that ever alert you) and every show they have coming up.
async function artistsTab() {
  const all = await api('/api/concerts?scope=all');
  const shows = all.filter((c) => c.flagged);
  const withShows = new Set(shows.map((c) => c.artist));
  const quiet = state.artists.filter((a) => !withShows.has(a.name));
  const linked = state.me.streaming_provider;
  return [h('div', { class: 'page-head' }, h('h2', {}, 'Your artists'), h('p', { class: 'muted' }, 'You get an alert only for these artists.')),
    h('section', { class: 'card' },
      h('h3', {}, 'Add an artist'),
      artistAdder(),
      linked
        ? h('div', { class: 'row between linked-row' }, streamingButtons(),
          h('button', { class: 'small danger', onclick: guard(async () => {
            const r = await api('/api/me/streaming', { method: 'DELETE' }); state.artists = r.artists; state.me.streaming_provider = null; toast('Disconnected and imported artists deleted'); render(); }) }, 'Disconnect'))
        : [h('div', { class: 'or' }, 'or import your top artists'), streamingButtons()],
      linked ? h('p', { class: 'field-hint' }, `Linked to ${linked === 'spotify' ? 'Spotify' : 'Apple Music'}. Disconnecting deletes the artists it imported.`) : null,
      artistChips()),
    state.artists.length ? [h('div', { class: 'row between section-head' }, h('h3', {}, 'Their upcoming shows'), h('span', { class: 'meta small' }, `${shows.length} show${shows.length === 1 ? '' : 's'}, any distance`)),
      shows.length ? byMonth(shows) : null,
      quiet.length ? h('p', { class: 'meta small quiet' }, `No shows announced yet for ${quiet.map((a) => a.name).join(', ')}. We’ll alert you when one is.`) : null]
      : emptyState('No artists yet', 'Search above or link Spotify. Their shows will show up here.'), credit()];
}

async function settingsTab() {
  const { user } = await api('/api/me');
  const me = state.me = { ...state.me, ...user };
  let cityId = me.city_id;
  const city = cityPicker(me.city_id, (id) => { cityId = id; });
  const radius = h('input', { id: 'radius', type: 'number', min: 1, max: 3000, value: me.radius_miles, inputmode: 'numeric' });
  const price = h('input', { id: 'price', type: 'number', min: 0, step: 1, placeholder: 'No limit', value: me.price_ceiling ?? '', inputmode: 'numeric' });
  const emailOn = h('input', { id: 'emailon', type: 'checkbox', checked: me.email_alerts });
  const save = guard(async () => {
    const body = { radius_miles: Number(radius.value), price_ceiling: price.value === '' ? null : Number(price.value), email_alerts: emailOn.checked };
    if (cityId) body.city_id = cityId;
    state.me = { ...state.me, ...(await api('/api/me/preferences', { method: 'PATCH', body })).user };
    toast('Preferences saved');
  });

  return [h('div', { class: 'page-head' }, h('h2', {}, 'Settings'), h('p', { class: 'muted' }, me.email)),
    h('section', { class: 'card' }, h('h3', {}, 'Where and how much'),
      h('label', { for: 'city' }, 'Home city'), city,
      h('div', { class: 'two' },
        h('div', {}, h('label', { for: 'radius' }, 'Travel radius (miles)'), radius),
        h('div', {}, h('label', { for: 'price' }, 'Price ceiling ($)'), price)),
      h('div', { class: 'field-hint' }, 'Alerts above this price are skipped. Leave empty for no limit.'),
      h('label', { class: 'toggle', for: 'emailon' }, h('span', {}, 'Email me alerts'), emailOn),
      h('div', { class: 'field-hint' }, 'Off = alerts appear in the Alerts tab only.'),
      h('button', { class: 'primary', onclick: save }, 'Save preferences')),
    h('p', { class: 'meta small' }, 'Your artists and music account are on the Artists tab.'),
    h('button', { class: 'block subtle', onclick: logout }, icon('out', { size: 18 }), 'Log out')];
}

// ---- demo drawer: stands in for Ticketmaster changing a listing (demo mode only) ----------

async function openDemo() {
  const concerts = await api('/api/concerts?scope=all').catch(() => []);
  const pick = h('select', { 'aria-label': 'Concert' }, concerts.filter((c) => c.status === 'scheduled').map((c) =>
    h('option', { value: c.id }, `${c.artist} — ${c.city}${c.on_sale ? ' (on sale)' : ''}`)));
  const result = h('p', { class: 'meta small', role: 'status' }, 'Pick a show and change it. The alert engine runs right away (normally hourly).');
  const act = (action) => guard(async () => {
    const r = await api('/api/dev/simulate', { method: 'POST', body: { concert_id: Number(pick.value), action } });
    const s = r.stats; const msg = `Engine: ${s.onsale} alert(s), ${s.held} held, ${s.reminders} reminder(s), ${s.updates} update(s)`;
    result.textContent = msg; result.classList.add('fresh'); setTimeout(() => result.classList.remove('fresh'), 600); refreshBadge();
  });
  const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-label': 'Demo controls' },
    h('div', { class: 'row between' }, h('h3', {}, 'Demo controls'), h('button', { class: 'icon-btn', 'aria-label': 'Close demo controls', onclick: closeDemo }, icon('x'))),
    pick,
    h('div', { class: 'demo-grid' },
      h('button', { class: 'primary', onclick: act('onsale') }, 'Put on sale now'),
      h('button', { onclick: act('price-posted') }, 'Post price'),
      h('button', { onclick: act('cancel') }, 'Cancel show'),
      h('button', { onclick: act('seller-down') }, 'Seller down'),
      h('button', { onclick: act('seller-up') }, 'Seller up')),
    result);
  const scrim = h('div', { class: 'scrim', onclick: (e) => { if (e.target === scrim) closeDemo(); } }, sheet);
  document.body.append(scrim);
}
function closeDemo() { document.querySelector('.scrim')?.remove(); render(); }

// ---- shell -----------------------------------------------------------------

const TABS = [['home', 'Home', 'home', homeTab], ['explore', 'Explore', 'compass', exploreTab], ['artists', 'Artists', 'music', artistsTab], ['alerts', 'Alerts', 'bell', alertsTab], ['saved', 'Saved', 'heart', savedTab]];
const PAGES = { settings: settingsTab };

function go(tab) { location.hash = tab; }

async function refreshBadge() {
  try { state.alertCount = (await api('/api/alerts')).length; } catch { return; }
  const dot = document.querySelector('#tabs .dot');
  if (dot) { dot.textContent = state.alertCount; dot.hidden = !state.alertCount; }
}

function renderChrome() {
  const inApp = !!state.me && !state.onboarding;
  const nav = $('#tabs'); nav.hidden = !inApp;
  nav.replaceChildren(...TABS.map(([id, label, ic]) =>
    h('button', { 'aria-current': state.tab === id ? 'page' : null, onclick: () => go(id) },
      icon(ic, { fill: state.tab === id && !['explore', 'artists'].includes(id) }), h('span', {}, label),
      id === 'alerts' ? h('span', { class: 'dot', hidden: !state.alertCount }, String(state.alertCount)) : null)));
  const profile = $('#profile'); profile.hidden = !inApp;
  profile.replaceChildren(icon('user', { fill: state.tab === 'settings' }));
  if (state.tab === 'settings') profile.setAttribute('aria-current', 'page'); else profile.removeAttribute('aria-current');
  const demo = $('#demo'); demo.hidden = !(inApp && state.demo);
  demo.replaceChildren(icon('zap', { size: 18 }), h('span', {}, 'Demo'));
}

const skeleton = () => h('div', { 'aria-busy': 'true', 'aria-label': 'Loading' }, h('div', { class: 'sk sk-title' }),
  [1, 2, 3].map(() => h('div', { class: 'card concert sk-card' }, h('div', { class: 'sk sk-tile' }), h('div', { class: 'grow' }, h('div', { class: 'sk sk-line' }), h('div', { class: 'sk sk-line short' })))));

let shown = null;
async function render() {
  renderChrome();
  if (!state.me) { view.replaceChildren(authView()); shown = 'auth'; return; }
  if (state.onboarding) { view.replaceChildren(onboardingView()); shown = 'onboarding'; return; }
  const page = TABS.find((t) => t[0] === state.tab)?.[3] ?? PAGES[state.tab] ?? homeTab;
  // A new tab gets a skeleton right away; re-rendering the same tab keeps the old content until the new is ready (no flicker).
  const tab = state.tab;
  if (shown !== tab) { view.replaceChildren(skeleton()); window.scrollTo(0, 0); }
  shown = tab;
  try { const kids = [await page()].flat(Infinity).filter(Boolean); if (state.tab === tab && state.me) view.replaceChildren(...kids); }
  catch (e) { if (state.me) view.replaceChildren(emptyState('Something went wrong', e.message, h('button', { onclick: () => render() }, 'Try again'))); } // 401 already showed the login form
  refreshBadge();
}

async function boot() {
  try {
    const [me, cities] = await Promise.all([api('/api/me'), api('/api/cities')]);
    state.me = me.user; state.artists = me.artists; state.cities = cities; state.features = me.features ?? {};
    if (!state.me.city_id) state.onboarding = 1;
    else if (sessionStorage.getItem('cc_onboarding')) state.onboarding = Number(sessionStorage.getItem('cc_onboarding'));
    state.demo = await api('/api/dev/status').then(() => true, () => false);
  } catch { state.me = null; }
  render();
}

async function logout() { await api('/api/auth/logout', { method: 'POST' }).catch(() => {}); state.me = null; state.onboarding = 0; state.draft = null; render(); }

// Coming back from Spotify's sign-in: show the result once, then clean the URL.
const SPOTIFY_MSG = {
  linked: (n) => (Number(n) ? `Spotify linked. ${n} artists flagged` : 'Spotify linked, but it had no top artists yet. Add some by hand below.'),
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

window.addEventListener('hashchange', () => { state.tab = location.hash.slice(1) || 'home'; if (state.me) render(); });
$('#profile').addEventListener('click', () => go('settings'));
$('#demo').addEventListener('click', guard(openDemo));
state.tab = location.hash.slice(1) || 'home';
if (!TABS.some((t) => t[0] === state.tab) && !PAGES[state.tab]) state.tab = 'home';
boot();
