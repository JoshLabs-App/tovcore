# 仓库地位与开源门禁（2026-12-27 起）

**本仓 JoshLabs-App/tovcore（原 tovcore-oss）是 TovCore 的主仓**：日常开发、PR、CI
都在这里。原私有仓 JoshLabs-App/tovcore-old（原 tovcore）已冻结为数据/密钥备份
（歌词、评分跑批、评鉴引文版、采集草稿、audio-proxy、运营数据），
不再在那里开发，也不删除。

## 部署路线（不变）

- 线上 tovcore.com 由维护者在 Mac 本机直传部署（web/workers 的
  deploy 脚本），不走 GitHub Actions 部署。
- 密钥与账号标识永不进仓：wrangler 配置里是
  `YOUR_CLOUDFLARE_ACCOUNT_ID` / `YOUR_D1_DATABASE_ID` /
  `YOUR_KV_NAMESPACE_ID` / `YOUR_APPLE_TEAM_ID` 占位，部署时在本机
  注入真实值（本地文件/环境变量）。
- CI（`.github/workflows/ci.yml`，免费 Actions）只做门禁扫描与
  web/worker 测试，不部署。

## 提交门禁

每次 push/PR 到 main，CI 先跑 `scripts/check-open-source-gate.mjs`，
命中任一项即红：

- 密钥模式：私钥、GitHub/OpenAI/AWS/Slack token、Bearer、个人
  `tvc_` token、secret/password 字面量赋值；
- 账号标识：Cloudflare account_id、D1 database_id、KV namespace id
  的真实值（占位除外）、Apple Team ID、个人 Gmail；
- B 类内容：现代诗歌歌词全文数据集、和合本新标点文本
  （`cuv-simp.json`）、`audio-proxy` 目录、`.env`/密钥文件。

本地提交前可先跑：`node scripts/check-open-source-gate.mjs`

## 历史同步说明

本仓最初由私有仓 main 导出代码子集（A 类）生成：排除 B 类、
账号标识换占位、叠加 LICENSE/README 等 overlay。迁移完成后开发
直接在本仓进行，不再从私有仓同步代码；私有仓只作备份留存。
歌词仍只经服务端 API 按需提供（带署名、限流），不进仓。
