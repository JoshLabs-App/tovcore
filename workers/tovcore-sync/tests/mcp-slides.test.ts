import assert from 'node:assert/strict';
import test from 'node:test';
import { __resetMcpCacheForTests, handleMcp } from '../src/mcp.ts';
import {
  __resetSlideTablesForTests,
  createWorshipSlides,
  handleSlidesRoute,
  lyricStanzas,
  normalizeDeckSlides,
  seedPptBody,
  splitCredits,
  staticLyricsShard,
} from '../src/mcp-slides.ts';
import { buildPptx, crc32, fitPptText } from '../src/pptx.ts';
import { SLIDE_EFFECTS, SLIDE_THEMES, canonicalThemeId, effectIdByNo, effectNo, nextSongTheme, pickSongTheme, resolveThemeArg } from '../src/slide-themes.ts';
import { extractZanmeiMp3, parseGroupSource, parseYouTubeId, resolveGroupSource } from '../src/group-sources.ts';
import { GOLDEN_VERSES, homeReminders, parsePrePages } from '../src/pre-pages.ts';
import type { D1DatabaseLike, R2BucketLike, SyncEnv } from '../src/types.ts';


test('fitPptText: 短句大字、长句先标点断行再缩字不撑爆', () => {
  const short = fitPptText(['我要歌唱你的慈爱', '直到永远'], 54);
  assert.equal(short.sizePt, 54);
  assert.equal(short.lines.length, 2);
  // 真实长经文（罗马书 8:28 全句）与超长歌词行
  const verse = fitPptText(['我们晓得万事都互相效力，叫爱神的人得益处，就是按他旨意被召的人。'], 54);
  assert.ok(verse.lines.length >= 2, '长经文应先断行: ' + verse.lines.join('/'));
  assert.ok(verse.sizePt >= 36, '断行后字号不应缩太小: ' + verse.sizePt);
  const long = fitPptText(Array(4).fill('主啊我赞美你因你的慈爱永远长存你的信实直到万代永不改变'), 48);
  for (const l of long.lines) assert.ok(l.length * long.sizePt <= 920, '每行不超盒宽');
  assert.ok(long.lines.length * long.sizePt * 1.3 <= 470, '总高不超盒高');
  assert.ok(long.sizePt >= 24, '字号有下限');
});

// ── 分屏 / 种子 ──
test('lyricStanzas: 一段一屏、超 6 行平均切、段名不上屏', () => {
  const body = [
    '主歌 1',
    '第一行\n第二行',
    '',
    '副歌',
    '副歌一行\n副歌二行',
    '',
    Array.from({ length: 7 }, (_, i) => `长段第${i + 1}行`).join('\n'),
  ].join('\n');
  const st = lyricStanzas(body);
  assert.equal(st.length, 4); // 主歌 + 副歌 + 长段切 4+3
  assert.deepEqual(st[0].lines, ['第一行', '第二行']);
  assert.equal(st[0].chorus, false);
  assert.equal(st[1].chorus, true);
  assert.equal(st[2].lines.length, 4);
  assert.equal(st[3].lines.length, 3);
  assert.ok(st.every((s) => !s.lines.some((l) => l === '主歌 1' || l === '副歌')));
});

test('seedPptBody: 没段名时重复段标副歌，演唱顺序展开', () => {
  const lyrics = ['词曲：某人', '', '主歌内容一\n主歌内容二', '', '副歌内容一\n副歌内容二', '', '副歌内容一\n副歌内容二'].join('\n');
  const seeded = seedPptBody(lyrics, 'zh-Hans');
  const st = lyricStanzas(seeded);
  // 署名段 + 主歌 + 副歌 x2（重复展开）
  assert.equal(st.length, 4);
  assert.equal(st[2].chorus, true);
  assert.equal(st[3].chorus, true);
  assert.deepEqual(st[3].lines, ['副歌内容一', '副歌内容二']);
});

// ── PPTX ──
function unzipStore(bytes: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 30 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const crc = view.getUint32(at + 14, true);
    const size = view.getUint32(at + 18, true);
    const nameLen = view.getUint16(at + 26, true);
    const extraLen = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(bytes.slice(at + 30, at + 30 + nameLen));
    const data = bytes.slice(at + 30 + nameLen + extraLen, at + 30 + nameLen + extraLen + size);
    assert.equal(crc32(data), crc, `CRC mismatch: ${name}`);
    out.set(name, data);
    at += 30 + nameLen + extraLen + size;
  }
  return out;
}

test('buildPptx: zip 结构完整、slide XML 含歌词且转义', () => {
  const bytes = buildPptx(
    [
      { kind: 'title', title: '主日敬拜', subtitle: '罗马书 8:28' },
      { kind: 'title', title: '全能的主', subtitle: '赞美之泉', footer: '词曲：某人 · 版权属某出版社所有' },
      { kind: 'lyrics', lines: ['全能的主 <我敬拜你> & 赞美', '第二行'], chorus: true },
    ],
    { deckTitle: '测试' },
  );
  assert.equal(bytes[0], 0x50); // PK
  const files = unzipStore(bytes);
  for (const name of [
    '[Content_Types].xml',
    '_rels/.rels',
    'ppt/presentation.xml',
    'ppt/slideMasters/slideMaster1.xml',
    'ppt/slideLayouts/slideLayout1.xml',
    'ppt/theme/theme1.xml',
    'ppt/slides/slide1.xml',
    'ppt/slides/slide3.xml',
  ]) {
    assert.ok(files.has(name), `missing ${name}`);
  }
  const slide2 = new TextDecoder().decode(files.get('ppt/slides/slide2.xml'));
  assert.ok(slide2.includes('词曲：某人'));
  assert.ok(slide2.includes('sz="1100"')); // 署名 11pt 小字
  const slide3 = new TextDecoder().decode(files.get('ppt/slides/slide3.xml'));
  assert.ok(slide3.includes('全能的主 &lt;我敬拜你&gt; &amp; 赞美'));
  assert.ok(slide3.includes('gradFill')); // 同主题渐变背景
  assert.ok(slide3.includes('04081F')); // 星尘深空底色（默认效果）
  assert.ok(slide3.includes('Fx-stardust-')); // 星尘静态形状（深蓝紫大色场+斜光带）
  const pres = new TextDecoder().decode(files.get('ppt/presentation.xml'));
  assert.ok(pres.includes('cx="12192000"')); // 16:9
});

test('署名/版权不占一页：抽成小字 footer，旧 deck 读取归一化', () => {
  const { stanzas, credits } = splitCredits(
    lyricStanzas('词：甲\n曲：乙\n译：丙\n\n歌词一行\n歌词二行\n\nPublic Domain\n中文译词版权属某出版社所有，获准使用'),
  );
  assert.equal(stanzas.length, 1);
  assert.deepEqual(stanzas[0].lines, ['歌词一行', '歌词二行']);
  assert.equal(credits.length, 5);
  // 旧 deck（署名整屏）归一化后少 2 屏，署名并入歌名屏 footer
  const old = normalizeDeckSlides([
    { kind: 'title', title: '成为我异象', songId: '33302' },
    { kind: 'lyrics', lines: ['词：Eleanor H. Hull', '曲：Irish Melody', '译：何统雄'], songId: '33302' },
    { kind: 'lyrics', lines: ['求我心中王，成为我异象'], songId: '33302' },
    { kind: 'lyrics', lines: ['Public Domain', '中文译词版权属宣道出版社所有，获准使用'], songId: '33302' },
  ]);
  assert.equal(old.length, 2);
  assert.match(old[0].footer || '', /词：Eleanor H\. Hull/);
  assert.match(old[0].footer || '', /宣道出版社/);
  assert.deepEqual(old[1].lines, ['求我心中王，成为我异象']);
});

test('效果库：参数兼容、auto 按速度/情绪选、投屏页大动态无重 blur', async () => {
  assert.equal(resolveThemeArg(undefined), 'auto');
  assert.equal(resolveThemeArg('dark'), 'pure-black'); // 旧调用兼容
  assert.equal(resolveThemeArg('light'), 'light');
  assert.equal(resolveThemeArg('暖金晨光'), 'beams'); // 旧五主题映射到效果库
  assert.equal(pickSongTheme({ tempo: 'fast' }), 'neon'); // 快歌 Fast 大动态
  assert.equal(pickSongTheme({ tempo: 'slow' }), 'stardust'); // 慢歌 Slow
  assert.equal(pickSongTheme({ themes: ['十字架'] }), 'embers');
  assert.equal(pickSongTheme({ themes: ['平安'] }), 'water');
  const { env } = makeEnv();
  const res = await createWorshipSlides(env, { title: '敬拜', songIds: ['t01'], theme: 'ink-green' }, null, anon);
  const sc = res.structuredContent as Record<string, any>;
  assert.equal(sc.theme, 'water'); // 指定旧 ink-green 映射水波荡漾
  assert.equal(sc.songs[0].theme, 'water');
  const page = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${sc.deckId}`), env, `/${sc.deckId}`);
  const html = await page.text();
  assert.ok(html.includes('id="bg"')); // canvas 动态背景
  assert.ok(html.includes('prefers-reduced-motion'));
  assert.ok(html.includes('transition:opacity .4s')); // 翻页淡入淡出
  assert.ok(!html.includes('backdrop-filter')); // 无重 blur
  assert.ok(html.includes('function drawBeams')); // 光束扫射大动态
  assert.ok(html.includes('boostTarget')); // 歌名屏更活泼
  assert.ok(html.includes('mix+.0055')); // 换歌主题约 3 秒渐变，风格变化可感
  assert.ok(html.includes('"particles":150')); // 星尘深空粒子
  assert.ok(html.includes('水波荡漾'));
  const pptx = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${sc.deckId}.pptx`), env, `/${sc.deckId}.pptx`);
  const files = unzipStore(new Uint8Array(await pptx.arrayBuffer()));
  const slide2 = new TextDecoder().decode(files.get('ppt/slides/slide2.xml'));
  assert.ok(slide2.includes('02140F')); // 水波荡漾底色进 PPTX
  assert.ok(slide2.includes('gradFill'));
});

test('auto 相邻歌曲必换效果+颜色：同情绪轮换、指定效果不轮换、旧 deck 归一化', async () => {
  // 轮换规则：首选撞上一首换次选，三首三色
  assert.equal(nextSongTheme('stardust', undefined), 'stardust');
  assert.equal(nextSongTheme('stardust', ['stardust']), 'aurora-emerald'); // 极光家族进慢档轮换
  assert.equal(nextSongTheme('stardust', ['stardust', 'aurora-emerald']), 'aurora');
  assert.equal(nextSongTheme('beams', ['beams']), 'geometric');
  assert.equal(nextSongTheme('neon', ['neon', 'geometric']), 'prism'); // E15 隧道太晃已撤，快歌轮换不再出现 tunnel
  const songSlides = (id: string, theme?: string) => [
    { kind: 'title' as const, title: id, songId: id, theme },
    { kind: 'lyrics' as const, lines: ['歌词'], songId: id, theme },
  ];
  // auto deck 三首同情绪（全深蓝）→ 相邻不同、三色
  const auto = normalizeDeckSlides(
    [...songSlides('a', 'deep-blue'), ...songSlides('b', 'deep-blue'), ...songSlides('c', 'deep-blue')],
    'auto',
  );
  assert.deepEqual(auto.filter((x) => x.kind === 'title').map((x) => x.theme), ['stardust', 'aurora-emerald', 'aurora']); // 旧 deep-blue 映射+轮换三形态
  // 旧 deck 无 theme（主题系统上线前，deck theme=dark）→ 同样轮换
  const legacy = normalizeDeckSlides([...songSlides('a'), ...songSlides('b'), ...songSlides('c')], 'dark');
  assert.deepEqual(legacy.filter((x) => x.kind === 'title').map((x) => x.theme), ['stardust', 'aurora-emerald', 'aurora']);
  // 指定 theme 尊重指定：整套同主题不轮换
  const fixed = normalizeDeckSlides(
    [...songSlides('a', 'ink-green'), ...songSlides('b', 'ink-green')],
    'ink-green',
  );
  assert.ok(fixed.every((x) => x.theme === 'water')); // 指定旧主题映射后整套同效果
  // 创建路径：auto 两首相邻不同；指定 theme 两首同色
  const { env } = makeEnv();
  const resAuto = await createWorshipSlides(env, { title: '敬拜', songIds: ['t01', 't03'] }, null, anon);
  const scAuto = resAuto.structuredContent as Record<string, any>;
  assert.notEqual(scAuto.songs[0].theme, scAuto.songs[1].theme);
  const resFixed = await createWorshipSlides(env, { title: '敬拜', songIds: ['t01', 't03'], theme: 'dark-red' }, null, anon);
  const scFixed = resFixed.structuredContent as Record<string, any>;
  assert.deepEqual(scFixed.songs.map((x: any) => x.theme), ['embers', 'embers']); // 指定 dark-red→余烬上升不轮换
  // preview JSON songs[].theme 反映实际分配
  const preview = await handleSlidesRoute(
    new Request(`https://tovcore.com/api/mcp/slides/${scAuto.deckId}.json`),
    env,
    `/${scAuto.deckId}.json`,
  );
  const pj = (await preview.json()) as Record<string, any>;
  assert.deepEqual(pj.songs.map((x: any) => x.theme), scAuto.songs.map((x: any) => x.theme));
});


test('效果库清单：27 种+纯黑（E15 已撤）形态互不相同、中文名/effect 参数、投屏含各效果、PPTX 静态代表画面', async () => {
  assert.equal(SLIDE_EFFECTS.length, 29); // 编号 E01–E29（含已撤 E15）
  // 编号 E01–E19（D-543 追加九「全部效果做编号」）：唯一、顺序固定、编号↔id 一一对应
  assert.deepEqual(SLIDE_EFFECTS.map((x) => x.no), Array.from({ length: 29 }, (_, i) => `E${String(i + 1).padStart(2, '0')}`));
  assert.equal(new Set(SLIDE_EFFECTS.map((x) => x.no)).size, 29);
  assert.equal(effectNo('stardust'), 'E01');
  assert.equal(effectNo('prism'), 'E16');
  assert.equal(effectNo('pure-black'), 'E19');
  assert.equal(effectIdByNo('E16'), 'prism');
  assert.equal(effectIdByNo('e16'), 'prism');
  assert.equal(effectIdByNo('16'), 'prism');
  assert.equal(effectIdByNo(16), 'prism');
  assert.equal(effectIdByNo('E20'), 'aurora-emerald');
  assert.equal(effectIdByNo('E29'), 'ocean-painted');
  assert.equal(effectIdByNo('E30'), null);
  // E15 已撤：编号保留，指定映射 E07，清单标 retired
  assert.equal(resolveThemeArg('E15'), 'geometric');
  assert.equal(resolveThemeArg('tunnel'), 'geometric');
  assert.equal(canonicalThemeId('tunnel'), 'geometric');
  assert.equal(SLIDE_EFFECTS[14].retired, true);
  assert.equal(resolveThemeArg('E07'), 'geometric');
  assert.equal(resolveThemeArg('e7'), 'geometric');
  assert.equal(resolveThemeArg('7'), 'geometric');
  assert.equal(resolveThemeArg(7), 'geometric');
  assert.equal(canonicalThemeId('E19'), 'pure-black');
  const ids = SLIDE_EFFECTS.map((x) => x.id);
  for (const id of ['stardust', 'beams', 'water', 'embers', 'aurora', 'neon', 'geometric', 'stained-glass', 'bokeh', 'ink-flow', 'waterfall', 'cross-light', 'candle', 'dawn-clouds', 'tunnel', 'prism', 'golden-wave', 'painted', 'pure-black', 'aurora-emerald', 'aurora-violet', 'aurora-dawn', 'aurora-deepsea', 'aurora-falls', 'watercolor', 'impasto', 'ink-wash', 'sunset-painted', 'ocean-painted'])
    assert.ok(ids.includes(id as never), id);
  // 颜色互不相同（相邻换效果必换色）
  const bases = SLIDE_EFFECTS.map((x) => SLIDE_THEMES[x.id].base);
  assert.equal(new Set(bases).size, bases.length);
  // 中文名与旧名都认
  for (const [arg, id] of [['星尘深空', 'stardust'], ['光束扫射', 'beams'], ['水波荡漾', 'water'], ['余烬上升', 'embers'],
    ['极光光带', 'aurora'], ['霓虹抽象', 'neon'], ['几何多边形', 'geometric'], ['彩绘玻璃光', 'stained-glass'],
    ['大光斑', 'bokeh'], ['墨流', 'ink-flow'], ['瀑布光', 'waterfall'], ['十字光', 'cross-light'], ['烛光', 'candle'],
    ['云海晨光', 'dawn-clouds'], ['几何隧道', 'geometric'], ['棱镜光', 'prism'], ['金波', 'golden-wave'], ['彩绘笔触', 'painted'], ['翠绿极光', 'aurora-emerald'], ['紫罗兰极光', 'aurora-violet'], ['晨曦极光', 'aurora-dawn'], ['深海极光', 'aurora-deepsea'], ['极光瀑布', 'aurora-falls'], ['水彩晕染', 'watercolor'], ['油画厚涂', 'impasto'], ['泼墨山水', 'ink-wash'], ['晚霞笔触', 'sunset-painted'], ['海洋笔触', 'ocean-painted'],
    ['纯黑极简', 'pure-black'], ['deep-blue', 'stardust'], ['warm-gold', 'beams'], ['ink-green', 'water'],
    ['dark-red', 'embers'], ['dark', 'pure-black'], ['light', 'light']] as const)
    assert.equal(resolveThemeArg(arg), id, arg);
  assert.equal(canonicalThemeId('不存在的效果'), 'stardust');
  // 小点规则：只有星尘（专门效果）+ 余烬少量大火星有粒子，其余一律无小点
  for (const fx of SLIDE_EFFECTS)
    if (fx.id !== 'stardust' && fx.id !== 'embers')
      assert.equal(SLIDE_THEMES[fx.id].particles, 0, `${fx.id} 不应有小点`);
  assert.ok(SLIDE_THEMES['stardust'].particles > 0);
  assert.ok(SLIDE_THEMES['embers'].particles <= 40);
  // 速度规则（D-543 追加八「太快太闪的要放慢」）：全库 speed ≤1，快档不再飙速
  for (const fx of SLIDE_EFFECTS)
    assert.ok(SLIDE_THEMES[fx.id].speed <= 1, `${fx.id} speed 应 ≤1，实际 ${SLIDE_THEMES[fx.id].speed}`);
  assert.equal(pickSongTheme({ tempo: 'medium' }), 'geometric');
  assert.equal(pickSongTheme({ themes: ['圣餐'] }), 'cross-light'); // 圣餐→十字光
  assert.equal(pickSongTheme({ themes: ['祷告'] }), 'candle'); // 祷告→烛光
  assert.equal(pickSongTheme({ themes: ['晨祷'] }), 'dawn-clouds');
  assert.equal(pickSongTheme({ themes: ['圣灵浇灌'] }), 'waterfall');
  assert.equal(pickSongTheme({ themes: ['荣耀'] }), 'beams');
  // auto 八首同首选：相邻效果+底色必不同
  const many = normalizeDeckSlides(
    Array.from({ length: 8 }, (_, k) => [
      { kind: 'title' as const, title: `s${k}`, songId: `s${k}`, theme: 'neon' },
      { kind: 'lyrics' as const, lines: ['歌词'], songId: `s${k}`, theme: 'neon' },
    ]).flat(),
    'auto',
  );
  const assigned = many.filter((x) => x.kind === 'title').map((x) => x.theme!);
  for (let k = 1; k < assigned.length; k++) {
    assert.notEqual(assigned[k], assigned[k - 1]);
    assert.notEqual(SLIDE_THEMES[assigned[k] as keyof typeof SLIDE_THEMES].base, SLIDE_THEMES[assigned[k - 1] as keyof typeof SLIDE_THEMES].base);
  }
  // effect 参数（中文）优先于 theme；投屏含全部效果绘制代码、无重 blur、DPR 上限
  const { env } = makeEnv();
  const res = await createWorshipSlides(env, { title: '敬拜', songIds: ['t01'], theme: 'stardust', effect: '霓虹抽象' }, null, anon);
  const sc = res.structuredContent as Record<string, any>;
  assert.equal(sc.theme, 'neon');
  assert.equal(sc.songs[0].effect, 'neon');
  assert.equal(sc.songs[0].effectZh, '霓虹抽象');
  assert.equal(sc.effectLibrary.length, 29);
  assert.equal(sc.songs[0].effectNo, 'E06'); // preview/清单带编号（霓虹=E06）
  assert.equal(sc.effectLibrary[15].no, 'E16');
  const page = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${sc.deckId}`), env, `/${sc.deckId}`);
  const html = await page.text();
  for (const fn of ['drawStardust', 'drawBeams', 'drawWater', 'drawEmbers', 'drawAurora', 'drawNeon', 'drawGeometric', 'drawStainedGlass', 'drawBokeh', 'drawInkFlow', 'drawWaterfall', 'drawCrossLight', 'drawCandle', 'drawDawnClouds', 'drawPrism', 'drawGoldenWave', 'drawPainted', 'drawQuiet'])
    assert.ok(html.includes(`function ${fn}`), fn);
  assert.ok(!html.includes('backdrop-filter'));
  assert.ok(html.includes('Math.min(window.devicePixelRatio||1,1.5)')); // DPR 上限 1.5
  assert.ok(html.includes('prefers-reduced-motion'));
  assert.ok(html.includes('lowPower')); // 低性能降级
  // 全库放慢去闪：按档缩放绘制时间 + 烛光闪烁压低（追加八）
  assert.ok(html.includes('paceFactor'), '投屏应含 paceFactor 速度缩放');
  // 投影字号（2026-12-27 JOSHUA「中间的文字是投影的，太小了」）：按行数自适应放大
  assert.ok(html.includes('fitMain'), '投屏应含 fitMain 自适应字号');
  assert.ok(html.includes('11.5*vmin') && html.includes('10.2*vmin') && html.includes('8.5*vmin'), '投屏字号档位 ≤2行11.5/3-4行10.2/5-6行8.5 vmin（追加十四略收）');
  assert.ok(html.includes('padding:11vh 12.5vw') && html.includes('maxW=window.innerWidth*.75') && html.includes('window.innerHeight*.78'), '歌词文字区中间75%宽×约78%高');
  assert.ok(html.includes("wrapped.join('\\n')"), '模板转义：join 换行不得被吃掉');
  assert.ok(html.includes('measureText') && html.includes('wrapLine') && html.includes('breakAt'), '长句先标点断行（实测宽度）再缩字');
  assert.ok(!html.includes('6.2vmin'), '投屏不得退回 6.2vmin 小字');
  assert.ok(!html.includes('drawTunnel'), 'E15 隧道已撤，投屏不应含隧道绘制');
  assert.ok(html.includes("'aurora-emerald':drawAurora"), '极光家族进投屏');
  assert.ok(html.includes("'ocean-painted':drawPainted"), '笔触家族进投屏');
  assert.ok(html.includes("th.pace==='fast'?.45"), '快档约一半速度');
  assert.ok(!html.includes('Math.sin(t*.013)'), '烛光高频闪烁应已去除');
  // 棱镜细节（追加八）：七色齐全、入射→内部→出射光路相接
  assert.ok(html.includes('var hues=[0,30,55,125,190,240,275]'), '棱镜应为七色红橙黄绿青蓝紫');
  assert.ok(html.includes('ctx.moveTo(ex,ey);ctx.lineTo(ox,oy)'), '棱镜内部光路应接上入射与出射点');
  // PPTX 每种效果大气大范围静态画面（D-543 追加五：不碎不小），文件不膨胀
  for (const fx of ids) {
    const bytes = buildPptx([{ kind: 'lyrics', lines: ['歌词一行'], theme: fx }], { deckTitle: 't' });
    const files = unzipStore(bytes);
    const xml = new TextDecoder().decode(files.get('ppt/slides/slide1.xml'));
    if (fx !== 'pure-black' && fx !== 'tunnel') assert.ok(xml.includes(`Fx-${fx}-`), fx); // E15 已撤映射几何
    assert.ok(bytes.length < 60000, `${fx} pptx ${bytes.length}`);
    // 大气断言：背景形状至多 4 个（2-3 超大色块/光带 + 中央暗带），无小星点/细碎拼贴，
    // 且每个背景形状都够大（宽或高至少占页面四成）
    const fxShapes = [...xml.matchAll(/name="Fx-[^"]*"[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"/g)];
    assert.ok(fxShapes.length <= 4, `${fx} 背景形状 ${fxShapes.length} 个，太碎`);
    assert.ok(!xml.includes('star4'), `${fx} 不应有小星点`);
    for (const m of fxShapes)
      assert.ok(Number(m[1]) >= 4876800 || Number(m[2]) >= 2743200, `${fx} 有小形状 ${m[1]}x${m[2]}`);
  }
});

// ── mock env ──
interface DeckRecord {
  deck_id: string;
  title: string;
  theme: string;
  deck_json: string;
  creator_key: string;
  user_id: string | null;
  idempotency_key: string | null;
  created_at: number;
  expires_at: number;
}

function makeEnv() {
  __resetMcpCacheForTests();
  __resetSlideTablesForTests();
  const decks: DeckRecord[] = [];
  const pptRevs = [
    {
      song_id: 't01',
      lang: 'zh-Hans',
      body: '主歌 1\n全能的主我敬拜你\n荣耀归于你\n\n副歌\n哈利路亚赞美主\n哈利路亚',
      author_name: '编辑甲',
      created_at: '2026-12-01T00:00:00Z',
    },
  ];
  const dbLyrics = [
    {
      song_id: 't03',
      lang: 'zh-Hans',
      body: '词曲：某人\n译：某人\n\n主恩典够用\n够我使用\n\n主恩典够用\n够我使用\n\nPublic Domain\n中文译词版权属某出版社所有，获准使用',
      author_name: '弟兄姊妹',
      created_at: '2026-11-01T00:00:00Z',
      net: 5,
    },
  ];
  const hotIndex = {
    dicts: {
      artists: ['赞美之泉', 'CityAlight'],
      artistsEn: ['Stream of Praise', 'CityAlight'],
      themes: [],
      books: [],
    },
    rows: [
      ['t01', '全能的主', 'Almighty God', 0, 92, 4, 'a1', 'yt1', -1, [], [], ''],
      ['t03', '主恩典够用', 'Grace Is Enough', 0, 88, 8, 'a3', 'yt3', -1, [], [], ''],
      ['t09', '没歌词的歌', 'No Lyrics', 1, 85, 0, '', '', -1, [], [], ''],
    ],
  };
  const hotBytes = new TextEncoder().encode(JSON.stringify(hotIndex));
  const staticShard = staticLyricsShard('t03');
  const MEDIA: R2BucketLike = {
    async get(key) {
      if (key === 'v2/corpus/hot-index.json') {
        return { body: null, async arrayBuffer() { return hotBytes.buffer.slice(0) as ArrayBuffer; } };
      }
      if (key === `lyrics/v1/s/${staticShard}.json`) {
        const payload = new TextEncoder().encode(
          JSON.stringify({ t03: { l: [{ id: 1, kind: 'original', lang: 'zh-Hans', body: '静态歌词不应优先\n因为支持数低', created_at: '2026-01-01T00:00:00Z' }] } }),
        );
        return { body: null, async arrayBuffer() { return payload.buffer.slice(0) as ArrayBuffer; } };
      }
      return null;
    },
    async put() { return {}; },
    async delete() { return {}; },
    async list() { return { objects: [], truncated: false }; },
  };
  const DB: D1DatabaseLike = {
    prepare(query) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) { bound = values; return stmt; },
        async first<T>() {
          if (query.includes('FROM tovcore_mcp_slide_decks') && query.includes('idempotency_key = ?')) {
            return (decks.find((d) => d.creator_key === bound[0] && d.idempotency_key === bound[1]) ?? null) as T;
          }
          if (query.includes('COUNT(*)') && query.includes('tovcore_mcp_slide_decks')) {
            const n = decks.filter((d) => d.creator_key === bound[0] && d.created_at > Number(bound[1])).length;
            return { n } as T;
          }
          if (query.includes('FROM tovcore_mcp_slide_decks WHERE deck_id')) {
            return (decks.find((d) => d.deck_id === bound[0]) ?? null) as T;
          }
          return null;
        },
        async all<T>() {
          if (query.includes('FROM tovcore_ppt_revs')) {
            return { results: pptRevs.filter((r) => bound.includes(r.song_id)) as T[] };
          }
          if (query.includes('FROM tovcore_lyrics')) {
            return { results: dbLyrics.filter((r) => bound.includes(r.song_id)) as T[] };
          }
          return { results: [] };
        },
        async run() {
          if (query.includes('INSERT INTO tovcore_mcp_slide_decks')) {
            const [deck_id, title, theme, deck_json, creator_key, user_id, idempotency_key, created_at, expires_at] = bound as [
              string, string, string, string, string, string | null, string | null, number, number,
            ];
            if (idempotency_key && decks.some((d) => d.creator_key === creator_key && d.idempotency_key === idempotency_key)) {
              throw new Error('UNIQUE constraint failed');
            }
            decks.push({ deck_id, title, theme, deck_json, creator_key, user_id, idempotency_key, created_at, expires_at });
          }
          if (query.includes('DELETE FROM tovcore_mcp_slide_decks')) {
            const i = decks.findIndex((d) => d.deck_id === bound[0]);
            if (i >= 0) decks.splice(i, 1);
          }
          return { success: true };
        },
      };
      return stmt;
    },
    async batch() { return []; },
  };
  return { env: { DB, MEDIA } as SyncEnv, decks };
}

const anon = { creatorKey: 'ip:testhash' };

test('create_worship_slides: PPT 版优先、种子兜底、缺歌词列出跳过', async () => {
  const { env } = makeEnv();
  const res = await createWorshipSlides(
    env,
    { title: '主日敬拜', songIds: ['t01', 't03', 't09', '不存在'], scripture: { reference: '罗马书 8:28' } },
    null,
    anon,
  );
  assert.equal(res.isError, false);
  const sc = res.structuredContent as Record<string, any>;
  assert.match(sc.deckId, /^d_[0-9a-f]{32}$/);
  assert.equal(sc.pptxUrl, `https://tovcore.com/api/mcp/slides/${sc.deckId}.pptx`);
  assert.equal(sc.projectorUrl, `https://tovcore.com/api/mcp/slides/${sc.deckId}`);
  assert.equal(sc.songs.length, 2);
  assert.equal(sc.songs[0].source, 'ppt');
  assert.equal(sc.songs[0].authorName, '编辑甲');
  assert.equal(sc.songs[1].source, 'seed-from-lyrics');
  assert.equal(sc.missing.length, 2);
  assert.equal(sc.missing[0].reason, 'no_lyrics');
  assert.equal(sc.missing[1].reason, 'not_found');
  // 首页不计屏：标题页 + t01(歌名+主歌+副歌) + t03(歌名+副歌展开x2) = 7；t03 署名/版权不占页
  assert.equal(sc.totalSlides, 7);
  assert.deepEqual([sc.prePages.verses, sc.prePages.quiet, sc.prePages.phone, sc.prePages.welcome], [true, true, true, false]);
  assert.equal(sc.songs[1].lyricSlides, 2);
  assert.match(sc.songs[1].credits, /词曲：某人/);
  assert.match(sc.songs[1].credits, /版权属某出版社/);
});

test('create_worship_slides: 拒绝 AI 传歌词、全缺歌词报错不建 deck', async () => {
  const { env, decks } = makeEnv();
  const bad = await createWorshipSlides(env, { songIds: ['t01'], lyrics: '我编的歌词' }, null, anon);
  assert.equal(bad.isError, true);
  assert.equal((bad.structuredContent as any).error.code, 'LYRICS_NOT_ACCEPTED');
  const none = await createWorshipSlides(env, { songIds: ['t09'] }, null, anon);
  assert.equal(none.isError, true);
  assert.equal((none.structuredContent as any).error.code, 'NO_SLIDE_CONTENT');
  assert.equal(decks.length, 0);
  const empty = await createWorshipSlides(env, {}, null, anon);
  assert.equal((empty.structuredContent as any).error.code, 'INVALID_ARGS');
});

test('create_worship_slides: 幂等键复用、匿名限流', async () => {
  const { env, decks } = makeEnv();
  const args = { title: '敬拜', songIds: ['t01'], idempotency_key: 'sunday-1' };
  const first = await createWorshipSlides(env, args, null, anon);
  const second = await createWorshipSlides(env, args, null, anon);
  assert.equal((first.structuredContent as any).deckId, (second.structuredContent as any).deckId);
  assert.equal((second.structuredContent as any).reused, true);
  assert.equal(decks.length, 1);
  for (let i = 0; i < 9; i++) {
    const r = await createWorshipSlides(env, { songIds: ['t01'] }, null, anon);
    assert.equal(r.isError, false);
  }
  const limited = await createWorshipSlides(env, { songIds: ['t01'] }, null, anon);
  assert.equal(limited.isError, true);
  assert.equal((limited.structuredContent as any).error.code, 'RATE_LIMITED');
});

test('slides 路由: 投屏页、PPTX 下载、JSON 预览、过期 410', async () => {
  const { env, decks } = makeEnv();
  const res = await createWorshipSlides(env, { title: '主日敬拜', songIds: ['t01'] }, null, anon);
  const deckId = (res.structuredContent as any).deckId as string;

  const page = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${deckId}`), env, `/${deckId}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('全能的主我敬拜你'));
  assert.ok(html.includes('ArrowRight'));
  assert.ok(html.includes('id="credit"')); // 署名底部小字位

  const pptx = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${deckId}.pptx`), env, `/${deckId}.pptx`);
  assert.equal(pptx.status, 200);
  assert.match(pptx.headers.get('content-type') || '', /presentationml/);
  assert.match(pptx.headers.get('content-disposition') || '', /attachment/);
  const bytes = new Uint8Array(await pptx.arrayBuffer());
  const files = unzipStore(bytes);
  assert.ok(new TextDecoder().decode(files.get('ppt/slides/slide3.xml')).includes('全能的主我敬拜你')); // PPTX 不含聚会前页

  const json = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${deckId}.json`), env, `/${deckId}.json`);
  assert.equal(((await json.json()) as any).totalSlides, 4); // 首页不计：标题+歌名+2歌词

  decks[0].expires_at = Date.now() - 1;
  const expired = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${deckId}`), env, `/${deckId}`);
  assert.equal(expired.status, 410);
  assert.equal(decks.length, 0); // 过期即删
});

test('投屏页内联脚本必须能解析（防模板转义把 \\n 写成真换行导致整页脚本失效）', async () => {
  const { env } = makeEnv();
  const res = await createWorshipSlides(env, { title: '主日敬拜', songIds: ['t01'] }, null, anon);
  const deckId = (res.structuredContent as any).deckId as string;
  const page = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${deckId}`), env, `/${deckId}`);
  const html = await page.text();
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m, '投屏页应有内联经典脚本');
  assert.doesNotThrow(() => new Function(m[1]), '内联脚本语法必须有效（2027-01-01 实测 PR #16 转义事故）');
});

test('MCP tools/call create_worship_slides 走完整 JSON-RPC', async () => {
  const { env } = makeEnv();
  const req = new Request('https://tovcore.com/api/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.9' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'create_worship_slides', arguments: { title: '主日敬拜', songs: [{ id: 't01' }, { id: 't03' }] } },
    }),
  });
  const res = await handleMcp(req, env);
  const body = (await res.json()) as Record<string, any>;
  assert.equal(body.result.isError, false);
  assert.ok(body.result.structuredContent.pptxUrl.endsWith('.pptx'));
  assert.equal(body.result.structuredContent.songs.length, 2);
});

// ── 小组诗歌模式（D-544）──

test('小组诗歌源解析: YouTube 各种链接 / 爱赞美直链 / 页面链接 / 无法识别明说', () => {
  assert.equal(parseYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(parseYouTubeId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  const both = parseGroupSource({
    youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ',
    audioUrl: 'https://play.izanm.org/song/p/12345.mp3',
  });
  assert.equal(both.kind, 'both');
  assert.equal(both.audioUrl, 'https://play.izanm.org/song/p/12345.mp3');
  const page = parseGroupSource({ audioUrl: 'https://www.izanm.org/song/12345' });
  assert.equal(page.kind, 'audio');
  assert.equal(page.pageUrl, 'https://www.izanm.org/song/12345');
  assert.equal(page.audioUrl, undefined);
  const bad = parseGroupSource({ audioUrl: 'https://example.com/page' });
  assert.equal(bad.kind, 'none');
  assert.match(bad.warning || '', /无法识别/);
  assert.equal(extractZanmeiMp3('<a href="https://play.j53.net/song/p/777.mp3">x</a>'), 'https://play.j53.net/song/p/777.mp3');
});

test('小组诗歌源解析: 爱赞美页面解析出直链，解析不到明说手填', async () => {
  const okFetch = async () => new Response('<audio src="https://play.izanm.org/song/p/999.mp3">', { status: 200 });
  const ok = await resolveGroupSource(parseGroupSource({ audioUrl: 'https://www.izanm.org/song/999' }), okFetch as typeof fetch);
  assert.equal(ok.audioUrl, 'https://play.izanm.org/song/p/999.mp3');
  const byId = await resolveGroupSource(parseGroupSource({ audioUrl: 'https://www.zanmei.ai/song/902.html' }), (async () => { throw new Error('不应抓页面'); }) as typeof fetch);
  assert.equal(byId.audioUrl, 'https://play.izanm.org/song/p/902.mp3');
  const failFetch = async () => new Response('<html>no audio</html>', { status: 200 });
  const fail = await resolveGroupSource(parseGroupSource({ audioUrl: 'https://www.zanmei.ai/album/precious-cross/detail.html' }), failFetch as typeof fetch);
  assert.equal(fail.audioUrl, undefined);
  assert.match(fail.warning || '', /手填/);
});

test('create_worship_slides 小组模式: YouTube+爱赞美源、投屏页带播放控制、link-only 无歌词', async () => {
  const { env } = makeEnv();
  const res = await createWorshipSlides(
    env,
    {
      title: '小组诗歌',
      songs: [
        { id: 't01', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        { id: 't03', audioUrl: 'https://play.izanm.org/song/p/12345.mp3' },
        { title: '只贴链接的歌', youtubeUrl: 'https://youtu.be/abcdefghijk' },
      ],
    },
    null,
    anon,
  );
  assert.equal(res.isError, false);
  const sc = res.structuredContent as Record<string, any>;
  assert.equal(sc.groupMode, true);
  assert.equal(sc.groupSongs.length, 3);
  assert.equal(sc.groupSongs[0].source.youtubeId, 'dQw4w9WgXcQ');
  assert.equal(sc.groupSongs[1].source.audioUrl, 'https://play.izanm.org/song/p/12345.mp3');
  assert.equal(sc.songs[2].noLyrics, true);
  assert.ok(sc.groupSongs[1].firstSlide > sc.groupSongs[0].firstSlide);
  const page = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${sc.deckId}`), env, `/${sc.deckId}`);
  const html = await page.text();
  assert.ok(html.includes('id="gbar"'), '投屏页应有播放控制条');
  assert.ok(html.includes('上一首') && html.includes('下一首') && html.includes('id="gprog"'));
  assert.ok(html.includes('youtube.com/iframe_api'), 'YouTube 官方嵌入');
  assert.ok(html.includes('自动翻页（按进度粗对齐，非逐句同步）'));
  assert.ok(html.includes('play.izanm.org/song/p/12345.mp3'));
  assert.ok(html.includes('tovcore.com/api/audio/'), '爱赞美直链 octet-stream 被 ORB 拦，播放走 D-542 代理');
  assert.ok(html.includes(String.raw`\/song\/p\/(\d+)\.mp3`), '模板转义：代理改写正则不得被吃掉');
  // sources 写法（songIds + sources）与拒绝歌词
  const res2 = await createWorshipSlides(
    env,
    { songIds: ['t01'], sources: [{ songId: 't01', audioUrl: 'https://play.j53.net/song/p/42.mp3' }] },
    null,
    { creatorKey: 'ip:test2' },
  );
  assert.equal((res2.structuredContent as any).groupSongs[0].source.audioUrl, 'https://play.j53.net/song/p/42.mp3');
  const bad = await createWorshipSlides(env, { songs: [{ id: 't01', lyrics: '我编的' }] }, null, anon);
  assert.equal((bad.structuredContent as any).error.code, 'LYRICS_NOT_ACCEPTED');
});

test('看视频模式: mode/repeat/shuffle + 每首 repeat 进 deck 与投屏页', async () => {
  const { env } = makeEnv();
  const res = await createWorshipSlides(env, {
    title: '小组看视频', mode: 'video', repeat: 'all', shuffle: true,
    songs: [
      { title: '甲', youtubeUrl: 'https://youtu.be/abcdefghijk', repeat: 2 },
      { title: '乙', youtubeUrl: 'https://youtu.be/12345678901', repeat: 'loop' },
    ],
  }, null, { creatorKey: 'ip:video1' });
  assert.equal(res.isError, false);
  const sc = res.structuredContent as Record<string, any>;
  assert.deepEqual(sc.playback, { mode: 'video', repeat: 'all', shuffle: true });
  assert.equal(sc.groupSongs[0].repeat, 2);
  assert.equal(sc.groupSongs[1].repeat, 'loop');
  const page = await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${sc.deckId}`), env, `/${sc.deckId}`);
  const html = await page.text();
  assert.ok(html.includes('class="video-mode"'), '视频主画面');
  assert.ok(html.includes('id="grepeat"') && html.includes('id="gshuffle"') && html.includes('id="glyric"'));
  assert.ok(html.includes('gOnEnded'), '重复/随机切歌逻辑');
});

test('聚会前首页 D-545 追加三: 独立首页与诗歌分离、默认开可关、回首页', async () => {
  assert.deepEqual(parsePrePages({}), { verses: true, quiet: true, phone: true, welcome: false, order: ['verses', 'quiet', 'phone', 'welcome'] });
  assert.equal(parsePrePages({ prePages: false }).verses, false);
  assert.deepEqual(parsePrePages({ prePages: ['welcome', 'verses'] }).order, ['welcome', 'verses']);
  assert.equal(parsePrePages({ prePages: { phone: false } }).phone, false);
  assert.ok(GOLDEN_VERSES.length >= 24 && GOLDEN_VERSES.every((v) => v.text && v.ref));
  assert.deepEqual(homeReminders(parsePrePages({}), '主日敬拜').map((x) => x.id), ['quiet', 'phone']);
  const { env, decks } = makeEnv();
  const res = await createWorshipSlides(env, { title: '主日敬拜', songIds: ['t01'] }, null, anon);
  assert.equal((res.structuredContent as any).totalSlides, 4, '首页不混入诗歌屏序计数');
  const deckId = (res.structuredContent as any).deckId as string;
  const stored = JSON.parse(decks[0].deck_json);
  assert.ok(stored.slides.every((x: any) => !x.prePage), '新 deck slides 无聚会前页');
  const html = await (await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${deckId}`), env, `/${deckId}`)).text();
  assert.ok(html.includes('id="home"') && !html.includes('开始敬拜') && html.includes('回首页'), '独立首页无按钮，隐藏控制条回首页');
  assert.ok(html.includes('home-mode') && html.includes('startWorship') && html.includes('goHome'));
  assert.ok(!html.includes('跳过聚会前页') && !html.includes('"prePage"'), '诗歌页不再混聚会前页');
  assert.ok(!html.includes("split('\n')"), 'split 换行转义不能被模板吃掉');
  assert.ok(html.includes('advanceHome') && html.includes('25000') && html.includes('8000') && html.includes("homePhase='remind'"), '经文与提醒分开整屏轮换');
  assert.ok(html.includes('https://askbible.me/api/verse-stream'), '金句走 AskBible 软件首页金句流接口，本地池只回退');
  assert.ok(html.includes('请将手机静音') && html.includes('安静预备'), '提醒含安静/关手机');
  // 金句不占满屏且无框无备注（定版）：文字区 62vw/55% 宽，无卡片底色边框、无标题备注
  assert.ok(html.includes('#home-card') && html.includes('width:62vw') && html.includes('max-height:52vh'));
  assert.ok(!html.includes('id="home-title"') && !html.includes('border-radius:28px'));
  assert.ok(html.includes('maxW=window.innerWidth*.55'));
  // 旧 deck（聚会前混在屏序）读取剥离成首页
  const legacy = JSON.parse(decks[0].deck_json);
  legacy.slides = [
    { kind: 'pre-verses', lines: ['旧金句'], subtitle: '— 诗篇 23:1', theme: 'aurora', prePage: 'verses' },
    { kind: 'pre', title: '请将手机静音', lines: ['敬拜期间'], theme: 'pure-black', prePage: 'phone' },
    ...legacy.slides,
  ];
  decks[0].deck_json = JSON.stringify(legacy);
  const legacyHtml = await (await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${deckId}`), env, `/${deckId}`)).text();
  assert.ok(legacyHtml.includes('id="home"') && !legacyHtml.includes('"prePage"'), '旧 deck 同样分离');
  const legacyJson = await (await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${deckId}.json`), env, `/${deckId}.json`)).json() as any;
  assert.equal(legacyJson.totalSlides, 4);
  assert.ok(legacyJson.slides.every((x: any) => !x.prePage));
  const off = await createWorshipSlides(env, { title: '无首页', songIds: ['t01'], prePages: false }, null, anon);
  assert.equal((off.structuredContent as any).totalSlides, 4);
  const offId = (off.structuredContent as any).deckId as string;
  const offHtml = await (await handleSlidesRoute(new Request(`https://tovcore.com/api/mcp/slides/${offId}`), env, `/${offId}`)).text();
  assert.ok(offHtml.includes('"enabled":false'), '关首页直达诗歌');
});
