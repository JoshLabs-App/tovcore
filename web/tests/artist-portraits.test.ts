import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rankArtists } from '../functions/_shared/popular.ts';

// Private ops data is not in the public repo; data-dependent tests skip there.
import { existsSync as __existsSync } from 'node:fs';
const MISSING_PRIVATE_DATA = !__existsSync(new URL('../../data/artist-portraits.json', import.meta.url));


const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(webRoot, '..');
const readJson = <T>(rel: string): T => JSON.parse(readFileSync(join(repoRoot, rel), 'utf8')) as T;
const readWeb = (rel: string): string => readFileSync(join(webRoot, rel), 'utf8');

test('data/artist-portraits.json 收录首批 60 位真实音乐人/乐团，且排除诗歌本合集与唱片厂牌', { skip: MISSING_PRIVATE_DATA }, () => {
  const portraits = readJson<{ note: string; artists: Record<string, { avatar: string; hero: string }> }>('data/artist-portraits.json');
  const entries = Object.entries(portraits.artists);
  assert.equal(entries.length, 60);

  for (const [name, p] of entries) {
    assert.match(p.avatar, /^https:\/\/dl\.tovcore\.com\/artists\/v1\/avatar\/[a-z0-9-]+\.webp$/, `${name} avatar URL`);
    assert.match(p.hero, /^https:\/\/dl\.tovcore\.com\/artists\/v1\/hero\/[a-z0-9-]+\.webp$/, `${name} hero URL`);
  }

  for (const excluded of ['常用诗歌本', '经文诗歌', 'TRIBL', 'Maranatha! Music', '台湾福音书房']) {
    assert.equal(portraits.artists[excluded], undefined, `${excluded} 是合集/厂牌，不应配人物肖像`);
  }
});

test('敬拜团体图谱中全部 52 个非厂牌团体均配有黑白银盐头像，3 个唱片厂牌回退首字圆章', { skip: MISSING_PRIVATE_DATA }, () => {
  const portraits = readJson<{ artists: Record<string, { avatar: string; hero: string }> }>('data/artist-portraits.json').artists;
  const profiles = readJson<{ artists: Record<string, { same?: string }> }>('data/artist-profiles.json').artists;
  const atlas = readJson<{ groups: { name: string; cat: string }[] }>('data/group-atlas.json').groups;

  const nonLabels = atlas.filter((g) => g.cat !== 'label');
  const labels = atlas.filter((g) => g.cat === 'label');
  assert.equal(nonLabels.length, 52);
  assert.equal(labels.length, 3);

  for (const g of nonLabels) {
    const canonical = profiles[g.name]?.same ?? g.name;
    const hit = portraits[g.name] ?? portraits[canonical];
    assert.ok(hit?.avatar, `敬拜团体 ${g.name} 缺少黑白银盐头像`);
  }
  for (const g of labels) {
    assert.equal(portraits[g.name], undefined, `厂牌 ${g.name} 不应配人物照`);
  }
});

test('热门音乐人排行透传可选黑白头像且兼容无头像回退', () => {
  const index = {
    songs: { s1: '赞美之泉', s2: '常用诗歌本' },
    artists: {
      '赞美之泉': { name: '赞美之泉', en: 'Stream of Praise', url: '/artist/stream-of-praise', count: 500, avatar: 'https://dl.tovcore.com/artists/v1/avatar/stream-of-praise.webp' },
      '常用诗歌本': { name: '常用诗歌本', en: 'Hymnal', url: '/artist/hymnal', count: 800 },
    },
  };
  const ranked = rankArtists([{ id: 's1', plays: 12 }, { id: 's2', plays: 9 }], index);
  assert.equal(ranked[0]?.avatar, 'https://dl.tovcore.com/artists/v1/avatar/stream-of-praise.webp');
  assert.equal(ranked[1]?.avatar, undefined);
});

test('音乐人页 2B 暗房渐隐头图带明确宽高属性防止布局抖动', () => {
  const renderSrc = readWeb('src/lib/ssr/list-render.ts');
  const cssSrc = readWeb('src/components/ArtistWarnings.astro');
  assert.match(renderSrc, /class="a-hero-img"[^>]*width="640" height="640"/);
  assert.match(cssSrc, /\[data-page="list"\]\s+\.a-hero\b/);
  assert.match(cssSrc, /\[data-page="list"\]\s+\.a-hero-fade\b/);
});
