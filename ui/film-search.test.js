import test from 'node:test';
import assert from 'node:assert/strict';
import { filmSearch } from './film-search.js';

const state = { q: '', sort: 'updated' };
const films = Array.from({ length: 950 }, (_, id) => ({
  id, title: ['Forest', 'Forage', 'CAFÉ', 'İstanbul'][id % 4] + ' ' + id,
  label: 'work/clip-' + id, updated: id % 17, status: id % 3 ? 'approved' : 'review',
  family: id % 4 ? 'code' : 'A', root: id % 5 ? 'work' : 'archive', notesOpen: id % 7,
  sizes: { total: id * 3 }, finalSize: id % 13,
}));

test('filter first, then take the top 300 in stable order, including ties after sort changes', () => {
  const search = filmSearch(films);
  const bloat = p => p.finalSize ? p.sizes.total / p.finalSize : 0;
  const orders = {
    updated: (a, b) => b.updated - a.updated,
    size: (a, b) => b.sizes.total - a.sizes.total,
    bloat: (a, b) => bloat(b) - bloat(a),
    notes: (a, b) => b.notesOpen - a.notesOpen,
    name: (a, b) => a.title.localeCompare(b.title, 'en-US'),
  };
  for (const sort of [...Object.keys(orders), 'updated']) {
    for (const q of ['', 'f', 'fo', 'forest', 'fo', 'CAFÉ', 'İS', '/clip-7', 'not found', '']) {
      const expected = films.filter(p => (p.title + ' ' + p.label).toLocaleLowerCase('en-US').includes(q.toLocaleLowerCase('en-US')));
      assert.deepEqual(search({ sort, q }), expected.sort(orders[sort]).slice(0, 300));
    }
  }
  assert.ok(films.every((p, i) => p.id === i));
  assert.deepEqual(search({ ...state, sort: 'size', q: 'f', status: 'review', family: 'A', root: 'archive' }),
    films.filter(p => !(p.id % 60)).reverse());
});

test('keystrokes reuse visited search text, but a fresh scan can rename the same ID', () => {
  let reads = 0;
  const projects = films.map(p => ({ ...p, get title() { reads++; return 'Ocean'; } }));
  const search = filmSearch(projects);
  assert.equal(search(state).length, 300);
  assert.equal(reads, 0);
  for (const q of ['o', 'oc', 'ocean']) assert.equal(search({ ...state, q }).length, 300);
  assert.equal(reads, 300);
  assert.equal(search({ ...state, q: 'work/clip-949' })[0].id, 949);
  assert.equal(reads, projects.length);
  const renamed = { ...projects[0], title: 'Beach' };
  const fresh = filmSearch([renamed]);
  assert.deepEqual(fresh({ ...state, q: 'ocean' }), []);
  assert.deepEqual(fresh({ ...state, q: 'beach' }), [renamed]);
  assert.deepEqual(filmSearch([])(state), []);
});
