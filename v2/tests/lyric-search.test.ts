import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LyricSearcher, lyricNorm, decodePostings, encodePostings, findLyricSnippet, gramShard, intersectSorted, lyricGrams } from '../shared/lyric-search.ts';

test('切词：中文二字词，英文三字词，繁简标点不影响', () => {
  assert.deepEqual(lyricGrams(lyricNorm('我心灵，得安宁')).sort(), ['安宁', '得安', '心灵', '我心', '灵得'].sort());
  assert.deepEqual(lyricGrams(lyricNorm('Amazing')).sort(), ['ama', 'azi', 'ing', 'maz', 'zin'].sort());
  assert.deepEqual(lyricGrams(lyricNorm('我')), []);
  assert.deepEqual(lyricGrams(lyricNorm('ab')), []);
  assert.deepEqual(lyricGrams(lyricNorm('願主榮耀')), lyricGrams(lyricNorm('愿主荣耀')));
});

test('差分编码往返、交集', () => {
  const a = [3, 7, 8, 100, 4000];
  assert.deepEqual(decodePostings(encodePostings(a)), a);
  assert.deepEqual(intersectSorted([[1, 3, 5, 9], [3, 4, 9, 10], [0, 3, 9]]), [3, 9]);
  assert.deepEqual(intersectSorted([[1, 2], []]), []);
  assert.deepEqual(intersectSorted([]), []);
});

test('取出匹配的那一句：单行、跨两行、带时间戳、没有', () => {
  const body = '[00:01.0]我心灵得安宁\n祢恩典何等丰富\n\n赞美主 赞美主';
  assert.equal(findLyricSnippet(body, '得安宁'), '我心灵得安宁');
  assert.equal(findLyricSnippet(body, '安宁祢恩典'), '我心灵得安宁 祢恩典何等丰富');
  assert.equal(findLyricSnippet(body, '赞美主赞美主'), '赞美主 赞美主');
  assert.equal(findLyricSnippet(body, '哈利路亚'), null);
  assert.equal(findLyricSnippet('专辑：耶稣爱我\n主耶稣爱我', '耶稣爱我'), '主耶稣爱我');
});

function fakeIndex(songs: Record<string, string>) {
  const ids = Object.keys(songs);
  const shards = new Map<number, Record<string, number[]>>();
  const post = new Map<string, number[]>();
  ids.forEach((id, i) => {
    for (const g of lyricGrams(lyricNorm(songs[id]!))) (post.get(g) ?? post.set(g, []).get(g)!).push(i);
  });
  for (const [g, list] of post) {
    const n = gramShard(g);
    (shards.get(n) ?? shards.set(n, {}).get(n)!)[g] = encodePostings(list);
  }
  const calls: string[] = [];
  const fetchJson = async (p: string) => {
    calls.push(p);
    if (p === 'search/meta.json') return { v: 1, shards: 256, songs: ids.length, builtAt: 'x', ids };
    const m = /search\/b\/(\d+)\.json/.exec(p);
    return shards.get(Number(m![1])) ?? { __: [0] }; // 线上空对象代表取失败，所以空分片也带个占位词
  };
  return { fetchJson, calls };
}

test('搜歌词：命中、取句子、假阳性被核实踢掉、只下载用到的分片', async () => {
  const songs = { a: '我心灵得安宁\n祢恩典何等丰富', b: '赞美主\n我心灵很安宁\n得到祝福', c: '安宁得我心灵' };
  const { fetchJson, calls } = fakeIndex(songs);
  const s = new LyricSearcher({
    fetchJson,
    rank: (id) => ({ a: 3, b: 2, c: 1 })[id as 'a'] ?? 0,
    verify: async (id, q) => findLyricSnippet(songs[id as 'a'], q),
  });
  const r = await s.search('心灵得安宁');
  assert.equal(r.status, 'ok');
  if (r.status === 'ok') {
    // c 含全部词但顺序不对、b 含「心灵」「安宁」但没有「灵得」「得安」，都不该出现
    assert.deepEqual(r.hits.map((h) => h.id), ['a']);
    assert.equal(r.hits[0]!.snippet, '我心灵得安宁');
  }
  assert.ok(calls.filter((c) => c.startsWith('search/b/')).length <= 4);
  assert.equal((await s.search('我')).status, 'short');
  const none = await s.search('哈利路亚赞美');
  assert.equal(none.status === 'ok' && none.hits.length, 0);
});

test('索引取不到：报 error，且下次还能重试', async () => {
  let fail = true;
  const s = new LyricSearcher({ fetchJson: async () => { if (fail) throw new Error('offline'); return { v: 1, shards: 256, songs: 0, builtAt: '', ids: [] }; } });
  assert.equal((await s.search('耶稣爱我')).status, 'error');
  fail = false;
  assert.equal((await s.search('耶稣爱我')).status, 'ok');
});
