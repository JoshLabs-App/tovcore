// 评分上线开关（data/score-switch.json；说明和一键切换见 docs/SCORE-SWITCH.md、scripts/score_switch.py）。
// hold_lite_batch = 第二批 144 首新分撤回到简单评分；rollback_light560 = 「只有轻扣分的 560 首」退回旧分；
// use_v33s = 用扣分准确度修正后的重评（v33s）盖在 v33r 上；
// 采用 v33s 时的两份例外（第二次抽检，JOSHUA 2026-12-23）：keep_live_nogod46 = 无称呼、重扣被拿掉后零扣分直接回到 7.0 的 46 首，
// keep_v33r_newdrop28 = 这一轮新掉下线的 28 首；这两份继续用 v33r（= 换分前线上的分）。
// prefer_v33u_in_group = 同标题同艺人的一组里，有新标准重评（v33u）的那条优先于没重评的（已发布批次仍最优先）；v33u_over_release = 名单（data/score-switch/v33u-over-release.json）里的歌，这一组不让已发布批次盖过 v33u（JOSHUA 2026-12-23 夜，z52192）。
// use_v33u = 五条新标准（2026-12-23c）之后的重评盖在最上面（包括放行 46 首 + 28 首）；hide_lite_nolyrics = 没歌词、分是小模型按歌名猜的歌不显示分数（走「未评」）。
import fs from 'node:fs';
import path from 'node:path';

type Switch = { hold_lite_batch?: boolean; rollback_light560?: boolean; use_v33s?: boolean; keep_live_nogod46?: boolean; keep_v33r_newdrop28?: boolean; use_v33u?: boolean; hide_lite_nolyrics?: boolean; prefer_v33u_in_group?: boolean; v33u_over_release?: boolean };

export function readScoreSwitch(root: string) {
  const readJson = <T,>(rel: string, fallback: T): T => { try { return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')) as T; } catch { return fallback; } };
  const sw = readJson<Switch>('data/score-switch.json', {});
  const ids = (on: boolean | undefined, file: string) => (on ? readJson<{ ids: string[] }>(`data/score-switch/${file}`, { ids: [] }).ids : []);
  const holdLite = new Set<string>(ids(sw.hold_lite_batch, 'hold-lite-144.json'));
  const rollbackIds = new Set<string>(ids(sw.rollback_light560, 'rollback-light-560.json'));
  const keepV33r = new Set<string>([...ids(sw.keep_live_nogod46, 'keep-live-nogod-46.json'), ...ids(sw.keep_v33r_newdrop28, 'keep-v33r-newdrop-28.json')]);
  const hideLite = new Set<string>(ids(sw.hide_lite_nolyrics, 'hide-lite-nolyrics.json'));
  const overrideRelease = new Set<string>(ids(sw.v33u_over_release, 'v33u-over-release.json'));
  const keepOldScore = (id: string) => holdLite.has(id) || rollbackIds.has(id);
  const skipV33s = (id: string) => keepOldScore(id) || keepV33r.has(id);
  // 盖在 v33r 上的重评，按先后：结果目录、译文目录后缀、哪些不盖
  const overlays: { dir: string; i18n: string; skip: (id: string) => boolean }[] = [];
  if (sw.use_v33s) overlays.push({ dir: 'v33s-claude-sonnet', i18n: 'v33s', skip: skipV33s });
  if (sw.use_v33u) overlays.push({ dir: 'v33u-claude-sonnet', i18n: 'v33u', skip: (id) => holdLite.has(id) || rollbackIds.has(id) });
  return { useV33s: !!sw.use_v33s, rollbackIds, keepOldScore, skipV33s, overlays, hideLite: (id: string) => hideLite.has(id), preferFresh: !!sw.prefer_v33u_in_group, overrideRelease };
}
