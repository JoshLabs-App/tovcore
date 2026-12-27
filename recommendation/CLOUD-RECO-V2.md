# TovCore 云端用户画像与 Spotify 式混合推荐引擎（v2，纯 Cloudflare 零成本架构）

> 2026-11-20 定稿并上线（JOSHUA 明确拍板：① 要做千人千面的动态算法货架；② 要上云端做立体用户画像；③ 坚决不要任何 30 秒试听；④ 不用 Supabase、不靠本机每天开机跑画像、不花一分钱，100% 跑在 Cloudflare Free 免费计划内）。

---

## 1. 架构总览与 Cloudflare Free 额度防爆设计

整套系统部署在同一个 Cloudflare 账号（`YOUR_CLOUDFLARE_ACCOUNT_ID`）下，由独立边缘服务 `workers/tovcore-reco`（绑定域名 `https://tovcore-reco.joshlabs.app`，并通过 Pages Function `web/functions/api/reco/[[route]].ts` 提供 `https://tovcore.com/api/reco/*` 同源访问）统一承载：

| 组件 | 绑定名 / 资源名 | 作用 | Cloudflare Free 免费额度与防爆设计 |
|---|---|---|---|
| **Cloudflare Worker + Cron** | `tovcore-reco` (`17 */6 * * *`) | 唯一在线推荐大脑、身份校验、画像合并、动态货架组装、定时增量向量化与清理 | 每日 10 万次请求免费、单次 `10ms` CPU 上限。按需只读 1~6 个分片，单次请求 CPU 仅 `~1.5ms` |
| **Cloudflare D1** | `DB` (`tovcore-reco`, `35e7713e-dd61-4323-8339-030dc48221df`) | 存云端用户画像快照 `reco_profiles`、协同共现与序列流向边 `reco_cooccur`、全站完播质量统计 `reco_song_quality` | 5GB 容量、每日 500 万读 / 10 万写免费。采用**「一人一行 JSON 快照 + 客户端批量合并上报」**，节省 95% 以上写入行数 |
| **Cloudflare R2** | `MEDIA` (`tovcore-media`) | 存 `reco/starter-pools-v2.json`（8 大口味簇与时段池）及 64 个 FNV-1a 分桶近邻文件 `reco/sim-v2/00.json`..`3f.json` | 10GB 容量、每月 1000 万读免费、出网流量 0 元。Worker 内存 + 边缘缓存双重加速 |
| **Vectorize + Workers AI** | `SONG_VEC` (`tovcore-songs-96`) + `AI` (`@cf/baai/bge-m3`) | 云端 Cron 自动增量对歌曲做多语言语义向量化入库 | 采用 **96 维 Matryoshka L2 归一化短向量**（`3.4万首 × 96 ≈ 330 万维 < 500 万维免费上限`），每次 Cron 增量跑 16 首（远低于每日 1 万免费 Neurons） |

---

## 2. 零外部调用的双模云端身份与跨端合并

1. **已登录账号（`acct:<uid>`）**：
   - Worker 内置 `ES256`（`P-256`）公钥，使用标准 WebCrypto `crypto.subtle.verify` 在本地 `< 0.2ms` 校验 `Authorization: Bearer <jwt>`，**0 外部网络请求、不调 Supabase**。
2. **未登录访客（`anon:<device_id>`）**：
   - Worker 通过 `HMAC-SHA256` 签发防篡改、不可枚举的访客凭证 `anon:<id>.<sig>`（请求头 `X-TovCore-Actor`）。
3. **访客转登录无缝合并 & 删号彻底清除**：
   - 当携带 `X-TovCore-Actor` 的访客登录账号后，首个 `/api/reco/sync` 请求同时携带 `Authorization` 与 `X-TovCore-Actor`，Worker 自动将 `anon` 画像（含最近播放、最近搜索、单曲完播/重播统计、货架点击偏好）无损合并进 `acct:<uid>` 并删除临时 `anon` 行。
   - 遵循 `clearRecentAt` 与 `clearSearchesAt` 墓碑时间戳：任一端点击「清除记录」，云端同步记录清除时间，旧历史绝不借尸还魂。
   - `/api/delete-account` 删号时同步调用 `/api/reco/purge`，彻底物理删除该用户的 D1 画像行。

---

## 3. Spotify BaRT 四层混合推荐算法

### 第 1 层：多口味自动分簇（Sub-Taste Clustering）
不把用户所有听歌记录拍扁成一个平均权重，而是根据用户的强正反馈（收藏、选入歌单、单曲重播、完播且无早跳）和最近播放流，自动映射到 **8 大敬拜口味簇** 并提取该用户在该簇下的常听音乐人与核心主题，选出 **Top 3 个性化口味分簇**：
- 华语 4 簇：`zh_modern_praise`（华语现代敬拜与颂赞）、`zh_scripture_psalm`（诗篇经文与生命见证）、`zh_quiet_devotion`（十架恩典与安静灵修）、`zh_hymn_classic`（经典圣诗与教义颂赞）。
- 英文 4 簇：`en_modern_anthem`（Modern Worship Anthems）、`en_hymn_getty`（Modern & Classic Hymns）、`en_psalm_acoustic`（Scripture Psalms & Acoustic）、`en_cross_grace`（Cross, Grace & Reflection）。

### 第 2 层：三路互补召回（Hybrid Retrieval）
1. **协同过滤与歌单共现（`Song2Vec` / `reco_cooccur.co_weight`）**：
   - 每当用户保存歌单或连续完播会话，Worker 自动提取窗口共现歌对 `(A, B)` 增量更新 `co_weight`。捕捉纯标签无法表达的「敬拜氛围、调性、会众传唱默契」。
2. **经文 + 神学维度 + 主题 IDF 语义近邻（`sim-v2/<bucket>.json` + `Vectorize`）**：
   - 精确匹配**同一圣经章（如 `诗篇 23`、`罗马书 8`、`以赛亚书 53`，高权重 `+4.2`）**、**同一书卷（`+1.3`）**、**神学评分 `R1-R10` 结构维度重合**以及 **IDF 加权稀有主题**，专门打破热门歌曲马太效应，挖掘长尾高神学分（`★ 8.0+`）宝藏好歌。
3. **敬拜流向序列转移（Sequential Worship Flow / `reco_cooccur.seq_weight` + `SCENE_NEXT`）**：
   - 结合全站歌单的前后紧邻转移概率 `P(下一首 = B | 当前 = A)` 与主日崇拜起承转合模型（`宣召 opening → 赞美 praise → 敬拜 worship → 圣餐/省察 communion/prayer → 回应 response → 差遣 sending`），为自动续播和领诗人排单推荐最顺畅的下一首。

### 第 3 层：准入硬门槛、多目标精排与 80/20 探索
- **神学准入硬门槛**：所有推荐货架硬卡 `theology >= 7.0`；`每周新发现（Discover Weekly）` 硬卡 `theology >= 7.6`；自动剔除用户已屏蔽的乐团/艺人/发行方、已标「不再推荐」的歌、以及连续 `< 30s` 早跳（Early Skip）2 次以上的歌。
- **熟歌与新歌黄金配比**：
  - `每日敬拜混音（Daily Mix 1~3）`：**65% 熟悉常听/同簇代表作 + 35% 同簇未听新歌**，兼顾安全感与新鲜感。
  - `每周新发现（Discover Weekly）`：**100% 该用户未听过的新歌**（`!heard.has(id)`），按 ISO 周（如 `2026-W47`）锁定在云端画像中，并支持手动一键换一批。
- **同音乐人打散与同曲异版去重**：同一货架单音乐人最多 2 首，按 `workKey` 去重避免连推同一首歌的不同翻唱版。

### 第 4 层：动态算法货架与 BaRT 货架排序
- 发现页（`/discover` → `RecoShelves.astro`）：
  1. **为你定制 · 每日敬拜混音 `Daily Mix 1 ~ 3` & `每周新发现 Discover Weekly`**（支持一键播放全部、加入队列、展开 15~20 首完整曲目单及每首歌的白盒推荐理由标签）。
  2. **因为你常听《X》（`because_you_played`）**：基于近期第一强正反馈种子歌展开的协同共现 + 经文近邻歌单。
  3. **常听重温（`on_repeat`）**：跨设备汇总你近期单曲循环、高完播与收藏的诗歌。
  4. **时段与场景货架（`time_context`）**：按本地时间自动切换「晨更灵修（5:00–11:00）」「主日敬拜预备（周五/六/日）」「夜晚安息（20:00–5:00）」「经文深挖宝藏」。
  - 货架上下顺序由用户历史 `shelfStats`（曝光与点击播放比）通过经验贝叶斯 Bandit 动态排序。
- 我的歌单页（`/playlists` → `排单智能补歌`）：
  - 每张非空歌单底部内嵌「✨ 智能推荐下一首（按敬拜流向与全站歌单共现）」，点开即算最搭的 5 首后续诗歌，支持一键试听与「＋ 加进歌单」（加入后自动以新末尾歌曲刷新下一轮建议）。
