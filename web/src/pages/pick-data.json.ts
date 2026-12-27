// 选歌页 /pick 的数据（D-302，同安卓 Pick.kt）：只收已评鉴的歌，按分数从高到低；
// 每行 [编号, 歌名, 音乐人, 分数, 主题序号, 场景序号, 能播放 1/0, 语言]，主题只收最常用的 14 个（同安卓 topics.take(14)），序号用逗号连。
// 经文书卷只给名字和首数：搜「罗马书 8」时链到书卷页。
import { songs, byTopic, langGroup } from '../lib/songs';
import { topicEn, bookEn } from '../lib/i18n';
import { BOOKS } from '../lib/bible';
import { byBook } from '../lib/songs';
import { tagsOf, SCENES } from '../lib/tempo';
import { audioId, hasAudio } from '../lib/audio';

export function GET() {
  const topics = [...byTopic.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 14).map(([t]) => t);
  const topicIx = new Map(topics.map((t, i) => [t, i]));
  // 场景一行：聚会环节在前、节期与圣礼在后（同安卓 sortedBy { group != "聚会环节" }）
  const sceneKeys = Object.keys(SCENES).sort((a, b) => Number(SCENES[a].g !== 'p') - Number(SCENES[b].g !== 'p'));
  const sceneIx = new Map(sceneKeys.map((k, i) => [k, i]));
  const sceneN = new Map<string, number>();
  const rows = songs.filter((s) => s.evaluation && s.evaluation.theology > 0)
    .sort((a, b) => b.evaluation!.theology - a.evaluation!.theology)
    .map((s) => {
      const sc = tagsOf(s.id, audioId(s.id), s.topics ?? []).scenes ?? [];
      for (const k of sc) sceneN.set(k, (sceneN.get(k) ?? 0) + 1);
      return [s.id, s.title, s.artist, s.evaluation!.theology,
        s.topics.map((t) => topicIx.get(t)).filter((i) => i != null).join(','),
        sc.map((k) => sceneIx.get(k)).filter((i) => i != null).join(','),
        hasAudio(s.id) ? 1 : 0, langGroup(s)];
    });
  const out = {
    topics: topics.map((t) => [t, topicEn(t)]),
    scenes: sceneKeys.map((k) => [k, SCENES[k].zh, SCENES[k].en, sceneN.get(k) ?? 0]),
    books: BOOKS.map(([code, name]) => [code, name, bookEn(code), byBook.get(code)?.length ?? 0]).filter((b) => b[3]),
    rows,
  };
  return new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
