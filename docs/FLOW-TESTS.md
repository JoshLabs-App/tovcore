# 用户流程剧本（2026-12-18）

无头浏览器像真人一样点按钮，每步检查结果，专抓「点一串之后状态不对」的 bug（静态门禁和单测抓不到）。
全系规范：`APP/skills/joshlabs-dev/references/flow-tests.md`；运行器是公用库 `~/bin/flow-test-lib.mjs`（不复制进本仓）。

## 怎么跑
- 本机：`npm run test:flows`（自己起 V2 预览服、跑完关掉；前提 `v2/dist/bundle` 已构建）。
- 指定地址：`node scripts/flow-tests/run.mjs --base http://127.0.0.1:<端口>`，对线上：`--base https://tovcore.com/web`（默认拦掉一切写请求，安全）。
- 只跑某几条：`--only feed-wheel-steps,player-sheet`；机器可读：`--json`。
- **发布门禁**：`web/scripts/deploy.sh` 在速度 / 版面门禁之后、上传之前跑；没过就不部署。云端构建机没有公用库，自动跳过。
- 约 40 秒（17 条约 2 分钟）。失败自动重跑一次，重跑过了记「不稳」不拦。

## 约定
- YouTube / 谷歌请求一律回空页（`helpers.mjs` 的 `stubYouTube`）：不依赖外网；真实 YouTube 画面会截走滚轮。网页版没有原生播放器，播放状态看应用自己的界面（播放键图标、歌名、视频 iframe 是否存在）。
- 电台划歌：直接在 `#im-stage-gesture` 上发滚轮事件。
- 每修一个交互 bug，补一条剧本，并临时撤回修复确认它会变红。

## 剧本表
| id | 防什么 | 来源提交 |
|---|---|---|
| `feed-wheel-steps` | 电台连划 8 下：每下切一首、不回到刚听过的歌、不弹「切换电台推荐方向」 | aac232e47 |
| `feed-wheel-one-per-burst` | 一次猛划（约 1 秒 16 个滚轮，触控板惯性）只切一首，不连跳 | aac232e47 |
| `feed-video-pill` | 点「视频」后连切 4 首：每首都有视频画面、无音频在放、不回到音频 | 73efacbc4 |
| `feed-wheel-over-video` | 电台视频模式鼠标停在视频画面上滚轮也能切歌（不被 YouTube 画面吃掉） | 2026-12-18 修复 |
| `feed-topbar-safe-area` | 电台顶栏返回 / 设置 / 搜索都在屏内，且 `.im-top-zone` 预留 iOS 安全区 | 8f413806b（34ee50849） |
| `catalog-delta-on-return` | 开着 App 隔 2 分钟以上切回来，再拉一次上新曲目清单（不到 2 分钟不重复拉） | 552bb9705 |
| `player-sheet` | 点歌进全屏播放页：暂停 / 再播图标、下一首换歌、上一首换回、收起后迷你条在 | 冒烟（aac232e47 相关） |
| `search-then-play` | 搜「耶稣」有结果，点第一条进播放页开始播 | 冒烟 |
| `search-empty-and-scripture` | 找歌搜不到不能一片空白（要有提示和下一步）；搜「约翰福音3:16」要给「按经文找」入口且点了有歌 | 2026-12-23 场景走查 |
| `projector-follow-song-and-keys` | 歌词投屏：按段分屏 + 中英对照 + 键盘翻页 / Esc；歌词后到自动补上；切歌后不残留上一首歌词 | 2026-12-23 场景走查 |
| `lyrics-weak-network-retry` | 弱网歌词第一次没取到，几秒后自己重试补上 | 2026-12-23 场景走查 |
| `pptx-export-guard` | 没歌词时点「导出 PPT」要提示，不导只有歌名的空壳 | 2026-12-23 场景走查 |
| `pptx-export-content` | 导出的 .pptx 按段分页、带「副歌」标题、英文紧跟对应中文（不对错行） | 2026-12-23 场景走查 |
| `lyric-search-auto` | 歌名搜不到时自动去歌词里找，结果显示匹配到的那一句；歌词里也没有给提示 | 2026-12-23 歌词检索 |
| `lyric-search-button-and-retry` | 歌名有结果时给「在歌词里找」按钮（不自动下索引）；索引没连上给重试，重试后能搜到 | 2026-12-23 歌词检索 |
| `search-tempo-chips` | 「快歌 / 慢歌」筛选能点、能取消，并写明是估算 | 2026-12-23 歌词检索 |
| `search-key-chips` | 按调性找歌：点调名才取调性表，只列这个调的歌并写明是估算；表没连上给重试；取消回默认页 | 2026-12-23 调性 |

## 撤回验证（2026-12-18）
在已构建包的副本上做等价撤回（`v2/dist` 是共享构建产物，不在原处重建）：去掉 `.im-top-zone` 的安全区 padding → `feed-topbar-safe-area` 变红；去掉 `installCatalogDeltaRefresh` 的 visibilitychange 监听 → `catalog-delta-on-return` 变红；去掉滚轮闩锁与 420ms 间隔 → `feed-wheel-one-per-burst` 变红。`feed-video-pill` 未做撤回验证（73efacbc4 改动大，待补）。

## 待办 / 待 Josh 决定
- **现状**：网页版没有原生播放，音频 / 后台播放 / 回前台续播（D-536）这类只在 iOS / 安卓壳里的行为，剧本测不到。**影响**：这几类 bug 仍靠真机。**需要决定**：要不要另做原生壳剧本（推荐：先不做，网页剧本稳定后再说）。
- **已关闭 2026-12-18**（JOSHUA「修 TovCore 那个」）：视频滚轮被吃掉——竖屏视频盖一层透明 `.im-video-wheel-shield`（底部 52px 留给 YouTube 自带控件），剧本 `feed-wheel-over-video` 守住；修前对线上跑确认变红。

## 撤回验证（2026-12-23，场景走查 5 条）
把 `v2/bundle`、`v2/shared/pptx.ts` 改动整体撤回后重建：5 条全红（搜不到无提示、投屏不补歌词、歌词不重试、没歌词也导出、PPT 无副歌标题）；恢复修复后 13 条全绿。
