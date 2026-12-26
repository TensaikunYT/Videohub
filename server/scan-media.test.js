import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// Exercise the actual group discovery with in-memory directory entries and no watchers or probes.
const scan = fs.readFileSync(new URL('./scan.js', import.meta.url), 'utf8')
  .replace(/^import .+;\r?$/gm, '').replace(/\bexport /g, '');
function discover(names) {
  let reads = 0;
  const entries = names.map(name => ({
    get name() { reads++; return name; },
    isFile: () => true, isDirectory: () => false,
  }));
  const ctx = { fs: { readdirSync: () => entries }, path, DATA_DIR: 'data', timeSlice: () => ({}),
    config: () => ({}), DEFAULT_SKIP_FOLDERS: [], idOf: p => p, readJson: (_, fallback) => fallback };
  vm.runInNewContext(scan, ctx);
  const groups = ctx.projectsIn({ type: 'media', path: 'exports' });
  return { groups: Array.from(groups, g => [g.name, g.family, ...g.groupFiles]), reads };
}

test('loose groups preserve order, versions and overlapping, case-insensitive Snipp prefixes', () => {
  const names = ['Zoo.mp4', 'CUT_v1.mp4', 'Cut2.webm', 'cut3.mov', 'cut_final.mp4',
    'zoo.snipp.bak', 'CuT2-take.SNiPP', 'A.mov', 'M.mp4', 'Été.mkv', 'ÉTÉ_final.snipp', 'M.snipp'];
  assert.deepEqual(discover(names).groups, [
    ['zoo', 'media', 'Zoo.mp4'], ['cut', 'snipp', 'CUT_v1.mp4', 'cut_final.mp4'],
    ['cut2', 'snipp', 'Cut2.webm'], ['cut3', 'media', 'cut3.mov'],
    ['a', 'media', 'A.mov'], ['m', 'snipp', 'M.mp4'], ['été', 'snipp', 'Été.mkv'],
  ]);
});

test('loose media discovery does not re-read every directory entry for every group', () => {
  const videos = Array.from({ length: 256 }, (_, i) => 'clip-' + i + '.mp4');
  for (const names of [videos, videos.concat(videos.map(n => n + '.snipp'))]) {
    const { groups, reads } = discover(names);
    assert.equal(groups.length, videos.length);
    assert.ok(groups.every(([, family]) => family === (names === videos ? 'media' : 'snipp')));
    assert.ok(reads < 10 * names.length, reads + ' directory name reads');
  }
});
