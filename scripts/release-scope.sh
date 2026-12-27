#!/bin/bash
# 按影响范围发布（JOSHUA 2026-12-24）：被 deploy.sh / site-build.sh / release-pack.sh source。
# 用法：SCOPE=copy|data|page|full|gateway|login|payment|shared cd web && npm run deploy（不写 = full，行为与以前完全一致）
#   轻档 copy（文案/样式）、data（单首歌或单批数据）、page（单个页面 bug）：跳过 V2 全量单测、热更包四组单测+协议契约、速度/版面门禁。
#   重档 gateway / login / payment / shared 和 full：一律全套。不认识的值按 full，并提示（不会让人无意中少测）。
# 无论哪档都不跳：构建曲库 >= 40000 首、.cache 在、只发已提交 main、发布锁、不回滚、类型检查、网站测试、色彩/边界门禁、
#   部署后探活与 check:pack、Worker 联动、release-guard。这些不经过本文件，也没有任何开关。
# 只看计划不执行：SCOPE_PLAN=1 SCOPE=copy bash web/scripts/deploy.sh（也适用 site-build.sh / release-pack.sh），打印后退出，不碰任何东西。
SCOPE_RAW="${SCOPE:-full}"
case "$SCOPE_RAW" in
  copy|data|page) SCOPE_EFFECTIVE=$SCOPE_RAW ;;
  full|gateway|login|payment|shared) SCOPE_EFFECTIVE=full ;;
  *) echo "（SCOPE=${SCOPE_RAW} 不认识，按 full 全套跑）" >&2; SCOPE_RAW=full; SCOPE_EFFECTIVE=full ;;
esac
SCOPE_GATES="v2_full_tests pack_unit_tests perf_gate"
# scope_skips <门禁名>：该档要跳过则返回 0
scope_skips() {
  [ "$SCOPE_EFFECTIVE" = full ] && return 1
  case "$1" in v2_full_tests|pack_unit_tests|perf_gate) return 0 ;; esac
  return 1
}
# scope_plan <脚本名>：打印本档对这个脚本的安排
scope_plan() {
  local script=$1 g
  echo "范围 SCOPE=${SCOPE_RAW}（实际按 ${SCOPE_EFFECTIVE} 跑）· $script"
  case "$script" in
    deploy.sh) g="perf_gate" ;;
    site-build.sh) g="v2_full_tests" ;;
    release-pack.sh) g="pack_unit_tests" ;;
  esac
  for x in $g; do if scope_skips "$x"; then echo "跳过 $x"; else echo "运行 $x"; fi; done
  case "$script" in
    deploy.sh) echo "必跑 曲库>=40000/.cache/已提交main/发布锁/网站测试/老用户升级门禁/用户流程剧本/部署后check:pack/Worker联动（页面探活仍由人在上线后做）" ;;
    site-build.sh) echo "必跑 类型检查/网站测试/色彩与边界门禁/曲库>=40000首/V2类型检查/产物门禁" ;;
    release-pack.sh) echo "必跑 类型检查/线上核验/发布锁" ;;
  esac
}
# SCOPE_PLAN=1：只打印计划就退出（调用方在做任何事之前调用）
scope_plan_exit() { [ "${SCOPE_PLAN:-}" = 1 ] || return 0; scope_plan "$1"; exit 0; }
