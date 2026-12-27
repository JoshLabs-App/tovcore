// 「风格 · 声音」投票卡外壳（D-306，照 iOS TagVote.swift）：歌曲页 / 音乐人页画，播放页 / 电台页从歌曲页取这张卡；状态和我的票由 scripts/tagvote.ts 填。
// 在 Cloudflare 上现做页面时也用，只能引 style-names（不读本机磁盘）。
import { STYLES, SOUNDS } from '../style-names';
import { T, attr } from './html';

const group = (kind: string, head: [string, string], all: { code: string; zh: string; en: string }[], hint = '') =>
  `<h2>${T(head[0], head[1])} <span class="small muted tv-st" data-tv-st="${kind}"></span>${hint}</h2><div class="srcf">${
    all.map((x) => `<button type="button" data-tv-kind="${kind}" data-tv-v="${x.code}" aria-pressed="false">${T(x.zh, x.en)}</button>`).join('')}</div>`;

/** kind = song / artist；target = 歌 id / 音乐人名；artist = 这首歌的音乐人；style / src = 起步风格和来源（ai / artist）。
 *  风格可多个（D-319）：数组或逗号分隔，第一个是主要的；投票时可勾 1–3 个 */
/** 音乐人才有的「光谱」一行（D-376 补 9）：两个按钮 偏灵恩 / 偏保守，投进 tag_votes kind = lean；lean = 编辑给的位置（cha / mid / con）和来源（src 有出处 / judge 编辑判断） */
/** 只有歌曲有的「视频」一组（D-383）：纯歌词 / 现场 / MV，单选，tag_votes kind = form，不跟音乐人走 */
/** 只有歌曲有的「焦点」一组（D-429）：仰望神 / 向神倾诉 / 我的心路，单选，tag_votes kind = focus，盖过本机模型标的 */
const FOCUS_OPTS = [{ code: 'god', zh: '仰望神', en: 'About God' }, { code: 'dialog', zh: '向神倾诉', en: 'To God' }, { code: 'self', zh: '我的心路', en: 'My Journey' }];
const FORM_OPTS = [{ code: 'lyric', zh: '纯歌词', en: 'Lyric video' }, { code: 'live', zh: '现场', en: 'Live' }, { code: 'mv', zh: 'MV', en: 'Music video' }, { code: 'still', zh: '静图', en: 'Still image' }, { code: 'chord', zh: '和弦谱', en: 'Chord chart' }];
const LEAN_OPTS = [{ code: 'cha', zh: '偏灵恩', en: 'Charismatic' }, { code: 'con', zh: '偏保守', en: 'Conservative' }];
/** 资料「大家一起维护」口号 + 「这份资料怎么来的」（D-382，照 App 的 CoEditNote） */
export const coEditNote = `<p class="small muted tv-co">${T('这份资料由大家一起写、一起改。每一条都写明出处，或者是多少人标的。', 'Everyone writes and edits this together. Every entry shows its source, or how many people tagged it.')} <a href="/about-data">${T('这份资料怎么来的 ›', 'How this data is made ›')}</a></p>`;
export const tagVoteCard = (o: { kind: 'song' | 'artist'; target: string; artist?: string; style?: string | string[]; src?: string; lean?: { band: string; how: 'src' | 'judge' | 'preset' } }) =>
  `<section class="card tagv" data-tv-target="${attr(o.target)}" data-tv-tk="${o.kind}" data-tv-artist="${attr(o.artist ?? '')}" data-tv-auto="${
    attr(Array.isArray(o.style) ? o.style.join(',') : o.style ?? '')}" data-tv-src="${o.src ?? ''}">${
    group('style', ['风格', 'Style'], STYLES, ` <span class="small muted">${T('· 可选 1–3 个', '· pick up to 3')}</span>`)}${group('sound', ['声音', 'Sound'], SOUNDS)}${o.kind === 'song' ? group('focus', ['焦点', 'Focus'], FOCUS_OPTS) : ''}${o.kind === 'song' ? group('form', ['视频', 'Video'], FORM_OPTS, ` <span class="small muted">${T('· 可多选', '· pick any')}</span>`) : ''}${o.kind === 'artist' ? `<div data-tv-lean="${o.lean?.band ?? ''}" data-tv-lean-how="${o.lean?.how ?? ''}">${group('lean', ['神学光谱', 'Theology spectrum'], LEAN_OPTS)}</div>` : ''}<p class="small muted tv-tip">${
    o.kind === 'artist' ? T('这个音乐人的歌没人单独标时，跟着这里走', 'Songs without their own votes follow this')
      : T('听了觉得不对就点一下，大家共用；你爱听的风格电台会多放', 'Tap to fix it for everyone — radio learns the styles you love')}</p>${coEditNote}</section>`;
