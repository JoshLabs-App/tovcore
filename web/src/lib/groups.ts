// 敬拜团体图谱（D-376）：data/group-atlas.json 的分类 + 一句话特点，合上 artist-profiles 的教会 / 传统 / 风格 / 年份 / 地区和站内歌数 / 平均分。
// 光谱（D-376 补 3 / 补 5）：按有出处的传统标签排位置（显示时左灵恩、右保守），不在这条轴上的传统和没标签的放「暂未标注」。只描述背景，不评好坏，好坏只看站内平均分。
import atlas from '../../../data/group-atlas.json';
import profiles from '../../../data/artist-profiles.json';
import { byArtist, artistRenamed, artistProfileName } from './songs';
import { artistInfoOf } from './ssr/list-view';

type ZhEn = { zh: string; en: string };
export type { Band } from './spectrum';
import type { Band } from './spectrum';
export interface AtlasCategory { id: string; zh: string; en: string; desc: ZhEn }
export interface AtlasGroup {
  name: string; cat: string; band: Band; lean: number | null; diff: ZhEn;
  church?: ZhEn; tradition?: ZhEn; style?: ZhEn; founded?: number; origin?: ZhEn;
  songs: number; rated: number; avg: number | null;
  orientation: TheologyOrientation;
  judged?: Judge; // 没有出处标签时的编辑判断（补 9）
  place?: Place; // 世界地图上的位置（D-474）；没有 = 地区待补
  avatar?: string; // 黑白银盐圆形头像 URL（R2 dl.tovcore.com/artists/v1/avatar/）
}
/** 地图位置：approx = 只知道省 / 州 / 国，点画在那一片的中间 */
export interface Place { zh: string; en: string; lat: number; lng: number; approx?: boolean }
/** 教会 / 网络 / 厂牌关系：只收资料里写明的（basis），地图上用线连起成员和 hub */
export interface AtlasNetwork { id: string; zh: string; en: string; basis: ZhEn; hub?: Place; members: string[] }

/** 光谱位置（D-376 补 4）：0 = 偏保守那头，50 = 中间，100 = 偏灵恩那头；null = 没有站得住的出处，绝不当 50。只说背景，不是神学好坏。 */
export interface TheologyOrientation {
  orientationScore: number | null;
  classificationStatus: 'verified' | 'partially_verified' | 'unverified';
  evidenceUrls: string[]; // 标签出处 tagSources；没有就退回介绍出处 introSources（= partially_verified）
  explanation: ZhEn | null; // 依据：tradition 标签原文
}

export const BANDS: { id: Band; zh: string; en: string; desc: ZhEn }[] = [
  { id: 'con', zh: '偏保守', en: 'Conservative', desc: { zh: '改革宗、长老会、悉尼圣公会：重教义、重圣诗传统，资料里没有灵恩取向。', en: 'Reformed, Presbyterian, Sydney Anglican: doctrine and hymn tradition first, no charismatic identity in the sources.' } },
  { id: 'mid', zh: '中间', en: 'Middle', desc: { zh: '浸信会、福音派、非宗派福音派大型教会、圣公会（HTB）等：不以灵恩为身份，也不特别强调改革宗教义。', en: 'Baptist, evangelical, nondenominational evangelical megachurches, Anglican (HTB) and similar: neither charismatic nor especially Reformed by identity.' } },
  { id: 'cha', zh: '偏灵恩', en: 'Charismatic', desc: { zh: '团体或背后教会写明属灵恩派 / 五旬节，或相信圣灵的恩赐今天仍在运行；越往左越强调。', en: 'The group or its church states a charismatic / Pentecostal identity, or that the gifts of the Spirit operate today; stronger further left.' } },
  { id: 'none', zh: '暂未标注', en: 'Not placed', desc: { zh: '还没找到写明背景的出处，或者传统不在这条轴上（家庭教会、地方召会、泰泽合一修会、高派圣公会）。', en: 'No source stating a background yet, or a tradition that does not sit on this line (house church, local church, Taizé, High Church Anglican).' } },
];

import { leanOf, bandOf, scoreOf, BAND_SCORE } from './spectrum';
export { leanOf, bandOf, scoreOf, spectrumColor } from './spectrum';


type Prof = { tradition?: ZhEn; tagSources?: string[]; introSources?: string[]; same?: string };
const PROF = (profiles as unknown as { artists: Record<string, Prof> }).artists;
const profOf = (name: string): Prof | undefined => { const p = PROF[name] ?? PROF[artistProfileName.get(name) ?? '']; return p?.same ? PROF[p.same] : p; };

type Judge = { band: 'cha' | 'mid' | 'con'; lyricRate?: number; basis: ZhEn };
const A = atlas as unknown as { categories: AtlasCategory[]; groups: { name: string; cat: string; diff: ZhEn; lean?: Judge; place?: Place }[]; networks: AtlasNetwork[] };
export const atlasCategories = A.categories;
export const atlasNetworks = A.networks;

export const atlasGroups: AtlasGroup[] = A.groups.map((g) => {
  const name = byArtist.has(g.name) ? g.name : artistRenamed.get(g.name) ?? g.name;
  const info = artistInfoOf(name), lean0 = leanOf(info.tradition), p = profOf(name);
  const tag = p?.tagSources ?? [], intro = p?.introSources ?? [], edJudged = /编辑判断/.test(info.tradition?.zh ?? '');
  // 有出处的标签优先；没有就用编辑判断（补 9：按资料 + 曲风 + 歌词里灵恩用语比例），画在那一段的中点
  const judged = lean0 == null && g.lean ? g.lean : undefined;
  const score = judged ? BAND_SCORE[judged.band] : scoreOf(lean0);
  const band: Band = judged ? judged.band : bandOf(lean0);
  const orientation: TheologyOrientation = score == null
    ? { orientationScore: null, classificationStatus: 'unverified', evidenceUrls: [], explanation: info.tradition ?? null }
    : judged ? { orientationScore: score, classificationStatus: 'unverified', evidenceUrls: [], explanation: judged.basis }
    : { orientationScore: score, classificationStatus: tag.length ? 'verified' : edJudged ? 'unverified' : intro.length ? 'partially_verified' : 'unverified', evidenceUrls: tag.length ? tag : edJudged ? [] : intro, explanation: info.tradition ?? null }; // 编辑判断的不挂介绍出处冒充（补 7）
  return {
    name, cat: g.cat, diff: g.diff, lean: lean0, band, orientation, judged, place: g.place,
    church: info.church, tradition: info.tradition, style: info.style, founded: info.founded, origin: info.origin,
    songs: (byArtist.get(name) ?? []).length, rated: info.stats?.rated ?? 0, avg: info.stats?.avg ?? null,
    ...(info.avatar ? { avatar: info.avatar } : {}),
  };
});
