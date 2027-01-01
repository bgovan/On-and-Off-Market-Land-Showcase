// The control panel: every list, its client link, and the tools to build or update one.
import { CONFIG } from './config.js';
import { $, el, int, money, acresText, save, load, showDialog, closeDialog, tell } from './ui.js';
import { importFile } from './importer.js';
import { forClient, carryOver, isPrivateColumn } from './sheet.js';
import { locate, prepare } from './lookup.js';
import { makePassword } from './crypto.js';
import { Store, linkFor, clientFile, openLink } from './store.js';
import { RULES, projectFrom, projectFile, readProject, testProject, boardId, readBoard, clearStars, sameName } from './stars.js';

const LOGIN = 'land-showcase-admin';
const owner = new URL(CONFIG.repo).pathname.split('/')[1];
const TOKEN_URL = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: 'Land showcase site', description: 'Lets the control panel save client lists', target_name: owner, expires_in: 366, contents: 'write' })}`;
let store = null, goingLive = {}, busy = false, project;      // project: the shared-stars database, '' when off

const panel = (...kids) => { $('panel').replaceChildren(el('div', { className: 'panel' }, kids.flat())); $('panel').scrollTop = 0; };
const count = (n, one, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
const leaveGuard = (e) => { if (busy) e.preventDefault(); };
addEventListener('beforeunload', leaveGuard);

export async function openPanel() {
  $('panel').hidden = false;
  document.querySelector('main').hidden = true;
  const login = load(LOGIN) || JSON.parse(sessionStorage.getItem(LOGIN) || 'null');
  if (!login) return signIn();
  panel(el('p', { role: 'status' }, 'Opening your lists.'));
  store = new Store(login.token, login.password);
  try { await store.open(); home(); } catch (e) { signIn(e.message, login.token); }
}

// Everything in one list, for the signed-in owner only.
export async function openFull(id) {
  const login = load(LOGIN) || JSON.parse(sessionStorage.getItem(LOGIN) || 'null');
  if (!login) throw new Error('Sign in first.');
  store = new Store(login.token, login.password);
  await store.open();
  return { list: store.lists.find((l) => l.id === id), deals: (await store.source(id)).deals };
}

/* ---------- sign in ---------- */
function signIn(message = '', known = '') {
  const token = el('input', { type: 'password', autocomplete: 'off', value: known, placeholder: 'github_pat_' });
  const pw = el('input', { type: 'password', autocomplete: 'current-password' });
  const stay = el('input', { type: 'checkbox', checked: true }), err = el('p', { className: 'error', role: 'alert' }, message);
  const go = async (e) => {
    e.preventDefault();
    if (!token.value.trim() || !pw.value.trim()) { err.textContent = 'Fill in both fields.'; return; }
    err.textContent = 'Signing in.';
    store = new Store(token.value.trim(), pw.value.trim());
    const finish = () => {
      const login = { token: store.token, password: store.password };
      if (stay.checked) save(LOGIN, login); else sessionStorage.setItem(LOGIN, JSON.stringify(login));
      home();
    };
    try {
      await store.open();
      if (store.indexFile) return finish();
      confirmFirst(finish, err);
    } catch (x) { err.textContent = x.message; }
  };
  panel(el('h2', {}, 'Control panel'), el('p', {}, 'Only you need this page. Clients use the links you send them.'),
    el('form', { onsubmit: go },
      el('h3', {}, '1. GitHub access key'),
      el('p', {}, 'This lets the panel save your lists to your site. ', el('a', { href: TOKEN_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Create one on GitHub'),
        `. Under Repository access, choose “Only select repositories” and pick ${CONFIG.repo.split('/').pop()}. Then generate it and paste it here. It lasts one year.`),
      el('label', {}, 'Access key', token),
      el('h3', {}, '2. Admin password'),
      el('p', {}, 'The first time, make one up with at least 14 characters. After that, use the same one on every device. It cannot be recovered.'),
      el('label', {}, 'Admin password', pw),
      el('button', { type: 'button', onclick: () => { pw.type = 'text'; pw.value = makePassword(); } }, 'Suggest a password'),
      el('label', { className: 'check' }, stay, 'Keep me signed in on this device'), err,
      el('div', { className: 'actions' }, el('button', { type: 'submit', className: 'primary' }, 'Sign in'))));
}

function confirmFirst(finish, err) {
  err.textContent = '';
  if (store.password.length < 14) { err.textContent = 'Use at least 14 characters. Your repository is public, so a short password could be guessed.'; return; }
  const msg = el('p', { className: 'error', role: 'alert' });
  showDialog(el('h2', {}, 'Set up the control panel'), el('p', {}, 'Save this admin password somewhere safe before you go on. Nobody can recover it.'), el('p', {}, el('b', {}, store.password)), msg,
    el('div', { className: 'actions' }, el('button', { onclick: closeDialog }, 'Back'), el('button', { className: 'primary', onclick: async (e) => {
      e.target.disabled = true; msg.textContent = 'Setting up.';
      try { await store.create(); closeDialog(); finish(); } catch (x) { msg.textContent = x.message; e.target.disabled = false; }
    } }, 'I saved it')));
}

/* ---------- lists ---------- */
function pickFile(then) {
  const input = $('file');
  input.onchange = () => { const f = input.files[0]; input.value = ''; if (f) then(f); };
  input.click();
}

function home(note = '') {
  const signOut = () => { localStorage.removeItem(LOGIN); sessionStorage.removeItem(LOGIN); store = null; signIn(); };
  panel(
    el('div', { className: 'phead' }, el('h2', {}, 'Your lists'), el('button', { className: 'primary', onclick: () => pickFile((f) => importFile(f, { action: 'Next', done: (deals, pick) => edit({ deals, pick }) })) }, 'New list from spreadsheet')),
    el('p', {}, el('a', { href: 'data/site-list-template.xlsx', download: '' }, 'Download the spreadsheet template')),
    note && el('p', { className: 'alert', role: 'status' }, note),
    store.lists.length ? el('ul', { className: 'lists' }, store.lists.map(card)) : el('p', { className: 'empty' }, 'No lists yet. Upload a spreadsheet, choose the properties for a client, and you get a private link to send.'),
    starsSection(),
    el('p', {}, el('button', { onclick: signOut }, 'Sign out')));
}

/* ---------- shared favorites ---------- */
function starsSection() {
  const box = el('section', { className: 'sharing' }, el('h3', {}, 'Shared favorites'));
  const fill = () => box.append(el('p', {}, project ? 'On. Everyone with a client link sees the same stars, with names.' : 'Off. Each person’s stars stay in their own browser. A free Google database lets a client and their partners share stars, and lets you see them.'),
    el('button', { onclick: starsSetup }, project ? 'Change settings' : 'Set up'));
  if (project !== undefined) fill(); else readProject().then((p) => { project ??= p; fill(); });
  return box;
}

function starsSetup() {
  const input = el('input', { value: project || '', placeholder: 'For example, land-stars-4f2a1', autocomplete: 'off', spellcheck: false }), err = el('p', { className: 'error', role: 'alert' });
  const out = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
  const rules = el('textarea', { readOnly: true, rows: 8, value: RULES, 'aria-label': 'Database rules' });
  const copied = el('span', { role: 'status' });
  const copy = async () => { try { await navigator.clipboard.writeText(RULES); copied.textContent = ' Copied.'; } catch { rules.select(); copied.textContent = ' Press Ctrl+C to copy.'; } };
  const put = async (next, note) => { await store.saveSettings(projectFile(next)); project = next; home(note); };
  const turnOn = async (e) => {
    const id = projectFrom(input.value), b = e.target;
    if (!id) { err.textContent = 'That does not look like a project ID. It has only lowercase letters, numbers and dashes.'; input.focus(); return; }
    b.disabled = true; err.textContent = 'Testing the database.';
    try { await testProject(id); err.textContent = 'The test passed. Saving.'; await put(id, 'Shared favorites are on. Client links pick this up in a minute or two, and the links stay the same.'); }
    catch (x) { err.textContent = x.message; b.disabled = false; }
  };
  const turnOff = async (e) => { e.target.disabled = true; err.textContent = 'Saving.'; try { await put('', 'Shared favorites are off. Stars already in the database are still there.'); } catch (x) { err.textContent = x.message; e.target.disabled = false; } };
  panel(el('h2', {}, 'Shared favorites'),
    el('p', {}, 'This uses Firestore, a free database from Google. It asks for no card. It holds only first names and which sites they starred, never prices, addresses or owners.'),
    el('h3', {}, '1. Create the project'), el('p', {}, 'Open the ', out('https://console.firebase.google.com/', 'Firebase console'), ', sign in with a Google account, and add a project. Any name works. You can turn Google Analytics off. Stay on the free Spark plan.'),
    el('h3', {}, '2. Create the database'), el('p', {}, 'In the left menu open Databases & Storage, then Firestore, and choose Create database. If it asks for an edition, pick Standard. Keep the name as (default), pick a location in the United States, choose production mode, and create it.'),
    el('h3', {}, '3. Paste the rules'), el('p', {}, 'Open the Rules tab, delete what is there, paste these, and press Publish. They keep each client’s stars apart.'), rules, el('p', {}, el('button', { onclick: copy }, 'Copy rules'), copied),
    el('h3', {}, '4. Connect it'), el('p', {}, 'Click the gear, then Project settings, and copy the Project ID. Pasting the address of your Firebase page also works.'), el('label', {}, 'Project ID', input), err,
    el('div', { className: 'actions' }, el('button', { onclick: () => home() }, 'Back'), project && el('button', { onclick: turnOff }, 'Turn off'), el('button', { className: 'primary', onclick: turnOn }, 'Test and turn on')));
}

// Who starred what in one list. Names of sites come from the version the client sees.
async function showStars(l) {
  project ||= await readProject();
  if (!project) return starsSetup();
  const board = await boardId(l), [stars, list] = await Promise.all([readBoard(project, board).catch(() => { throw new Error('The stars could not be loaded. Try again in a minute.'); }), openLink(l)]);
  const site = new Map(list.deals.map((d) => [d.id, d])), live = stars.filter((s) => site.has(s.site));
  const people = [...new Map(live.map((s) => [s.name.toLowerCase(), s.name])).values()].sort((a, b) => a.localeCompare(b));
  const by = new Map(); for (const s of live) by.set(s.site, [...(by.get(s.site) || []), s.name]);
  const rows = [...by].sort((a, b) => b[1].length - a[1].length || site.get(a[0]).name.localeCompare(site.get(b[0]).name));
  const err = el('p', { className: 'error', role: 'alert' });
  const remove = (name) => async (e) => {
    const b = e.target;
    if (b.dataset.sure !== 'yes') { b.dataset.sure = 'yes'; b.textContent = `Really remove all of ${name}’s stars?`; return; }
    b.disabled = true; try { await clearStars(project, board, name); await showStars(l); } catch { err.textContent = 'The stars could not be removed. Try again in a minute.'; b.disabled = false; }
  };
  showDialog(el('h2', {}, `Stars in ${l.name}`),
    rows.length ? [el('ul', { className: 'starred' }, rows.map(([id, names]) => el('li', {}, el('b', {}, site.get(id).name), el('small', {}, names.sort((a, b) => a.localeCompare(b)).join(', '))))),
      el('h3', {}, 'People'), el('ul', { className: 'starred' }, people.map((n) => el('li', {}, el('span', {}, `${n}, ${count(live.filter((s) => sameName(s.name, n)).length, 'star')}`), el('button', { onclick: remove(n) }, 'Remove'))))]
      : el('p', {}, 'Nobody has starred anything yet.'), err,
    el('div', { className: 'actions' }, el('button', { onclick: closeDialog }, 'Close')));
}

function card(l) {
  const link = linkFor(l), live = goingLive[l.id], msg = el('small', { role: 'status' });
  const copy = async () => { try { await navigator.clipboard.writeText(link); msg.textContent = 'Link copied.'; } catch { tell('Client link', link); } };
  const work = (label, fn) => async (e) => { const b = e.target; b.disabled = true; msg.textContent = label; try { await fn(); msg.textContent = ''; } catch (x) { msg.textContent = x.message; } b.disabled = false; };
  return el('li', {},
    el('div', {}, el('h3', {}, l.name), el('p', {}, `${int(l.on)} on market, ${int(l.off)} off market. Updated ${new Date(l.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`),
      el('p', { id: `live-${l.id}`, className: 'note' }, live || '')),
    el('div', { className: 'buttons' },
      el('button', { className: 'primary', onclick: copy }, 'Copy client link'),
      el('a', { className: 'button', href: link, target: '_blank', rel: 'noopener' }, 'View as client'),
      el('a', { className: 'button', href: `#full=${l.id}` }, 'View everything'),
      el('button', { onclick: work('Loading stars.', () => showStars(l)) }, 'See stars'),
      el('button', { onclick: () => pickFile(async (f) => {
        msg.textContent = 'Opening the current list.';
        try { const src = await store.source(l.id); msg.textContent = ''; importFile(f, { before: src.pick, action: 'Next', done: (deals, pick) => edit({ list: l, src, deals, pick }) }); } catch (x) { msg.textContent = x.message; }
      }) }, 'Upload new version'),
      el('button', { onclick: work('Opening.', async () => { const src = await store.source(l.id); edit({ list: l, src, deals: src.deals, pick: src.pick }); }) }, 'Choose properties'),
      el('button', { onclick: () => removeDialog(l) }, 'Delete')), msg);
}

function removeDialog(l) {
  const err = el('p', { className: 'error', role: 'alert' });
  showDialog(el('h2', {}, `Delete ${l.name}?`), el('p', {}, 'The client link stops working within a few minutes. The spreadsheet on your computer is not touched.'),
    el('p', {}, 'Locked copies stay in the repository history. Someone technical who kept the link could still open one.'), err,
    el('div', { className: 'actions' }, el('button', { onclick: closeDialog }, 'Keep it'), el('button', { className: 'danger', onclick: async (e) => {
      e.target.disabled = true; err.textContent = 'Deleting.';
      try { await store.remove(l.id); if (project) await boardId(l).then((b) => clearStars(project, b)).catch(() => {}); closeDialog(); home(); } catch (x) { err.textContent = x.message; e.target.disabled = false; }
    } }, 'Delete list')));
}

/* ---------- build or update a list ---------- */
function edit({ list, src, deals, pick }) {
  const isUpdate = src && deals !== src.deals;
  const excluded = new Set(src?.excluded), known = new Set(src?.deals.map((d) => d.id));
  if (isUpdate) carryOver(src.deals, deals);
  const isNew = (d) => isUpdate && !known.has(d.id);
  // On a hand-picked list, new rows wait for a yes instead of going straight to the client.
  // What was ticked here last time stands, unless the sheet's own Show To Client answer changed since.
  const before = new Map(src?.deals.map((d) => [d.id, d.show]));
  const fromSheet = (d) => d.show && (!src || isNew(d) || (isUpdate && d.show !== before.get(d.id)));
  const chosen = new Map(deals.map((d) => [d.id, fromSheet(d) ? d.show === 'yes' : !excluded.has(d.id) && !(isNew(d) && excluded.size)]));
  const fresh = deals.filter(isNew).length, now = new Set(deals.map((d) => d.id)), gone = isUpdate ? src.deals.filter((d) => !now.has(d.id) && !excluded.has(d.id)) : [];
  const cols = [...new Set(deals.flatMap((d) => Object.keys(d.raw)))];
  const colBoxes = cols.map((c) => [c, el('input', { type: 'checkbox', checked: src?.cols.includes(c) ? !src.hidden.includes(c) : !isPrivateColumn(c) })]);
  const name = el('input', { value: list?.name || '', maxLength: 80, placeholder: 'For example, Smith Group land search' });
  const scores = el('input', { type: 'checkbox' }), err = el('p', { className: 'error', role: 'alert' }), tally = el('b');
  const recount = () => { tally.textContent = `${[...chosen.values()].filter(Boolean).length} of ${deals.length} chosen`; };
  const boxes = [];
  const rows = [...deals].sort((a, b) => isNew(b) - isNew(a)).map((d) => {
    const box = el('input', { type: 'checkbox', checked: chosen.get(d.id), onchange: () => { chosen.set(d.id, box.checked); recount(); } });
    boxes.push([d, box]);
    return el('label', {}, box, el('span', {}, el('b', {}, d.name), isNew(d) && el('em', {}, 'New'), d.rating && el('em', { className: `rate ${d.rating.toLowerCase().replace(/[^a-z]/g, '')}` }, d.rating),
      el('small', {}, [d.status === 'on' ? 'On market' : 'Off market', d.price && money(d.price), d.acres && acresText(d.acres), d.city || d.county].filter(Boolean).join(', '))));
  });
  const all = (v, f = () => true) => () => { for (const [d, b] of boxes) { b.checked = v && f(d); chosen.set(d.id, b.checked); } recount(); };
  recount();
  const unscored = deals.filter((d) => !d.factors).length;

  const publish = async (e) => {
    const use = deals.filter((d) => chosen.get(d.id)), label = name.value.trim(), btn = e.target;
    if (!label) { err.textContent = 'Give the list a name.'; name.focus(); return; }
    if (!use.length) { err.textContent = 'Choose at least one property.'; return; }
    btn.disabled = true; busy = true;
    const say = (t) => { err.textContent = t; };
    try {
      let done = 0;
      const queue = use.filter((d) => !d.parcel), n = queue.length;
      if (n) say(`Finding parcels: 0 of ${n}. Keep this page open.`);
      const step = async () => { for (let d; (d = queue.shift());) { await locate(d); say(`Finding parcels: ${++done} of ${n}. Keep this page open.`); } };
      await Promise.all([step(), step(), step()]);
      if (scores.checked) {
        const todo = use.filter((d) => d.parcel && !(d.factors && d.nearby));
        for (const [i, d] of todo.entries()) { say(`Working out scores: ${i + 1} of ${todo.length}. This takes about a minute each. Keep this page open.`); await prepare(d); }
      }
      say('Publishing.');
      const keep = new Set(colBoxes.filter(([, b]) => b.checked).map(([c]) => c)), lost = use.filter((d) => !d.parcel);
      const source = { deals: deals.map(({ job, ...d }) => d), pick, cols, hidden: cols.filter((c) => !keep.has(c)), excluded: deals.filter((d) => !chosen.get(d.id)).map((d) => d.id) };
      const r = await store.publish({ id: list?.id, name: label, on: use.filter((d) => d.status === 'on').length, off: use.filter((d) => d.status === 'off').length }, source, use.map((d, i) => forClient(d, keep, i + 1)));
      watchLive(r.list, r.stamp);
      home(lost.length ? `Published. ${count(lost.length, 'property has', 'properties have')} no parcel outline: ${lost.slice(0, 8).map((d) => d.name).join(', ')}${lost.length > 8 ? ' and more' : ''}. Check the parcel ID and county, then upload a new version.` : 'Published.');
    } catch (x) { say(x.message); btn.disabled = false; }
    finally { busy = false; }
  };

  panel(el('h2', {}, list ? `Update ${list.name}` : 'New list'),
    isUpdate && el('p', { className: 'alert' }, `${count(fresh, 'new property', 'new properties')}, ${int(gone.length)} no longer in the file${gone.length ? ` (${gone.slice(0, 5).map((d) => d.name).join(', ')}${gone.length > 5 ? ' and more' : ''})` : ''}.${fresh && excluded.size && deals.some((d) => isNew(d) && !chosen.get(d.id)) ? ' Some new ones are not ticked yet.' : ''} The client link stays the same.`),
    el('label', {}, 'List name, shown to your client', name),
    el('h3', {}, 'Properties in this list'), el('p', { className: 'picks' }, tally, ' ', el('button', { onclick: all(true) }, 'All'), ' ', el('button', { onclick: all(false) }, 'None'), ' ', el('button', { onclick: all(true, (d) => d.status === 'on') }, 'On market only'), ' ', el('button', { onclick: all(true, (d) => d.status === 'off') }, 'Off market only')),
    el('div', { className: 'pick' }, rows),
    el('h3', {}, 'Columns your client can see'), el('div', { className: 'checks' }, colBoxes.map(([c, b]) => el('label', {}, b, c))),
    unscored ? [el('h3', {}, 'Scores'), el('label', { className: 'check' }, scores, `${count(unscored, 'property has', 'properties have')} no score yet. Work them out now, about a minute each. Otherwise your client waits for them when opening one.`)] : el('p', { className: 'note' }, 'Every property already has its score.'),
    err, el('div', { className: 'actions' }, el('button', { onclick: () => { if (!busy) home(); } }, 'Cancel'), el('button', { className: 'primary', onclick: publish }, list ? 'Publish update' : 'Publish and get link')));
}

// GitHub takes a minute or so to put a change on the site. Say when the link is ready.
async function watchLive(l, stamp) {
  const say = (t) => { goingLive[l.id] = t; const n = $(`live-${l.id}`); if (n) n.textContent = t; };
  say('Going live. This usually takes a minute or two.');
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 10000));
    const f = await fetch(clientFile(l.id), { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (f?.iv === stamp) return say('Live. The link shows this version.');
  }
  say('Not live after 5 minutes. Check that GitHub Pages is on for this repository.');
}
