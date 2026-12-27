# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""v33u（五条新标准后的重评）分层抽样核对（2026-12-23）：每层随机抽 N 首，把歌词 + 最后的检查点 + 分数给订阅 opus，
让它**不看原评语的理由**、只对着标准判「分数合不合理 / 偏松 / 偏严」并给它认为合理的分数范围；程序再对一遍：分数落在它给的范围里算合理。
结果 json 存 trial/results-local/v33u-audit.json，数字进 docs/RESCORE-STD2-20261223.md。固定随机种子，可复现。

  uv run trial/audit_std2.py run [--per 12] [--workers 3]
  uv run trial/audit_std2.py table
"""
import json
import random
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import judge_guard as jg  # noqa: E402
import review_standard as std  # noqa: E402

R = std.RESULTS
ROOT = std.ROOT
OUT = R / "v33u-audit.json"
SCHEMA = {"type": "object", "properties": {"verdict": {"type": "string", "enum": ["合理", "偏松", "偏严"]},
                                          "low": {"type": "number"}, "high": {"type": "number"}, "why": {"type": "string"}},
          "required": ["verdict", "low", "high", "why"], "additionalProperties": False}
SYSTEM = f"""你是 TovCore 基督教歌评网的独立抽检员。给你一首歌的歌词、程序最后留下的检查点（代号 + 引句，不给理由）和分数，请你按下面的标准自己读歌词，判断这个分数合不合理。

【评分标准】
{(ROOT / "docs/THEOLOGY-RUBRIC.md").read_text()}

{(ROOT / "docs/THEOLOGY-RUBRIC-v3草案.md").read_text()}

{std.calibration_note()}

公式：总分 = 7.0 + 丰富度单元×0.4 − (30 − B − F − C)×0.27（B / F / C 各满 10，扣分按上面的表）。通过线 7.0。
做法：先自己读歌词，判断该扣什么、该加什么，得出你认为合理的分数范围（low–high，宽度不超过 0.8）；再看程序给的分数在不在你的范围里：
在 → 合理；高于 high → 偏松（扣得太少 / 加得太多）；低于 low → 偏严。why 一句话写最关键的依据（引歌词原句）。只输出 JSON，符合 Schema：
{json.dumps(SCHEMA, ensure_ascii=False)}"""


def strata():
    """每层的候选 id 列表：层名 -> [id]"""
    plan = json.loads((R / "rescore-v33u-plan.json").read_text())
    recomp = json.loads((R / "rescore-v33u-recompute.json").read_text())
    live = {}
    for d in ("v33r-claude-sonnet", "v33s-claude-sonnet"):
        for f in (R / d).glob("z*.json"):
            live[f.stem] = json.loads(f.read_text())
    out = {k: [] for k in ("A1 无称呼歌 → 新扣了 C5", "A2 无称呼歌 → 没扣 C5，仍达线", "B 46 + 28 首例外名单，新结果", "C 补到歌词新评（lrclib / LRC）", "D1 同一句重复加分 → 去重", "D2 F1 有「祂」/ 神的作为 → 不记")}
    for f in sorted((R / "v33u-claude-sonnet").glob("z*.json")):
        i = f.stem
        r = json.loads(f.read_text())
        codes = {h["code"] for h in r["evaluation"]["hits"]}
        if i in recomp:
            dr = r["meta"].get("std2_recompute", {}).get("dropped", [])
            out["D2 F1 有「祂」/ 神的作为 → 不记" if any(x["code"] == "F1" for x in dr) else "D1 同一句重复加分 → 去重"].append(i)
        elif i in plan and any(x.startswith("C") for x in plan[i]):
            out["C 补到歌词新评（lrclib / LRC）"].append(i)
        elif i in plan and any(x.startswith("B") for x in plan[i]):
            out["B 46 + 28 首例外名单，新结果"].append(i)
        elif "C5" in codes:
            out["A1 无称呼歌 → 新扣了 C5"].append(i)
        elif r["total"] >= 7.0:
            out["A2 无称呼歌 → 没扣 C5，仍达线"].append(i)
    return out


def strata_redo():
    """C5 口径改后重评的歌（2026-12-23 晚）：祷告文类 15、雅歌情歌类 15、原来误伤的 5、原来 C5 和神的作为加分同时有的自相矛盾类 10、其余随机 15"""
    import rescore_std2 as r2
    D = R / "v33u-claude-sonnet"
    redo = [i for i in (R / "rescore-v33u-redo-queue.txt").read_text().split() if (D / f"{i}.json").exists()]
    old = R / "v33u1-claude-sonnet"
    EX = jg.C5_EXCLUDES
    pray = re.compile(r"求你|愿你|赐福|保佑|祷告|祈求|求祢|愿祢|Lord, |Father, |Jesus, |God, |Please ")
    song = re.compile(r"良人|佳偶|我心所爱|百合花|雅歌|my beloved|beloved", re.I)
    bad5 = ["z52173", "z16200", "z52132", "z39952", "z1187"]
    out = {"祷告文类": [], "雅歌情歌类": [], "原来误伤的 5 首": [i for i in bad5 if (D / f"{i}.json").exists()], "原来 C5 与神的作为加分自相矛盾": [], "其余重评的": []}
    for i in redo:
        if i in bad5:
            continue
        ly = r2.lyrics_of(i)
        oc = {h["code"] for h in json.loads((old / f"{i}.json").read_text())["evaluation"]["hits"]} if (old / f"{i}.json").exists() else set()
        if "C5" in oc and oc & EX:
            out["原来 C5 与神的作为加分自相矛盾"].append(i)
        elif song.search(ly):
            out["雅歌情歌类"].append(i)
        elif pray.search(ly) and len(pray.findall(ly)) >= 3:
            out["祷告文类"].append(i)
        else:
            out["其余重评的"].append(i)
    return out


def run_redo(workers):
    import local_run
    import rescore_std2 as rf
    gen = local_run.make_generator("claude:opus", SYSTEM, SCHEMA)
    rnd = random.Random(20261224)
    want = {"祷告文类": 15, "雅歌情歌类": 15, "原来误伤的 5 首": 5, "原来 C5 与神的作为加分自相矛盾": 10, "其余重评的": 15}
    picks = {k: (v if k == "原来误伤的 5 首" else rnd.sample(v, min(want[k], len(v)))) for k, v in strata_redo().items()}
    out = R / "v33u-audit-redo.json"
    res = json.loads(out.read_text()) if out.exists() else {}

    def one(arg):
        k, i = arg
        if i in res:
            return
        r = json.loads((R / "v33u-claude-sonnet" / f"{i}.json").read_text())
        ly = rf.lyrics_of(i)
        old = R / "v33u1-claude-sonnet" / f"{i}.json"
        user = (f"歌名：{r.get('title', '')}\n\n歌词：\n{ly}\n\n程序留下的检查点：\n" +
                "\n".join(f"- {h['code']}｜{h.get('line', '')}" for h in r["evaluation"]["hits"]) + f"\n\n程序给的分数：{r['total']}")
        for attempt in range(3):
            try:
                j = json.loads(re.search(r"\{.*\}", gen(user, attempt), re.S).group(0))
                j.update({"score": r["total"], "stratum": k, "title": r.get("title", ""), "hits": [f"{h['code']}:{h.get('line', '')[:12]}" for h in r["evaluation"]["hits"]],
                          "before": json.loads(old.read_text())["total"] if old.exists() else None})
                j["ok_by_range"] = j["low"] - 0.05 <= r["total"] <= j["high"] + 0.05
                res[i] = j
                return
            except Exception as e:
                print(i, "出错", str(e)[:80], flush=True)

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, [(k, i) for k, v in picks.items() for i in v]))
    out.write_text(json.dumps(res, ensure_ascii=False, indent=1))
    table(out)


def run(per, workers):
    import local_run
    import rescore_std2 as rf   # 补到的歌词（lrclib / LRC）也要能读到
    gen = local_run.make_generator("claude:opus", SYSTEM, SCHEMA)
    rnd = random.Random(20261223)
    picks = {k: rnd.sample(v, min(per, len(v))) for k, v in strata().items()}
    res = json.loads(OUT.read_text()) if OUT.exists() else {}

    def one(arg):
        k, i = arg
        if i in res:
            return
        r = json.loads((R / "v33u-claude-sonnet" / f"{i}.json").read_text())
        ly = rf.lyrics_of(i)
        user = (f"歌名：{r.get('title', '')}\n\n歌词：\n{ly}\n\n程序留下的检查点：\n" +
                "\n".join(f"- {h['code']}｜{h.get('line', '')}" for h in r["evaluation"]["hits"]) + f"\n\n程序给的分数：{r['total']}")
        for attempt in range(3):
            try:
                j = json.loads(re.search(r"\{.*\}", gen(user, attempt), re.S).group(0))
                j["score"] = r["total"]
                j["stratum"] = k
                j["title"] = r.get("title", "")
                j["hits"] = [f"{h['code']}:{h.get('line', '')[:12]}" for h in r["evaluation"]["hits"]]
                j["ok_by_range"] = j["low"] - 0.05 <= r["total"] <= j["high"] + 0.05
                res[i] = j
                return
            except Exception as e:
                print(i, "出错", str(e)[:80], flush=True)

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, [(k, i) for k, v in picks.items() for i in v]))
    OUT.write_text(json.dumps(res, ensure_ascii=False, indent=1))
    table()


def table(path=None):
    res = json.loads((path or OUT).read_text())
    from collections import Counter, defaultdict
    by = defaultdict(list)
    for i, j in res.items():
        by[j["stratum"]].append((i, j))
    print("| 层 | 抽样 | 合理 | 偏松 | 偏严 |\n|---|---|---|---|---|")
    tot = Counter()
    for k, v in sorted(by.items()):
        c = Counter(j["verdict"] for _, j in v)
        tot.update(c)
        print(f"| {k} | {len(v)} | {c['合理']} | {c['偏松']} | {c['偏严']} |")
    n = sum(tot.values())
    print(f"| 合计 | {n} | {tot['合理']} ({tot['合理'] / n:.0%}) | {tot['偏松']} ({tot['偏松'] / n:.0%}) | {tot['偏严']} ({tot['偏严'] / n:.0%}) |")


if __name__ == "__main__":
    a = sys.argv[1:]
    opt = lambda k, dv: a[a.index(k) + 1] if k in a else dv  # noqa: E731
    if a and a[0] == "run":
        run(int(opt("--per", 12)), int(opt("--workers", 3)))
    elif a and a[0] == "redo":
        run_redo(int(opt("--workers", 3)))
    elif a and a[0] == "table":
        table()
    else:
        sys.exit(__doc__)
