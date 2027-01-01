import { CONFIG } from './config.js';
import { readCsv, toDeals, canLocate } from './sheet.js';
import { $, el, int, money, acresText, save, load, tell } from './ui.js';
import { importFile } from './importer.js';
import { locate, categoryOf, findNearby, nearbyKey } from './lookup.js';
import { CATEGORIES, categoryFromText } from './landuse.js';
import { FACTORS, runFactors, total, grade } from './score.js';
import { parseLink, openLink } from './store.js';

const STORE = 'land-showcase-list', WEIGHTS = 'land-showcase-weights';
const state = { deals: [], status: 'on', selected: null, tab: 'details', source: 'sample', favKey: '', favs: new Set(), weights: { ...CONFIG.weights } };
let generation = 0;                       // bumped when a new list loads, so old lookups are ignored

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false }).setView([28.1, -82.2], 7);
L.control.zoom({ position: 'topright' }).addTo(map);
L.control.scale({ metric: false }).addTo(map);
const aerial = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagery: Esri, Maxar, Earthstar Geographics' });
const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
L.control.layers({ Streets: streets, Aerial: aerial }, null, { position: 'bottomright', collapsed: false }).addTo(map);
map.attributionControl.addAttribution('Parcels: Florida Dept. of Revenue');
const parcelLayer = L.layerGroup().addTo(map), pinLayer = L.layerGroup().addTo(map), nearbyLayer = L.layerGroup().addTo(map);
const latlngs = (rings) => rings.map((r) => r.map(([x, y]) => [y, x]));

function drawMap() {
  parcelLayer.clearLayers(); pinLayer.clearLayers();
  for (const d of visible()) {
    const p = d.parcel, chosen = d.id === state.selected, color = d.status === 'on' ? '#0b6b52' : '#9a3b12';
    if (p) {
      if (chosen) L.polygon(latlngs(p.rings), { color: '#14312b', weight: 7, fill: false, interactive: false }).addTo(parcelLayer);
      L.polygon(latlngs(p.rings), { color: chosen ? '#ffd84d' : color, weight: chosen ? 4 : 2, fillOpacity: chosen ? 0.12 : 0.25 }).on('click', () => select(d.id)).addTo(parcelLayer);
    }
    const at = p ? [p.lat, p.lng] : d.lat !== undefined ? [d.lat, d.lng] : null;
    if (at && !chosen) L.circleMarker(at, { radius: 7, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 }).bindTooltip(el('span', {}, d.name)).on('click', () => select(d.id)).addTo(pinLayer);
  }
}

function fitAll() {
  const pts = visible().map((d) => (d.parcel ? [d.parcel.lat, d.parcel.lng] : d.lat !== undefined ? [d.lat, d.lng] : null)).filter(Boolean);
  if (pts.length) map.fitBounds(pts, { padding: [50, 50], maxZoom: 13, animate: false });
}

/* ---------- list ---------- */
const current = () => state.deals.find((d) => d.id === state.selected);
const scoreOf = (d) => (d.scoring ? null : total(d.factors, state.weights).score);
const acresOf = (d) => d.acres || d.parcel?.acres || null;

const inTab = (d, tab) => (tab === 'fav' ? state.favs.has(d.id) : d.status === tab);

function visible() {
  const q = $('search').value.trim().toLowerCase(), sort = $('sort').value;
  const out = state.deals.filter((d) => inTab(d, state.status) && (!q || [d.name, d.city, d.county, d.address, d.flu, d.zoning, d.use, d.parcel?.county, d.parcel?.use, ...d.parcelIds].join(' ').toLowerCase().includes(q)));
  if (sort === 'price') out.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  if (sort === 'acres') out.sort((a, b) => (acresOf(b) ?? -1) - (acresOf(a) ?? -1));
  if (sort === 'score') out.sort((a, b) => (scoreOf(b) ?? -1) - (scoreOf(a) ?? -1));
  return out;
}

function renderList() {
  document.body.classList.toggle('off', state.status === 'off');
  for (const s of ['on', 'off', 'fav']) {
    const b = $(`btn-${s}`);
    b.setAttribute('aria-pressed', state.status === s);
    b.querySelector('span').textContent = state.deals.filter((d) => inTab(d, s)).length;
  }
  const rows = visible();
  $('list').replaceChildren(...(rows.length ? rows.map((d) => {
    const s = scoreOf(d), acres = acresOf(d);
    return el('li', {}, el('button', { className: 'row', onclick: () => select(d.id), 'aria-current': d.id === state.selected },
      el('strong', {}, d.name),
      el('small', {}, [state.status === 'fav' && (d.status === 'on' ? 'On market' : 'Off market'), acres && acresText(acres), d.price && money(d.price), d.county || d.parcel?.county].filter(Boolean).join(', ') || d.city),
      d.statusUnknown && el('small', { className: 'warn' }, 'Status not recognised, kept off market'),
      d.parcelError && el('small', { className: 'warn' }, 'Parcel not found'),
      s !== null && el('span', { className: 'chip', title: `Score ${s} of 100` }, String(s))), star(d));
  }) : [el('li', { className: 'empty' }, $('search').value ? 'No properties match your search.' : state.status === 'fav' ? 'No favorites yet. Tap the star on a property to keep it here.' : `No ${state.status === 'on' ? 'on' : 'off'} market properties in this list.`)]));
}

/* ---------- favorites and arrows ---------- */
function star(d) {
  const on = state.favs.has(d.id);
  return el('button', { className: 'star', 'aria-pressed': on, 'aria-label': `Favorite ${d.name}`, 'data-star': d.id, title: on ? 'Remove from favorites' : 'Add to favorites', onclick: (e) => {
    const box = e.currentTarget.closest('#detail') ? $('detail') : $('list');
    if (on) state.favs.delete(d.id); else state.favs.add(d.id);
    save(state.favKey, [...state.favs]);
    renderList(); drawMap(); renderDetail(); renderArrows();
    [...box.querySelectorAll('[data-star]')].find((b) => b.dataset.star === d.id)?.focus();
  } }, on ? '★' : '☆');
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
  $('place').textContent = at < 0 ? '' : `${at + 1} of ${rows.length}`;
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
  if (!d.parcel || d.scoring) return;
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
  const p = d.parcel, acres = acresOf(d), tabs = { details: 'Details', score: 'Score', nearby: 'Nearby' };
  $('detail').replaceChildren(...[
    el('div', { className: 'dhead' }, el('h2', {}, d.name), el('div', { className: 'dtools' }, star(d), el('button', { onclick: () => select(null), 'aria-label': 'Close property' }, 'Close'))),
    el('p', { className: 'where' }, [d.address !== d.name && d.address, d.city, (d.county || p?.county) && `${d.county || p.county} County`].filter(Boolean).join(', ')),
    el('div', { className: 'facts' },
      el('div', {}, el('b', {}, d.price ? money(d.price) : 'Not given'), el('span', {}, 'Asking price')),
      acres && el('div', {}, el('b', {}, acresText(acres)), el('span', {}, 'Size')),
      d.price && acres && el('div', {}, el('b', {}, money(d.price / acres)), el('span', {}, 'Per acre'))),
    el('div', { className: 'tabs', role: 'tablist' }, Object.entries(tabs).map(([k, label]) => el('button', { role: 'tab', 'aria-selected': state.tab === k, onclick: () => { state.tab = k; renderDetail(); openTab(); $('detail').querySelector(`[aria-selected=true]`).focus(); } }, label))),
    d.parcelError && el('div', { className: 'alert' }, d.parcelError),
    p?.note && el('div', { className: 'alert' }, p.note),
    ...(state.tab === 'details' ? detailsTab(d) : state.tab === 'score' ? scoreTab(d) : nearbyTab(d))].filter(Boolean));
}

const table = (rows) => el('dl', {}, rows.filter(([, v]) => v).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));

function detailsTab(d) {
  const p = d.parcel, out = [];
  if (d.notes) out.push(el('p', {}, d.notes));
  if (d.link) out.push(el('p', {}, el('a', { href: d.link, target: '_blank', rel: 'noopener noreferrer' }, 'Open listing')));
  if (d.mapFlu) out.push(table([['Future land use', `${d.mapFlu.text} (${d.mapFlu.source})`]]));
  const own = new Set([d.name, d.notes, d.link]);
  out.push(el('h3', {}, state.source === 'client' ? 'Property information' : 'From your list'), table(Object.entries(d.raw).filter(([, v]) => !own.has(v)).map(([k, v]) => [k, d.price && k === d.cols?.price ? `$${int(d.price)}` : v])));
  if (p) out.push(el('h3', {}, 'From the state parcel roll'), table([
    ['Parcel ID', p.ids.join(', ')], ['County', p.county], ['Site address', p.address], ['Land use', p.use && `${p.use} (${p.code})`],
    ['Mapped size', acresText(p.acres)], ['Just value', p.justValue && `$${int(p.justValue)}`], ['Land value', p.landValue && `$${int(p.landValue)}`],
    ['Building area', p.buildingArea && `${int(p.buildingArea)} sq ft`], ['Year built', p.yearBuilt && String(p.yearBuilt)],
    ['Last sale', p.salePrice > 100 && `$${int(p.salePrice)}${p.saleYear ? ` in ${p.saleYear}` : ''}`], ['Legal', p.legal],
  ]), el('p', { className: 'note' }, `Matched by ${p.match.toLowerCase().replace("id", "ID")}. ${p.rollYear ? `${p.rollYear} tax roll. ` : ''}Outlines are for reference and are not a survey.`));
  else if (!d.parcelError) out.push(el('p', { className: 'note' }, 'Looking up the parcel.'));
  return out;
}

function scoreTab(d) {
  if (!d.parcel) return [el('p', { className: 'note' }, 'The score needs a matched parcel.')];
  if (!d.factors) return [el('p', { role: 'status' }, 'Checking roads, flood zones, sales and growth.')];
  const t = total(d.factors, state.weights);
  const heading = el('div', { className: 'total' });
  const fill = () => {
    if (d.scoring) return heading.replaceChildren(el('span', { role: 'status' }, 'Working out the score. Searching nearby sales and construction can take a minute or two.'));
    const now = total(d.factors, state.weights);
    heading.replaceChildren(el('b', {}, now.score === null ? 'No score' : String(now.score)), el('span', {}, now.score === null ? 'Too little data' : `out of 100. ${grade(now.score)}, from ${now.used} of ${Object.keys(FACTORS).length} factors.`));
  };
  fill();
  const block = (group) => [el('h3', {}, `${group} factors`), ...Object.entries(FACTORS).filter(([, f]) => f.group === group).map(([k, f]) => {
    const r = d.factors[k], w = el('span', {}, String(state.weights[k]));
    return el('div', { className: 'factor' },
      el('div', { className: 'top' }, el('span', {}, f.label), el('b', {}, r.pending ? '' : r.score === null ? 'No data' : String(r.score))),
      r.score !== null && el('div', { className: 'bar' }, el('i', { style: `width:${r.score}%` })),
      el('p', {}, r.text),
      el('label', {}, 'Weight', el('input', { type: 'range', min: 0, max: 10, value: state.weights[k], oninput: (e) => { state.weights[k] = Number(e.target.value); w.textContent = e.target.value; save(WEIGHTS, state.weights); fill(); renderList(); } }), w));
  })];
  return [heading, ...block('Local'), ...block('Regional'),
    el('button', { onclick: () => { state.weights = { ...CONFIG.weights }; save(WEIGHTS, state.weights); renderList(); renderDetail(); } }, 'Reset weights'), ' ',
    Object.values(d.factors).some((f) => f.failed) && el('button', { onclick: () => { d.factors = null; ensureScore(d); } }, 'Try missing data again'),
    el('p', { className: 'note' }, `A screening score from public data, not an appraisal. ${t.used < Object.keys(FACTORS).length ? 'Factors without data are left out, not counted as zero.' : ''}`)];
}

function nearbyTab(d) {
  if (!d.parcel) return [el('p', { className: 'note' }, 'Nearby developments need a matched parcel.')];
  const cat = categoryOf(d), mi = d.radius || CONFIG.defaultRadius;
  const why = d.category ? 'your choice' : categoryFromText(d.flu) ? `future land use “${d.flu}”` : categoryFromText(d.mapFlu?.text) ? `future land use “${d.mapFlu.text}”` : categoryFromText(d.use) ? `land use “${d.use}”` : d.parcel.use && `tax roll use “${d.parcel.use}”`;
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
  const ring = L.circle([d.parcel.lat, d.parcel.lng], { radius: (d.radius || CONFIG.defaultRadius) * 1609.344, color: '#14312b', weight: 1.5, dashArray: '5 6', fill: false, interactive: false }).addTo(nearbyLayer);
  for (const x of d.nearby.places) {
    const box = el('div', {}, el('strong', {}, x.name), el('br'), describe(x));
    L.circleMarker([x.lat, x.lng], { radius: Math.min(16, 5 + Math.sqrt(x.count - 1)), color: '#fff', weight: 1.5, fillColor: '#2459a6', fillOpacity: 0.9 }).bindPopup(box).addTo(nearbyLayer);
  }
  map.fitBounds(ring.getBounds(), { animate: false });
}

/* ---------- loading a list ---------- */
function setDeals(deals, source, listId = source) {
  const favKey = `land-showcase-favorites-${listId}`;
  Object.assign(state, { deals, source, favKey, favs: new Set(load(favKey)), selected: null, status: deals.some((d) => d.status === 'on') || !deals.length ? 'on' : 'off' });
  $('search').value = ''; $('progress').textContent = '';
  $('banner').hidden = source !== 'sample';
  $('banner').textContent = 'Sample list. These are public parcels with made-up prices, and none of them are for sale.';
  $('clear').hidden = source !== 'mine';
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
for (const s of ['on', 'off', 'fav']) $(`btn-${s}`).onclick = () => { state.status = s; select(null); };
$('search').oninput = $('sort').onchange = () => { renderList(); drawMap(); renderArrows(); };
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
      return setDeals(list.deals, 'client', link.id);
    } catch (e) { $('progress').textContent = ''; return tell('This list did not open', e.message); }
  }
  if (location.hash === '#admin') {
    document.body.classList.add('admin');
    return (await import('./admin.js')).openPanel();
  }
  const mine = load(STORE);
  if (mine?.length) return setDeals(mine, 'mine');
  const csv = await fetch(CONFIG.sampleFile).then((r) => r.text());
  setDeals(toDeals(readCsv(csv, 'Sample')), 'sample');
}
addEventListener('hashchange', () => location.reload());
start();
