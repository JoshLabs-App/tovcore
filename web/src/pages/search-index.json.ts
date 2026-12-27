// 搜索索引：构建时生成，搜索框第一次聚焦时才下载。只放歌名 / 音乐人 / 主题，没有歌词。
// 每条额外放一份繁体歌名，输入繁体也能搜到。
import { songs, toTrad, enTitle, langGroup } from '../lib/songs';
import { topicEn, artistEn } from '../lib/i18n';

export function GET() {
  const rows = songs.map((s) => [
    s.id,
    s.title,
    (() => { const tt = toTrad(s.title); return tt === s.title ? '' : tt; })(), // 繁体歌名与原名相同就留空（省约 250KB），搜索时空串不参与匹配
    s.artist,
    // 主题（中英）+ 英文歌名 / 音乐人英文名：英文界面也能搜（D-43），统一小写且去重，省略与歌名/音乐人相同的项
    (() => {
      const seen = new Set<string>([s.title.toLowerCase(), s.artist.toLowerCase()]);
      const out: string[] = [];
      for (const raw of [...s.topics.slice(0, 6), ...s.topics.slice(0, 6).map(topicEn), enTitle(s), s.evaluation?.en?.title_en ?? '', artistEn(s.artist)]) {
        const v = raw.trim().toLowerCase();
        if (v && !seen.has(v)) { seen.add(v); out.push(v); }
      }
      return out.join(' ');
    })(),
    s.evaluation ? s.evaluation.theology : 0,
    langGroup(s), // 搜索结果按界面语言过滤（D-120）；韩文 / 日文跟中文一组（D-129）
    ...(s.lang === 'yue' || s.lang === 'ko' || s.lang === 'ja' ? [s.lang] : []), // 确切语言，只有粤语 / 韩文 / 日文才放（播放器语言标签用，D-352 / D-359）
  ]);
  return new Response(JSON.stringify(rows), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
