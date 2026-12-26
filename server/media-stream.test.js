// Exercise the /media handler without starting a hub or opening a port.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { Writable } from 'node:stream';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import * as util from './util.js';

const code = fs.readFileSync(new URL('./hub.js', import.meta.url), 'utf8');
const serve = vm.runInNewContext(code.slice(code.indexOf('function serveFile('), code.indexOf('function lite(')) + '\nserveFile',
  { fs, path, MIME: {}, pipeFile: util.pipeFile });
const dir = path.resolve('.test-tmp', 'media-stream');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, 'sample.bin'), data = Buffer.alloc(512 * 1024);
for (let i = 0; i < data.length; i++) data[i] = i % 251;
fs.writeFileSync(file, data);

function response(write) {
  const res = new Writable({ highWaterMark: 1, write });
  res.writeHead = (status, headers) => Object.assign(res, { status, headers });
  return res;
}

test('slow readers get exactly the requested bytes and status', async () => {
  for (const [range, status, expected] of [[undefined, 200, data], ['bytes=7-16', 206, data.subarray(7, 17)],
    ['bytes=2515-', 206, data.subarray(2515)], ['bytes=-30', 206, data.subarray(-30)], ['bytes=999999-', 416, Buffer.alloc(0)]]) {
    const chunks = [], res = response((buf, _, cb) => { chunks.push(buf); setTimeout(cb, 2); });
    const done = once(res, 'finish');
    serve({ headers: { range } }, res, file);
    await done;
    assert.equal(res.status, status);
    assert.deepEqual(Buffer.concat(chunks), expected);
    if (status !== 416) assert.equal(res.headers['Content-Length'], expected.length);
  }
});

test('cancelling whole-file and range requests releases the paused readers', async t => {
  let open = 0, peak = 0;
  const readers = new Set();
  function cancel(i) {
    const res = response(() => res.destroy()); // Disconnect while backpressured on the first block.
    res.on('pipe', source => {
      readers.add(source);
      source.once('open', () => { peak = Math.max(peak, ++open); });
      source.once('close', () => { open--; readers.delete(source); });
    });
    const done = once(res, 'close');
    serve({ headers: { range: i % 2 ? 'bytes=100-' : undefined } }, res, file);
    return done;
  }
  try {
    for (let i = 0; i < 100; i += 5) {
      await Promise.all(Array.from({ length: 5 }, (_, j) => cancel(i + j)));
      await wait(15);
    }
    for (let i = 0; readers.size && i < 50; i++) await wait(10);
    t.diagnostic('100 cancellations, 5 at a time: peak open files ' + peak + ', still open ' + open);
    assert.equal(readers.size, 0);
    assert.equal(open, 0);
  } finally { for (const source of readers) source.destroy(); }
});

test('a read error closes the response and an already disconnected response opens no file', async () => {
  const res = response(() => assert.fail('unexpected data')), closed = once(res, 'close');
  util.pipeFile(res, path.join(dir, 'missing.bin'));
  await closed;
  res.on('pipe', () => assert.fail('started a read on a closed response'));
  util.pipeFile(res, file);
});
