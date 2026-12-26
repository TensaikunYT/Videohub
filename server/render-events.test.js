import test from 'node:test';
import assert from 'node:assert/strict';
import { renderEvents } from './render-events.js';

function listener() {
  const rows = [];
  return {
    rows,
    write(msg) {
      assert.match(msg, /^event: renders\ndata: [^\n]+\n\n$/);
      rows.push(JSON.parse(msg.split('data: ')[1]));
    },
  };
}

test('only opted-in connections omit unchanged jobs, with a full first event on reconnect', () => {
  const feed = renderEvents(), legacy = listener(), first = listener(), next = listener();
  const clients = new Set([legacy, first]);
  feed.compact(first);
  const jobs = [{ id: 'one', state: 'running', progress: 0.1 }];
  const tick = i => ({ jobs, guard: { ramAvailMB: i }, hogs: [i], snipp: [{ progress: i }] });
  feed.send(clients, tick(1));
  assert.deepEqual(first.rows[0], tick(1));
  feed.compact(next); clients.add(next);
  feed.send(clients, { ...tick(2), jobs: jobs.map(j => ({ ...j })) });
  assert.deepEqual(first.rows[1], { guard: { ramAvailMB: 2 }, hogs: [2], snipp: [{ progress: 2 }] });
  assert.deepEqual(legacy.rows[1], tick(2));
  assert.deepEqual(next.rows[0], tick(2));
  clients.delete(first);
  jobs[0].progress = 0.2;
  feed.send(clients, tick(3));
  assert.deepEqual(next.rows[1], tick(3));
  assert.equal(first.rows.length, 2);
  jobs.length = 0;
  feed.send(clients, tick(4));
  assert.deepEqual(next.rows[2], tick(4));
  feed.send(clients, tick(5));
  assert.equal('jobs' in next.rows[3], false);
  assert.deepEqual(legacy.rows[4], tick(5));
});
