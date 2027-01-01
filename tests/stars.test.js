import test from 'node:test';
import assert from 'node:assert/strict';
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
const { Board, boardId, projectFrom, cleanName } = await import('../js/stars.js');

// A tiny stand-in for the database.
const docs = new Map(); let down = false;
globalThis.fetch = async (url, { method, body }) => {
  if (down) throw new TypeError('offline');
  const [, board, id] = /boards\/([^/]+)\/stars\/?([^?]*)/.exec(url), k = `${board}/${id}`;
  if (method === 'PATCH') docs.set(k, JSON.parse(body)); else if (method === 'DELETE') docs.delete(k);
  return { ok: true, json: async () => (method === 'GET' ? { documents: [...docs].filter(([d]) => d.startsWith(board)).map(([d, v]) => ({ name: `x/${d}`, ...v })) } : {}) };
};
const open = (key, board) => new Board({ project: 'p', board, key, changed() {} });

test('project id is found in whatever was pasted', () => {
  assert.equal(projectFrom(' land-stars-1 '), 'land-stars-1');
  assert.equal(projectFrom('https://console.firebase.google.com/u/0/project/land-stars-1/settings/general'), 'land-stars-1');
  assert.equal(projectFrom('const c = { projectId: "land-stars-1", appId: "x" }'), 'land-stars-1');
  assert.equal(projectFrom('Land Stars'), '');
});

test('each link has its own board and the address does not show the link secret', async () => {
  const a = await boardId({ id: 'aaaaaaaaaa', key: 'k'.repeat(24) }), b = await boardId({ id: 'aaaaaaaaaa', key: 'j'.repeat(24) });
  assert.match(a, /^[\w-]{43}$/); assert.notEqual(a, b); assert.ok(!a.includes('kkkk'));
});

test('stars are shared, old ones carry over, and the same name joins up across devices', async () => {
  const pc = open('pc', 'B1'), phone = open('phone', 'B1'), dan = open('dan', 'B1'), other = open('other', 'B2');
  await pc.setName(' Ana ', ['s1']); await dan.setName('Dan'); await dan.set('s1', true); await phone.setName('ana');
  assert.deepEqual(phone.mine(), ['s1']); assert.deepEqual(phone.names().length, 2);
  await phone.set('s1', false); await pc.sync();
  assert.deepEqual(pc.mine(), []); assert.deepEqual(pc.all().map((s) => s.name), ['Dan']);
  await other.sync(); assert.equal(other.all().length, 0);
  assert.equal(cleanName('  Mary   Ann '), 'Mary Ann');
});

test('stars set while the database is down are kept and sent later', async () => {
  const c = open('c', 'B3'); await c.setName('Ana'); down = true;
  await c.set('s1', true); await c.set('s2', true); await c.set('s2', false);
  assert.equal(c.offline, true); assert.deepEqual(open('c', 'B3').mine(), ['s1']);
  down = false; await c.sync(); assert.equal(c.offline, false);
  assert.equal(c.queue.length, 0); assert.deepEqual(open('d', 'B3').all(), []);
  const d = open('d', 'B3'); await d.sync(); assert.deepEqual(d.all().map((s) => s.site), ['s1']);
});
