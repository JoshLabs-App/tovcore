// 全屏播放页 / 搜索 / 上新曲目。来源：aac232e47（上一首 / 下一首 / 重复循环）、552bb9705（回前台再拉上新曲目，D-530）。
import { openHome, sheetState } from '../helpers.mjs';

export default [
  {
    id: 'player-sheet',
    name: '点歌进全屏播放页：暂停 / 再播图标对，下一首换歌、上一首换回来，收起后迷你条在',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      step('点歌单里第一首歌');
      await page.locator('.track-row button:not([aria-label="More Options"])').first().click();
      const first = await h.waitFor(async () => { const s = await sheetState(page); return s && s.playing && s; }, '点歌后没进全屏播放页，或没有开始播（图标不是暂停键）', 8000);
      step('点暂停');
      await page.locator('#sp-mobile-sheet .sp-play-fab-xl').click();
      await h.waitFor(async () => (await sheetState(page))?.playing === false, '点暂停后图标还是暂停键（状态没变）');
      step('再点播放');
      await page.locator('#sp-mobile-sheet .sp-play-fab-xl').click();
      await h.waitFor(async () => (await sheetState(page))?.playing === true, '暂停后再点播放，图标没变回暂停键（没在播）');
      step('点下一首');
      await page.locator('#sp-mobile-sheet [aria-label=Next]').click();
      await h.waitFor(async () => { const s = await sheetState(page); return s && s.key !== first.key && s; }, '点下一首歌没换（aac232e47）');
      step('点上一首');
      await page.locator('#sp-mobile-sheet [aria-label=Previous]').click();
      await h.waitFor(async () => { const s = await sheetState(page); return s && s.key === first.key; }, '点上一首没回到刚才那首（aac232e47）');
      step('收起播放页');
      await page.locator('#sp-mobile-sheet [aria-label=Collapse]').click();
      await h.waitFor(async () => !(await page.locator('#sp-mobile-sheet').count()), '点收起后播放页还在');
      if (!(await h.onScreen(page, 'Play or Pause'))) throw new Error('收起播放页后，底部迷你播放条没出来');
    },
  },
  {
    id: 'search-then-play',
    name: '搜索一个词：出结果，点第一条能进播放页开始播',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      step('点底栏「搜索」');
      await h.tap(page, '搜索');
      const input = page.locator('#mob-search-input');
      await input.waitFor({ state: 'visible', timeout: 6000 });
      step('输入「耶稣」');
      await input.fill('耶稣');
      await page.keyboard.press('Enter');
      const slot = '#sp-search-results-slot .track-row button:not([aria-label="More Options"])';
      await h.waitFor(async () => (await page.locator(slot).count()) > 0, '搜「耶稣」没有任何结果', 10000);
      step('点第一条结果');
      await page.locator(slot).first().click();
      await h.waitFor(async () => { const s = await sheetState(page); return s && s.playing; }, '点搜索结果后没进播放页或没在播');
    },
  },
  {
    id: 'catalog-delta-on-return',
    name: '开着 App 隔几分钟切回来：会再拉一次上新曲目清单（不用冷启动才看到新歌）',
    async run({ page, ctx, go, h, step }) {
      const reqs = [];
      page.on('request', (r) => { if (/catalog-delta/.test(r.url())) reqs.push(Date.now()); });
      await openHome({ page, ctx, go, h });
      await h.waitFor(async () => reqs.length >= 1, '启动时没拉上新曲目清单（catalog-delta）', 8000);
      const base = reqs.length;
      step('立刻切走再切回来（间隔不到 2 分钟，不该重复拉）');
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForTimeout(800);
      if (reqs.length !== base) throw new Error('不到 2 分钟又拉了一次上新曲目清单（太频繁，552bb9705 规定至少隔 2 分钟）');
      step('把时钟拨快 3 分钟，再切回来');
      await page.evaluate(() => { const real = Date.now; Date.now = () => real() + 3 * 60_000; document.dispatchEvent(new Event('visibilitychange')); });
      await h.waitFor(async () => reqs.length > base, '隔 3 分钟切回来没有再拉上新曲目清单（552bb9705，D-530：开着 App 看不到新歌）', 5000);
    },
  },
];
