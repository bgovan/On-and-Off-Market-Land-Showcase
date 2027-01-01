// Attaches map data to a property: its parcel, its land use group, scores and neighbours.
import { CONFIG } from './config.js';
import { canLocate } from './sheet.js';
import { findParcel, futureLandUse, similarNearby } from './gis.js';
import { CATEGORIES, categoryFromCode, categoryFromText } from './landuse.js';
import { runFactors } from './score.js';

export const categoryOf = (d) => d.category ?? categoryFromText(d.flu) ?? categoryFromText(d.mapFlu?.text) ?? categoryFromText(d.use) ?? categoryFromCode(d.parcel?.code);

export function locate(d) {
  if (d.parcel) return Promise.resolve();
  d.job ||= (async () => {
    try {
      if (!canLocate(d)) throw new Error('This row has no parcel ID, address or coordinates to look up.');
      d.parcel = await findParcel(d);
      if (!d.parcel) throw new Error('The state roll has no outline for this parcel.');
      d.parcelError = '';
      if (!d.flu) d.mapFlu = await futureLandUse(d.parcel).catch(() => null);
    } catch (e) {
      d.parcelError = e.name === 'TimeoutError' || e instanceof TypeError ? 'The parcel service did not answer. Try again in a minute.' : e.message;
    } finally { d.job = null; }
  })();
  return d.job;
}

export const nearbyKey = (d) => `${categoryOf(d)}:${d.radius || CONFIG.defaultRadius}`;
export async function findNearby(d) {
  const r = await similarNearby(d.parcel, CATEGORIES[categoryOf(d)], d.radius || CONFIG.defaultRadius);
  return { ...r, places: r.places.slice(0, 300), found: r.places.length };
}

// Score and neighbours worked out ahead of time, so a client does not wait for them.
export async function prepare(d) {
  const cat = categoryOf(d);
  if (!d.factors) {
    const f = await runFactors(d, d.parcel, cat, () => {});
    if (!Object.values(f).some((x) => x.failed)) Object.assign(d, { factors: f, scoredFor: cat });
  }
  if (cat && !d.nearby) { d.nearby = await findNearby(d).catch(() => null); d.nearbyKey = d.nearby ? nearbyKey(d) : ''; }
}
