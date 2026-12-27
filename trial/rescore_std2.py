# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""五条新标准（校准版本 2026-12-23c，JOSHUA 2026-12-23）之后的重评，结果存 trial/results-local/v33u-claude-sonnet/（v33r / v33s / v33t 全部留档不动）。

「现在线上的分」= v33r，v33s 盖上去（46 + 28 首例外除外，它们仍是 v33r）。受新标准影响的歌：
  A 歌词里找不到任何神的称呼、而且现在没被扣 C5 / C4 的（照经文原文唱 / 只化用「良人」一两个词的歌都在这里），模型重评；
  B 46 + 28 首例外名单（按新标准重评后放行）；
  C 没歌词、补到歌词的（trial/fill_lyrics.py 补到的）按标准新评；
  D 其余歌：不调模型，只用新的程序检查（F1 那一段有「祂」/ 神的作为不记；同一句歌词只算一类加分）重算，有变化的另存。

  uv run trial/rescore_std2.py plan
  uv run trial/rescore_std2.py run [--workers 6]        # A B C：一次 5 首
  uv run trial/rescore_std2.py check [--workers 4]      # 重扣分第二次核对（同订阅 opus；含「重扣被否决时降为轻扣」）
  uv run trial/rescore_std2.py recompute                # D
  uv run trial/rescore_std2.py summary | translate | status
"""
import json
import os
import sys
from pathlib import Path

os.environ["RESCORE_PREFIX"] = "v33u"
sys.path.insert(0, str(Path(__file__).resolve().parent))
import judge_guard as jg  # noqa: E402
import rescore_fix as rf  # noqa: E402
import review_standard as std  # noqa: E402
import rubric_v3 as v3  # noqa: E402

R = std.RESULTS
ROOT = std.ROOT
OUT = R / "v33u-claude-sonnet"
EVAL_Q = R / "rescore-v33u-eval-queue.txt"      # 要调模型的（A B C）
RECOMP = R / "rescore-v33u-recompute.json"      # 只重算的（D）：id -> 原因
PLAN = R / "rescore-v33u-plan.json"
K46 = json.loads((ROOT / "data/score-switch/keep-live-nogod-46.json").read_text())["ids"]
K28 = json.loads((ROOT / "data/score-switch/keep-v33r-newdrop-28.json").read_text())["ids"]
FOUND = ROOT / ".cache/lyrics-fill/found.jsonl"

_orig_lyrics = rf.lyrics_of
_found = {}


def lyrics_of(i):
    if not _found and FOUND.exists():
        for l in FOUND.open():
            d = json.loads(l)
            if d["src"] != "twin":      # 同标题同艺人的另一条记录的歌词不拿来另评（那条自己已有评分）
                _found[d["id"]] = d["lyrics"]
    return _found.get(i) or _orig_lyrics(i)


rf.lyrics_of = lyrics_of


def live_state():
    """现在线上第一批 + 第二批的分对应的结果：v33r，v33s 盖上去（46 + 28 首例外除外）"""
    live = {f.stem: json.loads(f.read_text()) for f in (R / "v33r-claude-sonnet").glob("z*.json")}
    keep = set(K46) | set(K28)
    for f in (R / "v33s-claude-sonnet").glob("z*.json"):
        if f.stem not in keep:
            live[f.stem] = json.loads(f.read_text())
    return live


def penalties(r):
    return [h for h in r["evaluation"]["hits"] if h["code"] not in v3.UNITS]


def plan():
    live = live_state()
    ev, recomp, why = [], {}, {}
    for i in sorted(live, key=lambda x: int(x[1:])):
        r = live[i]
        ly = lyrics_of(i)
        reasons = []
        codes = {h["code"] for h in r["evaluation"]["hits"]}
        if not jg.names_god(ly) and not (codes & {"C5", "C4"}):
            reasons.append("A 歌词无称呼、没被扣 C5 / C4")
        if i in K46 or i in K28:
            reasons.append("B 例外名单")
        if reasons:
            ev.append(i)
            why[i] = reasons
            continue
        keep, drop, _ = jg.filter_hits(r["evaluation"]["hits"], ly)
        if drop:
            recomp[i] = [d["reason"][:40] for d in drop]
    found = {}
    if FOUND.exists():
        for l in FOUND.open():
            d = json.loads(l)
            if d["src"] != "twin":
                found[d["id"]] = d["src"]
    for i in found:
        if i not in live:
            ev.append(i)
            why[i] = ["C 补到歌词，新评 (" + found[i].split(":")[0] + ")"]
    ev.sort(key=lambda i: (not any(x.startswith("B") for x in why[i]), int(i[1:])))   # 例外名单先评
    EVAL_Q.write_text("\n".join(ev))
    RECOMP.write_text(json.dumps(recomp, ensure_ascii=False))
    PLAN.write_text(json.dumps(why, ensure_ascii=False))
    from collections import Counter
    print(f"调模型重评 {len(ev)} 首：{dict(Counter(x[0] for v in why.values() for x in v))}；只重算 {len(recomp)} 首")


def run(workers, max_n=0):
    rf.QUEUE = EVAL_Q
    rf.run(workers, max_n)


def check(workers):
    rf.QUEUE = EVAL_Q
    rf.check(workers)


def c5(workers, model=None):
    """C5 补漏：v33u 里所有「没记 C5、歌词里又没有任何神的称呼」的歌（A、B、C 类）从严再判一次"""
    import second_check as sc
    ids = [f.stem for f in OUT.glob("z*.json") if f.stem not in json.loads(RECOMP.read_text())]
    sc.c5_recheck(OUT.name, workers, ids, model or sc.MODEL)


def recompute():
    """D：不调模型。取现在线上的结果，只用新的程序检查重算，有变化的存到 v33u（meta.std2_recompute 记原因）"""
    live = live_state()
    OUT.mkdir(parents=True, exist_ok=True)
    n = 0
    for i, why in json.loads(RECOMP.read_text()).items():
        f = OUT / f"{i}.json"
        if f.exists():
            continue
        r = json.loads(json.dumps(live[i]))
        ly = lyrics_of(i)
        keep, drop, _ = jg.filter_hits(r["evaluation"]["hits"], ly)
        r["meta"]["std2_recompute"] = {"before": r["total"], "from": "v33s" if (R / "v33s-claude-sonnet" / f"{i}.json").exists() and i not in K46 + K28 else "v33r",
                                       "dropped": [{"code": d["hit"]["code"], "line": d["hit"].get("line", ""), "reason": d["reason"]} for d in drop]}
        r["meta"]["calibration"] = std.CALIBRATION.get("version")
        r["meta"]["judge_dropped"] = (r["meta"].get("judge_dropped") or []) + [{"code": d["hit"]["code"], "line": d["hit"].get("line", ""), "reason": d["reason"]} for d in drop]
        if all(d["hit"]["code"][0] == "R" for d in drop):
            r["meta"]["summary_v2"] = True     # 只是同一句重复加分被去重：一句话评语不用重写
        r["evaluation"]["hits"] = keep
        r["sub"], r["total"] = v3.score(keep)
        f.write_text(json.dumps(r, ensure_ascii=False, indent=2))
        n += 1
    print(f"只重算：写了 {n} 首")


ARCH = R / "v33u1-claude-sonnet"                # 第一版 v33u（2026-12-23 项目管理抽检前）原样留档
REDO_Q = R / "rescore-v33u-redo-queue.txt"
BAD_LYRICS = ROOT / "data/score-switch/filled-lyrics-rejected.json"


def redo_prepare(ids_file):
    """C5 口径改后（JOSHUA 2026-12-23：与神的作为 / 基督加分互斥、祷告文和神专属作为算写明）只重评受影响的歌：
    新记了 C5 的（A/B 610 + 补到歌词 128）；补到的歌词核对不合格的 4 首另摘出（挪出 v33u，走隐藏）。
    第一版 v33u 全部原样复制到 v33u1-claude-sonnet 留档；要重评的结果文件挪走，由 run / check / c5 重新写回 v33u。"""
    import shutil
    if not ARCH.exists():
        shutil.copytree(OUT, ARCH)
        print(f"已留档 {len(list(ARCH.glob('z*.json')))} 首 → {ARCH.name}")
    ids = json.loads(Path(ids_file).read_text())
    bad = json.loads(BAD_LYRICS.read_text())["ids"]
    for i in ids + bad:
        f = OUT / f"{i}.json"
        if f.exists():
            f.unlink()
        for lang in ("en", "zh"):
            t = ROOT / f"data/i18n/eval-{lang}-v33u/{i}.json"
            if t.exists():
                t.unlink()
    REDO_Q.write_text("\n".join(i for i in ids if i not in bad))
    print(f"要重评 {len(ids)} 首（含补到歌词的 {sum(1 for i in ids if i in json.loads(PLAN.read_text()) and any(x.startswith('C') for x in json.loads(PLAN.read_text())[i]))}），摘出错歌词 {len(bad)} 首：{bad}")


def hide():
    """没歌词、只有猜出来的简单评分的歌（nolyrics-lite-targets.json）里，没补到歌词评上分的，名单写到 hide-lite-nolyrics.json；
    网站开关 hide_lite_nolyrics=true 时这些歌不显示分数（走「未评」）。关掉开关就恢复显示原来的简单评分。"""
    t = json.loads((ROOT / "data/score-switch/nolyrics-lite-targets.json").read_text())["ids"]
    done = {f.stem for f in OUT.glob("z*.json")}
    twin, src = set(), {}
    if FOUND.exists():
        for l in FOUND.open():
            d = json.loads(l)
            src[d["id"]] = d["src"].split(":")[0]
    ids = [i for i in t if i not in done]   # 补到歌词但核对不合格的（挪出 v33u 的）自然在里面
    from collections import Counter
    stat = {"目标（没歌词、只有猜的简单评分）": len(t), "补到歌词并按标准新评": len(t) - len(ids),
            "同标题同艺人的另一条记录有歌词（页面显示那一条）": sum(src.get(i) == "twin" for i in ids), "隐藏分数": len(ids),
            "补到歌词的来源": dict(Counter(src[i].split(":")[0] for i in done if i in src))}
    (ROOT / "data/score-switch/hide-lite-nolyrics.json").write_text(json.dumps(
        {"_说明": "没歌词（总表只有占位句或不足 4 行）、只有「简单评分」（小模型按歌名猜的）、也没补到歌词的歌；开关 hide_lite_nolyrics=true 时网站不显示它们的分数（走「未评」），关掉就恢复。2026-12-23 查得。",
         "统计": stat, "ids": ids}, ensure_ascii=False))
    print(json.dumps(stat, ensure_ascii=False))


def compare():
    """v33u 对比现在线上的分（v33r，v33s 盖上去；46 + 28 首例外仍按换分前线上的分）→ markdown 数字"""
    import statistics as st
    from collections import Counter
    live = live_state()
    keep = set(K46) | set(K28)
    plan_ = json.loads(PLAN.read_text()) if PLAN.exists() else {}
    recomp = json.loads(RECOMP.read_text())
    rows = {}
    for f in OUT.glob("z*.json"):
        i = f.stem
        r = json.loads(f.read_text())
        base = json.loads((R / "v33r-claude-sonnet" / f"{i}.json").read_text()) if i in keep else live.get(i)
        rows[i] = (base["total"] if base else None, r)
    P = std.PASS_LINE
    def block(nm, ids):
        ids = [i for i in ids if rows[i][0] is not None]
        if not ids:
            return f"- {nm}：0 首"
        b = [rows[i][0] for i in ids]
        a = [rows[i][1]["total"] for i in ids]
        c5 = sum(any(h["code"] == "C5" for h in rows[i][1]["evaluation"]["hits"]) for i in ids)
        return (f"- {nm}：{len(ids)} 首；平均 {st.mean(b):.2f} → {st.mean(a):.2f}；达线 {sum(x >= P for x in b)} → {sum(x >= P for x in a)}；"
                f"升 {sum(y - x > 0.05 for x, y in zip(b, a))}、降 {sum(y - x < -0.05 for x, y in zip(b, a))}、没变 {sum(abs(y - x) <= 0.05 for x, y in zip(b, a))}；"
                f"掉线（≥7 → <7）{sum(x >= P > y for x, y in zip(b, a))}、爬上 {sum(x < P <= y for x, y in zip(b, a))}；记 C5 {c5} 首")
    evl = [i for i in rows if i not in recomp]
    out = [block("调模型重评（A 无称呼 + B 例外名单 + 补到歌词的）", [i for i in evl if i in plan_ and not any(x.startswith("C") for x in plan_[i])]),
           block("  其中 A 类", [i for i in evl if i in plan_ and any(x.startswith("A") for x in plan_[i])]),
           block("  其中 B 类（46 + 28 首例外名单，放行）", [i for i in evl if i in keep]),
           block("只重算（F1 有祂 / 神的作为不记、同一句只算一类加分）", list(recomp)),
           f"- 补到歌词新评：{sum(1 for i in rows if i in plan_ and any(x.startswith('C') for x in plan_[i]))} 首（平均 {st.mean([rows[i][1]['total'] for i in rows if i in plan_ and any(x.startswith('C') for x in plan_[i])] or [0]):.2f}，达线 {sum(rows[i][1]['total'] >= P for i in rows if i in plan_ and any(x.startswith('C') for x in plan_[i]))} 首）"]
    allr = {i: (r["total"], rows[i][1]["total"] if i in rows else r["total"]) for i, r in live.items()}
    for i in keep:
        if i in rows and i in allr:
            allr[i] = (json.loads((R / "v33r-claude-sonnet" / f"{i}.json").read_text())["total"], rows[i][1]["total"])
    out.append(f"- 第一批 + 第二批全部（{len(allr)} 首）：达线 {sum(a >= P for a, _ in allr.values())} → {sum(b >= P for _, b in allr.values())}；平均 {st.mean(a for a, _ in allr.values()):.2f} → {st.mean(b for _, b in allr.values()):.2f}")
    sc = [r for _, r in rows.values() if "second_check" in r and r["meta"].get("model_mode")]
    chk = [c for r in sc for c in r["second_check"]["checks"]]
    out.append(f"- 二次核对：{len(sc)} 首、重扣分 {len(chk)} 条；成立 {sum(c['verdict'] == 'holds' for c in chk)}、不成立 {sum(c['verdict'] == 'not_holds' for c in chk)}、拿不准 {sum(c['verdict'] == 'unsure' for c in chk)}；去掉 {sum(c['dropped'] for c in chk)} 条；降为轻扣 {sum(1 for c in chk if c.get('downgraded_to'))} 条")
    print("\n".join(out))


def union_queue():
    """summary / translate 要处理 v33u 里全部的歌（重评的 + 只重算的）"""
    ids = [f.stem for f in OUT.glob("z*.json")]
    rf.QUEUE = R / "rescore-v33u-all-queue.txt"
    rf.QUEUE.write_text("\n".join(sorted(ids, key=lambda x: int(x[1:]))))


BEFORE_F3 = R / "v33u-f3c5-before"


def recompute_f3c5():
    """F3 与 C5 同一事实只扣一次（JOSHUA 2026-12-23 夜）：现在线上取用的结果（v33u 盖在 v33s / v33r 上）里同时有 F3 和 C5 的歌，
    只删 F3（不动别的条目），重算分数，存到 v33u（原来就在 v33u 的，原文件先存到 v33u-f3c5-before 留档）。不调模型。"""
    live = live_state()
    cur = dict(live)
    for f in OUT.glob("z*.json"):
        cur[f.stem] = json.loads(f.read_text())
    BEFORE_F3.mkdir(exist_ok=True)
    n = 0
    rows = []
    bad = set(json.loads(BAD_LYRICS.read_text())["ids"])    # 错歌词的歌已摘出，不写回
    for i, r0 in sorted(cur.items(), key=lambda kv: int(kv[0][1:])):
        if i in bad:
            continue
        codes = {h["code"] for h in r0["evaluation"]["hits"]}
        if not ({"F3", "C5"} <= codes):
            continue
        (BEFORE_F3 / f"{i}.json").write_text(json.dumps(r0, ensure_ascii=False, indent=2))
        r = json.loads(json.dumps(r0))
        drop = [h for h in r["evaluation"]["hits"] if h["code"] == "F3"]
        keep = [h for h in r["evaluation"]["hits"] if h["code"] != "F3"]
        why = "F3 与 C5 说的是同一件事（整首没交代「你」是神），同一事实只扣一次，留较重的 C5"
        d = [{"code": h["code"], "line": h.get("line", ""), "reason": why} for h in drop]
        src = "v33u" if (OUT / f"{i}.json").exists() else ("v33s" if (R / "v33s-claude-sonnet" / f"{i}.json").exists() and i not in K46 + K28 else "v33r")
        r["meta"]["f3c5_recompute"] = {"before": r0["total"], "from": src, "dropped": d}
        r["meta"]["calibration"] = std.CALIBRATION.get("version")
        r["meta"]["judge_dropped"] = (r["meta"].get("judge_dropped") or []) + d
        r["evaluation"]["hits"] = keep
        r["sub"], r["total"] = v3.score(keep)
        (OUT / f"{i}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2))
        for lang in ("en", "zh"):    # 评语变了，旧译文作废，translate 会重译
            t = ROOT / f"data/i18n/eval-{lang}-v33u/{i}.json"
            if t.exists():
                t.unlink()
        rows.append((i, src, r0["total"], r["total"]))
        n += 1
    (R / "rescore-v33u-f3c5-ids.json").write_text(json.dumps([x[0] for x in rows]))
    from collections import Counter
    up = sum(1 for x in rows if x[3] > x[2])
    cross = sum(1 for x in rows if x[2] < 7.0 <= x[3])
    print(f"F3+C5 重算：{n} 首（来源 {dict(Counter(x[1] for x in rows))}）；分数上升 {up}，由不达线变达线 {cross}")


if __name__ == "__main__":
    a = sys.argv[1:]
    opt = lambda k, dv: a[a.index(k) + 1] if k in a else dv  # noqa: E731
    c = a[0] if a else ""
    if c == "plan":
        plan()
    elif c == "run":
        run(int(opt("--workers", 6)), int(opt("--max", 0)))
    elif c == "check":
        check(int(opt("--workers", 4)))
    elif c == "compare":
        compare()
    elif c == "c5":
        c5(int(opt("--workers", 4)), opt("--model", None))
    elif c == "redo-prepare":
        redo_prepare(a[1])
    elif c == "redo-run":
        rf.QUEUE = REDO_Q
        rf.run(int(opt("--workers", 6)), 0)
    elif c == "redo-check":
        rf.QUEUE = REDO_Q
        rf.check(int(opt("--workers", 4)))
    elif c == "redo-c5":
        import second_check as sc
        sc.c5_recheck(OUT.name, int(opt("--workers", 4)), REDO_Q.read_text().split(), opt("--model", sc.MODEL))
    elif c == "recompute-f3c5":
        recompute_f3c5()
    elif c == "hide":
        hide()
    elif c == "recompute":
        recompute()
    elif c == "summary":
        union_queue()
        rf.summary()
    elif c == "translate":
        union_queue()
        rf.translate()
    elif c == "status":
        rf.QUEUE = EVAL_Q
        rf.status()
    else:
        sys.exit(__doc__)
