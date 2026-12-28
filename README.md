# TovCore — 敬拜的开放中间层 / The open middle layer for worship

**一句话：任何 AI 连上 TovCore MCP，就能选歌、排歌单、做主日投影片。**
**In one line: connect any AI to the TovCore MCP server and it can pick songs, plan a setlist, and build Sunday worship slides.**

TovCore 不是又一个要装软件的投屏工具（ProPresenter 那条路），而是中间层：
42,986 首诗歌的元数据、神学评鉴、经文对照在服务端，AI 是嘴和脑子，
TovCore 是敬拜的底座。投屏只要一个链接，电视打开就能放。

TovCore is not another presentation app you install. It is a middle layer:
metadata, theology evaluations, and scripture mapping for 42,986 songs live
on the server; the AI is the mouth and brain, TovCore is the worship
foundation. Projection is just a link — open it on a TV and it plays.

> **主仓地位 / Main repository**：本仓（JoshLabs-App/tovcore，原 tovcore-oss）自
> 2026-12-27 起是 TovCore 的主仓，开发与 CI 都在这里；原私有仓（现 JoshLabs-App/tovcore-old）冻结为
> 数据/密钥备份。线上 tovcore.com 由维护者 Mac 本机直传部署，密钥与
> 账号标识永不进仓（配置中为 `YOUR_*` 占位，部署时本机注入）。
> This repo is the main TovCore repository; production is deployed
> directly from the maintainer's Mac, and secrets/account IDs never
> enter the repo (see `docs/OPEN-SOURCE-SYNC.md`).

## 能做什么 / What it does

- **MCP 工具（14 个）**：按经文/主题找歌、排歌单、神学体检、
  `create_worship_slides` 一句话生成投影片（PPTX 下载 + 电视投屏链接）
- **效果库**：E01–E29 编号（E15 已撤，共 27 种 + 纯黑）大动态背景效果，
  相邻歌曲自动换风格，展示页 `/slides/effects/`
- **播放**：YouTube 官方嵌入播放，不托管音频
- **TV 版 / 投屏 / 小组同屏**：电视浏览器打开即全屏歌词

## 快速开始 / Quick start

### 1. 直接连托管服务（推荐）
MCP endpoint: `https://tovcore.com/api/mcp`（只读工具免登录；
个人歌单/提案需要 App「我的」页生成的 `tvc_` token）。
在 Muse / ChatGPT / Claude 里连上后说：
「这周讲罗马书 8 章，排 4 首歌做成投影片」。

### 2. 自部署 / Self-host
```bash
cd web && npm install && npm run dev     # 网站
cd workers/tovcore-sync && npx wrangler dev  # MCP / API worker
```
部署前把各 `wrangler.toml/jsonc` 里的 `YOUR_CLOUDFLARE_ACCOUNT_ID`、
`YOUR_D1_DATABASE_ID`、`YOUR_KV_NAMESPACE_ID` 换成你自己的。

**歌词从哪来（重要）**：本仓不含现代诗歌歌词（版权归词曲作者与出版社，
见 NOTICE.md）。自部署时请接教会自备歌词：用你们的 CCLI 授权从
SongSelect 下载导入、或粘贴文本、或使用公有领域圣诗。
歌词导入工具（SongSelect/OpenSong/粘贴）正在路线图上，尚未完成——
目前自部署版的歌词需经服务端 API 按需取（带署名、限流）或自行接入。

## 仓库结构 / Layout

| 目录 | 内容 |
|---|---|
| `web/` | Astro 网站、播放器、投屏、效果库 |
| `workers/` | Cloudflare Workers：tovcore-sync（MCP+投影片）、reco、tv-relay 等 |
| `v2/` | Android/Apple 壳与共享层 |
| `trial/` | 神学评鉴方法论代码（rubric/judge，评分结果不在仓内） |
| `recommendation/` | 推荐逻辑与测试向量 |
| `data/` | 公有领域圣经文本 + 分类词表；大元数据/评鉴数据集走 API 与 Release |
| `docs/` | 架构、使命、神学评鉴标准 |

## 版权与下架 / Copyright & takedown

代码 MIT；元数据与评鉴结论 CC BY 4.0；歌词不在本仓、不在授权范围；
TovCore 名称与 logo 为商标（TRADEMARK.md）。权利人如认为托管服务上的
内容侵犯其权利，请通过 tovcore.com 网站联系方式提出，我们会核查并下架。

Code is MIT; metadata and evaluation conclusions are CC BY 4.0; lyrics are
not in this repo and not licensed here; the TovCore name/logo are trademarks.
Rights holders: contact us via tovcore.com for takedown requests.

## 贡献 / Contributing

欢迎：评鉴纠错、公有领域圣诗、翻译、效果库新效果、歌词导入工具。
见 CONTRIBUTING.md。
