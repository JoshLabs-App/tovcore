// 使用场景走查补的剧本（2026-12-23）：找歌搜不到 / 按经文找 / 歌词投屏跟着当前这首走 / 歌词晚到弱网重试 / 导出 PPT 不出空壳。
import { openHome, sheetState } from '../helpers.mjs';
import { fnv1aShard } from '../../../v2/shared/hash.ts';

const ORIGINAL = '主歌1:\n我心灵得安宁\n祢恩典何等丰富\n\n副歌:\n赞美主赞美主\n荣耀归给祢\n万民都欢呼\n直到永远\n全地都敬拜';
const TRANS = 'Verse 1:\nMy soul is at peace\nYour grace is so rich\n\nChorus:\nPraise the Lord\nGlory to You\nAll nations shout\nForever\nAll the earth worships';

/** 把「这首歌的歌词」挂成假数据：lyrics 分片请求按需回应（delayMs 后回，failFirst 次先断网） */
async function mockLyrics(ctx, page, songId, { delayMs = 0, failFirst = 0, withLyrics = true } = {}) {
  const bucket = fnv1aShard(songId);
  let hits = 0;
  const body = withLyrics
    ? { [songId]: { l: [{ id: 1, kind: 'original', lang: 'zh-Hans', body: ORIGINAL, note: null }, { id: 2, kind: 'translation', lang: 'en', body: TRANS, note: null }] } }
    : {};
  await ctx.route(new RegExp(`/lyrics/v1/s/${bucket}\\.json`), async (route) => {
    hits++;
    if (hits <= failFirst) return route.abort('connectionfailed');
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  return () => hits;
}

async function searchAndPlayFirst({ page, h, query }) {
  await h.tap(page, '搜索');
  const input = page.locator('#mob-search-input');
  await input.waitFor({ state: 'visible', timeout: 6000 });
  await input.fill(query);
  await page.keyboard.press('Enter');
  const slot = '#sp-search-results-slot .track-row button:not([aria-label="More Options"])';
  await h.waitFor(async () => (await page.locator(slot).count()) > 0, `搜「${query}」没有任何结果`, 10000);
  const id = await page.evaluate((q) => window.__tovcoreAgent.searchSongs(q, 1)[0]?.id, query);
  return { id, slot };
}

const overlayText = (page) => page.evaluate(() => document.querySelector('.projector-overlay')?.innerText || '');
const openProjector = (page) => page.evaluate(() => document.querySelector('[data-act=open-projector]')?.click());

export default [
  {
    id: 'search-empty-and-scripture',
    name: '找歌：搜不到有提示（不是一片空白）；输入经文「约翰福音3:16」给出「按经文找」入口，点了能看到歌',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      step('点底栏「搜索」');
      await h.tap(page, '搜索');
      const input = page.locator('#mob-search-input');
      await input.waitFor({ state: 'visible', timeout: 6000 });
      step('输入一个曲库里不可能有的词');
      await input.fill('zzzqqxx');
      await h.waitFor(async () => /没有找到/.test(await page.locator('#sp-search-results-slot').innerText()), '搜不到时页面是空白的，没有「没有找到」提示');
      const txt = await page.locator('#sp-search-results-slot').innerText();
      if (!/歌名里没有找到/.test(txt)) throw new Error('搜不到的提示没说明是歌名里没找到');
      if (!/浏览全部/.test(txt)) throw new Error('搜不到时没有给「浏览全部」主题 / 经文入口');
      step('输入「约翰福音3:16」');
      await input.fill('约翰福音3:16');
      await h.waitFor(async () => (await page.locator('[data-act=search-ref][data-kind=book]').count()) > 0, '输入经文没有出现「按经文找」入口');
      step('点「按经文找：约翰福音」');
      await page.locator('[data-act=search-ref][data-kind=book]').first().click();
      await h.waitFor(async () => /经文：约翰福音/.test(await page.locator('#sp-search-results-slot').innerText()) && (await page.locator('#sp-search-results-slot .track-row').count()) > 0, '点了「按经文找」没有出现这卷书的歌（或没写明在按哪卷书筛选）');
    },
  },
  {
    id: 'projector-follow-song-and-keys',
    name: '歌词投屏：按段分屏、中英对照、键盘翻页 / Esc 退出；歌词晚到自动补上；切歌后不残留上一首的歌词',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      step('搜歌并点开播放页');
      const { id, slot } = await searchAndPlayFirst({ page, h, query: '我心灵得安宁' });
      // 歌词 1.8 秒后才到（歌词晚到），先在没歌词时打开投屏
      await mockLyrics(ctx, page, id, { delayMs: 1800 });
      await page.locator(slot).first().click();
      await h.waitFor(async () => (await sheetState(page))?.playing, '点歌后没进播放页', 8000);
      step('歌词还没到就打开投屏');
      await h.waitFor(async () => page.locator('[data-act=open-projector]').count(), '播放页没有「显示歌词」按钮');
      await openProjector(page);
      await h.waitFor(async () => (await page.locator('.projector-overlay').count()) > 0, '点「显示歌词」没打开投屏');
      step('等歌词到：投屏应自己补上第一段（主歌 + 中英对照）');
      await h.waitFor(async () => { const t = await overlayText(page); return /我心灵得安宁/.test(t) && /My soul is at peace/.test(t) && /1 \/ 3/.test(t) && t; }, '歌词后到之后投屏没有自动出现歌词，或没按段分成 3 屏、没有中英对照', 8000);
      const t1 = await overlayText(page);
      if (/赞美主/.test(t1)) throw new Error('第一屏里混进了副歌的歌词（没按段分屏）');
      step('键盘 → 翻到副歌');
      await page.keyboard.press('ArrowRight');
      await h.waitFor(async () => { const t = await overlayText(page); return /赞美主/.test(t) && /2 \/ 3/.test(t); }, '按 → 键没有翻到下一屏');
      step('翻到最后一屏再按 → 不越界');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(200);
      const last = await overlayText(page);
      if (!/3 \/ 3/.test(last)) throw new Error('翻到最后一屏后页码不对（越界或没翻到）');
      if (!(await page.locator('[data-act=proj-next][disabled]').count())) throw new Error('最后一屏「下一页」按钮没有置灰');
      step('点下一首：投屏里不该残留上一首的歌词');
      await page.evaluate(() => document.querySelector('#sp-mobile-sheet [aria-label=Next]')?.click());
      await h.waitFor(async () => { const t = await overlayText(page); return !/赞美主|荣耀归给祢/.test(t); }, '切到下一首后投屏还显示上一首的歌词');
      step('按 Esc 退出');
      await page.keyboard.press('Escape');
      await h.waitFor(async () => !(await page.locator('.projector-overlay').count()), '按 Esc 没有退出投屏');
    },
  },
  {
    id: 'lyrics-weak-network-retry',
    name: '弱网：歌词第一次没取到，过几秒自己重试补上，不用换歌再回来',
    open: { audioSeconds: 30 },
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      step('搜歌；歌词第一次请求断网');
      const { id, slot } = await searchAndPlayFirst({ page, h, query: '我心灵得安宁' });
      const hits = await mockLyrics(ctx, page, id, { failFirst: 1 });
      await page.locator(slot).first().click();
      await h.waitFor(async () => (await sheetState(page))?.playing, '点歌后没进播放页', 8000);
      await h.waitFor(async () => hits() >= 1, '没有去取歌词', 5000);
      step('等重试（约 4 秒）');
      await h.waitFor(async () => /我心灵得安宁/.test(await page.locator('#sp-mobile-sheet').innerText()) && /祢恩典何等丰富/.test(await page.locator('#sp-mobile-sheet').innerText()), '歌词第一次没取到后没有自动重试（一直没有歌词）', 9000);
      if (hits() < 2) throw new Error('歌词请求只发了一次');
    },
  },
  {
    id: 'pptx-export-guard',
    name: '导出 PPT：这首歌没有歌词时给提示、不导只有歌名的空壳',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      step('搜歌（歌词分片返回「没有歌词」）');
      const { id, slot } = await searchAndPlayFirst({ page, h, query: '我心灵得安宁' });
      await mockLyrics(ctx, page, id, { withLyrics: false });
      await page.locator(slot).first().click();
      await h.waitFor(async () => (await sheetState(page))?.playing, '点歌后没进播放页', 8000);
      await page.waitForTimeout(600);
      step('没歌词时点「导出 PPT」');
      let downloaded = false;
      page.on('download', () => { downloaded = true; });
      await page.evaluate(() => document.querySelector('[data-act=export-pptx]')?.click());
      await h.waitFor(async () => /还没有歌词/.test(await page.evaluate(() => document.body.innerText)), '没歌词时点导出没有提示');
      await page.waitForTimeout(400);
      if (downloaded) throw new Error('没歌词也导出了一份 PPT（只有歌名的空壳）');
    },
  },
  {
    id: 'pptx-export-content',
    name: '导出 PPT：有歌词时下载 .pptx，里面按段分页、带「副歌」标题、英文和中文对齐',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      const { id, slot } = await searchAndPlayFirst({ page, h, query: '我心灵得安宁' });
      await mockLyrics(ctx, page, id, {});
      await page.locator(slot).first().click();
      await h.waitFor(async () => /祢恩典何等丰富/.test(await page.locator('#sp-mobile-sheet').innerText()), '歌词没出来', 8000);
      step('点「导出 PPT」');
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 8000 }),
        page.evaluate(() => document.querySelector('[data-act=export-pptx]')?.click()),
      ]);
      if (!/\.pptx$/.test(dl.suggestedFilename())) throw new Error(`下载的文件名不对：${dl.suggestedFilename()}`);
      const { readFile } = await import('node:fs/promises');
      const raw = (await readFile(await dl.path())).toString('utf8'); // 内部是不压缩的 zip，文字原样可搜
      const slides = (raw.match(/ppt\/slides\/slide\d+\.xml/g) || []).filter((x, i, a) => a.indexOf(x) === i).length;
      if (slides !== 4) throw new Error(`应有 4 页（封面 + 主歌 + 副歌 2 屏），实际 ${slides} 页`);
      if (!raw.includes('>副歌<')) throw new Error('PPT 里没有「副歌」标题');
      const iZh = raw.indexOf('荣耀归给祢'), iEn = raw.indexOf('Glory to You');
      if (iZh < 0 || iEn < 0 || iEn < iZh || raw.slice(iZh, iEn).includes('万民都欢呼')) throw new Error('英文没有紧跟在对应的中文下面（对错行了）');
    },
  },
];
