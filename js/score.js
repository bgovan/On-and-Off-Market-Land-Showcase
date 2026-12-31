import { CONFIG } from './config.js';
import * as gis from './gis.js';
import { CATEGORIES } from './landuse.js';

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
  regionalGrowth: { label: 'New homes within 10 miles', group: 'Regional' },
  activity: { label: 'Similar development nearby', group: 'Regional' },
};

// Each factor returns { score, text } or { score: null, text: why }.
const none = (text) => ({ score: null, text });
const growth = async (p, mi) => {
  const g = await gis.homeGrowth(p, mi);
  if (g.all < 20) return none(`Only ${g.all} homes in this area, too few to measure`);
  return { score: linear(g.recent / g.all, CONFIG.scale.growthShare), text: `${pct(g.recent / g.all)} of ${int(g.all)} homes built since ${g.since}` };
};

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
    if (!s) return none('Fewer than 3 comparable land sales nearby');
    const per = d.price / acres;
    return { score: log(per / s.median, CONFIG.scale.priceRatio), text: `$${int(per)} an acre against a median of $${int(s.median)} (${s.count} sales within ${s.miles} miles since ${s.since})` };
  },
  localGrowth: (d, p) => growth(p, 3),
  regionalGrowth: (d, p) => growth(p, 10),
  async activity(d, p, cat) {
    if (!cat) return none('Pick a land use on the Nearby tab');
    const r = await gis.similarNearby(p, CATEGORIES[cat], 5);
    return { score: linear(r.places.length, CONFIG.scale.activityCount), text: `${int(r.places.length)}${r.truncated ? ' or more' : ''} within 5 miles: ${CATEGORIES[cat].label.toLowerCase()}` };
  },
};

export async function runFactors(deal, parcel, category) {
  const entries = await Promise.all(Object.keys(FACTORS).map(async (k) => {
    try { return [k, await RUN[k](deal, parcel, category)]; }
    catch { return [k, { ...none('The data service did not answer. Try again later.'), failed: true }]; }
  }));
  return Object.fromEntries(entries);
}

export function total(results, weights) {
  let sum = 0, weight = 0, used = 0;
  for (const k of Object.keys(FACTORS)) {
    const s = results?.[k]?.score, w = weights[k] ?? 0;
    if (s === null || s === undefined || !w) continue;
    sum += s * w; weight += w; used++;
  }
  // One factor alone is not a score.
  return used >= 2 ? { score: Math.round(sum / weight), used } : { score: null, used };
}

export const grade = (s) => (s >= 75 ? 'Strong' : s >= 55 ? 'Good' : s >= 35 ? 'Fair' : 'Weak');
