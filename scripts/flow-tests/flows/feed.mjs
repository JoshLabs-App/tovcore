// 沉浸播放流（电台，像抖音上下划切歌）。来源：aac232e47（一划只切一首、不重复）、73efacbc4（点「视频」后只出视频）、8f413806b（顶栏被刘海挡住）。
import { openHome, openFeed, feedTitle, feedWheel } from '../helpers.mjs';

export default [
  {
    id: 'feed-wheel-steps',
    name: '电台连划 8 下：每下只切一首、不回到刚听过的歌、不弹「切换电台推荐方向」',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      step('点「沉浸播放流」进电台');
      await openFeed({ page, h });
      const seen = [await feedTitle(page)];
      for (let i = 1; i <= 8; i++) {
        step(`第 ${i} 次划下一首（现在是「${seen.at(-1)}」）`);
        await feedWheel(page);
        const t = await h.waitFor(async () => { const x = await feedTitle(page); return x && x !== seen.at(-1) && x; },
          `划了第 ${i} 下歌没切（还是「${seen.at(-1)}」；aac232e47：一划切一首）`, 6000);
        if (seen.includes(t)) throw new Error(`第 ${i} 下划到「${t}」，是刚听过的歌（${seen.join(' → ')}；aac232e47：连划不重复）`);
        seen.push(t);
        const toast = await page.evaluate(() => /切换电台推荐方向/.test(document.body.innerText));
        if (toast) throw new Error('划歌时弹出内部提示「切换电台推荐方向」（aac232e47）');
        await page.waitForTimeout(500); // 让「一划」之间隔开，滚轮闩锁才会放开
      }
    },
  },
  {
    id: 'feed-wheel-one-per-burst',
    name: '电台一次猛划（一串滚轮）只切一首，不连跳两三首',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      await openFeed({ page, h });
      for (let round = 1; round <= 3; round++) {
        const before = await feedTitle(page);
        step(`第 ${round} 轮：约 1 秒内连发 16 个滚轮事件（模拟触控板惯性），当前「${before}」`);
        const burst = page.evaluate(async () => {
          const el = document.querySelector('#im-stage-gesture');
          for (let i = 0; i < 16; i++) { // 触控板惯性：每 60ms 一个，力度慢慢变小，共约 1 秒
            el.dispatchEvent(new WheelEvent('wheel', { deltaY: 120 - i * 5, bubbles: true }));
            await new Promise((r) => setTimeout(r, 60));
          }
        });
        const titles = [before];
        let done = false; burst.then(() => { done = true; });
        const t0 = Date.now();
        while (!done || Date.now() - t0 < 2200) { // 发完后再多看一会儿
          const t = await feedTitle(page);
          if (t && t !== titles.at(-1)) titles.push(t);
          await page.waitForTimeout(40);
        }
        if (titles.length < 2) throw new Error(`猛划后歌没切（还是「${before}」）`);
        if (titles.length > 2) throw new Error(`一次猛划切了不止一首：${titles.join(' → ')}（aac232e47：一划只走一首）`);
        await page.waitForTimeout(400);
      }
    },
  },
  {
    id: 'feed-video-pill',
    name: '电台点「视频」之后连切 4 首：每首都是视频画面，没有声音在放，也不回到音频',
    async run({ page, ctx, go, h, step }) {
      await page.addInitScript(() => {
        window.__aud = [];
        const p = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function () { if (!window.__aud.includes(this)) window.__aud.push(this); return p.apply(this, arguments); };
      });
      await openHome({ page, ctx, go, h });
      await openFeed({ page, h });
      step('点「视频」');
      await h.tap(page, '视频');
      const videoOn = () => page.evaluate(() => [...document.querySelectorAll('#im-feed-root iframe')].some((i) => /youtube-nocookie\.com\/embed\//.test(i.src)));
      const audioOn = () => page.evaluate(() => window.__aud.some((a) => !a.paused));
      await h.waitFor(videoOn, '点「视频」后没有出视频画面（73efacbc4）', 8000);
      for (let i = 1; i <= 4; i++) {
        const before = await feedTitle(page);
        step(`视频模式下第 ${i} 次划下一首（现在「${before}」）`);
        await feedWheel(page);
        await h.waitFor(async () => (await feedTitle(page)) !== before, `视频模式划了第 ${i} 下歌没切（73efacbc4）`, 6000);
        await page.waitForTimeout(700);
        if (!(await videoOn())) throw new Error(`视频模式切到第 ${i} 首后变成没有视频画面（回到音频了，73efacbc4）`);
        if (await audioOn()) throw new Error(`视频模式切到第 ${i} 首后还有音频在放（点视频后仍播音频，73efacbc4）`);
        await page.waitForTimeout(400);
      }
    },
  },
  {
    id: 'feed-wheel-over-video',
    name: '电台视频模式：鼠标停在视频画面上滚轮也能切歌（不被视频吃掉）',
    open: { viewport: { width: 1280, height: 800 } },
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      await openFeed({ page, h });
      step('点「视频」');
      await h.tap(page, '视频');
      await h.waitFor(() => page.evaluate(() => !!document.querySelector('#im-feed-root iframe')), '点「视频」后没有出视频画面', 8000);
      await page.waitForTimeout(800);
      const before = await feedTitle(page);
      step(`鼠标移到视频正中滚轮向下（现在「${before}」）`);
      const box = await page.locator('#im-feed-root iframe').first().boundingBox();
      if (!box) throw new Error('视频画面没有尺寸');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 300);
      await h.waitFor(async () => (await feedTitle(page)) !== before, '鼠标在视频上滚轮，歌没切（滚轮被视频吃掉了）', 5000);
    },
  },
  {
    id: 'feed-topbar-safe-area',
    name: '电台顶栏的返回 / 电台设置 / 搜索都在屏幕里，且顶栏给 iOS 刘海预留了安全区',
    async run({ page, ctx, go, h, step }) {
      await openHome({ page, ctx, go, h });
      await openFeed({ page, h });
      step('看顶栏三个按钮在不在屏幕内');
      for (const label of ['Back to Home', 'Radio Settings', 'Search']) {
        if (!(await h.onScreen(page, label))) throw new Error(`电台顶栏的「${label}」不在屏幕里（8f413806b）`);
      }
      step('看顶栏样式有没有预留安全区');
      const ok = await page.evaluate(() => {
        for (const sh of document.styleSheets) {
          let rules; try { rules = sh.cssRules; } catch { continue; }
          for (const r of rules) if (r.selectorText === '.im-top-zone' && /safe-area-inset-top/.test(r.cssText)) return true;
        }
        return false;
      });
      if (!ok) throw new Error('电台顶栏 .im-top-zone 没预留 iOS 安全区（刘海 / 灵动岛会挡住返回键，8f413806b）');
      step('点返回');
      await page.getByRole('button', { name: 'Back to Home', exact: true }).filter({ visible: true }).first().click();
      await h.waitFor(async () => !(await page.locator('#im-feed-root').count()) || !(await page.locator('#im-feed-root').isVisible()), '点返回后还停在电台页', 5000);
    },
  },
];
