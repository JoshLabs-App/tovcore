#!/bin/bash
# 独立 Worker 联动发布（H4 收口）：被 deploy.sh 在网站发布成功后 source。
# 这几个 Worker 的代码和网站同仓，但网站部署不会带上它们，漏发会让直连域名（tovcore-sync.joshlabs.app）仍跑旧代码（2026-12-23 实际发生过）。
# 规则：自上次发布的提交以来，它依赖的路径有改动才发；没有记录就发一次。上次发布的提交记在 .git/tovcore-worker-deployed.<名字>。
# 发布失败不拦后面的核对，最后由 deploy.sh 按 WORKER_FAIL 一起报错。
# 试跑：DEPLOY_WORKERS_DRYRUN=1 只打印「会发 / 不用发」，不上传、不写记录（测试 web/tests/deploy-workers.test.ts 用它）。
# 需要的变量：COMMON（.git 公共目录）、MAIN（主目录）、COMMIT（本次提交）、WT（临时目录，里面有本次提交的代码）。

deploy_worker() {
  local name=$1 dir=$2; shift 2
  local rec="$COMMON/tovcore-worker-deployed.$name" last
  last=$(cat "$rec" 2>/dev/null)
  if [ -n "$last" ] && git -C "$MAIN" cat-file -e "$last^{commit}" 2>/dev/null && git -C "$MAIN" diff --quiet "$last" "$COMMIT" -- "$@"; then
    echo "（Worker $name 自 ${last:0:9} 没有改动，不用发）"; return 0
  fi
  if [ "${DEPLOY_WORKERS_DRYRUN:-}" = 1 ]; then echo "会发布 Worker：$name"; return 0; fi
  echo "发布 Worker：$name"
  # Worker 包很小，不用给 Pages 大批量上传准备的连接池设置
  if (cd "$WT/$dir" && env -u NODE_OPTIONS npx -y wrangler@4.164.0 deploy); then
    git -C "$MAIN" rev-parse "$COMMIT" > "$rec"; echo "$(date '+%F %T') $COMMIT worker $name ok" >> "$COMMON/tovcore-deploy.log"
  else
    echo "✘ Worker $name 发布失败（网站已发布）：cd $dir && npx wrangler deploy 补发"; WORKER_FAIL=1
  fi
}

deploy_all_workers() {
  WORKER_FAIL=0
  # 顺序：reco → sync → tv-relay（同步网关调推荐服务，被调用方先发；2026-12-23 删号修复也是这个顺序）
  deploy_worker tovcore-reco workers/tovcore-reco workers/tovcore-reco
  # tovcore-sync 还打包了仓库里的这几个文件（import ../../../ 出去的），它们变了也要重发
  deploy_worker tovcore-sync workers/tovcore-sync workers/tovcore-sync v2/shared data/bethel.json data/bethel-switch.json data/youtube.json
  deploy_worker tv-relay workers/tv-relay workers/tv-relay
}
