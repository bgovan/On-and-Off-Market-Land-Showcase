// Turns whatever spreadsheet arrives into a clean list of properties.
export const FIELDS = [
  ['status', 'On / Off Market', ['status', 'market status', 'listing status', 'on off market', 'on/off market', 'on or off market', 'market', 'listing type', 'availability']],
  ['name', 'Property name', ['name', 'property name', 'property', 'site name', 'site', 'deal', 'deal name', 'project', 'project name', 'title']],
  ['parcelId', 'Parcel ID', ['parcel id', 'parcel', 'parcel number', 'parcel no', 'parcel ids', 'parcels', 'parcel id s', 'apn', 'pin', 'folio', 'folio number', 'pid', 'strap', 'tax id', 'property id', 'parcelid']],
  ['county', 'County', ['county', 'county name']],
  ['address', 'Address', ['address', 'street address', 'property address', 'site address', 'location', 'street', 'full address']],
  ['city', 'City', ['city', 'municipality', 'town']],
  ['zip', 'ZIP', ['zip', 'zip code', 'zipcode', 'postal code']],
  ['coords', 'Coordinates (one column)', ['coordinates', 'lat long', 'lat lng', 'lat lon', 'latlong', 'latitude longitude', 'gps', 'gps coordinates']],
  ['lat', 'Latitude', ['lat', 'latitude', 'y']],
  ['lng', 'Longitude', ['lng', 'lon', 'long', 'longitude', 'x']],
  ['acres', 'Acres', ['acres', 'acreage', 'size', 'size acres', 'ac', 'gross acres', 'total acres', 'lot size', 'land size', 'size ac']],
  ['price', 'Asking price', ['price', 'asking price', 'ask', 'list price', 'asking', 'listing price', 'sale price', 'purchase price']],
  ['flu', 'Future land use (FLU)', ['flu', 'future land use', 'future landuse', 'flum', 'future land use flu', 'flu designation', 'comp plan']],
  ['zoning', 'Zoning', ['zoning', 'zone', 'zoning code', 'current zoning']],
  ['use', 'Land use', ['land use', 'landuse', 'use', 'property type', 'type', 'current use', 'proposed use']],
  ['notes', 'Description', ['description', 'notes', 'comments', 'remarks', 'summary', 'details']],
  ['link', 'Link', ['link', 'url', 'website', 'listing link', 'listing url']],
];

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9/]+/g, ' ').trim();
const blank = (v) => v === null || v === undefined || String(v).trim() === '';

export function cellText(v) {
  if (blank(v)) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number' && Math.abs(v) >= 1e15) return v.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 });
  return String(v).trim();
}

export function guessMapping(headers) {
  const map = {}, taken = new Set(), h = headers.map(norm);
  for (const exact of [true, false]) {
    for (const [key, , names] of FIELDS) {
      if (map[key] !== undefined) continue;
      for (const n of names) {
        // The loose pass needs a real word, so "y" or "ac" cannot match inside something else.
        const i = h.findIndex((x, j) => !taken.has(j) && (exact ? x === n : n.length > 3 && ` ${x} `.includes(` ${n} `)));
        if (i >= 0) { map[key] = i; taken.add(i); break; }
      }
    }
  }
  return map;
}

export function parseStatus(v) {
  const s = norm(v).replace(/\//g, ' ');
  if (!s) return null;
  if (/\boff\b|offmarket|pocket|unlisted|not listed|private|\bno\b/.test(s)) return 'off';
  if (/\bon\b|onmarket|active|listed|for sale|available|public|mls|\byes\b/.test(s)) return 'on';
  return null;
}

export function parseNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const m = String(v ?? '').replace(/,/g, '').match(/(-?\d*\.?\d+)\s*(k|m|mm|million|thousand)?\b/i);
  if (!m) return null;
  const mult = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6 }[(m[2] || '').toLowerCase()] || 1;
  return Number(m[1]) * mult;
}

const inFlorida = (lat, lng) => lat > 24 && lat < 31.2 && lng > -88 && lng < -79.5;

function readCoords(get) {
  let lat = parseNumber(get('lat')), lng = parseNumber(get('lng'));
  if (lat === null || lng === null) {
    const m = String(get('coords') ?? '').match(/(-?\d+\.\d+)[,\s]+(-?\d+\.\d+)/);
    if (m) [lat, lng] = [Number(m[1]), Number(m[2])];
  }
  if (lat === null || lng === null) return {};
  if (lng > 79 && lng < 88) lng = -lng;                       // west longitude typed without the minus
  if (inFlorida(lng, lat)) [lat, lng] = [lng, lat];           // columns swapped
  return inFlorida(lat, lng) ? { lat, lng } : {};
}

export function splitParcelIds(v) {
  return cellText(v).split(/\s*(?:[;,&\n|]|\band\b)\s*/i).map((s) => s.trim()).filter((s) => /\d/.test(s));
}

function findHeader(data) {
  let best = 0, bestHits = -1;
  data.slice(0, 15).forEach((row, i) => {
    const hits = Object.keys(guessMapping(row.map(cellText))).length;
    if (hits > bestHits) { best = i; bestHits = hits; }
  });
  return best;
}

// sheets: [{ sheet, data: [[cell]] }] -> one table per tab that has content.
export function toTables(sheets) {
  return sheets.map(({ sheet, data }) => {
    const rows = data.filter((r) => r.some((c) => !blank(c)));
    if (rows.length < 2) return null;
    const at = findHeader(rows);
    const seen = {};
    const headers = rows[at].map((c, i) => {
      const base = cellText(c) || `Column ${i + 1}`;
      seen[base] = (seen[base] || 0) + 1;
      return seen[base] > 1 ? `${base} (${seen[base]})` : base;
    });
    return { sheet, headers, rows: rows.slice(at + 1), mapping: guessMapping(headers), tabStatus: parseTabStatus(sheet) };
  }).filter((t) => t && t.rows.length);
}

const parseTabStatus = (name) => (/\boff\b|off.?market/i.test(name) ? 'off' : /\bon\b|on.?market/i.test(name) ? 'on' : null);

// The same property gets the same id in every upload, so links, favorites and saved
// lookups survive an updated spreadsheet. Parcel first, then place, then name.
function keyOf(d) {
  const t = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (d.parcelIds.length) return `p${t(d.county)}|${d.parcelIds.map(t).sort().join('|')}`;
  if (d.lat !== undefined) return `c${d.lat.toFixed(5)},${d.lng.toFixed(5)}`;
  return d.address ? `a${t(d.address)}|${t(d.city)}|${d.zip}` : `n${t(d.name)}`;
}
function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (const ch of s) { const c = ch.codePointAt(0); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// Keep map lookups from the last version for rows that did not move, for half a year.
export function carryOver(before, after) {
  const old = new Map(before.map((d) => [d.id, d])), cutoff = Date.now() - 180 * 864e5;
  for (const d of after) {
    const o = old.get(d.id);
    if (!o?.parcel || !(o.parcel.found > cutoff)) continue;
    Object.assign(d, { parcel: o.parcel, mapFlu: o.mapFlu });
    if (['price', 'acres', 'flu', 'use'].every((k) => o[k] === d[k])) Object.assign(d, { factors: o.factors, scoredFor: o.scoredFor, nearby: o.nearby, nearbyKey: o.nearbyKey });
  }
}

const PRIVATE = /owner|seller|contact|phone|cell|e-?mail|commission|\bfee\b|internal|private|confidential|notes?$|comment|remark|source|broker/i;
export const isPrivateColumn = (name) => PRIVATE.test(name);

// Rows whose status we cannot read go to Off Market and are flagged, so nothing
// private is ever shown as publicly listed by accident.
export function toDeals(tables) {
  const deals = [], used = {};
  for (const t of tables) {
    t.rows.forEach((row) => {
      const get = (k) => (t.mapping[k] === undefined ? null : row[t.mapping[k]]);
      const text = (k) => cellText(get(k));
      const status = parseStatus(get('status')) || t.tabStatus;
      const raw = {};
      t.headers.forEach((h, i) => { if (!blank(row[i])) raw[h] = cellText(row[i]); });
      const parcelIds = splitParcelIds(get('parcelId'));
      deals.push({
        status: status || 'off',
        statusUnknown: !status,
        name: text('name') || text('address') || (parcelIds[0] && `Parcel ${parcelIds[0]}`) || `Property ${deals.length + 1}`,
        parcelIds,
        county: text('county').replace(/\s+county$/i, ''),
        address: text('address'), city: text('city'), zip: text('zip').slice(0, 5),
        ...readCoords(get),
        acres: parseNumber(get('acres')), price: parseNumber(get('price')),
        flu: text('flu'), zoning: text('zoning'), use: text('use'), notes: text('notes'),
        link: /^https?:\/\//i.test(text('link')) ? text('link') : '',
        raw,
        cols: Object.fromEntries(Object.entries(t.mapping).map(([k, i]) => [k, t.headers[i]])),
      });
    });
  }
  for (const d of deals) {
    const id = hash(keyOf(d));
    used[id] = (used[id] || 0) + 1;
    d.id = used[id] > 1 ? `${id}-${used[id]}` : id;
  }
  return deals;
}

export const canLocate = (d) => d.parcelIds.length > 0 || d.lat !== undefined || /\d/.test(d.address);

export async function readFile(file) {
  if (/\.xlsx$/i.test(file.name)) {
    const buffer = await file.arrayBuffer();
    return toTables(await window.readXlsxFile(buffer));
  }
  if (/\.(csv|tsv|txt)$/i.test(file.name)) return readCsv(await file.text(), file.name.replace(/\.\w+$/, ''));
  throw new Error('Use an .xlsx or .csv file. For an older .xls file, open it and save it as .xlsx first.');
}

export function readCsv(text, name) {
  return toTables([{ sheet: name, data: window.Papa.parse(text, { skipEmptyLines: 'greedy' }).data }]);
}

// The copy that goes in a client link. A hidden column is dropped everywhere it was
// used, including the price factor, whose text would otherwise give the price away.
export function forClient(d, keep, n = 1) {
  const seen = (k) => !d.cols[k] || keep.has(d.cols[k]);
  const out = { id: d.id, status: d.status, parcelIds: seen('parcelId') ? d.parcelIds : [], parcel: d.parcel, mapFlu: d.mapFlu, scoredFor: d.scoredFor, category: d.category, cols: seen('price') ? { price: d.cols.price } : {} };
  for (const k of ['county', 'address', 'city', 'zip', 'flu', 'zoning', 'use', 'notes', 'link']) out[k] = seen(k) ? d[k] : '';
  for (const k of ['acres', 'price']) out[k] = seen(k) ? d[k] : null;
  if ((d.cols.lat && seen('lat') && seen('lng')) || (d.cols.coords && seen('coords'))) Object.assign(out, { lat: d.lat, lng: d.lng });
  out.name = d.cols.name && seen('name') && d.raw[d.cols.name] ? d.name : out.address || (out.parcelIds[0] ? `Parcel ${out.parcelIds[0]}` : `${d.status === 'on' ? 'On' : 'Off'} market property ${n}`);
  if (d.factors) {
    out.factors = { ...d.factors };
    if (!seen('price') || !seen('acres')) out.factors.price = { score: null, text: 'Not shared' };
  }
  if (d.nearby) Object.assign(out, { nearbyKey: d.nearbyKey, nearby: { ...d.nearby, places: d.nearby.places.slice(0, 100) } });
  out.raw = Object.fromEntries(Object.entries(d.raw).filter(([k]) => keep.has(k)));
  return out;
}
