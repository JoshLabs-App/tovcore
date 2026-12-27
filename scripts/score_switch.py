#!/usr/bin/env python3
"""评分上线开关（只改 data/score-switch.json，不部署；改完提交 + 部署才在线上生效）。

  python3 scripts/score_switch.py status
  python3 scripts/score_switch.py rollback560      # 一键退回：第一批「只有轻扣分的 560 首」网站改读旧分（gemma）和旧译文
  python3 scripts/score_switch.py restore560       # 一键切回新分：这 560 首改回读 v33r 新分（默认就是这个状态）
  python3 scripts/score_switch.py enable-v33s      # 扣分准确度修正后的重评（trial/results-local/v33s-claude-sonnet/）盖在 v33r 上
  python3 scripts/score_switch.py disable-v33s
  python3 scripts/score_switch.py release-lite144  # 第二批 144 首用新分（现在的状态：它们已随别人的部署上线）
  python3 scripts/score_switch.py hold-lite144     # 把这 144 首撤回到原来的简单评分
  python3 scripts/score_switch.py keep-nogod46 / release-nogod46      # 46 首「无称呼、重扣被拿掉」：保持原分 / 换成 v33s 的分
  python3 scripts/score_switch.py keep-newdrop28 / release-newdrop28  # 28 首这一轮新掉线：沿用上一轮的分 / 换成 v33s 的分

  python3 scripts/score_switch.py enable-v33u / disable-v33u   # 五条新标准（2026-12-23c）重评后的结果（v33u-claude-sonnet/）盖在最上面；46 + 28 首随之放行
  python3 scripts/score_switch.py hide-lite / show-lite        # 没歌词、分是按歌名猜的歌：不显示分数（走「未评」）/ 恢复显示原来的简单评分
  python3 scripts/score_switch.py go-live-std2                 # 上面 enable-v33u + hide-lite 一起开（抽检通过后用）；back-std2 一起关

  python3 scripts/score_switch.py fresh-in-group / no-fresh-in-group    # 同组里新评（v33u）的那条优先于没重评的 / 恢复原来「第一条说了算」
  python3 scripts/score_switch.py release-override / release-restore    # 名单里的歌（z52192）不让已发布批次盖过 v33u / 恢复已发布批次优先

九个开关互不影响；回退的 560 首、撤回的 144 首、保持原分的 46 首和 28 首，在 enable-v33s 时都不会被 v33s 覆盖。一键整体切回上一轮：disable-v33s。说明见 docs/SCORE-SWITCH.md。
"""
import json
import sys
from pathlib import Path

P = Path(__file__).resolve().parent.parent / "data/score-switch.json"
ACTIONS = {"rollback560": ("rollback_light560", True), "restore560": ("rollback_light560", False),
           "enable-v33s": ("use_v33s", True), "disable-v33s": ("use_v33s", False),
           "release-lite144": ("hold_lite_batch", False), "hold-lite144": ("hold_lite_batch", True),
           "release-nogod46": ("keep_live_nogod46", False), "keep-nogod46": ("keep_live_nogod46", True),
           "release-newdrop28": ("keep_v33r_newdrop28", False), "keep-newdrop28": ("keep_v33r_newdrop28", True),
           "enable-v33u": ("use_v33u", True), "disable-v33u": ("use_v33u", False),
           "hide-lite": ("hide_lite_nolyrics", True), "show-lite": ("hide_lite_nolyrics", False),
           "fresh-in-group": ("prefer_v33u_in_group", True), "no-fresh-in-group": ("prefer_v33u_in_group", False),
           "release-override": ("v33u_over_release", True), "release-restore": ("v33u_over_release", False)}
GROUPS = {"go-live-std2": {"use_v33u": True, "hide_lite_nolyrics": True}, "back-std2": {"use_v33u": False, "hide_lite_nolyrics": False}}
d = json.loads(P.read_text())
a = sys.argv[1] if len(sys.argv) > 1 else ""
if a in ACTIONS:
    k, v = ACTIONS[a]
    d[k] = v
    P.write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n")
    print(f"已改 {P.name}：{k} = {v}。要提交并部署网站才在线上生效（本脚本不部署）。")
elif a in GROUPS:
    d.update(GROUPS[a])
    P.write_text(json.dumps(d, ensure_ascii=False, indent=2) + "\n")
    print(f"已改 {P.name}：{GROUPS[a]}。要提交并部署网站才在线上生效（本脚本不部署）。")
elif a != "status":
    sys.exit(__doc__)
print({k: v for k, v in d.items() if not k.startswith("_")})
