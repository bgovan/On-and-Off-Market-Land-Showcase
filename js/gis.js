// All map-service lookups. Nothing here touches the page.
import { CONFIG } from './config.js';
import { useName } from './landuse.js';

const S = CONFIG.services;
const COUNTIES = ('Alachua,Baker,Bay,Bradford,Brevard,Broward,Calhoun,Charlotte,Citrus,Clay,Collier,Columbia,Miami-Dade,DeSoto,Dixie,Duval,Escambia,Flagler,Franklin,Gadsden,Gilchrist,Glades,Gulf,Hamilton,Hardee,Hendry,Hernando,Highlands,Hillsborough,Holmes,Indian River,Jackson,Jefferson,Lafayette,Lake,Lee,Leon,Levy,Liberty,Madison,Manatee,Marion,Martin,Monroe,Nassau,Okaloosa,Okeechobee,Orange,Osceola,Palm Beach,Pasco,Pinellas,Polk,Putnam,St. Johns,St. Lucie,Santa Rosa,Sarasota,Seminole,Sumter,Suwannee,Taylor,Union,Volusia,Wakulla,Walton,Washington').split(',');
const plain = (s) => String(s).toLowerCase().replace(/^saint/, 'st').replace(/[^a-z]/g, '');
export const countyName = (no) => COUNTIES[Number(no) - 11] || '';
export function countyNumber(name) {
  let p = plain(name);
  if (p === 'dade') p = 'miamidade';
  const i = p ? COUNTIES.findIndex((c) => plain(c) === p) : -1;
  return i < 0 ? null : i + 11;
}

// Owner name and mailing address are deliberately not requested.
const OUT = 'PARCEL_ID,CO_NO,DOR_UC,ASMNT_YR,JV,LND_VAL,LND_SQFOOT,ACT_YR_BLT,TOT_LVG_AR,NO_BULDNG,NO_RES_UNT,SALE_PRC1,SALE_YR1,S_LEGAL,PHY_ADDR1,PHY_CITY,PHY_ZIPCD,TWN,RNG,SEC';
const MILE = 1609.344, SQM_ACRE = 4046.8564;
const quote = (s) => `'${String(s).replace(/'/g, "''")}'`;

// A few requests at a time keeps the public services happy.
let running = 0;
const waiting = [];
async function slot(fn) {
  if (running >= 5) await new Promise((r) => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; waiting.shift()?.(); }
}

async function getJson(url, params, timeout = 25000) {
  const body = new URLSearchParams({ f: 'json', ...params });
  return slot(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const long = body.toString().length > 1500;
        const res = await fetch(long ? url : `${url}?${body}`, { signal: AbortSignal.timeout(timeout), ...(long && { method: 'POST', body }) });
        if (!res.ok) throw new Error(`Map service answered ${res.status}`);
        const json = await res.json();
        if (json.error) throw new Error(json.error.message || 'Map service error');
        return json;
      } catch (e) {
        if (attempt >= 1) throw e;
        await new Promise((r) => setTimeout(r, 800));
      }
    }
  });
}

const query = (layer, params) => getJson(`${layer}/query`, params);
const near = (lng, lat, meters) => ({
  geometry: `${lng},${lat}`, geometryType: 'esriGeometryPoint', inSR: 4326, spatialRel: 'esriSpatialRelIntersects',
  ...(meters && { distance: meters, units: 'esriSRUnit_Meter' }),
});
const SHAPE = { outFields: OUT, returnGeometry: true, outSR: 4326, geometryPrecision: 6 };

/* ---------- geometry ---------- */
const ringArea = (ring) => {                                  // signed, square metres
  const k = Math.cos((ring[0][1] * Math.PI) / 180) * 111320, m = 110950;
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += (ring[i][0] - ring[0][0]) * k * (ring[i + 1][1] - ring[0][1]) * m - (ring[i + 1][0] - ring[0][0]) * k * (ring[i][1] - ring[0][1]) * m;
  return a / 2;
};
export const ringsAcres = (rings) => Math.abs(rings.reduce((t, r) => t + ringArea(r), 0)) / SQM_ACRE;

export function insideRings(rings, x, y) {
  let hit = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit;
  }
  return hit;
}

export function gridInside(rings, n = 14) {
  const pts = rings.flat(), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const out = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = x0 + ((i + 0.5) * (x1 - x0)) / n, y = y0 + ((j + 0.5) * (y1 - y0)) / n;
    if (insideRings(rings, x, y)) out.push([x, y]);
  }
  return out;
}

function centerOf(rings) {                                    // a point that is really on the parcel
  const big = rings.reduce((a, b) => (Math.abs(ringArea(b)) > Math.abs(ringArea(a)) ? b : a));
  const pts = gridInside([big]);
  if (!pts.length) return big[0];
  const cx = pts.reduce((t, p) => t + p[0], 0) / pts.length, cy = pts.reduce((t, p) => t + p[1], 0) / pts.length;
  return pts.reduce((a, b) => (Math.hypot(b[0] - cx, b[1] - cy) < Math.hypot(a[0] - cx, a[1] - cy) ? b : a));
}

export const miles = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180) * 111320, (a[1] - b[1]) * 110950) / MILE;

/* ---------- parcel lookup ---------- */
const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

function toParcel(features, match, note = '') {
  const a = features[0].attributes;
  const rings = features.flatMap((f) => f.geometry?.rings || []);
  if (!rings.length) return null;
  const [lng, lat] = centerOf(rings);
  const sum = (k) => features.reduce((t, f) => t + (Number(f.attributes[k]) || 0), 0);
  return {
    match, note, rings, lat, lng,
    ids: [...new Set(features.map((f) => tidy(f.attributes.PARCEL_ID)))],
    county: countyName(a.CO_NO), code: tidy(a.DOR_UC), use: useName(a.DOR_UC), rollYear: a.ASMNT_YR,
    acres: ringsAcres(rings), justValue: sum('JV'), landValue: sum('LND_VAL'), buildingArea: sum('TOT_LVG_AR'),
    yearBuilt: Number(a.ACT_YR_BLT) || null, salePrice: features.length === 1 ? Number(a.SALE_PRC1) || null : null,
    saleYear: features.length === 1 ? Number(a.SALE_YR1) || null : null,
    address: tidy([tidy(a.PHY_ADDR1), tidy(a.PHY_CITY)].filter(Boolean).join(', ')), legal: tidy(a.S_LEGAL),
  };
}

async function byId(id, co) {
  const bare = id.replace(/[^a-z0-9]/gi, '');
  const forms = [...new Set([id, id.toUpperCase(), bare, bare.toUpperCase(), id.replace(/\s+/g, '')])].map(quote).join(',');
  for (const field of ['PARCEL_ID', 'PARCELNO']) {
    const { features = [] } = await query(S.parcels, { ...SHAPE, where: `${field} IN (${forms})${co ? ` AND CO_NO = ${co}` : ''}`, resultRecordCount: 20 });
    if (features.length) return features;
  }
  return [];
}

const ABBR = { STREET: 'ST', AVENUE: 'AVE', ROAD: 'RD', DRIVE: 'DR', BOULEVARD: 'BLVD', LANE: 'LN', COURT: 'CT', HIGHWAY: 'HWY', PLACE: 'PL', CIRCLE: 'CIR', TERRACE: 'TER', PARKWAY: 'PKWY', TRAIL: 'TRL', NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W' };

async function byAddress(d, co) {
  const street = tidy(d.address.split(',')[0]).toUpperCase().replace(/[.#]/g, '');
  if (!/^\d+\s+\S/.test(street)) return [];
  const short = street.split(' ').map((w) => ABBR[w] || w).join(' ');
  const area = co ? `CO_NO = ${co}` : d.zip ? `PHY_ZIPCD = ${Number(d.zip)}` : d.city ? `PHY_CITY = ${quote(d.city.toUpperCase())}` : '';
  if (!area) return [];
  const { features = [] } = await query(S.parcels, { ...SHAPE, where: `${area} AND PHY_ADDR1 IN (${[...new Set([street, short])].map(quote).join(',')})`, resultRecordCount: 3 });
  return features.length === 1 ? features : [];
}

async function byPoint(lng, lat) {
  const { features = [] } = await query(S.parcels, { ...SHAPE, ...near(lng, lat), resultRecordCount: 1 });
  return features;
}

export async function findParcel(d) {
  const co = countyNumber(d.county);
  if (d.parcelIds.length) {
    const found = [], missing = [];
    let ambiguous = false;
    for (const id of d.parcelIds.slice(0, 25)) {
      const f = await byId(id, co);
      if (new Set(f.map((x) => x.attributes.CO_NO)).size > 1) ambiguous = true;
      else if (f.length) found.push(...f); else missing.push(id);
    }
    if (found.length) return toParcel(found, 'Parcel ID', missing.length ? `Not found in the state roll: ${missing.join(', ')}` : '');
    if (ambiguous && d.lat === undefined && !d.address) throw new Error('This parcel ID exists in more than one county. Add a County column.');
  }
  if (d.lat !== undefined) {
    const f = await byPoint(d.lng, d.lat);
    if (f.length) return toParcel(f, 'Coordinates');
  }
  if (/\d/.test(d.address)) {
    const f = await byAddress(d, co).catch(() => []);
    if (f.length) return toParcel(f, 'Address');
    const g = await getJson(S.geocoder, { SingleLine: [d.address, d.city, d.county && `${d.county} County`, 'FL', d.zip].filter(Boolean).join(', '), countryCode: 'USA', maxLocations: 1, outFields: 'Addr_type' });
    const c = g.candidates?.[0];
    if (c && c.score >= 90 && /Address|POI/.test(c.attributes.Addr_type)) {
      const p = await byPoint(c.location.x, c.location.y);
      if (p.length) return toParcel(p, 'Approximate address', 'Placed by address lookup. Check the outline before relying on it.');
    }
  }
  throw new Error('No matching parcel in the state roll. Check the parcel ID and county, or add latitude and longitude.');
}

/* ---------- area lookups ---------- */
const count = async (p, mi, where) => (await query(S.parcels, { ...near(p.lng, p.lat, mi * MILE), where, returnCountOnly: true })).count;

// DOR codes are stored as text; accept one, two or three digits.
const codeList = (codes) => codes.flatMap((c) => [...new Set([String(c), String(c).padStart(2, '0'), String(c).padStart(3, '0')])]).map(quote).join(',');

export async function homeGrowth(p, mi) {
  const homes = `DOR_UC IN (${codeList([1, 2, 4])}) AND ACT_YR_BLT > 0`, since = (p.rollYear || new Date().getFullYear()) - 5;
  const [all, recent] = await Promise.all([count(p, mi, homes), count(p, mi, `${homes} AND ACT_YR_BLT >= ${since}`)]);
  return { all, recent, since };
}

export async function traffic(p) {
  const { features = [] } = await query(S.traffic, { ...near(p.lng, p.lat, Math.max(400, Math.sqrt(p.acres * SQM_ACRE))), where: 'AADT > 0', outFields: 'AADT,ROADWAY,DESC_FRM,DESC_TO,YEAR_', returnGeometry: false, resultRecordCount: 50 });
  return features.map((f) => f.attributes).sort((a, b) => b.AADT - a.AADT)[0] || null;
}

const envelope = (rings) => {
  const p = rings.flat(), x = p.map((q) => q[0]), y = p.map((q) => q[1]);
  return `${Math.min(...x)},${Math.min(...y)},${Math.max(...x)},${Math.max(...y)}`;
};

export async function floodShare(p) {
  const { features = [] } = await query(S.flood, { where: '1=1', geometry: envelope(p.rings), geometryType: 'esriGeometryEnvelope', inSR: 4326, outSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'FLD_ZONE,ZONE_SUBTY,SFHA_TF', returnGeometry: true, geometryPrecision: 5 });
  if (!features.length) return null;
  const pts = gridInside(p.rings);
  const samples = pts.length ? pts : [[p.lng, p.lat]];
  const zones = {};
  let high = 0, mapped = 0;
  for (const [x, y] of samples) {
    const f = features.find((g) => insideRings(g.geometry.rings, x, y));
    if (!f) continue;
    mapped++;
    zones[f.attributes.FLD_ZONE] = (zones[f.attributes.FLD_ZONE] || 0) + 1;
    if (f.attributes.SFHA_TF === 'T') high++;
  }
  if (!mapped) return null;
  return { high: high / mapped, zones: Object.entries(zones).sort((a, b) => b[1] - a[1]).map(([z]) => z) };
}

// Median $/acre of nearby vacant land sales of roughly the same size.
export async function landSales(p, acres) {
  const year = (p.rollYear || new Date().getFullYear()) - 3;
  for (const mi of [3, 10]) {
    const { features = [] } = await query(S.parcels, {
      ...near(p.lng, p.lat, mi * MILE), outFields: 'SALE_PRC1,SALE_YR1,LND_SQFOOT', returnGeometry: false, resultRecordCount: 500,
      where: `VI_CD1 = 'V' AND QUAL_CD1 IN ('01','02','1','2') AND SALE_YR1 >= ${year} AND SALE_PRC1 > 1000 AND LND_SQFOOT BETWEEN ${Math.round(acres * 43560 * 0.25)} AND ${Math.round(acres * 43560 * 4)}`,
    });
    const per = features.map((f) => f.attributes.SALE_PRC1 / (f.attributes.LND_SQFOOT / 43560)).sort((a, b) => a - b);
    if (per.length >= 3) return { median: per[Math.floor(per.length / 2)], count: per.length, miles: mi, since: year };
  }
  return null;
}

export async function futureLandUse(p) {
  const svc = CONFIG.fluServices.find((s) => plain(s.county) === plain(p.county));
  if (!svc) return null;
  const { features = [] } = await query(svc.url, { ...near(p.lng, p.lat), where: '1=1', outFields: svc.field, returnGeometry: false, resultRecordCount: 1 });
  const text = tidy(features[0]?.attributes[svc.field]);
  return text ? { text, source: svc.source } : null;
}

export async function similarNearby(p, category, mi) {
  const since = (p.rollYear || new Date().getFullYear()) - 10;
  const built = category.codes.every((c) => c >= 50 && c <= 69) ? '' : ` AND ACT_YR_BLT >= ${since}`;
  const { features = [], exceededTransferLimit } = await query(S.parcels, {
    ...near(p.lng, p.lat, mi * MILE), where: `DOR_UC IN (${codeList(category.codes)})${built}`,
    outFields: 'PARCEL_ID,DOR_UC,ACT_YR_BLT,TOT_LVG_AR,LND_SQFOOT,JV,PHY_ADDR1,PHY_CITY,S_LEGAL,TWN,RNG,SEC,NO_RES_UNT',
    returnGeometry: false, returnCentroid: true, outSR: 4326, orderByFields: built ? 'ACT_YR_BLT DESC' : 'LND_SQFOOT DESC', resultRecordCount: 2000,
  });
  const own = new Set(p.ids);
  const places = features.filter((f) => f.centroid && !own.has(tidy(f.attributes.PARCEL_ID))).map(({ attributes: a, centroid: c }) => ({
    lat: c.y, lng: c.x, miles: miles([p.lng, p.lat], [c.x, c.y]), name: tidy(a.PHY_ADDR1) || `Parcel ${tidy(a.PARCEL_ID)}`,
    city: tidy(a.PHY_CITY), use: useName(a.DOR_UC), year: Number(a.ACT_YR_BLT) || null, area: Number(a.TOT_LVG_AR) || 0,
    acres: (Number(a.LND_SQFOOT) || 0) / 43560, value: Number(a.JV) || 0, legal: tidy(a.S_LEGAL),
    section: [a.TWN, a.RNG, a.SEC].map(tidy).join('-'), count: 1,
  }));
  return { since: built ? since : null, truncated: !!exceededTransferLimit, places: category.cluster ? communities(places) : places.sort((a, b) => a.miles - b.miles) };
}

// Hundreds of new houses are not hundreds of developments: group the ones that sit
// close together (about 400 m) and keep groups of five or more.
export function communities(homes) {
  const size = 0.004, cells = new Map(), key = (x, y) => `${x},${y}`;
  for (const h of homes) {
    const k = key(Math.floor(h.lng / size), Math.floor(h.lat / size));
    (cells.get(k) || cells.set(k, []).get(k)).push(h);
  }
  const busy = new Set([...cells].filter(([, v]) => v.length >= 3).map(([k]) => k)), out = [];
  while (busy.size) {
    const [first] = busy; busy.delete(first);
    const stack = [first], group = [];
    while (stack.length) {
      const [x, y] = stack.pop().split(',').map(Number);
      group.push(...cells.get(key(x, y)));
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const k = key(x + dx, y + dy); if (busy.delete(k)) stack.push(k); }
    }
    if (group.length >= 5) out.push(summarise(group));
  }
  return out.sort((a, b) => a.miles - b.miles);
}

function summarise(g) {
  const tally = {}, avg = (k) => g.reduce((t, h) => t + h[k], 0) / g.length;
  for (const h of g) { const s = h.name.replace(/^\d+\s+/, ''); tally[s] = (tally[s] || 0) + 1; }
  const street = Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0];
  const nearest = g.reduce((a, b) => (b.miles < a.miles ? b : a));
  const years = g.map((h) => h.year).filter(Boolean);
  return {
    name: `Homes around ${street}`, city: nearest.city, use: 'New homes', count: g.length, lat: avg('lat'), lng: avg('lng'), miles: nearest.miles,
    year: Math.max(...years), firstYear: Math.min(...years), area: avg('area'), acres: avg('acres'), value: avg('value'), legal: '',
  };
}
