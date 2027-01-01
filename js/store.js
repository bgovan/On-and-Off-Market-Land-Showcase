// The control panel saves straight to the GitHub repository that hosts this site.
// Each list is two locked files: one the client link opens, and one with everything,
// which only the admin password opens. An index, locked the same way, holds the links.
import { CONFIG } from './config.js';
import { encrypt, decrypt, makePassword } from './crypto.js';

const API = `https://api.github.com/repos/${new URL(CONFIG.repo).pathname.slice(1)}`;
const INDEX = 'data/admin.json';
export const clientFile = (id) => `data/lists/${id}.json`;
const sourceFile = (id) => `data/lists/${id}.admin.json`;
const code = (n) => { let s = ''; while (s.length < n) s += makePassword().replace(/-/g, ''); return s.slice(0, n); };

export class Store {
  constructor(token, password) { this.token = token; this.password = password; this.lists = []; }

  async api(path, { method = 'GET', body, raw } = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        method, cache: 'no-store', body: body && JSON.stringify(body),
        headers: { Authorization: `Bearer ${this.token}`, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(body && { 'Content-Type': 'application/json' }) },
      });
    } catch { throw new Error('GitHub could not be reached. Check your connection and try again.'); }
    if (res.ok) return res.json();
    const problem = {
      401: 'GitHub did not accept the access key. It may have expired. Create a new one and sign in again.',
      403: 'The access key cannot save to this repository. It needs Contents set to Read and write for this repository.',
    }[res.status] || (res.status === 404 && method !== 'GET' ? 'The access key cannot save to this repository. Check that it covers this repository.' : `GitHub answered with an error (${res.status}). Try again in a minute.`);
    throw Object.assign(new Error(problem), { status: res.status });
  }

  async read(path) {
    try { return await this.api(`/contents/${path}?ref=${encodeURIComponent(await this.branch())}`, { raw: true }); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }

  async branch() { return (this.branchName ||= (await this.api('')).default_branch); }

  // All files go in one commit, so a link never points at half an update.
  // A null value deletes the file. Commit messages are public, so they say nothing.
  async commit(files) {
    const ref = `heads/${await this.branch()}`;
    for (let attempt = 0; ; attempt++) {
      const parent = (await this.api(`/git/ref/${ref}`)).object.sha;
      const base = (await this.api(`/git/commits/${parent}`)).tree.sha;
      const tree = await this.api('/git/trees', { method: 'POST', body: { base_tree: base, tree: Object.entries(files).map(([path, v]) => ({ path, mode: '100644', type: 'blob', ...(v === null ? { sha: null } : { content: JSON.stringify(v) }) })) } });
      const commit = await this.api('/git/commits', { method: 'POST', body: { message: 'Update site data', tree: tree.sha, parents: [parent] } });
      try { return await this.api(`/git/refs/${ref}`, { method: 'PATCH', body: { sha: commit.sha } }); }
      catch (e) { if (e.status !== 422 || attempt >= 2) throw e; }        // someone else saved first
    }
  }

  async exists() { return !!(this.indexFile = await this.read(INDEX)); }

  async open() {
    if (!(await this.exists())) { this.lists = []; return; }
    try { this.lists = (await decrypt(this.indexFile, this.password)).lists; }
    catch { throw Object.assign(new Error('That is not the admin password for this site.'), { wrong: true }); }
  }
  async create() { await this.commit({ [INDEX]: await encrypt({ lists: [] }, this.password) }); this.lists = []; }

  async source(id) {
    const file = await this.read(sourceFile(id));
    if (!file) throw new Error('This list was removed.');
    return decrypt(file, this.password);
  }

  // Reads the index again first, so a change made on another device is not lost.
  async publish(entry, source, clientData) {
    await this.open();
    const old = this.lists.find((l) => l.id === entry.id);
    if (entry.id && !old) throw new Error('This list was removed on another device.');
    const list = { ...old, ...entry, id: old?.id || code(10), key: old?.key || code(24), updated: new Date().toISOString() };
    const lists = old ? this.lists.map((l) => (l.id === list.id ? list : l)) : [list, ...this.lists];
    const client = await encrypt({ name: list.name, updated: list.updated, deals: clientData }, list.key);
    await this.commit({ [clientFile(list.id)]: client, [sourceFile(list.id)]: await encrypt(source, this.password), [INDEX]: await encrypt({ lists }, this.password) });
    this.lists = lists;
    return { list, stamp: client.iv };
  }

  // Small public settings, such as which database holds the shared stars.
  async saveSettings(files) { await this.commit(files); }

  async remove(id) {
    await this.open();
    const lists = this.lists.filter((l) => l.id !== id);
    await this.commit({ [clientFile(id)]: null, [sourceFile(id)]: null, [INDEX]: await encrypt({ lists }, this.password) });
    this.lists = lists;
  }
}

// The key sits after the #, which browsers never send to a server.
export const linkFor = (l) => `${location.origin}${location.pathname}#v=${l.id}.${l.key}`;
export function parseLink(hash) {
  const m = hash.match(/^#v=([a-z0-9]{10})\.([a-z0-9]{24})$/);
  return m && { id: m[1], key: m[2] };
}
export async function openLink({ id, key }) {
  const res = await fetch(clientFile(id), { cache: 'no-cache' });
  if (res.status === 404) throw new Error('This list is not available. If the link is brand new, try again in a few minutes. Otherwise ask the person who sent it.');
  if (!res.ok) throw new Error('The list could not be loaded. Try again in a minute.');
  const file = await res.json();
  try { return await decrypt(file, key); } catch { throw new Error('This link is incomplete. Copy the whole link and try again.'); }
}
