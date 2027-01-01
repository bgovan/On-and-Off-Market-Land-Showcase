// Reads a spreadsheet and lets the person check how its columns were matched.
import { FIELDS, readFile, toDeals, canLocate, guessMapping, applyMeasured, applyMarkets } from './sheet.js';
import { el, showDialog, closeDialog, tell } from './ui.js';

// `before` is the matching used last time, so an updated file keeps it where the names still exist.
export async function importFile(file, { before = {}, done, action = 'Show these properties' }) {
  const fail = (msg) => tell('That file did not load', msg);
  let tables, measured, markets;
  try { ({ tables, measured, markets } = await readFile(file)); } catch (e) { return fail(/xlsx or \.csv/.test(e.message) ? e.message : 'The file could not be read. Check that it opens in Excel, then save a fresh .xlsx copy.'); }
  if (!tables.length) return fail('No rows were found. The sheet needs a row of column names with properties under it.');
  // One mapping drives every tab, by column name, because tabs usually share a layout.
  const headers = [...new Set(tables.flatMap((t) => t.headers))], guess = guessMapping(headers);
  const pick = Object.fromEntries(FIELDS.map(([k]) => [k, headers.includes(before[k]) ? before[k] : headers[guess[k]] ?? '']));
  const build = () => applyMarkets(applyMeasured(toDeals(tables.map((t) => ({ ...t, mapping: Object.fromEntries(Object.entries(pick).map(([k, h]) => [k, t.headers.indexOf(h)]).filter(([, i]) => i >= 0)) }))), measured), markets);
  const summary = el('p', { role: 'status' });
  const refresh = () => {
    const d = build(), n = (f) => d.filter(f).length, unknown = n((x) => x.statusUnknown), lost = n((x) => !canLocate(x));
    summary.replaceChildren(el('b', {}, `${n((x) => x.status === 'on')} on market, ${n((x) => x.status === 'off')} off market.`),
      unknown ? ` ${unknown} without a clear status will go under Off Market.` : '', lost ? ` ${lost} cannot be mapped without a parcel ID, address or coordinates.` : '', Object.keys(measured).length ? ` ${n((x) => x.measured)} come with scores measured ahead of time.` : '');
  };
  refresh();
  showDialog(el('h2', {}, 'Check the columns'), el('p', {}, 'Fix any column that was matched wrongly.'),
    el('div', { className: 'mapgrid' }, FIELDS.map(([k, label]) => el('label', {}, label, el('select', { onchange: (e) => { pick[k] = e.target.value; refresh(); } }, el('option', { value: '' }, 'Not in my file'), headers.map((h) => el('option', { value: h, selected: h === pick[k] }, h)))))),
    summary,
    el('div', { className: 'actions' }, el('button', { onclick: closeDialog }, 'Cancel'), el('button', { className: 'primary', onclick: () => { const deals = build(); closeDialog(); done(deals, pick); } }, action)));
}
