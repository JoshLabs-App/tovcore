// 电视上的歌词（D-430，同安卓 TimedLyrics.kt 的 TvLyrics）：像字幕一样放在画面下方，不是 YouTube 自带字幕。来源按顺序：
// 放 YouTube 且有按这个视频做的时间轴（D-421）→ 英文一行 + 中文翻译一行，逐句；放爱赞美 mp3 且 LRC 编号对得上（D-414）→ 当前一句 + 下一句（淡）；
// 都没有但有纯歌词（含外部曲目自备歌词 cur.lyr / 原创诗歌歌词）→ 整首两行一组按歌长平均换（不假装逐句同步）；什么都没有就不显示。间奏 4 秒后淡出。
// 开关默认开，记在这台电视的 localStorage；tv.ts 管开关键和手机指令（cmd lyrics / state lyr）。
import * as P from './player';
import { lyricsHidden } from './lyric-visibility';
import { displayLyrics, bilingualChunks } from './bilingual-lyrics';
import { lang } from './i18n';
import { songLyrics, timedRows as staticTimed } from './staticlyrics';
import { stanzas } from './lyrics';
import { lrcLines, lrcIndexAt, pickLrc, lrcForVideo, chunkAt, type LrcLine, type LrcRow } from '../lib/lrc';
import { isCustomTrackId, isOriginalId, originalCode } from '../lib/ext-tracks';
import { getOriginal } from './originals';

const KEY = 'tovcore:tv-lyrics2';   // 换个键：之前在电视上关过的也重新默认打开（JOSHUA 2026-10-28「打开我们的字幕」）
let on = true;
try { on = localStorage.getItem(KEY) !== '0'; } catch {}
export const tvLyricsOn = () => on;
export function setTvLyrics(v: boolean) {
  on = v;
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch {}
  sync(); tick();
}

const base = (l: string) => l.split('-')[0];
const timed = new Map<string, LrcRow[]>(), plain = new Map<string, string>();
async function timedRows(id: string): Promise<LrcRow[]> {
  const have = timed.get(id);
  if (have) return have;
  const { data, error } = await staticTimed(id);
  if (error) return [];
  const rows: LrcRow[] = (data ?? []).map((r: { lang: string; lrc: string; zanmei_id: unknown; youtube: string | null; trans: string | null }) =>
    ({ lang: r.lang, lrc: r.lrc, zanmei_id: String(r.zanmei_id ?? ''), youtube: r.youtube ?? '', trans: r.trans ?? '' }));
  timed.set(id, rows);
  return rows;
}
async function plainBody(id: string): Promise<string> {
  const have = plain.get(id);
  if (have !== undefined) return have;
  if (isOriginalId(id)) {
    const o = await getOriginal(originalCode(id)).catch(() => null);
    const body = o?.lyrics?.trim() ?? '';
    plain.set(id, body);
    return body;
  }
  const { data, error } = await songLyrics(id);
  if (error) return '';
  const rows = ((data ?? []) as { body?: string; status?: string; lang?: string }[]).filter((r) => r.status !== 'hidden' && r.body?.trim());
  const body = displayLyrics(rows, rows.find((r) => base(r.lang ?? '') === base(lang())) ?? rows[0]);
  plain.set(id, body);
  return body;
}

const toChunks = (body: string): string[][] => {
  if (!body.trim()) return [];
  return bilingualChunks(body) ?? stanzas(body).flatMap((s) => {
    const ls = s.lines.map((x) => x.trim()).filter(Boolean), out: string[][] = [];
    for (let i = 0; i < ls.length; i += 2) out.push(ls.slice(i, i + 2));
    return out;
  });
};

let box: HTMLElement | null = null, mainEl: HTMLElement, subEl: HTMLElement;
let key = '', lines: LrcLine[] = [], chunks: string[][] = [], video = false, curKey = '\u0000';

// 样式放这里（不进 global.css）：黑体白字 + 阴影、没底色（JOSHUA 2026-10-13），下方居中留安全边；控制栏出来（html.tv-ui）时让开
const CSS = `.tvx-lyr{position:absolute;left:8vw;right:8vw;bottom:5vh;display:flex;justify-content:center;pointer-events:none;transition:opacity .26s,transform .26s;z-index:1}
.tvx-lyr[hidden]{display:none}.tvx-lyr.out{opacity:0;transform:translateY(1vh)}html.tv-ui .tvx-lyr{opacity:0}.tvx:not(.on) .tvx-lyr{display:none}
.tvx-lyr-in{padding:1.2vh 2.6vw;text-align:center;max-width:100%;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Noto Sans SC','Microsoft YaHei',system-ui,sans-serif;text-shadow:0 .3vh 1vh rgb(0 0 0 / .9),0 0 .4vh rgb(0 0 0 / .8)}
.tvx-lyr .m{margin:0;color:#fff;font-size:calc(4.6vh * var(--k,1));font-weight:700;line-height:1.35;letter-spacing:.03em}
.tvx-lyr[data-pos='0']{top:7vh;bottom:auto}.tvx-lyr[data-pos='1']{top:50%;bottom:auto;transform:translateY(-50%)}
.tvx-fb{position:absolute;inset:0;pointer-events:none;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);background:rgb(0 0 0 / .3)}.tvx-fb[hidden]{display:none}
.tvx-fb[data-b='2']{-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);background:rgb(0 0 0 / .45)}.tvx-fb[data-b='3']{-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);background:rgb(0 0 0 / .6)}.tvx:not(.on) .tvx-fb{display:none}
.tvx-lyr .s{margin:.4vh 0 0;font-size:calc(3.4vh * var(--k,1));font-weight:500;line-height:1.3;letter-spacing:.03em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tvx-lyr .s[hidden]{display:none}.tvx-lyr[data-kind=tr] .s{color:#E4DEF0}.tvx-lyr[data-kind=next] .s{color:#BDB6CF}.tvx-lyr[data-kind=pair] .s{color:#fff;font-size:calc(4.6vh * var(--k,1));font-weight:700;white-space:normal}`;

// 字幕大小 / 位置 / 画面模糊（JOSHUA 2026-10-28「电视也是要用现在我们的字幕大小，与模糊功能」「这个是标准功能」）：
// 同手机横屏那套（FullLayer / 安卓 Music.kt）：大小 1–4 档（倍数 1 / 1.4 / 1.9 / 2.6）、居上 / 中 / 下、模糊 关 / 弱 / 中 / 强，
// 存同一组键（tovcore:fullLyricLevel / fullLyricPos / fullLyricBlur），默认也一样（1 档、居下、模糊关）；模糊只在有歌词显示时铺。
// 电视浏览器（三星 / LG）的视频走单独的硬件层，backdrop-filter 糊不到它（JOSHUA 2026-10-29「三星上目前无法模糊」「LG 也一样」），
// 所以模糊层同时带一层半透明黑幕（弱 .3 / 中 .45 / 强 .6），糊不了也看得出效果。电视 GPU 弱，全屏 backdrop-filter 上限压到 8px（中/强档只靠黑幕深浅区分），免得逐帧重绘拖卡播放
const FL_K = [0, 1, 1.4, 1.9, 2.6];
const getN = (k: string, d: number, max: number) => { try { const v = localStorage.getItem(`tovcore:full${k}`); return v !== null && /^\d$/.test(v) && +v <= max ? +v : d; } catch { return d; } };
const setN = (k: string, v: number) => { try { localStorage.setItem(`tovcore:full${k}`, String(v)); } catch {} };
let size = Math.max(1, getN('LyricLevel', 1, 4)), pos = getN('LyricPos', 2, 2), blur = getN('LyricBlur', 0, 3);
let fb: HTMLElement | null = null;
export const lyricSize = () => size;
export const lyricBlur = () => blur;
/** 字号：1 → 2 → 3 → 4 → 1（电视上关歌词用「歌词」键，这里不放「关」） */
export function cycleLyricSize(v?: number) { size = v != null && v >= 1 && v <= 4 ? v : (size % 4) + 1; setN('LyricLevel', size); applyLook(); }
/** 模糊：关 → 弱 → 中 → 强 → 关 */
/** 位置：居下 → 居中 → 居上 → 居下 */
export function cycleLyricPos(v?: number) { pos = v != null && v >= 0 && v <= 2 ? v : (pos + 2) % 3; setN('LyricPos', pos); applyLook(); }
export const lyricPos = () => pos;
// 横屏样式（JOSHUA 2026-10-29「电视可以切换像手机横屏那样的方式，就是歌词可以居中，可以模糊」）：一键切 歌词居中 + 画面模糊（中），再按回到 居下 + 不模糊
export const landStyle = () => pos === 1 && blur > 0;
export function toggleLandStyle() { const on = !landStyle(); pos = on ? 1 : 2; blur = on ? Math.max(blur, 2) : 0; setN('LyricPos', pos); setN('LyricBlur', blur); applyLook(); }
export function cycleLyricBlur(v?: number) { blur = v != null && v >= 0 && v <= 3 ? v : (blur + 1) % 4; setN('LyricBlur', blur); applyLook(); }
function applyLook() {
  if (!box) return;
  box.style.setProperty('--k', String(FL_K[size] || 1));
  box.dataset.pos = String(pos);
  if (fb) { fb.dataset.b = String(blur); fb.hidden = !on || blur === 0 || box.hidden; }
}

/** tv.ts build() 时调一次：在 root 里放字幕框 */
export function mountTvLyrics(root: HTMLElement) {
  if (box) return;
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.appendChild(st);
  box = document.createElement('div');
  box.className = 'tvx-lyr';
  box.hidden = true;
  box.innerHTML = '<div class="tvx-lyr-in"><p class="m"></p><p class="s"></p></div>';
  mainEl = box.querySelector('.m')!; subEl = box.querySelector('.s')!;
  fb = document.createElement('div');
  fb.className = 'tvx-fb'; fb.hidden = true;
  root.prepend(fb);   // 在电视层最底下：盖住画面（视频 / 电台全屏页），字幕和控制栏在它上面
  root.appendChild(box);
  applyLook();
  for (const ev of ['tovcore:player', 'tovcore:lang', 'tovcore:lyric-visibility']) addEventListener(ev, sync);
  P.media.addEventListener('timeupdate', tick);
  setInterval(() => { if (P.isPlaying()) tick(); }, 150);
  sync();
}

function sync() {
  const cur = on && !lyricsHidden(P.current()?.id) ? P.current() : null, id = cur?.id ?? '', v = id ? P.currentVideo() : '', z = id && !v ? P.mp3Id() : '';
  const customLyr = cur?.lyr?.trim() ?? '';
  const k = id && `${id}|${v}|${z}|${lang()}|${customLyr.length}`;
  if (k === key) return;
  key = k; lines = []; chunks = []; video = !!v; show(null);
  if (!k) return;
  // 自备 / 外部曲目自带歌词：直接按两行一组轮播
  if (customLyr) {
    chunks = toChunks(customLyr);
    tick();
    return;
  }
  // 外部 yt: / u: 且无自备歌词：跳过曲库请求
  if (isCustomTrackId(id) && !isOriginalId(id)) return;
  void (async () => {
    const rows = isOriginalId(id) ? [] : await timedRows(id).catch(() => [] as LrcRow[]);
    let l: LrcLine[] = v ? lrcForVideo(rows, v) : (() => { const r = z ? pickLrc(rows, z, lang()) : null; return r ? lrcLines(r) : []; })();
    if (!l.some((x) => x.text)) l = [];
    const body = l.length ? '' : await plainBody(id).catch(() => '');
    const c = l.length ? [] : toChunks(body);
    if (key !== k) return;
    lines = l; chunks = c; tick();
  })();
}

function tick() {
  if (!box) return;
  if (!on || (!lines.length && !chunks.length)) { show(null); return; }
  const pos = (P.media.currentTime || 0) * 1000;
  if (lines.length) {
    const i = lrcIndexAt(lines, pos), l = lines[i];
    let k = -1;
    if (l?.text) k = i;
    else if (l && pos - l.ms < 4000) { for (let j = i - 1; j >= 0; j--) if (lines[j].text) { k = j; break; } }
    const m = lines[k];
    if (!m) { show(null); return; }
    if (video || m.tr) show([m.text, m.tr ?? '', 'tr']);   // 英文 mp3 有翻译也显示中文（D-476 补）
    else show([m.text, lines.slice(k + 1).find((x) => x.text)?.text ?? '', 'next']);
  } else {
    const c = chunks[chunkAt(chunks.length, (P.media.duration || 0) * 1000, pos)];
    show(c ? [c[0], c[1] ?? '', 'pair'] : null);
  }
}

function show(x: [string, string, string] | null) {
  if (!box) return;
  const k = x ? x.join('\u0001') : '';
  if (k === curKey) return;
  curKey = k;
  box.classList.add('out');
  setTimeout(() => {
    if (curKey !== k || !box) return;
    box.hidden = !x;
    if (x) { mainEl.textContent = x[0]; subEl.textContent = x[1]; subEl.hidden = !x[1]; box.dataset.kind = x[2]; }
    box.classList.remove('out');
    applyLook();
  }, 160);
}
