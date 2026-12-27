// 推荐池低分那份（D-465，JOSHUA 选「分开拉」）：神学分 < 7 的歌（含 -1 没评的），格式同 /reco-pool.json（见 reco-pool.json.ts 开头），tags / kinds 为空。
// 电台神学分选了 6 分以上 / 不限、或「显示首数」要数那两颗时才拉（scripts/reco.ts loadLowPool）。
import { poolJson } from '../lib/recopool-json';

export function GET() {
  return new Response(JSON.stringify(poolJson(true)), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
