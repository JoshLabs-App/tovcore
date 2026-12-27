# TovCore 架构（2026-10-06 定，见 DECISIONS D-19）

和 ChatGPT 四轮讨论后整理的结论（过程见 `ARCH-ChatGPT讨论.md`）。Josh 2026-10-06 确认采用。

## 一句话
Postgres 管真相，Cloudflare 管边缘和异步，AI 管评鉴（离线批量），R2 管文件，API 管业务规则。数据核心：**Song → SongVersion → 评鉴 / 版权 / 歌词 / 标签 / 经文**。

## 技术栈
| 层 | 选择 | 备注 |
|---|---|---|
| 网站 | Astro（SSR）+ React 岛屿组件，部署 Cloudflare Workers | 内容页为主、SEO 第一；不选 Next.js（Cloudflare 上要 beta 的 vinext） |
| API | Cloudflare Workers + Hono，独立业务层 | Web、App、投影共用；前端不直连数据库 |
| 数据库 | Supabase Postgres（共用项目里的独立表 + 迁移记录表） | 用 `~/bin/db_migrate.sh` 迁移；第一阶段 supabase-js，暂不上 Hyperdrive |
| 登录 | Supabase Auth + Google（共用 JoshLabs OAuth 专案） | 权限服务器判断 + RLS 双保险；service role key 只在 Worker secrets |
| 搜索 | Postgres pg_trgm + 写入时 OpenCC 生成简 / 繁 + 拼音字段 | 不搜歌词全文；SearchService 抽象，以后可换 Meilisearch |
| 文件 | R2（按惯例一个项目一个桶，子域名挂 joshlabs.app） | 用户上传歌词 / 原创文件、以后的投影资源 |
| AI 评鉴 | Claude，Prompt Caching（标准 + 规则 + JSON Schema 放前面）+ Batch API | 本机命令行建 Evaluation Run 提交批次；结构化 JSON → 校验 → **后端算总分** |
| 日常任务 | Cloudflare Queues（小任务）/ Workflows（长流程） | 一次性大批量走本机 + Batch |
| App（阶段 2） | 原生：iOS Swift / 安卓 Kotlin；歌曲资料读 /app/*.json，用户数据直连 Supabase（D-69，接口见 docs/APP-API.md） | 和 AskBible、听到一致（D-41，原写 Expo 已改）；iOS 代码 ios/ |

## 数据模型（第一阶段）
- **必须做**：songs、song_versions、song_aliases、people、song_people（作词 / 作曲 / 译词 / 编曲）、publishers、rights_holders、rights_policies、song_version_rights、lyrics、lyric_uploads、copyright_claims、takedown_actions、repeat_infringer_records、legal_contacts、evaluation_standards、evaluation_runs、theology_evaluations、theology_evaluation_items、evaluation_scriptures、song_reactions（点赞 / 收藏 / 我们教会在唱，一人一首每种一条，D-26）、reviews、objections（指到具体评鉴小项，有状态）、tags、song_version_tags、scriptures（书卷 / 章 / 节标准化）、song_version_scriptures、sources、external_references、revisions、proposals、moderation_actions、users / profiles。
- **建空表留位**：organizations、organization_members、licenses、license_grants、playlists、playlist_items、worship_events、worship_event_songs、usage_records、projection_themes、projection_documents。
- **不做**：排练、实时协作、设备配对、AirPlay、CCLI API。
- 规则：神学评鉴、版权、歌词、标签、经文绑 SongVersion；作者、历史绑 Song；歌单项指向 SongVersion；**调号放歌单 / 聚会歌曲上**。每个 AI 结果记标准版本、提示词版本、模型、输入哈希、Evaluation Run。所有外部资料留来源。
- 完整字段级 SQL 草稿在 ChatGPT 对话第二轮，建表时取。

## 关键机制
- **全网收录**：发现 → 候选 → 实体匹配（≥90 分自动合并，70–89 人工，<70 新候选；AI 不直接决定合并）→ 发布。置信度分来源 / 实体 / 每个字段。**全量建立、分级发布**：低置信度条目可存在但 `noindex`，修正后再放出。先 100 → 1,000 → 5,000 小批验证。
- **AI 评鉴**：固定模型快照 + 提示词版本 + 标准版本 + 歌词预处理 + temperature 0；只在异常时二次评鉴，仍不一致转人工；抽检普通 1–2%、低置信度 5–10%、高争议 20–100%；同输入哈希不重跑，只有标准升版才全库重跑。
- **版权**：显示权限 = 版权方 Policy + 当前投诉状态 + 下架状态；投诉一到自动冻结。法律流程按法域配置（美国 DMCA / 加拿大 notice-and-notice），上线前律师梳理。
- **反作弊**：新号低权重、行为异常后台标记；（D-26 后用户不打星，这条只适用以后若再有评分类功能）0–4 人不显示平均分，5–19 显示并标人数，≥20 正常；永远显示人数。
- **SEO**：`/zh-hans/songs/<slug>--<短ID>` + `/zh-hant/...` + hreflang + canonical；歌曲页是资料页而非 AI 内容页；sitemap 分文件只收可索引页；JSON-LD 用 MusicComposition + BreadcrumbList，不编造数据。
- **措辞**：页面写「TovCore 神学评鉴 · 由评鉴模型按公开标准 v1.0 评出」（对外不写「AI」，D-27）+「查看评鉴依据」。
- **公信力红线**：商业关系（授权费、订阅）不影响评鉴和搜索排名；Editorial（评鉴）与 Worship（歌单、投影）两块产品逻辑分开。

## 路线图
1. **阶段 1 歌评库（约 8–12 周）**：搜索、歌曲 / 作者 / 出版方 / 经文 / 主题页、AI 神学评鉴、三项用户评分、短评、异议、维基共编、歌词上传 + 版权投诉、来源、繁简、版本关系、登录。完成标准见 ARCH-ChatGPT讨论.md 第四轮。
2. **阶段 2 App + 投影**：收藏、歌单、共享（**选歌管理以 App 为主**，D-20）；**网页投影模式**（教会电脑浏览器全屏 + 手机遥控）优先，PPTX 导出其次；授权判断走 `canProject()` 规则函数。
3. **阶段 3 敬拜工作流**：教会 / 团队、角色、聚会、调号、备注、排练、使用记录。
4. **阶段 4 授权平台**：出版方后台、授权 API、CCLI、自动报告。

收费设想：网站免费；App 免费增值；教会 / 团队按组织订阅（价格待验证）。

## 个性化推荐（设计稿，D-225 / D-260 / D-261；未定项见 OPEN-ITEMS O-147、O-148）

按「放着听」设计：推荐主要用在连续播放（放完自动接），首页「为你推荐」、歌曲页「相似的歌」用同一套排序。全跑在现有 Supabase，不加服务器。

1. **信号**：事件表 + 一个批量上报接口（照听歌统计 D-244，约 30 秒或换歌时报一次）。强正分：收藏 / 多听 / 加歌单 / 重复听 / 播放中点进歌曲页；弱正分：听完（放着听什么都会听完）；主要负分：主动按下一首（含锁屏 / 耳机），按得越早扣越多；硬排除：不再听 / 屏蔽音乐人。暂停不算负分。要记下是哪个入口放的（推荐 / 电台 / 歌单 / 搜索），只有推荐和电台里跳过才算「推错了」。
2. **歌曲特征**：情绪 / 能量 / 曲风（style-taxonomy.json）+ 节期专用标记（D-261）+ 主题 / 场景 / 音乐人 / 语言 / 快慢投票 + 歌单共现 + 同一首歌的不同版本归成一组。
3. **口味画像**：每次操作当场更新各特征的分数，14 天半衰；语言偏好单独算（几乎当硬条件用）；按时段分开记（早上 / 晚上可能听不同的能量），数据够了才启用。
4. **排序**：口味匹配 + 相似的人在听 + 热度，约 15% 留给没听过的类型。硬条件：神学分 ≥ 7、本平台能播放、不在节期外放节期专用歌、同音乐人 10 首最多 2 首、同一首歌的不同版本不连着出、最近放过的冷却一段时间（多听的除外）。
5. **当场调整**：同一次播放里同类连跳两首，接下来换方向；听完一首爱听的，下一首往它靠。
6. **透明可改**：每条推荐能看「为什么推荐」；「我的」里能看、能改自己的口味。
7. **持续优化**：每天算一次推荐来源的听完率、早跳率、每次连续听几首、7 天回来率；改权重先给一半用户试，数字好了再全开。

### 回归清单（第 12 步，安卓；iOS / 网站同步后照这份逐条过）

自动（每次改推荐代码都跑）：
- 单元测试：`cd android && ./gradlew :app:testDebugUnitTest --tests 'com.tovcore.app.data.*' --offline`（2026-10-09 共 54 个）。
- 看事件：`adb logcat -s TovReco`（每条一行：类型 歌曲 原因 入口）。

真机逐条（✅ = 已在三星验过，日期）：
1. 首页电台卡 → 进电台页，默认「慢歌」；接下来 10 首都是慢歌（D-274）。 ✅ 2026-10-09（JOSHUA）
2. 切「快歌」→ 当前这首照放，接下来换成快歌，提示「后面换成快歌」；切回慢歌同理。 ✅ 2026-10-09（JOSHUA）
3. 慢歌路线里标一首「快歌」→ 票数变；票有胜负后这首不再进慢歌路线（全站共享）。 ✅ 2026-10-09（JOSHUA）
4. 耳机 / 锁屏下一首 → `USER_SKIP … MEDIA_SESSION`；App 里下一首 → `IN_APP`。✅ 2026-10-09（耳机）
5. 后台跳 YouTube、音源失败、点队列别的歌 → `PLAY_END`，不扣分。
6. 电台连跳两首 → 后面自动换一批。
7. 剩 2 首自动补；别的歌单最后一首剩 20 秒接上电台（慢歌）。
8. 「⋮」→ 标记歌曲用途 → 圣诞专用 → 再打开显示已标 → 清除。✅ 2026-10-09
9. 调整电台（语言 / 主题 / 方式）→ 只换后面的歌。
10. 飞行模式放电台：只挑已缓存的 mp3，不连着报错（D-275）。2026-10-09 修之前复现过连错三首后停住。
11. 断网改标记 → 联网回 App → 库里是断网时改的（D-273）。
12. 联网放歌 5 分钟内事件上库：`select count(*) from tovcore_reco_seen` 涨（D-275）。
13. 两台设备：A 学的口味 / 节期票，B 开 App 拉回（要第二台安卓或等 iOS）。
14. 强退 App 重开：队列、电台、路线、入口都还在。

每周观察（几十个用户，不求显著，只找明显不对）：
`source ~/.config/supabase/tgobadhdylarhssudplc.env && psql "$DATABASE_URL" -f scripts/reco-weekly.sql`
看推荐跳过率 vs 全部跳过率、听完率、新歌占比、一场平均分钟、调整电台次数、推荐里最常被跳的歌。服务器只有按天汇总，「10 秒内早跳率」本机才有，暂不看。

## 维基式资料修改（D-303 实现设计稿，2026-10-10，待 JOSHUA 过目）

### 一张表记所有修改：`tovcore_revisions`
| 列 | 说明 |
|---|---|
| `id` | 自增 |
| `batch_id` | uuid；一次提交（含整张专辑一起改）共用一个，可整批退回 |
| `target_kind` | `song` / `album` / `artist` |
| `target` | 歌曲编号；专辑 = `音乐人\u0001专辑名`；音乐人 = 规范名 |
| `field` | 见下表，按 target_kind 白名单校验 |
| `value` | jsonb；`null` = 回到原始资料 |
| `prev` | jsonb；写入时页面上看到的值（只给「修改历史」显示用） |
| `user_id` | 谁改的（`on delete set null`，作废要在删号前做，见下） |
| `author_name` / `is_admin` | 历史里显示 |
| `reason` | 选填 |
| `created_at` | |
| `voided_at` / `voided_by` / `void_reason` | 作废（`user_banned` / `report_auto` / `admin`） |

**生效规则（三端 + 网站同一条）**：每个 (target_kind, target, field) 取**最新一条未作废**的修订；没有 = 原始资料。
- **退回到某一版** = 再插一条新修订，值抄那一版（历史保持一条直线，像维基；不改旧行）。
- **删 / 封用户**（D-303）= 他所有修订 `voided_at = now()`；每一项自动落回「他之前那一版」，他之后别人的修改仍是最新一条、不受影响。不用逐项算。
- 用户表加 `tovcore_banned_users`（封禁后不能再写）；删号前先跑作废。

### 能改的字段
| target_kind | field | 值 |
|---|---|---|
| song | `title` `artist` `lyricist` `composer` | 文字 ≤200 |
| song | `album` | 文字数组（一首可在多张专辑） |
| song | `year` | 整数 1700–今年 |
| song | `lang` `tempo` `era` `style` | 只能选现有选项（风格用 `data/style-taxonomy.json`，年代用 ERAS） |
| song | `scripture` `theme` `scene` | 数组；主题 / 场景用 `data/taxonomy.json` 选项，经文校验书卷章节格式 |
| song | `hidden` | 只管理员（并入 D-283 下架） |
| album | `title`（改专辑名）、`hidden`（只管理员） | |
| artist | `name`（改音乐人名）、`hidden`（只管理员） | |

**整张专辑一起改**：不单独存「专辑级」资料，展开成这张专辑每首歌各一条修订、同一个 `batch_id`。这样单首的规则不用变，后来有人单改一首也能盖过。

### 接口（Supabase RPC，全部 security definer）
- `tovcore_revisions_current()`：所有人可读，只返回**当前生效**的值（一行一个 target+field），三端启动时拉、网站部署前拉。
- `tovcore_revisions_history(kind, target)`：某首歌 / 专辑 / 音乐人的完整历史（含已作废，标出来）。
- `tovcore_revise(p_items jsonb, p_reason text)`：登录用户写；一次多条同一 batch；校验白名单、值格式、限频、是否封禁。
- 管理员：`tovcore_revision_restore(rev_id)`（退回到那一版 = 插新行）、`tovcore_revision_void_batch(batch_id)`、`tovcore_user_ban(user_id)`（封 + 作废全部）。

### 旧表怎么并
- `tovcore_admin_edits`（D-299）→ 迁成修订：`song_title`→song.title、`album_rename`→album.title、`artist_rename`→artist.name、`hide_*`→hidden=true；`tovcore_song_hidden`（D-283）→ song.hidden。迁完旧 RPC 改成读新表的兼容壳，三端都换到新接口后再删。
- 三端「盖改动」模块（iOS `Model/AdminEdits.swift`、安卓 `data/AdminEdits.kt`、网站 `lib/admin-edits.ts`）扩成「盖修订」，同一批测试用例补上新字段。
- `data/song-fixes.json`（D-281 人工采纳）：已采纳的转成修订（作者记 JOSHUA），以后不再写这个文件。
- **D-281 提错**：歌曲那几项（标题 / 音乐人 / 作词 / 作曲 / 专辑 / 经文 / 年份）的提错框改成「直接改」表单；音乐人介绍 / 成立年份 / 地区等**不在 D-303 可改范围**，仍走提错 + 人工采纳；已有的支持 / 反对 / 举报保留成每条修订下的讨论。
- **D-222 快慢投票**：建议保留投票（一点就投，门槛低），作为「没人直接改时」的默认；有人直接改了快慢就以修订为准，投票仍然记着给电台算「有争议」（D-279 第 4 步）。

### 防乱改 / 防广告机（D-309 已定）
- 不用人机验证、不限定 Google / Apple（国内用不了），邮箱验证码登录也能改。
- `tovcore_revise` 里依次检查：封禁 → 内容过滤（网址 / 电话 / 微信 / QQ / Telegram / 「加我」类，命中拒绝，放宽用户也查）→ 限频（每小时 30、每天 200；注册不满 24 小时每天 10；放宽用户跳过）→ 大改动（注册不满 3 天且改动面目全非 / 长度暴增 → 写入但 `status = 'held'` 不生效，放宽用户跳过）。生效规则改为「最新一条未作废且非 held」。
- 举报：一条修订 3 个不同用户举报 → 自动作废 + 管理员通知。
- **申请放宽**：
  - 表 `tovcore_editor_trust`（user_id、`unlimited`、approved_by、approved_at）；`tovcore_limit_requests`（id、user_id、message ≤200、status pending / granted / denied、created_at、handled_at）。
  - RPC：`tovcore_limit_request(msg)`（超额时提示条上的按钮调，同一人只留一条待处理）；管理员 `tovcore_limit_requests_pending()` 返回用户名、注册时间、总修改数、最近 20 条修改（字段 / 旧值 / 新值 / 时间）；`tovcore_limit_grant(user_id)`、`tovcore_limit_deny(request_id)`。
  - App：超额时提示「今天的修改次数已用完」+「申请放宽」；管理员「我」页有「放宽申请（N）」，点进去看信息和最近修改，一键放宽 / 拒绝。held 的修订也在这里一起列出（采纳 / 丢弃）。
- 网站：部署前只盖「账号满 3 天或已放宽」的修订；修改历史页 `noindex`。
- 清理：封号 = 全部作废；管理员「最近修改」列表，新账号标黄，可一键封号。

### 网站什么时候看到
App 拉到就生效、自己改的当场盖。网站是构建时盖（同 admin_edits），**要等下次部署**才看到——见 OPEN-ITEMS。

### 已建（2026-10-10，迁移 `20261010140000_tovcore_revisions.sql`，已执行）
- 表：`tovcore_revisions`、`tovcore_revision_reports`、`tovcore_banned_users`、`tovcore_editor_trust`、`tovcore_limit_requests`。旧 D-283 下架 1 首已迁进来。
- 读：`tovcore_revisions_current(p_site)`（网站部署传 true）、`tovcore_revisions_history(kind, target)`、`tovcore_my_edit_limits()`。
- 用户写：`tovcore_revise(p_items, p_reason)`，`p_items = [{k, t, f, v, p}]`（对象种类 / 对象 / 字段 / 新值 / 页面原值），一次最多 60 项；**限额按「提交次数」算**（一次提交 = 1 条，整张专辑一起改也是 1 条）。出错抛错误码：`not_signed_in` `banned` `too_many_items` `bad_field` `bad_value` `admin_only` `spam` `rate_limited_hour` `rate_limited_day`。`tovcore_revision_report(id)`、`tovcore_limit_request(msg)`。
- 管理员：`tovcore_revisions_recent(n)`、`tovcore_revision_restore(id)`、`tovcore_revision_reset(kind, target, field)`、`tovcore_revision_void_batch(batch)`、`tovcore_revision_decide(id, accept)`、`tovcore_user_ban(user, reason)` / `tovcore_user_unban(user)`、`tovcore_limit_requests_pending()` / `tovcore_limit_grant(id)` / `tovcore_limit_deny(id)`。管理员调 `tovcore_revise` 自动免限额、可改 hidden。
- 旧接口 `tovcore_hidden_songs` / `tovcore_song_hide` / `tovcore_song_unhide` / `tovcore_admin_edits_all` / `tovcore_admin_edit_put` / `tovcore_admin_edit_del` 已改成读写新表，已发布的 App 和 harvest 脚本照常用；旧表 `tovcore_admin_edits` / `tovcore_song_hidden` 不再写，三端换完后删。
- 专辑对象的 target = `音乐人 + chr(1) + 专辑名`。
- 已知局限：「大改动」比的上一版，库里没修订时用客户端传来的页面原值 `p`（服务器没有原始目录），改过的客户端能绕过——主要靠内容过滤 + 限频 + 封号兜底。
- 验证：事务里模拟新号 / 老号 / 管理员走了一遍（广告拒绝、hidden 仅管理员、第 11 条限额、申请→放宽后不限、大改动 held→采纳、封号后落回上一版、网站只算满 3 天、旧接口下架 / 改名 / 恢复），全部符合后回滚，再正式执行。

### 实现顺序
1. 迁移：建表 + RPC + 把 admin_edits / song_hidden / song-fixes 迁进来（`~/bin/db_migrate.sh`）；
2. iOS：盖修订模块 + 测试 → 歌曲页「改资料」表单（分组、选项型用选择器）→「修改历史」→ 专辑整张改 → 管理员退回 / 封号；
3. 安卓同步；4. 网站同步（部署前 `harvest/revisions.py` 拉 → `data/revisions.json`）。
