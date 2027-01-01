import { CONFIG } from './config.js';
import * as gis from './gis.js';
import { CATEGORIES } from './landuse.js';
import { POPULATION } from './population.js';

const clamp = (n) => Math.round(Math.max(0, Math.min(100, n)));
const linear = (v, [lo, hi]) => clamp((100 * (v - lo)) / (hi - lo));
const log = (v, [lo, hi]) => clamp((100 * Math.log(v / lo)) / Math.log(hi / lo));
const int = (n) => Math.round(n).toLocaleString('en-US');
const pct = (n) => `${(100 * n).toFixed(n < 0.1 ? 1 : 0)}%`;

export const FACTORS = {
  road: { label: 'Road exposure', group: 'Local' },
  flood: { label: 'Flood zone', group: 'Local' },
  price: { label: 'Price against nearby land sales', group: 'Local' },
  localGrowth: { label: 'New homes within 3 miles', group: 'Local' },
  activity: { label: 'Similar development within 3 miles', group: 'Local' },
  countyGrowth: { label: 'County growth since 2020', group: 'Regional' },
  countyOutlook: { label: 'County growth forecast to 2035', group: 'Regional' },
};

// Each factor returns { score, text } or { score: null, text: why }.
const none = (text) => ({ score: null, text });
const change = (n) => `${n < 0 ? 'down' : 'up'} ${Math.abs(100 * n).toFixed(1)}%`;
const STATE = Object.values(POPULATION).reduce((t, c) => t.map((v, i) => v + c[i]), [0, 0, 0]);

const RUN = {
  async road(d, p) {
    const t = await gis.traffic(p);
    return t ? { score: log(t.AADT, CONFIG.scale.roadAadt), text: `${int(t.AADT)} vehicles a day on the busiest nearby state-counted road` }
      : { score: 0, text: 'No state-counted road next to the site' };
  },
  async flood(d, p) {
    const f = await gis.floodShare(p);
    if (!f) return none('No FEMA mapping here');
    return { score: clamp(100 * (1 - f.high)), text: `${f.high ? `About ${pct(f.high)} in a high-risk flood zone` : 'Outside high-risk flood zones'} (zone ${f.zones.join(', ')})` };
  },
  async price(d, p) {
    const acres = d.acres || p.acres;
    if (!d.price || !acres) return none('Needs an asking price');
    const s = await gis.landSales(p, acres);
    if (!s) return none('Fewer than 3 comparable land sales within 3 miles');
    const per = d.price / acres;
    return { score: log(per / s.median, CONFIG.scale.priceRatio), text: `$${int(per)} an acre against a median of $${int(s.median)} (${s.count} vacant land sales within 3 miles since ${s.since}${s.alike ? '' : ', of widely different sizes'})` };
  },
  async localGrowth(d, p) {
    const g = await gis.newHomes(p, 3);
    return { score: g.count ? log(g.count, CONFIG.scale.newHomes) : 0, text: `${int(g.count)} homes built since ${g.since}` };
  },
  async countyGrowth(d, p) {
    const c = POPULATION[p.county];
    return c ? { score: linear(c[1] / c[0] - 1, CONFIG.scale.countyGrowth), text: `${p.county} County: ${change(c[1] / c[0] - 1)} from 2020 to 2025, to ${int(c[1])} people. Florida: ${change(STATE[1] / STATE[0] - 1)}` } : none('County not known');
  },
  async countyOutlook(d, p) {
    const c = POPULATION[p.county];
    return c ? { score: linear(c[2] / c[1] - 1, CONFIG.scale.countyOutlook), text: `State forecast: ${change(c[2] / c[1] - 1)} from 2025 to 2035. Florida: ${change(STATE[2] / STATE[1] - 1)}` } : none('County not known');
  },
  async activity(d, p, cat) {
    if (!cat) return none('Pick a land use on the Nearby tab');
    const r = await gis.similarNearby(p, CATEGORIES[cat], 3);
    return { score: linear(r.places.length, CONFIG.scale.activityCount), text: `${int(r.places.length)}${r.truncated ? ' or more' : ''} found: ${CATEGORIES[cat].label.toLowerCase()}` };
  },
};

const about = (k) => ({ ...FACTORS[k], weight: CONFIG.weights[k] });

// Quick factors show up while the slower area searches are still running.
export async function runFactors(deal, parcel, category, onUpdate) {
  const results = Object.fromEntries(Object.keys(FACTORS).map((k) => [k, { ...about(k), ...none('Checking'), pending: true }]));
  onUpdate(results);
  await Promise.all(Object.keys(FACTORS).map(async (k) => {
    try { results[k] = { ...about(k), ...(await RUN[k](deal, parcel, category)) }; }
    catch { results[k] = { ...about(k), ...none('The data service did not answer. Try again later.'), failed: true }; }
    onUpdate(results);
  }));
  return results;
}

// `own` holds only the weights this person has moved; the rest come with each factor.
export const weightOf = (k, f, own) => own[k] ?? f.weight ?? CONFIG.weights[k] ?? 0;
export function total(results, own = {}) {
  let sum = 0, weight = 0, used = 0;
  for (const [k, f] of Object.entries(results || {})) {
    const w = weightOf(k, f, own);
    if (f.score === null || f.score === undefined || !w) continue;
    sum += f.score * w; weight += w; used++;
  }
  // One factor alone is not a score.
  return used >= 2 ? { score: Math.round(sum / weight), used } : { score: null, used };
}

export const grade = (s) => (s >= 75 ? 'Strong' : s >= 55 ? 'Good' : s >= 35 ? 'Fair' : 'Weak');
