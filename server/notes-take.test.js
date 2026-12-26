import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as notes from './notes.js';
import * as channel from './channel.js';
import { index } from './scan.js';
import { TOOLS } from './tools.js';

fs.mkdirSync(path.resolve('.test-tmp'), { recursive: true });
const root = fs.mkdtempSync(path.resolve('.test-tmp', 'notes-take-'));
const p = { id: 'notes-take', path: root, title: 'Example' };
const file = path.join(root, '.videohub', 'notes.json');
fs.mkdirSync(path.dirname(file));
index().projects = [p];
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const seed = (...states) => fs.writeFileSync(file, JSON.stringify(states.map((status, i) => ({
  id: i + 1, t: 10 - i, status, history: [{ status, by: 'user' }], sentAt: '2026-01-01T00:00:00Z',
}))));

test('one save per handoff, only still-open notes, events after persistence and no duplicate history', async () => {
  seed('açık', 'hâlâ var', 'approved', 'fixed', 'claude', 'open');
  const events = [], off = notes.onNote(e => events.push([e.note.id, e.by, p.notesOpen, notes.list(p)[1].status]));
  const routes = new Map();
  notes.routes((method, path, fn) => routes.set(path, fn), async body => body);
  const take = ids => routes.get('/api/project/:id/notes/take')({ ids }, null, p);
  let saves = 0;
  const rename = fs.renameSync;
  fs.renameSync = (src, dest) => { if (dest === file) saves++; return rename(src, dest); };
  try {
    await assert.rejects(take([1, null]), { code: 400 });
    const ids = [1, 2, 2, 3, 4, 5, 99];
    assert.deepEqual(await take(ids), { ids: [1, 2] });
    assert.deepEqual(await take(ids), { ids: [] });
    assert.equal(saves, 1);
    assert.deepEqual(events, [[1, 'claude', 1, 'claude'], [2, 'claude', 1, 'claude']]);
    const saved = notes.list(p);
    assert.deepEqual(saved.map(n => n.status), ['claude', 'claude', 'approved', 'fixed', 'claude', 'open']);
    assert.deepEqual(saved[1].history.map(h => h.status), ['reopened', 'claude']);
    assert.ok(saved[1].sentAt);
    fs.renameSync = () => { throw new Error('write failed'); };
    await assert.rejects(take([6]), /write failed/);
    assert.equal(events.length, 2); assert.equal(notes.list(p)[5].status, 'open');
  } finally { fs.renameSync = rename; off(); }
});

test('overlapping sends and scene notes keep inbox order, with each open note delivered once', () => {
  seed('open', 'reopened', 'open', 'fixed');
  channel.push(p, { type: 'scene-note', note: 2 });
  channel.push(p, { type: 'answer', text: 'yes' });
  channel.push(p, { type: 'notes', ids: [3, 2, 1] });
  channel.push(p, { type: 'notes', ids: [4, 99] });
  const got = channel.deliver(p);
  assert.deepEqual(got.map(i => i.type), ['scene-note', 'answer', 'notes']);
  assert.deepEqual(got.flatMap(i => i.notes || []).map(n => n.id), [2, 1, 3]);
  assert.equal(got[0].notes[0].status, 'claude');
  assert.equal(p.notesOpen, 0); assert.deepEqual(channel.deliver(p), []);
});

test('hub_notes batches its filtered selection, respects take:false and only falls back on old hubs', async () => {
  seed('open', 'reopened', 'fixed');
  const posts = [], original = globalThis.fetch;
  let batch = true, disconnected = false;
  globalThis.fetch = async (url, opts) => {
    const route = new URL(url).pathname;
    if (route === '/api/ping') return { ok: true };
    if (route === '/api/find') return { ok: true, json: async () => ({ ...p, notes: notes.list(p), canTakeNotes: batch }) };
    posts.push([route, JSON.parse(opts.body)]);
    if (disconnected) throw new Error('connection lost');
    return { ok: true, json: async () => ({ ids: [2] }) };   // #1 was taken by another reader
  };
  try {
    const run = TOOLS.hub_notes.run;
    assert.match(await run({ take: false }), /#2 .*\n#1 /);
    assert.equal(posts.length, 0);
    const text = await run({ status: 'all' });
    assert.match(text, /#3 \[fixed\]/); assert.match(text, /#2 /); assert.doesNotMatch(text, /#1 /);
    assert.deepEqual(posts, [['/api/project/notes-take/notes/take', { ids: [2, 1] }]]);
    disconnected = true;
    await assert.rejects(run({ status: 'reopened' }), /connection lost/);
    assert.equal(posts.length, 2); assert.deepEqual(posts[1][1].ids, [2]);
    disconnected = false; batch = false;
    await run({ status: 'reopened' });
    assert.deepEqual(posts[2], ['/api/project/notes-take/note/2', { status: 'claude', by: 'claude' }]);
  } finally { globalThis.fetch = original; }
});
