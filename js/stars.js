// Shared favorites. Each client link has its own board in a free Firestore database,
// reached over plain HTTPS. The board's address is worked out from the secret part of the
// link, so only people with that link can find it. A board holds first names and site ids,
// nothing about the sites. If the database is off or down, stars stay in this browser.
import { load, save } from './ui.js';

const FILE = 'data/stars.json', HOST = 'https://firestore.googleapis.com/v1';
const TIMEOUT = 8000;
const url64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const hash = async (text) => url64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

export const cleanName = (s) => String(s || '').normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 40);
export const sameName = (a, b) => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();
export const boardId = (link) => hash(`land-showcase stars ${link.id}.${link.key}`);
const starId = (name, site) => hash(`${cleanName(name).toLowerCase()}\n${site}`);

export const RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // A board can be opened only by someone who knows its long random address.
    match /boards/{board}/stars/{star} {
      function known() { return board.matches('^[A-Za-z0-9_-]{43}$'); }
      function valid(d) {
        return d.keys().hasOnly(['name', 'site']) && d.keys().hasAll(['name', 'site'])
          && d.name is string && d.name.size() > 0 && d.name.size() <= 40
          && d.site is string && d.site.size() > 0 && d.site.size() <= 80;
      }
      allow read, delete: if known();
      allow create, update: if known() && star.matches('^[A-Za-z0-9_-]{43}$') && valid(request.resource.data);
    }
  }
}
`;

// Accepts the bare project ID, the console address, or the whole settings snippet.
export function projectFrom(text) {
  const t = String(text || '').trim();
  const id = /projectId["']?\s*:\s*["']([^"']+)/.exec(t)?.[1] || /\/project\/([^/?#\s]+)/.exec(t)?.[1] || t;
  return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(id) ? id : '';
}

export async function readProject() {
  try { const r = await fetch(FILE, { cache: 'no-cache' }); return r.ok ? projectFrom((await r.json()).project) : ''; } catch { return ''; }
}
export const projectFile = (project) => ({ [FILE]: { project } });

async function call(project, path, { method = 'GET', body } = {}) {
  const res = await fetch(`${HOST}/projects/${project}/databases/(default)/documents/${path}`, { method, cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(TIMEOUT), ...(body && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) });
  if (!res.ok) throw Object.assign(new Error(`Database answered ${res.status}`), { status: res.status });
  return res.json();
}

export async function readBoard(project, board) {
  const out = [];
  for (let page = '', n = 0; n < 10; n++) {
    const r = await call(project, `boards/${board}/stars?pageSize=300${page && `&pageToken=${encodeURIComponent(page)}`}`);
    for (const d of r.documents || []) {
      const name = cleanName(d.fields?.name?.stringValue), site = d.fields?.site?.stringValue;
      if (name && site) out.push({ name, site, id: d.name.split('/').pop() });
    }
    if (!(page = r.nextPageToken)) break;
  }
  return out;
}
const put = async (project, board, name, site) => call(project, `boards/${board}/stars/${await starId(name, site)}`, { method: 'PATCH', body: { fields: { name: { stringValue: cleanName(name) }, site: { stringValue: site } } } });
const drop = (project, board, id) => call(project, `boards/${board}/stars/${id}`, { method: 'DELETE' });

// Takes one person off a board, or everyone when no name is given.
export async function clearStars(project, board, name) {
  for (const s of await readBoard(project, board)) if (!name || sameName(s.name, name)) await drop(project, board, s.id);
}

// Run before sharing is switched on: a star can be saved and read, and everything else is refused.
export async function testProject(project) {
  const random = () => url64(crypto.getRandomValues(new Uint8Array(32)));
  const board = random();
  try {
    await put(project, board, 'Test', 'test');
    const back = await readBoard(project, board);
    await clearStars(project, board);
    if (back[0]?.site !== 'test') throw new Error('The test star did not come back.');
  } catch (e) {
    if (e.status === 403) throw new Error('The database refused the test. Check the project ID, and that you pasted the rules and pressed Publish. New rules can take a minute.');
    if (e.status === 404) throw new Error('No Firestore database was found in that project. Create one first, and leave its name as (default).');
    throw new Error(e.status ? `The database answered with an error (${e.status}). Try again in a minute.` : 'The database could not be reached. Check your connection and try again.');
  }
  const refused = async (path, opts) => { try { await call(project, path, opts); return false; } catch (e) { if (e.status === 403) return true; throw new Error('The safety check did not finish. Try again in a minute.'); } };
  const shut = await Promise.all([refused('boards?pageSize=1'), refused('open-check?pageSize=1'), refused(`boards/${board}/stars/${random()}`, { method: 'PATCH', body: { fields: { other: { stringValue: 'x' } } } })]);
  if (shut.includes(false)) throw new Error('The database is open to anyone. Replace everything on its Rules tab with the rules from step 3, press Publish, wait a minute, and test again.');
}

/* ---------- one person's view of a board ---------- */
// This browser keeps its own copy and a queue of unsent changes, so a star is never lost.
export class Board {
  constructor({ project, board, key, changed }) {
    Object.assign(this, { project, board, key, changed, offline: false });
    this.name = cleanName(load(`${key}-name`));
    this.seen = load(`${key}-shared`) || [];
  }
  get queue() { return load(`${this.key}-queue`) || []; }
  set queue(q) { save(`${this.key}-queue`, q); }

  // Everyone's stars, with this browser's unsent changes on top.
  all() {
    const out = new Map(this.seen.map((s) => [`${s.name.toLowerCase()}\n${s.site}`, s]));
    for (const q of this.queue) { const k = `${q.name.toLowerCase()}\n${q.site}`; if (q.on) out.set(k, { name: q.name, site: q.site }); else out.delete(k); }
    return [...out.values()];
  }
  mine() { return this.name ? this.all().filter((s) => sameName(s.name, this.name)).map((s) => s.site) : []; }
  names() { return [...new Map(this.all().map((s) => [s.name.toLowerCase(), s.name])).values()].sort((a, b) => a.localeCompare(b)); }

  setName(name, carry = []) {
    this.name = cleanName(name);
    save(`${this.key}-name`, this.name);
    for (const site of carry) this.set(site, true, false);
    return this.sync();
  }
  set(site, on, send = true) {
    this.queue = [...this.queue.filter((q) => !(q.site === site && sameName(q.name, this.name))), { name: this.name, site, on }];
    if (send) return this.sync();
  }

  sync() { return (this.running = (this.running || Promise.resolve()).then(() => this.round())); }
  async round() {
    const before = JSON.stringify([this.all(), this.offline]);
    try {
      for (const q of this.queue) {
        if (q.on) await put(this.project, this.board, q.name, q.site); else await drop(this.project, this.board, await starId(q.name, q.site));
        // Keep the star on screen between sending it and reading the board again.
        this.seen = [...this.seen.filter((s) => !(s.site === q.site && sameName(s.name, q.name))), ...(q.on ? [{ name: q.name, site: q.site }] : [])];
        this.queue = this.queue.filter((x) => !(x.site === q.site && x.name === q.name && x.on === q.on));
      }
      this.seen = await readBoard(this.project, this.board);
      save(`${this.key}-shared`, this.seen);
      this.offline = false;
    } catch { this.offline = true; }
    if (JSON.stringify([this.all(), this.offline]) !== before) this.changed();
  }
  watch() {
    const look = () => { if (!document.hidden) this.sync(); };
    setInterval(look, 60000);
    addEventListener('visibilitychange', look); addEventListener('online', look);
    return this.sync();
  }
}
