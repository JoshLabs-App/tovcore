import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CorpusEngine } from '../bundle/src/corpus.ts';
import type { HotIndexV2 } from '../shared/protocol.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_CORPUS = path.resolve(__dirname, '..', 'dist', 'corpus');

test('Precomputed channelToArtistIdx, lazy searchKeys & prefix pruning work accurately', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(DIST_CORPUS, 'hot-index.json'), 'utf8')) as HotIndexV2;
  assert.ok(Array.isArray(raw.channelToArtistIdx), 'compiled hot-index.json should include precomputed channelToArtistIdx');
  assert.equal(raw.channelToArtistIdx.length, raw.dicts.channels.length);

  const engine = new CorpusEngine();
  engine.attachHotIndex(raw);

  // Lazy searchKeys: attachHotIndex does not synchronously normalize all 43k rows upfront
  assert.equal((engine as unknown as { searchKeysBuiltCount: number }).searchKeysBuiltCount, 0);

  // Prefix pruning: `赞美` then `赞美之泉` should stay exact and faster
  const r1 = engine.querySongs({ q: '赞美', limit: 20 });
  assert.equal((engine as unknown as { searchKeysBuiltCount: number }).searchKeysBuiltCount, raw.rows.length);
  const r2 = engine.querySongs({ q: '赞美之泉', limit: 20 });
  assert.ok(r2.totalMatched > 100);
  assert.ok(r2.totalMatched <= r1.totalMatched);

  // Querying with a non-prefix term still works cleanly
  const r3 = engine.querySongs({ q: '奇异恩典', limit: 10 });
  assert.ok(r3.totalMatched >= 1);
  assert.ok(r3.items.some((s) => s.title.includes('奇异恩典')));
});

test('Single-pass buildDailyMixes enforces language, tempo, scripture and explore filters', () => {
  const raw = JSON.parse(fs.readFileSync(path.join(DIST_CORPUS, 'hot-index.json'), 'utf8')) as HotIndexV2;
  const engine = new CorpusEngine();
  engine.attachHotIndex(raw);

  const favIds = new Set<string>(['t01']);
  const skipIds = new Set<string>(['t02']);
  const recentIds = ['t03'];

  const mixes = engine.buildDailyMixes({
    weights: {},
    favIds,
    moreIds: new Set(),
    skipIds,
    recentIds,
  });

  assert.equal(mixes.length, 6);
  const byId = new Map(mixes.map((m) => [m.id, m]));

  for (const s of byId.get('mix_zh_deep')!.songs) {
    assert.notEqual(s.lang, 'en');
    assert.ok((s.score ?? 0) >= 7.8);
    assert.ok(!skipIds.has(s.id));
  }
  for (const s of byId.get('mix_en_gospel')!.songs) {
    assert.equal(s.lang, 'en');
    assert.ok((s.score ?? 0) >= 7.8);
    assert.ok(!skipIds.has(s.id));
  }
  for (const s of byId.get('mix_scripture')!.songs) {
    assert.equal(s.isBibleText, true);
    assert.ok((s.score ?? 0) >= 7.2);
  }
  for (const s of byId.get('mix_upbeat')!.songs) {
    assert.equal(s.tempo, 'f');
    assert.ok((s.score ?? 0) >= 7.5);
  }
  for (const s of byId.get('mix_contemplative')!.songs) {
    assert.equal(s.tempo, 's');
    assert.ok((s.score ?? 0) >= 7.8);
  }
  for (const s of byId.get('mix_discover')!.songs) {
    assert.ok((s.score ?? 0) >= 8.2);
    assert.ok(!favIds.has(s.id) && !skipIds.has(s.id) && !recentIds.includes(s.id));
  }
});
