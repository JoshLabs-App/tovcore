# TovCore 检查体系

2026-12-29 用户定：各软件建检查体系，按各自特殊性定检查内容；没修改不重复检查省积分，
修改触发对应层，发布前完整检查，夜间只查当天有变更的。

## 六层（按 TovCore 特殊性）

| 层 | 查什么 | 触发路径（示例） | 测试 + 契约 |
|---|---|---|---|
| projection 敬拜投影 | 首页经文轮换无备注无框无按钮、75% 文字区、效果编号 | slide-projector / slide-themes / pre-pages / effects 页 | effects-fullscreen、lyric-visibility、mcp-slides + 3 契约 |
| lyrics-source 歌词来源 | 只走 TovCore 数据、AI 传歌词拒绝、missing 不编造、歌词双源判定（见下节） | mcp-slides / mcp-execute / lyrics / lrc / staticlyrics | mcp-slides、mcp、lrc、bilingual-lyrics、lyrics-dual-source + 3 契约 |
| playback 播放组合 | YouTube/爱赞美混合、重复/随机、源切换、音频回退 | player / audio-srcs / group-* | audio-srcs、group-live、audiocache + 1 契约 |
| fullscreen 全屏退出 | 各面退出键可见可点、返回列表定位 | FullLayer / effects 页 / show 页 | fullscreen-exit、effects-fullscreen + 2 契约 |
| page-contract 页面契约 | 首屏列表露出、主导航无 MCP、导航标签、品牌统一 | Base 布局 / DesktopApp / RadioScreen | user-experience-p0、open-web、no-ui-emoji + 3 契约 |
| tv-mobile TV与手机宽度 | TV 模式、390/1920 宽度 | tvdetect / tv / radio / global.css | tvdetect、tv-scripture、tv-pin、radio-background |

契约断言查定版规矩防回潮（如 75% 文字区、页脚大白话入口、退出全屏键常在）。

## 歌词双源规则（2026-12-31 补，源起 18348 误报）

歌词有两套存放，判断一首歌「有没有歌词」必须两源都查，任一源有就算有：

- 源 A：D1 歌词库 `tovcore_lyrics`（用户发布与采集入库；歌曲页走 RPC `tovcore_song_lyrics_v2`）
- 源 B：R2 静态歌词包 `lyrics/v1/s/<分片>.json`（D-475：采集歌词与时间轴歌词 LRC，播放端用这套）

教训：《抬起我的头》（18348）被误报「没歌词、要先补」——查的人只看了一个口子。
实查：该歌 D1 有 2 份（id 10、5357），静态包有 2 份（id 5357 与 D1 逐字相同 + 英文译本 id 76232），
歌曲页本来就能显示（页面歌词区是浏览器端双源合并加载，服务端 HTML 里的「这首歌还没有歌词」
只是加载前占位，拿网页文本抓取下结论必然误判）。真正为空的是 PPT 版歌词
（`tovcore_ppt_revs`，全库仅 1 首有版本记录），但 PPT 版空 ≠ 没歌词：投影片从歌词种子生成。

全库对账（2026-12-31 实测，目录 42,986 首）：静态包有歌词 34,242 首、D1 有歌词 32,323 首、
两源都有 32,273 首、只有静态包有 1,969 首、只有 D1 有 50 首、任一源有 34,292 首。
只查 D1 一个口子，就会把 1,969 首误判成没歌词。

对账工具：`node scripts/check-lyrics-consistency.mjs <歌号...>` 或 `--sample 20`
（双源 + PPT 版逐首列明，只读线上公开接口）。契约测试 `web/tests/lyrics-dual-source.test.ts`
守住网页端与投影片端的双源合并实现，改回单源查询会被本层抓红。


## 三种跑法

```bash
npm run check:fast      # 快检：按 git diff 映射层，只跑受影响层；无命中跳过
npm run check:full      # 发布前全检：六层全跑（部署前必跑）
npm run check:nightly   # 夜间检：只查最近 24h 有变更的层，无变更跳过
node scripts/check-layers.mjs --layer projection   # 单层
node scripts/check-layers.mjs --list               # 列映射
```

CI（`.github/workflows/ci.yml`）：push/PR 跑开源门禁 + 快检（按 diff 映射）；
每晚定时跑夜间检；手动触发（workflow_dispatch）跑全检。
开源门禁（密钥/歌词全文/B 类路径）每次都跑——便宜且是安全底线，不分层跳过。

## 实测耗时（2026-12-29，本地）

- 全检六层：约 20.5s（projection 3.6 / lyrics-source 4.2 / playback 4.3 /
  fullscreen 2.2 / page-contract 3.0 / tv-mobile 3.2）
- 快检（单层命中）：约 3.2s
- 夜间检（4 层命中）：约 13.4s；无变更直接跳过

## 红绿证明（2026-12-29 实测）

故意改坏三处定版，三层全部抓红（exit=1），恢复后全绿：
- 页脚入口改回「开放 MCP」→ page-contract 红（契约 + user-experience-p0 测试）
- 投影文字区 75% 改 90% → projection 红
- 效果页「退出全屏」改「关闭」→ fullscreen 红

## 未覆盖（需人工/真机）

- 真电视投影观感、真 iPhone 全屏手感、YouTube 实际出声
- 390/1920 截图门禁目前靠人工复验流程，尚未自动化进层内
- 部署本身（Mac 直传）不在检查体系内，发布前全检绿了再部署
