import test from 'node:test';
import assert from 'node:assert/strict';
import { toTables, toDeals, parseStatus, parseNumber, splitParcelIds, guessMapping, forClient, carryOver, splitWorkbook, applyMeasured, canLocate, isPrivateColumn, applyMarkets } from '../js/sheet.js';
import { categoryFromText, categoryFromCode } from '../js/landuse.js';
import { communities, countyNumber, countyName, ringsAcres, insideRings } from '../js/gis.js';
import { total } from '../js/score.js';
import { parseLink } from '../js/store.js';
import { encrypt, decrypt, makePassword } from '../js/crypto.js';

test('status words', () => {
  for (const s of ['On Market', 'on-market', 'Active', 'Listed', 'For Sale']) assert.equal(parseStatus(s), 'on', s);
  for (const s of ['Off Market', 'OFF', 'off-market', 'Unlisted', 'Not listed']) assert.equal(parseStatus(s), 'off', s);
  assert.equal(parseStatus('Under review'), null);
});
test('numbers', () => {
  assert.equal(parseNumber('$1,250,000'), 1250000);
  assert.equal(parseNumber('$1.2M'), 1200000);
  assert.equal(parseNumber('12.5 acres'), 12.5);
  assert.equal(parseNumber('Call for price'), null);
});
test('title rows, tabs as status, unknown status stays off market', () => {
  const deals = toDeals(toTables([
    { sheet: 'On Market', data: [['Client list'], [], ['Site Name', 'Parcel #', 'County', 'Asking Price', 'Acreage'], ['A', '12-34', 'Polk County', '$1M', 10]] },
    { sheet: 'Pipeline', data: [['Name', 'Latitude', 'Longitude'], ['B', 28.1, 82.2]] },
  ]));
  assert.deepEqual(deals.map((d) => [d.name, d.status, d.statusUnknown]), [['A', 'on', false], ['B', 'off', true]]);
  assert.equal(deals[0].county, 'Polk'); assert.equal(deals[0].price, 1e6); assert.deepEqual(deals[0].parcelIds, ['12-34']);
  assert.equal(deals[1].lng, -82.2);
});
test('land use columns do not collide', () => {
  const m = guessMapping(['Future Land Use', 'Land Use', 'Listing Status', 'Size (AC)']);
  assert.deepEqual([m.flu, m.use, m.listingStatus, m.acres], [0, 1, 2, 3]);
});
test('several parcels in one cell', () => assert.deepEqual(splitParcelIds('01-22; 03-44, 05 & 06'), ['01-22', '03-44', '05', '06']));
test('categories', () => {
  assert.equal(categoryFromText('Low Density Residential'), 'residential');
  assert.equal(categoryFromText('Medium Density Residential'), 'multifamily');
  assert.equal(categoryFromText('Mixed Use'), 'retail');
  assert.equal(categoryFromText('Light Industrial'), 'industrial');
  assert.equal(categoryFromText('Agricultural/Rural'), 'agriculture');
  assert.equal(categoryFromCode('099'), 'residential'); assert.equal(categoryFromCode('048'), 'industrial'); assert.equal(categoryFromCode(''), null);
});
test('counties', () => {
  assert.equal(countyNumber('Saint Johns'), 65); assert.equal(countyNumber('St. Lucie'), 66); assert.equal(countyNumber('Dade'), 23);
  assert.equal(countyNumber('Washington'), 77); assert.equal(countyName(63), 'Polk'); assert.equal(countyNumber(''), null);
});
test('geometry', () => {
  const sq = [[-82, 28], [-82, 28.01], [-81.99, 28.01], [-81.99, 28], [-82, 28]];
  assert.ok(Math.abs(ringsAcres([sq]) - 269) < 3);
  assert.ok(insideRings([sq], -81.995, 28.005)); assert.ok(!insideRings([sq], -82.1, 28.005));
});
test('homes group into communities, strays do not', () => {
  const h = (i, lng) => ({ name: `${i} OAK ST`, city: 'X', lat: 28, lng: lng + i * 1e-4, miles: 1, year: 2022, area: 2000, acres: 0.2, value: 3e5, count: 1 });
  const out = communities([...Array(12).keys()].map((i) => h(i, -82)).concat([h(1, -81.9)]));
  assert.equal(out.length, 1); assert.equal(out[0].count, 12); assert.equal(out[0].name, 'Homes around OAK ST');
});
test('score skips missing factors and needs two', () => {
  assert.deepEqual(total({ road: { score: 80 }, flood: { score: 40 }, price: { score: null } }, { road: 1, flood: 3, price: 9 }), { score: 50, used: 2 });
  assert.equal(total({ road: { score: 80 } }, { road: 5 }).score, null);
});
test('hidden columns never reach the client file', () => {
  const [d] = toDeals(toTables([{ sheet: 'S', data: [['Name', 'Status', 'Price', 'Notes', 'Owner', 'Parcel ID'], ['Secret Ranch', 'off', 7654321, 'motivated', 'Jane Roe', '99-1']] }]));
  d.factors = { price: { score: 50, text: '$7654321' } };
  const s = JSON.stringify(forClient(d, new Set(['Status', 'Parcel ID'])));
  for (const x of ['Secret', '7654321', 'motivated', 'Jane']) assert.ok(!s.includes(x), x);
  assert.ok(s.includes('99-1'));
});
test('password file round trip', async () => {
  const pw = makePassword(), f = await encrypt([{ a: 'Off market' }], pw);
  assert.ok(!JSON.stringify(f).includes('market'));
  assert.deepEqual(await decrypt(f, pw), [{ a: 'Off market' }]);
  await assert.rejects(decrypt(f, 'wrong-password'));
});
test('ids survive reordering, renaming and price changes', () => {
  const make = (rows) => toDeals(toTables([{ sheet: 'S', data: [['Name', 'Status', 'Price', 'County', 'Parcel ID'], ...rows] }]));
  const a = make([['A', 'on', 1, 'Polk', '12-34'], ['B', 'off', 2, 'Polk', '56']]);
  const b = make([['New', 'on', 9, 'Polk', '99'], ['B2', 'on', 5, 'Polk County', '56'], ['A', 'on', 1, 'Polk', '1234']]);
  assert.equal(a[0].id, b[2].id); assert.equal(a[1].id, b[1].id); assert.notEqual(b[0].id, b[1].id);
  const dup = make([['A', 'on', 1, 'Polk', '1'], ['A', 'on', 1, 'Polk', '1']]);
  assert.notEqual(dup[0].id, dup[1].id);
});
test('an update keeps the parcel, and the score only when its inputs did not change', () => {
  const old = [{ id: 'x', price: 1, parcel: { found: Date.now() }, factors: 1 }, { id: 'y', price: 1, parcel: { found: Date.now() }, factors: 1 }, { id: 'z', parcel: { found: 1 } }];
  const now = [{ id: 'x', price: 1 }, { id: 'y', price: 2 }, { id: 'z' }];
  carryOver(old, now);
  assert.ok(now[0].factors && now[1].parcel && !now[1].factors && !now[2].parcel);
});
test('client links', () => {
  assert.deepEqual(parseLink('#v=abcdefghj2.abcdefghjkmnpqrstuvwxyz2'), { id: 'abcdefghj2', key: 'abcdefghjkmnpqrstuvwxyz2' });
  assert.equal(parseLink('#v=abcdefghj2.short'), null);
});

test('measured tab attaches by site ID, survives an update without it, and hides prices', () => {
  const sites = (price) => ({ sheet: 'Sites', data: [['Site ID', 'Status', 'Property Name', 'Market', 'Asking Price', 'Listing Status', 'Show To Client', 'My Rating'], ['LS-1', 'On Market', 'A', 'Lakeland', price, 'Under contract', 'No', 'Red']] });
  const m = { parcel: { rings: [[[0, 0]]] }, factors: { zoning: { score: 90, text: 'Zoned' }, value: { score: 10, text: '$5 an acre' }, review: { score: 10, text: 'Reviewed' } }, nearby: { category: 'industrial', radius: 3, places: [] } }, j = JSON.stringify(m);
  const one = splitWorkbook([{ sheet: 'How to', data: [['x'], ['y']] }, sites(5), { sheet: 'Measured', data: [['Site ID', 'Data'], ['LS-1', j.slice(0, 40), j.slice(40)]] }]);
  const [d] = applyMeasured(toDeals(one.tables), one.measured);
  assert.deepEqual([d.status, d.market, d.show, d.rating, d.measured, d.nearbyKey], ['on', 'Lakeland', 'no', 'Red', true, 'industrial:3']);
  const next = toDeals(splitWorkbook([sites(6)]).tables);
  carryOver([d], next);
  assert.equal(next[0].id, d.id); assert.equal(next[0].factors.zoning.score, 90);
  const c = forClient(d, new Set(['Status', 'Property Name', 'Market']));
  assert.equal(c.factors.value.text, 'Not shared'); assert.equal(c.factors.zoning.score, 90); assert.ok(!JSON.stringify(c).includes('Red')); assert.equal(c.factors.review, undefined);
  assert.equal(forClient(d, new Set(['My Rating'])).factors.review.score, 10);
});

test('template example rows are skipped and private columns are recognised', () => {
  const d = toDeals(toTables([{ sheet: 'Sites', data: [['Site ID', 'Status', 'Property Name', 'Address'], ['EXAMPLE-1', 'On Market', 'x', '1 A St'], ['LT-3', 'Off Market', 'y', 'US Highway 41']] }]));
  assert.equal(d.length, 1); assert.equal(canLocate(d[0]), false); assert.equal(canLocate({ ...d[0], address: '875 Ocoee Apopka Rd' }), true);
  for (const c of ['Show To Client', 'My Rating', 'LandTech Link', 'Terra Stage', 'Grouped acres (private)', 'Owner']) assert.ok(isPrivateColumn(c), c);
  for (const c of ['Price Note', 'Zoning', 'Highlights', 'Listing Link', 'Listed On']) assert.ok(!isPrivateColumn(c), c);
});

test('market data attaches by market name and survives an update without the tab', () => {
  const sites = { sheet: 'Sites', data: [['Site ID', 'Status', 'Property Name', 'Market'], ['A-1', 'On Market', 'x', 'Lakeland / Polk'], ['A-2', 'On Market', 'y', 'Ocala']] };
  const w = splitWorkbook([sites, { sheet: 'Market data', data: [['Market', 'Vacancy', 'Asking Rent', 'Area Covered', 'Note', 'Source', 'Source Link', 'As Of'], ['Lakeland / Polk', '7.1%', '$8.50 per sq ft a year', 'Polk County', '', 'Report', 'javascript:x', 'Q3 2026']] }]);
  const d = applyMarkets(toDeals(w.tables), w.markets);
  assert.equal(d.length, 2); assert.equal(d[0].marketData[0].vacancy, '7.1%'); assert.equal(d[0].marketData[0].link, ''); assert.equal(d[1].marketData, undefined);
  const next = toDeals(w.tables); carryOver(d, next); assert.equal(next[0].marketData[0].rent, '$8.50 per sq ft a year');
});
