// node scripts/bench-film-search.mjs [checkout] [film count] [CPU slowdown]
// Compare two checkouts using this same driver. No real hub, user files, or film playback.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import puppeteer from 'puppeteer-core';
import { findBrowser } from '../server/platform.js';

const ui = resolve(process.argv[2] || '.', 'ui');
const count = Number(process.argv[3] || 2000), rate = Number(process.argv[4] || 1);
const names = ['Forest', 'Forest', 'Forest', 'Forge', 'Formula', 'Football', 'Flight', 'Portrait', 'Lake', 'Beach', 'Forest', 'Fashion', 'Fox', 'Focus', 'Fire', 'Café'];
const projects = Array.from({ length: count }, (_, i) => ({
  id: 'id' + i, title: names[i % names.length] + ' ' + i, label: 'films/clip-' + i, root: 'films', updated: Date.now() - i * 8640000,
  family: 'A', status: 'review', sizes: { total: (i + 50) * 100000, output: 12000 }, outputsCount: 2,
  finalSize: 12000, latest: 'test.mp4', latestDur: 12, notesOpen: i % 3, notesTotal: 6, live: i % 4 !== 0,
}));
const data = JSON.stringify({ at: Date.now(), projects });
const server = createServer(async (req, res) => {
  const uri = req.url.split('?')[0];
  if (uri === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    return res.write('event: hello\ndata: {"v":"test"}\n\n');
  }
  if (uri.startsWith('/api/thumb/')) {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>');
  }
  if (uri.startsWith('/api/')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(uri === '/api/projects' ? data : uri === '/api/outputs' ? '{"items":[],"unseen":0}' : '{}');
  }
  if (uri === '/' || /^\/[\w/-]+\.(js|css)$/.test(uri)) {
    try {
      const file = join(ui, uri === '/' ? 'index.html' : uri), body = await readFile(file);
      res.writeHead(200, { 'Content-Type': { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)] });
      return res.end(body);
    } catch { }
  }
  res.writeHead(404); res.end();
});

function summary(rows) {
  const out = { samples: rows.length };
  for (const key of ['handler', 'layout', 'frame']) {
    const values = rows.map(r => r[key]).sort((a, b) => a - b), n = values.length;
    out[key + 'Median'] = (values[Math.floor((n - 1) / 2)] + values[Math.floor(n / 2)]) / 2;
    out[key + 'P95'] = values[Math.ceil(n * .95) - 1];
  }
  return out;
}

const browser = await puppeteer.launch({ headless: true, pipe: true, executablePath: findBrowser().path, defaultViewport: { width: 1366, height: 768 } });
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const page = await browser.newPage(), errors = [], rows = [];
  page.on('pageerror', e => errors.push(e.message));
  const cdp = await page.createCDPSession();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await page.goto('http://127.0.0.1:' + server.address().port + '/');
  await page.waitForSelector('.grid .card');
  await page.focus('.page-head input');
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(r => setTimeout(r, 150)); });
  await cdp.send('HeapProfiler.collectGarbage');
  let previous = projects.slice(0, 300);
  for (let pass = 0; pass < 3; pass++) {
    for (const term of ['forest 240', 'films/clip-240']) {
      for (let i = 1; i <= term.length + 1; i++) {
        const q = i > term.length ? '' : term.slice(0, i);
        const { titles, ...times } = await page.evaluate(async q => {
          const input = document.querySelector('.page-head input'), grid = document.querySelector('.grid');
          await new Promise(requestAnimationFrame);
          const t = performance.now();
          input.value = q;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          const handler = performance.now() - t;
          void grid.offsetHeight; // include style + layout, even if the script finishes before paint
          const layout = performance.now() - t;
          await new Promise(requestAnimationFrame);
          const frame = performance.now() - t;
          return { handler, layout, frame, titles: [...grid.querySelectorAll('.card .t')].map(e => e.textContent) };
        }, q);
        const expected = projects.filter(p => (p.title + ' ' + p.label).toLocaleLowerCase('en-US').includes(q)).slice(0, 300);
        assert.deepEqual(titles, expected.map(p => p.title));
        const changed = previous.length !== expected.length || expected.some((p, i) => previous[i] !== p);
        if (pass) rows.push({ term, changed, ...times });
        previous = expected;
      }
    }
  }
  assert.deepEqual(errors, []);
  await cdp.send('HeapProfiler.collectGarbage');
  const { JSHeapUsedSize, Nodes } = await page.metrics();
  console.log({ browser: await browser.version(), count, rate, JSHeapUsedSize, Nodes, all: summary(rows),
    changed: summary(rows.filter(r => r.changed)), unchanged: summary(rows.filter(r => !r.changed)) });
} finally {
  await browser.close();
  server.closeAllConnections(); server.close();
}
