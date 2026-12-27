# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""扣分准确度修正后的第二轮重评（2026-12-23 抽检：第一批 9,396 首里扣分有误的占不小）。

只重评受影响的那几类（第一批 v33r-claude-sonnet 里）：
  A 掉线且只有 F1 / C1 / C2 / B1 / B2 轻扣分的；B 带重扣分（B3 B4 F2 F3 F4 C3 C4 C5）的；
  C 入库前检查（trial/judge_guard.py）会删条目的（自相矛盾、比喻 / 祷告当教义、F1 那段其实有神、C5 歌词其实有称呼、串题引句）；
  D 经文简写被误删的（腓立比 3:14 等）。第二批简单评分 144 首同样按这几类挑。
新结果存 trial/results-local/v33s-claude-sonnet/，v33r-claude-sonnet/ 原样留档不动；网站现在不读 v33s（要切换见 docs/SCORE-SWITCH.md）。

  uv run trial/rescore_fix.py plan                  # 排名单 → rescore-fix-queue.txt + rescore-fix-plan.json
  uv run trial/rescore_fix.py run [--workers 6] [--max N]
  uv run trial/rescore_fix.py check [--workers 4]   # 重扣分的第二个模型核对（second_check.py）
  uv run trial/rescore_fix.py summary               # 删过条目的歌，一句话评语按最后留下的条目重写
  uv run trial/rescore_fix.py translate             # 评语译文 → data/i18n/eval-{en,zh}-v33s/
  uv run trial/rescore_fix.py status | compare
"""
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import claude_eval as ce  # noqa: E402
import cloud_eval  # noqa: E402
import judge_guard as jg  # noqa: E402
import review_standard as std  # noqa: E402
import rubric_v2 as v2  # noqa: E402
import rubric_v3 as v3  # noqa: E402
import rescore_unified as ru  # noqa: E402  先导入：它导入时会把 v2.PREFIX 设成 v33r，下面再设回 v33s

ROOT = std.ROOT
R = std.RESULTS
PREFIX = os.environ.get("RESCORE_PREFIX", "v33s")   # v33u = 2026-12-23 五条新标准后的重评（rescore_std2.py 设）
MODEL = "claude:sonnet"
SRC = R / "v33r-claude-sonnet"                      # 第一轮结果（留档，不动）
_TAG = "fix" if PREFIX == "v33s" else PREFIX
QUEUE = R / f"rescore-{_TAG}-queue.txt"
PLAN = R / f"rescore-{_TAG}-plan.json"
OLD_GEMMA = ROOT / "data/score-backups/gemma-before-unified-20261223.json"
OLD_LITE = ROOT / "data/score-backups/lite-before-unified-20261223.json"
LIGHT = {"F1", "C1", "C2", "B1", "B2"}
HEAVY = set(std.CALIBRATION.get("second_check", {}).get("strict_codes", [])) | set(std.CALIBRATION.get("second_check", {}).get("other_codes", []))
v2.PREFIX = PREFIX
DOC = ROOT / "docs/RESCORE-FIX-20261223.md"
_C = {}


def old_ids():
    if "l" not in _C:   # 多线程同时第一次调用时不能出现只有 g 没有 l 的半成品
        g = json.loads(OLD_GEMMA.read_text())["scores"]
        _C["g"], _C["l"] = g, json.loads(OLD_LITE.read_text())["scores"]
    return _C["g"], _C["l"]


def old_total(i):
    g, l = old_ids()
    return (g.get(i) or l[i])["total"]


def lyrics_of(i):
    """第一批取总表歌词；第二批（简单评分）取 trial/lite 总表，没有的看补录的静态歌词（同 rescore_unified）"""
    g, l = old_ids()
    if i in g:
        if "z" not in _C:  # 总表一次读完（一首一首读很慢）
            _C["z"] = {f"z{k}": (d.get("lyrics") or "") for k, d in cloud_eval.zanmei_records({int(x[1:]) for x in g}).items()}
        return _C["z"].get(i, "")
    if "q" not in _C:
        _C["q"] = {s["id"]: s.get("lyrics") or "" for s in json.loads((ROOT / "trial/lite/queue-all.json").read_text())}
        _C["static"] = ru._static_lyrics()
    ly = _C["q"].get(i, "")
    if len(cloud_eval.real_lines(ru.night_eval_placeholder(ly))) < 4:
        alt = _C["static"].get(i[1:]) or _C["static"].get(i) or ""
        if len(cloud_eval.real_lines(alt)) >= 4:
            return alt
    return ly


def plan():
    g, l = old_ids()
    ids = sorted((f.stem for f in SRC.glob("z*.json")), key=lambda x: int(x[1:]))
    recs = cloud_eval.zanmei_records({int(i[1:]) for i in ids if i in g})
    why = {}
    for i in ids:
        r = json.loads((SRC / f"{i}.json").read_text())
        hits = r["evaluation"]["hits"]
        pen = [h["code"] for h in hits if h["code"][0] in "BFC"]
        ly = (recs.get(int(i[1:]), {}).get("lyrics") or "") if i in g else lyrics_of(i)
        reasons = []
        if i in g and old_total(i) >= std.PASS_LINE > r["total"] and pen and set(pen) <= LIGHT:
            reasons.append("A 掉线且只有轻扣分")
        if set(pen) & HEAVY:
            reasons.append("B 有重扣分")
        if jg.filter_hits(hits, ly)[1]:
            reasons.append("C 入库前检查会删条目")
        if any("出处认不出书卷章节" in str(d) for d in r["guard"].get("dropped", [])):
            reasons.append("D 经文简写被误删")
        if reasons:
            why[i] = reasons
    QUEUE.write_text("\n".join(why))
    PLAN.write_text(json.dumps(why, ensure_ascii=False, indent=0))
    from collections import Counter
    c = Counter(x for v in why.values() for x in v)
    print(f"受影响 {len(why)} 首（第一批 {sum(i in g for i in why)}，第二批 {sum(i not in g for i in why)}）；各类（可重叠）：{dict(c)}")


def install_sources():
    q = QUEUE.read_text().split()
    recs = cloud_eval.zanmei_records({int(i[1:]) for i in q})
    ce.QUEUE = QUEUE
    ce.songs = lambda: {i: {"id": i, "lyrics": lyrics_of(i)} for i in q}
    ce.titles = lambda ids: {i: {"title": recs.get(int(i[1:]), {}).get("title", ""), "artist": recs.get(int(i[1:]), {}).get("artist", ""),
                                "album": recs.get(int(i[1:]), {}).get("album", "")} for i in ids}


def run(workers, max_n):
    install_sources()
    ce.fast(workers, std.CALIBRATION.get("batch_size", 5), max_n, MODEL)


def check(workers):
    import second_check as sc
    sc.run(v2.out_dir(MODEL).name, workers, QUEUE.read_text().split(), sc.MODEL)


def _resummarize_batch(items, gen):
    ask = json.dumps(items, ensure_ascii=False)
    return {x["id"]: x["summary"] for x in json.loads(re.search(r"\{.*\}", gen(ask, 0), re.S).group(0))["songs"]}


SUM_SYSTEM = """你是 TovCore 基督教歌评网的编辑。每首歌给你：歌名、歌词、最后确认成立的检查点（hits，含歌词原句和理由）、已经被核对删掉的检查点（removed）、旧的一句话评语。
重写一句话评语：只依据歌词本身和 hits 里留下的内容（扣分写清楚为什么不好，没扣分写神学丰富度上的亮点或不足）；removed 里的问题不要再提，旧评语里和 hits 或歌词对不上的话也去掉；不要写歌词里没有的事实，也不要说「没有称呼神」之类歌词里其实有的东西。
中文歌用中文（≤40 字），英文歌用英文（≤25 词）。不写分数、不写「这首歌」「评鉴」之类套话。只输出 JSON：{"songs": [{"id": "...", "summary": "..."}]}。"""
SUM_SCHEMA = {"type": "object", "properties": {"songs": {"type": "array", "items": {"type": "object", "properties": {
    "id": {"type": "string"}, "summary": {"type": "string"}}, "required": ["id", "summary"], "additionalProperties": False}}},
    "required": ["songs"], "additionalProperties": False}


def summary():
    """删过条目的歌（入库前检查 / 二次核对），一句话评语按最后留下的条目重写；旧评语记在 meta.summary_before"""
    from concurrent.futures import ThreadPoolExecutor
    d = v2.out_dir(MODEL)
    todo = []
    for i in QUEUE.read_text().split():
        f = d / f"{i}.json"
        if not f.exists():
            continue
        r = json.loads(f.read_text())
        m = r["meta"]
        if (m.get("judge_dropped") or m.get("second_check_dropped") or m.get("c5_recheck_added")) and not m.get("summary_v2"):
            todo.append(i)
    print(f"要重写一句话评语的 {len(todo)} 首", flush=True)
    gen = v2.local_run.make_generator(MODEL, SUM_SYSTEM, SUM_SCHEMA)

    def one(batch):
        items = []
        for i in batch:
            r = json.loads((d / f"{i}.json").read_text())
            m = r["meta"]
            items.append({"id": i, "title": r.get("title", ""), "language": m.get("output_language"), "lyrics": lyrics_of(i)[:1800],
                          "hits": [{k: h.get(k, "") for k in ("code", "line", "why")} for h in r["evaluation"]["hits"]],
                          "removed": [{k: x.get(k, "") for k in ("code", "why")} for x in (m.get("judge_dropped") or []) + (m.get("second_check_dropped") or [])],
                          "old_summary": m.get("summary_before") or r["evaluation"]["summary"]})
        for attempt in range(2):
            try:
                got = _resummarize_batch(items, gen)
                break
            except Exception as e:
                print(f"  重写 {batch[0]} 出错：{str(e)[:120]}", flush=True)
                got = {}
        for i, s in got.items():
            if i in batch and s.strip():
                f = d / f"{i}.json"
                r = json.loads(f.read_text())
                r["meta"].setdefault("summary_before", r["evaluation"]["summary"])
                r["meta"]["summary_v2"] = True  # 已按歌词 + 留下的条目重写过
                r["evaluation"]["summary"] = s.strip()
                f.write_text(json.dumps(r, ensure_ascii=False, indent=2))

    with ThreadPoolExecutor(4) as ex:
        list(ex.map(one, [todo[k:k + 10] for k in range(0, len(todo), 10)]))
    print("评语重写完", flush=True)


def translate():
    """评语译文（中文歌 → 英文，英文歌 → 中文）写到 data/i18n/eval-en-v33s / eval-zh-v33s（和第一批的译文分开放，开关一起切）。
    这台 Mac 12-27 前不跑本地模型，所以只用订阅 sonnet。"""
    import translate_eval_zh as te
    q = QUEUE.read_text().split()
    d = v2.out_dir(MODEL)
    ids = [i for i in q if (d / f"{i}.json").exists()]
    ru.translate_en(ids, d, MODEL, ROOT / f"data/i18n/eval-en-{PREFIX}")
    te.OUT = ROOT / f"data/i18n/eval-zh-{PREFIX}"
    te.OUT.mkdir(parents=True, exist_ok=True)
    ce.translate_zh(ids, d, MODEL)


def status():
    q = QUEUE.read_text().split()
    d = v2.out_dir(MODEL)
    have = [i for i in q if (d / f"{i}.json").exists()]
    sc = sum("second_check" in json.loads((d / f"{i}.json").read_text()) for i in have)
    print(f"名单 {len(q)} 首，已评 {len(have)} 首，已二次核对 {sc} 首（目录 {d.name}）")


def compare():
    """v33r（第一轮）和 v33s（修正后）的前后对比数字 → 打印 markdown（写进 docs/RESCORE-FIX-20261223.md）"""
    import statistics as st
    from collections import Counter
    q = QUEUE.read_text().split()
    plan_ = json.loads(PLAN.read_text())
    d = v2.out_dir(MODEL)
    g, _ = old_ids()
    rows = {}
    for i in q:
        f = d / f"{i}.json"
        if f.exists():
            rows[i] = (old_total(i), json.loads((SRC / f"{i}.json").read_text()), json.loads(f.read_text()))
    n = len(rows)
    tier = lambda t: std.tier_of(t)  # noqa: E731
    P = std.PASS_LINE
    out = [f"重评 {n} / {len(q)} 首（第一批 {sum(i in g for i in rows)}，第二批 {sum(i not in g for i in rows)}）。", ""]
    out += ["| | 旧分 | 第一轮 v33r | 修正后 v33s |", "|---|---|---|---|"]
    out.append(f"| 平均分 | {st.mean(r[0] for r in rows.values()):.2f} | {st.mean(r[1]['total'] for r in rows.values()):.2f} | {st.mean(r[2]['total'] for r in rows.values()):.2f} |")
    out.append(f"| 达到通过线 7.0 | {sum(r[0] >= P for r in rows.values())} | {sum(r[1]['total'] >= P for r in rows.values())} | {sum(r[2]['total'] >= P for r in rows.values())} |")
    for t, nm in (("a", "典范 ≥9.5"), ("b", "优良 ≥8.5"), ("c", "简明 ≥7.0"), ("d", "斟酌 <7.0")):
        out.append(f"| {nm} | {sum(tier(r[0]) == t for r in rows.values())} | {sum(tier(r[1]['total']) == t for r in rows.values())} | {sum(tier(r[2]['total']) == t for r in rows.values())} |")
    dv = [r[2]["total"] - r[1]["total"] for r in rows.values()]
    out += ["", f"v33s 比 v33r：平均 {st.mean(dv):+.2f}；升 {sum(x > 0.05 for x in dv)} 首、降 {sum(x < -0.05 for x in dv)} 首、基本没变 {sum(abs(x) <= 0.05 for x in dv)} 首；"
            f"v33r 低于 7.0 而 v33s ≥ 7.0 的 {sum(r[1]['total'] < P <= r[2]['total'] for r in rows.values())} 首，反过来 {sum(r[1]['total'] >= P > r[2]['total'] for r in rows.values())} 首。"]
    for k, nm in (("A", "A 掉线且只有轻扣分（560 首）"), ("B", "B 有重扣分"), ("C", "C 入库前检查会删条目"), ("D", "D 经文简写被误删")):
        ids = [i for i in rows if any(x.startswith(k) for x in plan_[i])]
        if ids:
            out.append(f"- {nm}：{len(ids)} 首；旧分均 {st.mean(rows[i][0] for i in ids):.2f} → v33r {st.mean(rows[i][1]['total'] for i in ids):.2f} → v33s {st.mean(rows[i][2]['total'] for i in ids):.2f}；"
                       f"v33s 达线 {sum(rows[i][2]['total'] >= P for i in ids)} 首（v33r {sum(rows[i][1]['total'] >= P for i in ids)}，旧分 {sum(rows[i][0] >= P for i in ids)}）")
    jd = Counter(x["reason"][:16] for r in rows.values() for x in r[2]["meta"].get("judge_dropped", []))
    out += ["", "入库前检查删掉的条目（按原因）：" + "；".join(f"{k} {v}" for k, v in jd.most_common()),
            f"串题单独重评：{sum(r[2]['meta'].get('model_mode') == 'fast-solo' for r in rows.values())} 首"]
    sc = [r[2] for r in rows.values() if "second_check" in r[2]]
    chk = [c for r in sc for c in r["second_check"]["checks"]]
    out += [f"二次核对：{len(sc)} 首、重扣分 {len(chk)} 条；成立 {sum(c['verdict'] == 'holds' for c in chk)}、不成立 {sum(c['verdict'] == 'not_holds' for c in chk)}、拿不准 {sum(c['verdict'] == 'unsure' for c in chk)}；"
            f"去掉 {sum(c['dropped'] for c in chk)} 条（按码：{dict(Counter(c['code'] for c in chk if c['dropped']))}）"]
    # 整个第一批换成 v33s 后
    allr = {}
    for f in SRC.glob("z*.json"):
        i = f.stem
        if i in g:
            t = rows[i][2]["total"] if i in rows else json.loads(f.read_text())["total"]
            allr[i] = (g[i]["total"], json.loads(f.read_text())["total"], t)
    out += ["", f"整个第一批（{len(allr)} 首）若 v33s 盖在 v33r 上：平均 旧 {st.mean(v[0] for v in allr.values()):.2f} → v33r {st.mean(v[1] for v in allr.values()):.2f} → v33s {st.mean(v[2] for v in allr.values()):.2f}；"
            f"达线 旧 {sum(v[0] >= P for v in allr.values())} → v33r {sum(v[1] >= P for v in allr.values())} → v33s {sum(v[2] >= P for v in allr.values())}；"
            f"掉线（旧≥7 且 新<7）v33r {sum(v[0] >= P > v[1] for v in allr.values())} → v33s {sum(v[0] >= P > v[2] for v in allr.values())}；"
            f"爬上（旧<7 且 新≥7）v33r {sum(v[0] < P <= v[1] for v in allr.values())} → v33s {sum(v[0] < P <= v[2] for v in allr.values())}"]
    zero = sum(1 for i, r in rows.items() if r[2]["sub"].get("U", 0) == 0)
    out.append(f"丰富度为 0 的：v33r {sum(r[1]['sub'].get('U', 0) == 0 for r in rows.values())} → v33s {zero}；正好 6.9 的：v33r {sum(r[1]['total'] == 6.9 for r in rows.values())} → v33s {sum(r[2]['total'] == 6.9 for r in rows.values())}")
    print("\n".join(out))
    return rows


if __name__ == "__main__":
    a = sys.argv[1:]
    cmd = a[0] if a else ""
    opt = lambda k, dv: a[a.index(k) + 1] if k in a else dv  # noqa: E731
    if cmd == "plan":
        plan()
    elif cmd == "run":
        run(int(opt("--workers", 6)), int(opt("--max", 0)))
    elif cmd == "check":
        check(int(opt("--workers", 4)))
    elif cmd == "translate":
        translate()
    elif cmd == "summary":
        summary()
    elif cmd == "status":
        status()
    elif cmd == "compare":
        compare()
    else:
        sys.exit(__doc__)
