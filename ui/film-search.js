// One immutable /api/projects result per Films page. Keep only the current order and the
// search text of films actually visited. Starting from the API order preserves ties.
const bloat = p => p.finalSize ? p.sizes.total / p.finalSize : 0;
const order = {
  updated: (a, b) => b.updated - a.updated,
  size: (a, b) => b.sizes.total - a.sizes.total,
  bloat: (a, b) => bloat(b) - bloat(a),
  notes: (a, b) => b.notesOpen - a.notesOpen,
  name: (a, b) => a.title.localeCompare(b.title, 'en-US'),
};

export function filmSearch(projects) {
  const text = new Map();
  let sorted, sort;
  return state => {
    if (!sorted || sort !== state.sort) {
      sort = state.sort;
      sorted = projects.slice().sort(order[sort]);
    }
    const q = state.q.toLocaleLowerCase('en-US'), list = [];
    for (const p of sorted) {
      if ((state.status && p.status !== state.status) || (state.family && p.family !== state.family) || (state.root && p.root !== state.root)) continue;
      if (q) {
        if (!text.has(p)) text.set(p, (p.title + ' ' + p.label).toLocaleLowerCase('en-US'));
        if (!text.get(p).includes(q)) continue;
      }
      list.push(p);
      if (list.length === 300) break;
    }
    return list;
  };
}
