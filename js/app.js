import { CONFIG } from './config.js';
import { readCsv, toDeals, canLocate } from './sheet.js';
import { $, el, int, money, acresText, save, load, tell, showDialog, closeDialog } from './ui.js';
import { importFile } from './importer.js';
import { locate, categoryOf, findNearby, nearbyKey } from './lookup.js';
import { CATEGORIES, categoryFromText } from './landuse.js';
import { runFactors, total, weightOf, grade } from './score.js';
import { parseLink, openLink } from './store.js';
import { Board, boardId, readProject, cleanName, sameName } from './stars.js';

const STORE = 'land-showcase-list', WEIGHTS = 'land-showcase-weights-2';
const state = { deals: [], status: 'on', selected: null, tab: 'details', source: 'sample', favKey: '', favs: new Set(), onlyFavs: false, person: '', board: null, place: '', weights: {} };
let generation = 0;                       // bumped when a new list loads, so old lookups are ignored

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false }).setView([28.1, -82.2], 7);
L.control.zoom({ position: 'topright' }).addTo(map);
L.control.scale({ metric: false }).addTo(map);
const aerial = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics' });
const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors', className: 'streets' }).addTo(map);
const layers = L.control.layers({ Streets: streets, Aerial: aerial }, null, { position: 'bottomright', collapsed: false }).addTo(map);
// Streets for the overview and aerial for a site, until the person picks one.
let pickedLayer = false;
layers.getContainer().addEventListener('click', () => { pickedLayer = true; });
function useLayer(on, off) { if (!pickedLayer && !map.hasLayer(on)) { map.removeLayer(off); map.addLayer(on); } }
map.attributionControl.addAttribution('Parcels: Florida Dept. of Revenue');
const parcelLayer = L.layerGroup().addTo(map), pinLayer = L.layerGroup().addTo(map), nearbyLayer = L.layerGroup().addTo(map);
const latlngs = (rings) => rings.map((r) => r.map(([x, y]) => [y, x]));

function drawMap() {
  parcelLayer.clearLayers(); pinLayer.clearLayers();
  for (const d of visible()) {
    const p = d.parcel, chosen = d.id === state.selected, color = d.status === 'on' ? '#35c08e' : '#f08a4b';
    if (p) {
      if (chosen) L.polygon(latlngs(p.rings), { color: '#12171b', weight: 7, fill: false, interactive: false }).addTo(parcelLayer);
      L.polygon(latlngs(p.rings), { color: chosen ? '#ffd84d' : color, weight: chosen ? 4 : 2, fillOpacity: chosen ? 0.12 : 0.25 }).on('click', () => select(d.id)).addTo(parcelLayer);
    }
    const at = p ? [p.lat, p.lng] : d.lat !== undefined ? [d.lat, d.lng] : null;
    if (at && !chosen) L.circleMarker(at, { radius: 7, color: '#12171b', weight: 2, fillColor: color, fillOpacity: 1 }).bindTooltip(el('span', {}, d.name)).on('click', () => select(d.id)).addTo(pinLayer);
  }
}

function fitAll() {
  const pts = visible().map((d) => (d.parcel ? [d.parcel.lat, d.parcel.lng] : d.lat !== undefined ? [d.lat, d.lng] : null)).filter(Boolean);
  useLayer(streets, aerial);
  if (pts.length) map.fitBounds(pts, { padding: [50, 50], maxZoom: 13, animate: false });
}

/* ---------- list ---------- */
const current = () => state.deals.find((d) => d.id === state.selected);
const scoreOf = (d) => (d.scoring ? null : total(d.factors, state.weights).score);
const acresOf = (d) => d.acres || d.parcel?.acres || null;

const placeOf = (d) => d.market || d.county || d.parcel?.county || d.city || 'Other';
// Who starred a site. In your own full view, client stars show by name and yours stay private.
const canShare = () => state.board && state.source === 'client';
const others = (d) => state.starred?.get(d.id) || [];
const isFav = (d) => (state.person ? others(d).some((n) => sameName(n, state.person)) : state.favs.has(d.id) || others(d).length > 0);
const starLine = (d) => {
  const names = others(d).map((n) => (canShare() && sameName(n, state.board.name) ? 'you' : n)).sort((a, b) => (b === 'you') - (a === 'you') || a.localeCompare(b));
  return names.length ? `Starred by ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}` : '';
};
const inTab = (d) => (state.onlyFavs ? isFav(d) : d.status === state.status) && (!$('size').value || d.sizeFit === $('size').value);

function visible() {
  const q = $('search').value.trim().toLowerCase(), sort = $('sort').value;
  const out = state.deals.filter((d) => inTab(d) && (!state.place || placeOf(d) === state.place)
    && (!q || [d.name, placeOf(d), d.city, d.county, d.address, d.flu, d.zoning, d.use, d.fit, d.highlights, d.parcel?.use, ...d.parcelIds].join(' ').toLowerCase().includes(q)));
  if (sort === 'price') out.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  if (sort === 'acres') out.sort((a, b) => (acresOf(b) ?? -1) - (acresOf(a) ?? -1));
  if (sort === 'score') out.sort((a, b) => (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1));
  if (!sort) out.sort((a, b) => placeOf(a).localeCompare(placeOf(b)) || (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1));
  return out;
}

function renderSide() {
  const tally = new Map(), pool = state.deals.filter(inTab);
  for (const d of pool) tally.set(placeOf(d), (tally.get(placeOf(d)) || 0) + 1);
  if (state.place && !tally.has(state.place)) tally.set(state.place, 0);
  $('btn-fav').setAttribute('aria-pressed', state.onlyFavs);
  $('btn-fav').querySelector('b').textContent = state.deals.filter((d) => state.favs.has(d.id) || others(d).length).length;
  renderPeople();
  const item = (label, place, n) => el('button', { 'aria-pressed': state.place === place, onclick: () => { state.place = place; select(null); } }, el('span', {}, label), ' ', el('b', {}, String(n)));
  $('places').replaceChildren(item('All', '', pool.length), ...[...tally].sort((a, b) => a[0].localeCompare(b[0])).map(([p, n]) => item(p, p, n)));
}

const priceText = (d) => (d.price ? money(d.price) : d.priceNote || (d.status === 'on' ? 'Ask for price' : 'No asking price'));
const level = (s) => (s >= 75 ? 'strong' : s >= 55 ? 'good' : s >= 35 ? 'fair' : 'weak');
const listing = (d, text) => d.link && el('a', { className: 'listing', href: d.link, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${text} for ${d.name}, opens a new tab` }, `${text} ↗`);

// A high total can hide that the heaviest factor is missing, so say so wherever the total shows.
const noZoning = (d) => d.factors?.zoning?.score === null && !d.factors.zoning.pending;

function renderList() {
  document.body.classList.toggle('off', state.status === 'off' && !state.onlyFavs);
  for (const s of ['on', 'off']) {
    const b = $(`btn-${s}`);
    b.setAttribute('aria-pressed', !state.onlyFavs && state.status === s);
    b.querySelector('span').textContent = state.deals.filter((d) => d.status === s).length;
  }
  renderSide();
  const rows = visible(), grouped = !$('sort').value && !state.place, top = $('list').scrollTop;
  let last = null;
  const items = rows.flatMap((d) => {
    const s = scoreOf(d), acres = acresOf(d), head = grouped && placeOf(d) !== last && el('li', { className: 'group' }, last = placeOf(d));
    return [head, el('li', { className: 'site' },
      el('button', { className: 'row', onclick: () => select(d.id), 'aria-current': d.id === state.selected },
        el('span', { className: `chip ${s === null ? 'none' : level(s)}`, title: s === null ? 'No score yet' : `Score ${s} of 100` }, s === null ? '–' : String(s)),
        el('strong', {}, d.name),
        el('span', { className: 'key' }, [acres && acresText(acres), priceText(d), !grouped && !state.place && placeOf(d)].filter(Boolean).map((t) => el('span', {}, t))),
        (d.zoning || d.fit) && el('span', { className: 'sub' }, [d.zoning, d.fit && (/^industrial$/i.test(d.fit) ? 'Industrial fit' : `${/^maybe$/i.test(d.fit) ? 'Possible' : d.fit} industrial`)].filter(Boolean).join(', ')),
        d.highlights && d.highlights !== `${d.zoning} zoning` && el('span', { className: 'sub hi' }, d.highlights),
        (state.onlyFavs || /contract/i.test(d.listingStatus)) && el('span', { className: 'sub' }, [state.onlyFavs && (d.status === 'on' ? 'On market' : 'Off market'), /contract/i.test(d.listingStatus) && d.listingStatus].filter(Boolean).join(', ')),
        starLine(d) && el('span', { className: 'sub stars' }, starLine(d)),
        noZoning(d) && el('span', { className: 'sub warn' }, 'Zoning not confirmed'),
        d.statusUnknown && el('span', { className: 'sub warn' }, 'Status not recognised, kept off market'),
        d.parcelError && state.source !== 'client' && el('span', { className: 'sub warn' }, 'Parcel not found')),
      star(d), listing(d, 'Listing'))].filter(Boolean);
  });
  $('list').replaceChildren(...(items.length ? items : [el('li', { className: 'empty' }, $('search').value ? 'No properties match your search.' : $('size').value ? 'No properties of this size here.' : state.onlyFavs ? 'No favorites here yet. Tap the star on a property to keep it.' : `No ${state.status === 'on' ? 'on' : 'off'} market properties${state.place ? ` in ${state.place}` : ''}.`)]));
  $('list').scrollTop = top;
}

/* ---------- favorites and arrows ---------- */
function star(d) {
  const on = state.favs.has(d.id);
  return el('button', { className: 'star', 'aria-pressed': on, 'aria-label': `Favorite ${d.name}`, 'data-star': d.id, title: on ? 'Remove from favorites' : 'Add to favorites', onclick: (e) => {
    const box = e.currentTarget.closest('#detail') ? $('detail') : $('list');
    if (on) state.favs.delete(d.id); else state.favs.add(d.id);
    save(state.favKey, [...state.favs]);
    if (canShare()) { if (state.board.name) { state.board.set(d.id, !on); tallyStars(); } else askName(); }
    renderList(); drawMap(); renderDetail(); renderArrows();
    [...box.querySelectorAll('[data-star]')].find((b) => b.dataset.star === d.id)?.focus();
  } }, on ? '★' : '☆');
}

function tallyStars() {
  state.starred = new Map();
  for (const s of state.board.all()) state.starred.set(s.site, [...(state.starred.get(s.site) || []), s.name]);
  if (canShare() && state.board.name) { state.favs = new Set(state.board.mine()); save(state.favKey, [...state.favs]); }
}
// Someone's stars changed: refresh what shows them and leave the open tab and scroll alone.
function starsChanged() {
  tallyStars();
  renderList(); renderArrows();
  if (state.onlyFavs) drawMap();
  const d = current(), b = d && $('detail').querySelector('[data-star]');
  if (b && !$('detail').contains(document.activeElement)) b.replaceWith(star(d));
  if (d) $('detail').querySelector('.starline').textContent = starLine(d);
}

function renderPeople() {
  const b = state.board, names = b ? b.names().filter((n) => state.deals.some((d) => others(d).some((x) => sameName(x, n)))) : [];
  if (state.person && !names.some((n) => sameName(n, state.person))) state.person = '';
  $('people').hidden = !state.onlyFavs || names.length < 2;
  const pick = (label, person) => el('button', { 'aria-pressed': sameName(state.person, person), onclick: () => { state.person = person; select(null); } }, label);
  $('people').replaceChildren(pick('Everyone', ''), ...names.map((n) => pick(canShare() && sameName(n, b.name) ? `${n} (you)` : n, n)));
  const local = state.deals.filter((d) => state.favs.has(d.id)).length;
  $('who').hidden = !canShare();
  if (!canShare()) return;
  $('who').replaceChildren(...(b.name ? [el('span', {}, `Starring as ${b.name}`), ' ', el('button', { onclick: askName }, 'Change')]
    : [el('span', {}, local ? 'Your stars are only on this device.' : 'Add your name to share stars.'), ' ', el('button', { onclick: askName }, local ? 'Share them' : 'Add name')]),
    ...(b.offline ? [el('small', { role: 'status' }, 'Shared stars are not reachable right now. Yours are kept here and sent later.')] : []));
}

function askName() {
  const b = state.board, known = b.names().filter((n) => !sameName(n, b.name)), err = el('p', { className: 'error', role: 'alert' });
  const input = el('input', { maxLength: 40, autocomplete: 'given-name', value: b.name, placeholder: 'First name' });
  const use = (name) => {
    if (!cleanName(name)) { err.textContent = 'Type your name.'; input.focus(); return; }
    // Stars saved here before there was a name go along. Switching to another name leaves the old one's alone.
    const carry = b.name ? [] : [...state.favs];
    closeDialog(); b.setName(name, carry); starsChanged(); renderDetail();
  };
  showDialog(el('h2', {}, b.name ? 'Change your name' : 'Who is starring?'),
    el('p', {}, 'Everyone with this link sees which sites you star. On another phone or computer, use the same name to get your stars back.'),
    known.length > 0 && el('div', { className: 'people' }, known.map((n) => el('button', { onclick: () => use(n) }, `I am ${n}`))),
    el('form', { onsubmit: (e) => { e.preventDefault(); use(input.value); } }, el('label', {}, 'Your name', input), err,
      el('div', { className: 'actions' }, el('button', { type: 'button', onclick: closeDialog }, 'Not now'), el('button', { type: 'submit', className: 'primary' }, 'Save'))));
  input.focus();
}

// Shared stars arrive after the list is on screen, so a slow database never holds it up.
async function shareStars(link) {
  const project = await readProject();
  if (!project) return;
  state.board = new Board({ project, board: await boardId(link), key: `land-showcase-stars-${link.id}`, changed: starsChanged });
  starsChanged();
  state.board.watch();
}

function move(by) {
  const rows = visible(), at = rows.findIndex((d) => d.id === state.selected);
  if (!rows.length) return;
  select(rows[at < 0 ? (by > 0 ? 0 : rows.length - 1) : (at + by + rows.length) % rows.length].id);
  $('list').querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
}
function renderArrows() {
  const rows = visible(), at = rows.findIndex((d) => d.id === state.selected);
  $('prev').hidden = $('next').hidden = !rows.length || (rows.length === 1 && at === 0);
  $('place').hidden = at < 0;
  $('place').textContent = at < 0 ? '' : `${at + 1} of ${rows.length}${state.onlyFavs ? ' favorites' : ''}${state.place ? ` in ${state.place}` : ''}`;
}

/* ---------- lookups ---------- */
async function locateAll() {
  const mine = ++generation, todo = state.deals.filter((d) => !d.parcel && canLocate(d));
  let done = 0;
  const queue = [...todo];
  const step = async () => {
    for (let d; mine === generation && (d = queue.shift());) {
      await locate(d);
      if (mine !== generation) return;
      done++;
      $('progress').textContent = done < todo.length ? `Finding parcels: ${done} of ${todo.length}` : '';
      renderList(); drawMap();
      if (!state.selected && (done === 1 || done === todo.length)) fitAll();
      if (d.id === state.selected) { focusSelected(); renderDetail(); }
    }
  };
  if (todo.length) $('progress').textContent = `Finding parcels: 0 of ${todo.length}`;
  await Promise.all([step(), step(), step()]);
}

async function ensureScore(d) {
  if (!d.parcel || d.scoring || d.measured && d.factors) return;
  const cat = categoryOf(d);
  if (d.factors && d.scoredFor === cat) return;
  d.scoring = true; d.scoredFor = cat;
  await runFactors(d, d.parcel, cat, (r) => { d.factors = r; if (d === current() && state.tab === 'score') renderDetail(); });
  d.scoring = false;
  renderList();
  if (d === current()) renderDetail();
}

async function ensureNearby(d) {
  if (!d.parcel) return;
  const cat = categoryOf(d), key = nearbyKey(d);
  if (!cat || d.nearbyKey === key) return drawNearby();
  d.nearbyKey = key; d.nearby = null; d.nearbyError = '';
  renderDetail(); drawNearby();
  try {
    const r = await findNearby(d);
    if (d.nearbyKey !== key) return;
    d.nearby = r;
  } catch { if (d.nearbyKey !== key) return; d.nearbyError = 'The parcel service did not answer. Try again in a minute.'; d.nearbyKey = ''; }
  if (d === current()) { renderDetail(); drawNearby(); }
}

/* ---------- detail ---------- */
let tabTimer;                             // flicking through with the arrows should not start slow searches
function select(id) {
  state.selected = id;
  $('detail').hidden = !id;
  document.querySelector('main').classList.toggle('open', !!id);
  map.invalidateSize();
  renderList(); drawMap(); renderDetail(); drawNearby(); renderArrows();
  const d = current();
  if (!d) return fitAll();
  focusSelected();
  $('detail').scrollTop = 0;
  locate(d).then(() => { if (d === current()) { renderList(); drawMap(); focusSelected(); renderDetail(); clearTimeout(tabTimer); tabTimer = setTimeout(openTab, 500); } });
}
function focusSelected() {
  const d = current();
  useLayer(aerial, streets);
  if (d?.parcel) map.fitBounds(L.polygon(latlngs(d.parcel.rings)).getBounds(), { padding: [60, 60], maxZoom: 18, animate: false });
  else if (d?.lat !== undefined) map.setView([d.lat, d.lng], 15, { animate: false });
}
function openTab() {
  const d = current();
  if (!d) return;
  if (state.tab === 'score') ensureScore(d);
  if (state.tab === 'nearby') ensureNearby(d); else nearbyLayer.clearLayers();
}

function renderDetail() {
  const d = current();
  if (!d) return $('detail').replaceChildren();
  const p = d.parcel, acres = acresOf(d), score = scoreOf(d), tabs = { details: 'Details', score: 'Score', nearby: 'Nearby' };
  $('detail').replaceChildren(...[
    el('div', { className: 'dhead' }, el('h2', {}, d.name), el('div', { className: 'dtools' }, star(d), el('button', { onclick: () => select(null), 'aria-label': 'Close property' }, 'Close'))),
    el('p', { className: 'where' }, [d.address !== d.name && d.address, d.city, (d.county || p?.county) && `${d.county || p.county} County`].filter(Boolean).join(', ')),
    el('div', { className: 'facts' },
      el('div', {}, el('b', {}, priceText(d)), el('span', {}, 'Asking price')),
      acres && el('div', {}, el('b', {}, acresText(acres)), el('span', {}, 'Size')),
      d.price && acres && el('div', {}, el('b', {}, money(d.price / acres)), el('span', {}, 'Per acre')),
      score !== null && el('div', {}, el('b', { className: level(score) }, String(score)), el('span', {}, 'Score'))),
    el('p', { className: 'starline' }, starLine(d)),
    (d.link || d.listingStatus) && el('p', { className: 'cta' }, listing(d, 'View listing'), d.listingStatus && el('span', {}, d.listingStatus)),
    el('div', { className: 'tabs', role: 'tablist' }, Object.entries(tabs).map(([k, label]) => el('button', { role: 'tab', 'aria-selected': state.tab === k, onclick: () => { state.tab = k; renderDetail(); openTab(); $('detail').querySelector(`[aria-selected=true]`).focus(); } }, label))),
    d.parcelError && el('div', { className: 'alert' }, state.source === 'client' ? 'There is no parcel outline for this site yet.' : d.parcelError),
    p?.note && el('div', { className: 'alert' }, p.note),
    ...(state.tab === 'details' ? detailsTab(d) : state.tab === 'score' ? scoreTab(d) : nearbyTab(d))].filter(Boolean));
}

const table = (rows) => el('dl', {}, rows.filter(([, v]) => v).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));

function detailsTab(d) {
  const p = d.parcel, out = [];
  if (d.highlights) out.push(el('p', { className: 'lead' }, d.highlights));
  if (d.notes) out.push(el('p', {}, d.notes));
  if (d.mapFlu) out.push(table([['Future land use', `${d.mapFlu.text} (${d.mapFlu.source})`]]));
  const shown = new Set(['status', 'lat', 'lng', 'coords', 'link', 'highlights', 'name'].map((k) => d.cols?.[k]).filter(Boolean));
  const own = new Set([d.name, d.notes, d.link, d.highlights]);
  out.push(el('h3', {}, state.source === 'client' ? 'Property information' : 'From your list'), table(Object.entries(d.raw).filter(([k, v]) => !own.has(v) && !shown.has(k)).map(([k, v]) => [k, d.price && k === d.cols?.price ? `$${int(d.price)}` : /^https?:\/\/\S+$/.test(v) ? el('a', { href: v, target: '_blank', rel: 'noopener noreferrer' }, 'Open link') : v])));
  if (p) out.push(el('h3', {}, 'From the state parcel roll'), table([
    ['Parcel ID', p.ids.join(', ')], ['County', p.county], ['Site address', p.address], ['Land use', p.use && `${p.use} (${p.code})`],
    ['Mapped size', acresText(p.acres)], ['Just value', p.justValue && `$${int(p.justValue)}`], ['Land value', p.landValue && `$${int(p.landValue)}`],
    ['Building area', p.buildingArea && `${int(p.buildingArea)} sq ft`], ['Year built', p.yearBuilt && String(p.yearBuilt)],
    ['Last sale', p.salePrice > 100 && `$${int(p.salePrice)}${p.saleYear ? ` in ${p.saleYear}` : ''}`], ['Legal', p.legal],
  ]), el('p', { className: 'note' }, `Matched by ${p.match.toLowerCase().replace("id", "ID")}. ${p.rollYear ? `${p.rollYear} tax roll. ` : ''}Outlines are for reference and are not a survey.`));
  else if (!d.parcelError) out.push(el('p', { className: 'note' }, 'Looking up the parcel.'));
  return out;
}

// Whole-market figures from published reports: context for the score, never part of it.
function marketBlock(d) {
  return (d.marketData || []).length ? el('section', { className: 'market' }, el('h3', {}, 'Industrial market'),
    d.marketData.map((m) => el('div', {},
      (m.vacancy || m.rent) && el('div', { className: 'facts' }, m.vacancy && el('div', {}, el('b', {}, m.vacancy), el('span', {}, 'Vacancy')), m.rent && el('div', {}, el('b', {}, m.rent), el('span', {}, 'Asking rent'))),
      el('p', { className: 'note' }, [m.covers && `Covers ${m.covers.replace(/^All of/, 'all of')}.`, m.note].filter(Boolean).join(' '), (m.source || m.link) && ' Source: ', m.link ? el('a', { href: m.link, target: '_blank', rel: 'noopener noreferrer' }, m.source || 'report') : m.source, m.source && m.date && !m.source.includes(m.date) && `, ${m.date}`, (m.source || m.link) && '.', (m.vacancy || m.rent) && ' Not part of the score.')))) : null;
}

function scoreTab(d) { const [top, ...rest] = scoreParts(d); return [top, marketBlock(d), ...rest].filter(Boolean); }
function scoreParts(d) {
  if (!d.parcel && !d.factors) return [el('p', { className: 'note' }, 'The score needs a matched parcel.')];
  if (!d.factors) return [el('p', { role: 'status' }, 'Checking roads, flood zones, sales and growth.')];
  const t = total(d.factors, state.weights);
  const heading = el('div', { className: 'total' });
  const fill = () => {
    if (d.scoring) return heading.replaceChildren(el('span', { role: 'status' }, 'Working out the score. Searching nearby sales and construction can take a minute or two.'));
    const now = total(d.factors, state.weights);
    heading.replaceChildren(el('b', {}, now.score === null ? 'No score' : String(now.score)), el('span', {}, now.score === null ? 'Too little data' : `out of 100. ${grade(now.score)}, from ${now.used} of ${Object.keys(d.factors).length} factors.`));
    if (noZoning(d)) heading.append(el('p', { className: 'alert' }, 'Zoning is not confirmed for this site, so it is not counted in this score. Check it with the city or county.'));
    const { review, ...measured } = d.factors, plain = total(measured, state.weights).score;
    if (review && review.score !== null && state.source !== 'client' && plain !== null) heading.append(el('p', { className: 'note' }, `${plain} without your review. Clients see that score unless you share the My Rating column.`));
  };
  fill();
  const block = (group) => [el('h3', {}, `${group} factors`), ...Object.entries(d.factors).filter(([, f]) => (f.group || 'Local') === group).map(([k, r]) => {
    const f = r, at = weightOf(k, r, state.weights), w = el('span', {}, String(at));
    return el('div', { className: 'factor' },
      el('div', { className: 'top' }, el('span', {}, f.label), el('b', {}, r.pending ? '' : r.score === null ? 'No data' : String(r.score))),
      r.score !== null && el('div', { className: 'bar' }, el('i', { style: `width:${r.score}%` })),
      el('p', {}, r.text),
      el('label', {}, 'Weight', el('input', { type: 'range', min: 0, max: 10, value: at, oninput: (e) => { state.weights[k] = Number(e.target.value); w.textContent = e.target.value; save(WEIGHTS, state.weights); fill(); renderList(); } }), w));
  })];
  return [heading, ...[...new Set(Object.values(d.factors).map((f) => f.group || 'Local'))].flatMap(block),
    el('button', { onclick: () => { state.weights = {}; save(WEIGHTS, state.weights); renderList(); renderDetail(); } }, 'Reset weights'), ' ',
    Object.values(d.factors).some((f) => f.failed) && el('button', { onclick: () => { d.factors = null; ensureScore(d); } }, 'Try missing data again'),
    el('p', { className: 'note' }, `${d.measured ? 'Measured ahead of time. ' : ''}A screening score from public data, not an appraisal. ${t.used < Object.keys(d.factors).length ? 'Factors without data are left out, not counted as zero.' : ''}`)];
}

function nearbyTab(d) {
  if (!d.parcel) return [el('p', { className: 'note' }, 'Nearby developments need a matched parcel.')];
  const cat = categoryOf(d), mi = d.radius || CONFIG.defaultRadius;
  const why = d.measured ? 'the use this list is searching for' : d.category ? 'your choice' : categoryFromText(d.flu) ? `future land use “${d.flu}”` : categoryFromText(d.mapFlu?.text) ? `future land use “${d.mapFlu.text}”` : categoryFromText(d.use) ? `land use “${d.use}”` : d.parcel.use && `tax roll use “${d.parcel.use}”`;
  const out = [el('div', { className: 'controls' },
    el('label', {}, 'Compare with', el('select', { onchange: (e) => { d.category = e.target.value; ensureNearby(d); } }, !cat && el('option', { value: '', disabled: true, selected: true }, 'Choose a use'), Object.entries(CATEGORIES).map(([k, c]) => el('option', { value: k, selected: k === cat }, c.label)))),
    el('label', {}, 'Within', el('select', { onchange: (e) => { d.radius = Number(e.target.value); ensureNearby(d); } }, CONFIG.radii.map((r) => el('option', { value: r, selected: r === mi }, `${r} mile${r > 1 ? 's' : ''}`)))))];
  if (cat && why) out.push(el('p', { className: 'note' }, `Based on ${why}.`));
  if (!cat) return out;
  if (d.nearbyError) return [...out, el('div', { className: 'alert' }, d.nearbyError), el('button', { onclick: () => ensureNearby(d) }, 'Try again')];
  if (!d.nearby) return [...out, el('p', { role: 'status' }, 'Searching nearby parcels. This can take a minute or two.')];
  const n = d.nearby, what = CATEGORIES[cat].label.toLowerCase();
  out.push(el('h3', {}, n.found ? `${int(n.found)}${n.truncated ? ' or more' : ''} within ${mi} mile${mi > 1 ? 's' : ''}` : `No ${what} found within ${mi} mile${mi > 1 ? 's' : ''}`));
  if (n.since) out.push(el('p', { className: 'note' }, CATEGORIES[cat].cluster ? `Groups of five or more homes built since ${n.since}. Groups are drawn from the tax roll, so one may span more than one subdivision.` : `Built since ${n.since}.`));
  out.push(el('ul', { className: 'places' }, n.places.slice(0, 60).map((x) => el('li', {}, el('button', { onclick: () => map.setView([x.lat, x.lng], 16) },
    el('span', {}, x.name), el('b', {}, `${x.miles.toFixed(1)} mi`), el('small', {}, describe(x)))))));
  if (n.found > 60) out.push(el('p', { className: 'note' }, 'The list shows the closest 60.' + (n.places.length > 60 ? ` The map shows ${n.places.length}.` : '')));
  return out;
}
const describe = (x) => (x.count > 1
  ? [`${int(x.count)} homes`, x.firstYear === x.year ? `built ${x.year}` : `built ${x.firstYear} to ${x.year}`, x.area && `average ${int(x.area)} sq ft`, x.value && `average value ${money(x.value)}`]
  : [x.use, x.year && `built ${x.year}`, x.area && `${int(x.area)} sq ft`, x.acres && acresText(x.acres), x.value && `value ${money(x.value)}`]).filter(Boolean).join(', ');

function drawNearby() {
  nearbyLayer.clearLayers();
  const d = current();
  if (state.tab !== 'nearby' || !d?.parcel || !d.nearby) return;
  const ring = L.circle([d.parcel.lat, d.parcel.lng], { radius: (d.radius || CONFIG.defaultRadius) * 1609.344, color: '#e9eef1', weight: 1.5, dashArray: '5 6', fill: false, interactive: false }).addTo(nearbyLayer);
  for (const x of d.nearby.places) {
    const box = el('div', {}, el('strong', {}, x.name), el('br'), describe(x));
    L.circleMarker([x.lat, x.lng], { radius: Math.min(16, 5 + Math.sqrt(x.count - 1)), color: '#12171b', weight: 1.5, fillColor: '#5aa9ff', fillOpacity: 0.9 }).bindPopup(box).addTo(nearbyLayer);
  }
  map.fitBounds(ring.getBounds(), { animate: false });
}

/* ---------- loading a list ---------- */
function setDeals(deals, source, listId = source) {
  const favKey = `land-showcase-favorites-${listId}`;
  Object.assign(state, { deals, source, favKey, favs: new Set(load(favKey)), selected: null, place: '', onlyFavs: false, status: deals.some((d) => d.status === 'on') || !deals.length ? 'on' : 'off' });
  $('search').value = ''; $('progress').textContent = '';
  const note = { sample: 'Sample list. These are public parcels with made-up prices, and none of them are for sale.', admin: 'Your full list, with every row and private column. Clients do not see this page.' }[source];
  $('banner').hidden = !note;
  $('banner').textContent = note || '';
  $('clear').hidden = source !== 'mine';
  const sizes = [...new Set(deals.map((d) => d.sizeFit).filter(Boolean))].sort();
  $('size').hidden = sizes.length < 2;
  $('size').replaceChildren(el('option', { value: '' }, 'Any size'), ...sizes.map((s) => el('option', { value: s }, s)));
  select(null);
  locateAll();
}

const preview = (file) => importFile(file, { done: (deals) => {
  setDeals(deals, 'mine');
  if (!save(STORE, deals)) $('progress').textContent = 'This list is too large to remember. Load it again after a refresh.';
} });

/* ---------- start ---------- */
const setTitle = (t) => { document.title = $('title').textContent = t; };
setTitle(CONFIG.title);
for (const s of ['on', 'off']) $(`btn-${s}`).onclick = () => { Object.assign(state, { status: s, onlyFavs: false, person: '' }); if (!state.deals.some((d) => inTab(d) && placeOf(d) === state.place)) state.place = ''; select(null); };
$('btn-fav').onclick = () => { Object.assign(state, { onlyFavs: !state.onlyFavs, person: '', place: '' }); select(null); };
$('search').oninput = $('sort').onchange = () => { renderList(); drawMap(); renderArrows(); };
$('size').onchange = () => select(null);
$('prev').onclick = () => move(-1);
$('next').onclick = () => move(1);
addEventListener('keydown', (e) => {
  if (!/^Arrow(Left|Right)$/.test(e.key) || e.altKey || e.ctrlKey || e.metaKey || $('dialog').open || document.querySelector('main').hidden) return;
  if (e.target.closest?.('input, select, textarea, #map')) return;
  e.preventDefault(); move(e.key === 'ArrowRight' ? 1 : -1);
});
$('load').onclick = () => { $('file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) preview(f); }; $('file').click(); };
$('admin').onclick = () => { location.hash = '#admin'; };
$('home').onclick = () => { location.hash = ''; };
$('clear').onclick = () => { localStorage.removeItem(STORE); location.reload(); };

async function start() {
  Object.assign(state.weights, load(WEIGHTS));
  if (location.hash.startsWith('#v=')) {                      // a client link
    document.body.classList.add('client');
    $('progress').textContent = 'Opening your list.';
    const link = parseLink(location.hash);
    try {
      if (!link) throw new Error('This link is incomplete. Copy the whole link and try again.');
      const list = await openLink(link);
      setTitle(list.name);
      setDeals(list.deals, 'client', link.id);
      return shareStars(link);
    } catch (e) { $('progress').textContent = ''; return tell('This list did not open', e.message); }
  }
  if (location.hash === '#admin') {
    document.body.classList.add('admin');
    return (await import('./admin.js')).openPanel();
  }
  const full = location.hash.match(/^#full=([a-z0-9]{10})$/);
  if (full) {                                                 // your own view of one list
    try { const { list, deals } = await (await import('./admin.js')).openFull(full[1]); setTitle(list.name); setDeals(deals, 'admin', `full-${list.id}`); return shareStars(list); }
    catch { location.hash = '#admin'; return; }
  }
  const mine = load(STORE);
  if (mine?.length) return setDeals(mine, 'mine');
  const csv = await fetch(CONFIG.sampleFile).then((r) => r.text());
  setDeals(toDeals(readCsv(csv, 'Sample')), 'sample');
}
addEventListener('hashchange', () => location.reload());
start();
