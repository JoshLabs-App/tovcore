# 删除账号（体检 H2，2026-12-23，已上线）

上线情况见 `docs/HANDOFF.md` 当前状态。上线顺序 tovcore-reco → tovcore-sync + 网站；真实账号走一遍删号没做（没有测试邮箱），只有测试覆盖。

代码：`workers/tovcore-sync/src/account-delete.ts`（入口 `deleteAccountCore` 在 `auth.ts`，定时补删在 `index.ts` 的 `scheduled`）；测试：`workers/tovcore-sync/tests/account-delete.test.ts`、`workers/tovcore-reco/tests/purge.test.js`。

## 决定（JOSHUA 授权项目管理，2026-12-23）

- 维基修改历史三张表（`tovcore_lyric_revs`、`tovcore_ppt_revs`、`tovcore_revisions`）和举报记录（`tovcore_revision_reports`）：内容保留，只抹署名和账号关联。署名写 `弟兄姊妹`（表结构里 `author_name` 的默认值），用户号写固定占位 `deleted-user`（`user_id` 列不允许为空，不改库结构）。`tovcore_revision_reports` 主键含用户号，同一条修改上若已有别的已删号用户的匿名举报会撞主键：撞上的那条（重复举报）直接删掉。
- 其余含个人数据的表整行删除：`tovcore_editor_trust`、`tovcore_limit_requests`、`tovcore_submissions`、`tovcore_community_song_reports`、`tovcore_group_sessions`（按 `owner_user_id`）、`tovcore_mcp_proposals`、`tovcore_mcp_tokens`（这张表是用到时才建的，没建过就跳过）、`tovcore_tv_logins`（电视配对，已批准未领走的行记着账号，6 位配对码改动后补进来）。
- 已删号用户留在库里的旧数据：只数、不清（2026-12-23 导出副本的数见下）。

## 流程（每一步都可重跑）

1. 标「删除中」（已在删除中不改时间戳）并吊销登录；2. 删 R2 文件；3. 删库里的个人数据（一个事务）；4. 清推荐画像，返回失败就停在这里、账号保持「删除中」，接口回 502 `reco_purge_*`；5. 最后才删账号行。
定时任务（每小时，随 `tovcore-sync` 已有的 `5 * * * *`）把停在「删除中」超过 1 小时的账号接着删完，每轮最多 10 个；没有用户的登录时现签 5 分钟的短期令牌去清推荐画像。

## 没处理的表（有用户号但这次不删，原因）

`tovcore_banned_users`（删了等于解封）、`tovcore_admin_edits` / `tovcore_song_hidden` / `tovcore_artist_recommend` / `tovcore_song_recommend`（管理员操作记录，非普通用户数据）、`tovcore_otp_codes`（只有邮箱，短期过期）、`tovcore_community_songs`（原有逻辑：上传下架并解除关联）。表清单守卫测试会在新增带用户号的表而没进清单时报错。
推荐画像只清登录账号的那一条；设备上的匿名画像服务端不知道对应关系，没清。

## 历史残留（2026-12-23 导出副本，只读计数）

全库每张带用户号的表里，属于已不存在用户号的行数和涉及用户号数都是 0（现存账号 9 个）；合计不同的已不存在用户号 0 个。
