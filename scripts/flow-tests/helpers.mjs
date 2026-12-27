// TovCore 剧本共用小工具。
// YouTube / 谷歌的请求一律回空页：不依赖外网，播放状态只看应用自己的界面（真实 YouTube 页面会截走滚轮、拖慢切歌，让剧本时好时坏）。
export async function stubYouTube(ctx) {
  await ctx.route(/youtube|ytimg|googlevideo|googleapis|gstatic|doubleclick/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html></html>' }));
}

/** 打开主页并等歌单出来。 */
export async function openHome({ page, ctx, go, h }) {
  await stubYouTube(ctx);
  // 歌词检索索引在线上 R2：剧本里默认断网（要测的剧本自己后挂假数据，后挂的优先）
  await ctx.route(/\/lyrics\/v1\/search\//, (r) => r.abort('connectionfailed'));
  await go('/');
  await h.waitFor(async () => (await page.getByRole('button', { name: /沉浸播放流/ }).count()) > 0, '主页没出来（找不到「沉浸播放流」入口）', 15000);
}

/** 电台当前这首的名字（电台页 .im-song-info 第一行）。 */
export const feedTitle = (page) => page.evaluate(() => document.querySelector('#im-feed-root .im-song-info')?.textContent.trim().split('\n')[0] || '');

/** 在电台舞台上滚一下（像手指一划：连着几个滚轮事件，然后停一会儿）。
 *  直接发在舞台元素上——真实 YouTube 画面会盖住舞台把滚轮吃掉，那不是本剧本要测的。 */
export async function feedWheel(page, deltaY = 300) {
  await page.evaluate((d) => {
    const el = document.querySelector('#im-stage-gesture');
    if (!el) throw new Error('电台页没有手势舞台 #im-stage-gesture');
    for (let i = 0; i < 3; i++) el.dispatchEvent(new WheelEvent('wheel', { deltaY: d, bubbles: true }));
  }, deltaY);
}

/** 进电台。 */
export async function openFeed({ page, h }) {
  await page.getByRole('button', { name: /沉浸播放流/ }).first().click();
  await h.waitFor(async () => (await feedTitle(page)) !== '', '点「沉浸播放流」后电台页没出来', 10000);
}

/** 全屏播放页的状态：{ key: 页面文字, playing }。 */
export const sheetState = (page) => page.evaluate(() => {
  const s = document.querySelector('#sp-mobile-sheet');
  if (!s) return null;
  // 用歌名 + 歌手认歌：整页文字里有后到的歌词 / 详情，同一首歌前后会不一样
  const h2 = s.querySelector('h2');
  const key = h2 ? `${h2.textContent.trim()}|${h2.nextElementSibling?.textContent.trim() || ''}` : s.innerText.replace(/\d+:\d+/g, '').replace(/\s+/g, ' ').trim();
  return { key, playing: !!s.querySelector('.sp-play-fab-xl')?.innerHTML.includes('M5.7 3') };
});
