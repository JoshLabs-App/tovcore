// 按歌词片段找歌 + 快慢歌筛选（2026-12-23）。索引和歌词分片都用假数据（和线上同格式），不依赖外网。
import { openHome } from '../helpers.mjs';
import { fnv1aShard } from '../../../v2/shared/hash.ts';
import { LYRIC_SEARCH_SHARDS, encodePostings, gramShard, lyricGrams, lyricNorm } from '../../../v2/shared/lyric-search.ts';

const PHRASE = '云端里的光辉遍满全地';
const BODY = `第一段开头\n天上地下万物都赞美\n\n${PHRASE}\n祢的名被高举`;
const json = (route, body, delayMs = 0) => new Promise((r) => setTimeout(r, delayMs)).then(() =>
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) }));

/** 把 songId 这首歌挂成「歌词里有 PHRASE」：索引 meta + 分片 + 歌词分片。failIndex：前几次取索引直接断网 */
async function mockLyricIndex(ctx, songId, { failIndex = 0 } = {}) {
  const post = new Map();
  for (const g of lyricGrams(lyricNorm(BODY))) post.set(g, encodePostings([0]));
  const shards = Array.from({ length: LYRIC_SEARCH_SHARDS }, () => ({}));
  for (const [g, l] of post) shards[gramShard(g)][g] = l;
  let metaHits = 0;
  await ctx.route(/\/lyrics\/v1\/search\//, (route) => {
    const url = route.request().url();
    if (/meta\.json/.test(url)) {
      metaHits++;
      if (metaHits <= failIndex) return route.abort('connectionfailed');
      return json(route, { v: 1, shards: LYRIC_SEARCH_SHARDS, songs: 1, builtAt: 'x', base: 'search/t', ids: [songId] });
    }
    const n = Number(/\/b\/(\d+)\.json/.exec(url)?.[1]);
    return json(route, Object.keys(shards[n] || {}).length ? shards[n] : { '__': [0] });
  });
  const bucket = fnv1aShard(songId);
  await ctx.route(new RegExp(`/lyrics/v1/s/${bucket}\\.json`), (route) =>
    json(route, { [songId]: { l: [{ id: 1, kind: 'original', lang: 'zh-Hans', body: BODY, note: null }] } }));
}

async function openSearch({ page, ctx, go, h, step }) {
  await openHome({ page, ctx, go, h });
  step('点底栏「搜索」');
  await h.tap(page, '搜索');
  const input = page.locator('#mob-search-input');
  await input.waitFor({ state: 'visible', timeout: 6000 });
  const songId = await h.waitFor(() => page.evaluate(() => window.__tovcoreAgent?.searchSongs('我心灵得安宁', 1)[0]?.id), '曲库没加载好（取不到测试用的歌）', 15000);
  return { input, songId };
}
const slotText = (page) => page.locator('#sp-search-results-slot').innerText();

export default [
  {
    id: 'lyric-search-auto',
    name: '按歌词找歌：歌名搜不到时自动去歌词里找，结果里显示匹配到的那一句',
    async run({ page, ctx, go, h, step }) {
      const { input, songId } = await openSearch({ page, ctx, go, h, step });
      await mockLyricIndex(ctx, songId);
      step(`输入歌词片段「${PHRASE}」`);
      await input.fill(PHRASE);
      await h.waitFor(async () => /歌词里有这句/.test(await slotText(page)), '歌名搜不到时没有自动去歌词里找（或没出结果）', 8000);
      const txt = await slotText(page);
      if (!txt.includes(PHRASE)) throw new Error('结果里没有显示匹配到的那句歌词');
      if ((await page.locator('#sp-search-results-slot .lyric-hit .track-row').count()) !== 1) throw new Error('应该恰好命中 1 首');
      step('输入歌词里没有的片段');
      await input.fill('完全没有这样的一句歌词啊');
      await h.waitFor(async () => /歌词里也没有找到/.test(await slotText(page)), '歌词里没有时没有给「歌词里也没有找到」的提示', 8000);
    },
  },
  {
    id: 'lyric-search-button-and-retry',
    name: '按歌词找歌：歌名有结果时给「在歌词里找」按钮；索引没连上给重试，重试后能搜到',
    async run({ page, ctx, go, h, step }) {
      const { input, songId } = await openSearch({ page, ctx, go, h, step });
      await mockLyricIndex(ctx, songId, { failIndex: 1 });
      step('输入歌名「我心灵」（有歌名结果）');
      await input.fill('我心灵');
      await h.waitFor(async () => (await page.locator('#sp-search-results-slot [data-act=lyric-search]').count()) > 0, '歌名有结果时没有「在歌词里找」按钮');
      if (/歌词里有这句/.test(await slotText(page))) throw new Error('歌名有结果时不该自动下载歌词索引（费流量）');
      step('点「在歌词里找」（第一次断网）');
      await page.locator('#sp-search-results-slot [data-act=lyric-search]').click();
      await h.waitFor(async () => /没连上/.test(await slotText(page)), '索引没取到时没有提示', 8000);
      step('点重试');
      await page.locator('#sp-search-results-slot [data-act=lyric-search]').click();
      await h.waitFor(async () => /歌词里有这句|歌词里也没有找到/.test(await slotText(page)), '重试后没有出结果', 8000);
    },
  },
  {
    id: 'search-tempo-chips',
    name: '找歌：「快歌 / 慢歌」筛选能点、能取消，选中后写明是估算',
    async run({ page, ctx, go, h, step }) {
      const { songId } = await openSearch({ page, ctx, go, h, step });
      void songId;
      step('点「快歌」');
      await page.locator('[data-act=search-tempo][data-v=f]').click();
      await h.waitFor(async () => /快歌 · [\d,]+ 首/.test(await slotText(page)) && (await page.locator('#sp-search-results-slot .track-row').count()) > 0, '点快歌后没有出现快歌列表和数量');
      if (!/估算/.test(await slotText(page))) throw new Error('快 / 慢歌没有说明是估算（不是实测速度）');
      const fast = await slotText(page);
      step('改点「慢歌」');
      await page.locator('[data-act=search-tempo][data-v=s]').click();
      await h.waitFor(async () => /慢歌 · [\d,]+ 首/.test(await slotText(page)), '点慢歌后没有切换');
      if ((await slotText(page)) === fast) throw new Error('快歌和慢歌列表一模一样');
      step('再点一次取消');
      await page.locator('[data-act=search-tempo][data-v=s]').click();
      await h.waitFor(async () => /浏览全部/.test(await slotText(page)), '取消筛选后没回到默认搜索页');
    },
  },
  {
    id: 'search-key-chips',
    name: '按调性找歌：点调名才取调性表，只列这个调的歌并写明是估算；表没连上给重试',
    async run({ page, ctx, go, h, step }) {
      const { songId } = await openSearch({ page, ctx, go, h, step });
      let hits = 0;
      await ctx.route(/\/lyrics\/v1\/keys\.json/, (route) => {
        hits++;
        if (hits === 1) return route.abort('connectionfailed');
        return json(route, { v: 1, builtAt: 1, n: 1, k: { G: [songId] } });
      });
      if (hits !== 0) throw new Error('没选调性就下载了调性表（费流量）');
      step('点「G 调」（第一次断网）');
      await page.locator('[data-act=search-key][data-v=G]').click();
      await h.waitFor(async () => /调性表没连上/.test(await slotText(page)), '调性表没取到时没有提示');
      step('点重试');
      await page.locator('[data-act=search-key-retry]').click();
      await h.waitFor(async () => /调性：G 调（估算） · 1 首/.test(await slotText(page)), '重试后没有出现「G 调 · 1 首」');
      if ((await page.locator('#sp-search-results-slot .track-row').count()) !== 1) throw new Error('G 调应该恰好列出 1 首');
      if (!/估算/.test(await slotText(page)) || !/不是官方谱面/.test(await slotText(page))) throw new Error('调性没有注明是估算 / 不是官方谱面');
      step('改点「D 调」（这个调没有歌）');
      await page.locator('[data-act=search-key][data-v=D]').click();
      await h.waitFor(async () => /调性：D 调（估算） · 0 首/.test(await slotText(page)), '点 D 调后没有切换');
      if ((await page.locator('#sp-search-results-slot .track-row').count()) !== 0) throw new Error('D 调不该列出歌');
      step('再点一次取消');
      await page.locator('[data-act=search-key][data-v=D]').click();
      await h.waitFor(async () => /浏览全部/.test(await slotText(page)), '取消调性后没回到默认搜索页');
    },
  },
];
