# TovCore `web/` 与 `v2/` 五端同源收口方案（对齐 OpenBizBooks 黄金切分）

> 目标：在不破坏 `tovcore.com` 4.28 万首歌曲页边缘 SEO（`web/functions/song/[[path]].ts`）的前提下，将日常交互开发从「`web/`（Astro）+ `v2/bundle/` 双前端并行维护」收口为 **「1 套纯静态 V2 核心 + 极薄边缘 SEO 壳 + `PackStore` 五端无感热更」**。

---

## 一、已完成的基础设施对齐（本次落地）

1. **单文件 `SHA-256` 无感热更（`PackStore` + `pack-manifest.json`）**
   - 构建端：`v2/compiler/build-bundle.mjs` 同步产出标准 `v2/dist/pack-manifest.json`（`schemaVersion: 1`, `hostProtocol: 1`, `bundleId`, `builtAt`, `files[]`）；`npm --prefix v2 run publish:pack` 将其与 `bundle/*` 发布至 R2 `https://dl.tovcore.com/v2/`。
   - 原生轻壳：Apple（`v2/shells/apple/Sources/TovCoreV2/PackStore.swift`）与 Android（`v2/shells/android/.../PackStore.kt`）启动 `0ms` 直读沙盒热更包（回退内置种子），响应头强制 `Cache-Control: no-store, no-cache`，未变文件 0 流量本地复用，重装新版原生包自动淘汰旧热更包（`installedOnBuiltinId`）。
   - 无感生效：`v2/bundle/src/bridge.ts` 监听 `window.__tovOnPackReady`，零弹窗、不打扰播放与输入，仅在切后台或失焦空闲 15 秒时保存路由并静默刷新恢复。
   - 契约门禁：`scripts/check-contracts.mjs` 已挂入 `npm run verify:v2`，静态锁死 Web ↔ Swift ↔ Kotlin 双向桥与无缓存头。
2. **Remote MCP 开放底座（`POST https://tovcore-sync.joshlabs.app/mcp`）**
   - 对齐 OpenBizBooks Streamable HTTP JSON-RPC 2.0 规范，提供 `get_system_manifest`、`search_songs`、`get_song_detail`、`list_popular_songs`、`plan_worship_setlist` 与两阶段写锁 `propose_setlist_save`。

---

## 二、分阶段将 `web/` 交互层收口到 `v2/`（零停机路线图）

### 阶段 A：Web App 入口托管 V2 单一静态内核（短期）
- 在 `tovcore.com/app/`（以及桌面 PWA `manifest.webmanifest` `start_url`）直接托管 `v2/dist/bundle/`（`37.6 KB gzip`），配内容寻址 `sw.js` 离线秒开。
- 以后新增交互功能（播放器、小组歌单、投屏、个人书签、歌单管理）**只写 `v2/bundle/src/` 一处**，发布 `npm --prefix v2 run publish:pack` + 静态站后，**Web / Mac / Win / iPhone / Android 五端全自动无感同步生效，不再重发 APK**。

### 阶段 B：保留极薄边缘 SEO 壳，剥离 `web/` 重复交互代码（中期）
- `web/functions/song/[[path]].ts`、`web/functions/scripture/*` 等 Cloudflare Pages Functions 继续负责给搜索引擎与社交分享卡片返回人机一致的 `<title>` / `<meta og:*>` / 简短神学评鉴静态摘要（严格不做 UA Cloaking）。
- 在 SEO 页面内嵌入「在 TovCore 播放 / 加入敬拜歌单」深链直接唤起 V2 内核，逐步下线 `web/src/` 中与 `v2/bundle/src/` 重复的播放器、歌单与同步逻辑，彻底消灭双端重复维护。

### 阶段 C：端内接入 MCP 提案确认卡（后续）
- 当外部 Agent（Claude / Cursor / 牧者助理）通过 Remote MCP 调用 `propose_setlist_save` 生成 `https://tovcore.com/?import_setlist=1&...` 确认链时，V2 内核直接弹出 1 秒确认卡片，用户点击「确认保存」后写入个人 `OpLog` 同步队列。
