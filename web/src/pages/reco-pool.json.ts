// 个性化听歌频道网站版的推荐池小文件（D-266）：只放能推的歌（神学分 ≥ 7 含占位分、有音源）；神学分 < 7 的另放 /reco-pool-low.json（D-465 分开拉）、只留推荐要用的字段，浏览器缓存。
// 一行一首数组，省体积：[编号, 歌名, 音乐人, 作品键, 歌名节期起步值, mp3(1/0), YouTube(1/0), 主题(逗号分隔), 快慢 f/s, 语言, 场景(逗号分隔), 封面分级, 风格(逗号分隔，D-319 可多个), 年代, 视频频道的音乐人（D-361，和音乐人一样就空）, 神学光谱 cha / mid / con（D-376 补 10，没有就空）, 光谱有出处 s（有出处的不被用户票改）, 发行方（D-399，唱片公司频道名，不是就空）, feat 的歌手（D-399，| 分隔）]
// 另外两块（D-399）：tags = 不在推荐池里、但有发行方 / feat 的歌 {编号: [发行方, feat(| 分隔)]}（屏蔽判断用）；kinds = 音乐人类别 {名字: label / band / person}，分不出的不放
// 第 20 列（下标 19）：视频上传年份段 v15 / v10 / v09（D-436），没有就空。
// 第 21 列（下标 20）：歌词焦点 god / dialog / self（D-429），没有就空。
// 第 22 列（下标 21）：神学分（D-465，电台自己选门槛）：评过的照分数，只留两位小数（往下取，不会把 6.996 进成 7）；没评的是 null（D-476：哪档门槛都不挡，原来是占位分 / -1）。
// D-465：推荐池（lib/recopool.ts）收全部有音源的歌，这里按 7 分切成两份——主文件 = ≥ 7 + 没评的（D-476），低分那份 = 评过且 < 7（reco-pool-low.json.ts，同一格式、tags / kinds 为空）
// 只在电台神学分选了 6 分以上 / 不限、或「显示首数」要数那两颗时才拉（scripts/reco.ts loadLowPool）。主文件的 tags 也收低分歌的发行方 / feat，屏蔽判断不用等低分那份。
// 第 23 列（下标 22）：按视频标题识别的视频类型（逗号分隔）；浏览器里歌曲投票优先（同安卓 Catalog.forms）。
// 第 24 列（下标 23）：当前来源平台的发布日期 YYYY-MM-DD，未知为空；不是发行日期。
// 读的一方：scripts/reco.ts 的 loadPool()。改格式两边一起改。
import { poolJson } from '../lib/recopool-json';

export function GET() {
  return new Response(JSON.stringify(poolJson(false)), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
