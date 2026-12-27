// 构建时算一次推荐池（个性化推荐第 1 步，D-264 / D-266）：/reco-pool.json 小文件和 /radio 页的主题选项共用
import { songs } from './songs';
import { audioId, youtubeOf } from './audio';
import { tagsOf } from './tempo';
import { tierOf } from './tier';
import { buildPool } from './reco';
import { songStyles } from './style';
import { youtubeOf as videoOf, videoYear, videoForm, videoPublished } from './youtube';
import { videoEraOf } from './era';
import { focusOf } from './focus';

export const recoPool = buildPool(songs.map((s) => {
  const tg = tagsOf(s.id, audioId(s.id), s.topics ?? []);
  return {
    id: s.id, title: s.title, titleEn: s.evaluation?.en?.title_en ?? '', artist: s.artist, work: s.work, theology: s.evaluation?.theology ?? null, added: s.added,
    hasMp3: !!audioId(s.id), hasYoutube: !!youtubeOf(s.id), themes: tg.themes, tempo: tg.tempo, lang: s.lang, scenes: tg.scenes,
    tier: s.evaluation ? tierOf(s.evaluation.theology) : undefined,
    styles: songStyles(s), era: (s as { era?: string }).era, // D-297 / D-294
    vera: videoEraOf(videoOf(s) ? videoYear(videoOf(s)!.id) : undefined), // 视频上传年份段（D-436）
    sourcePublished: videoOf(s) ? videoPublished(videoOf(s)!.id) : undefined,
    forms: videoOf(s) ? videoForm(videoOf(s)!.id) : [],
    focus: focusOf(s.id), // 歌词焦点（D-429）
  };
}));
