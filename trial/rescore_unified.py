# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""把本机 gemma 评的旧分（约 9,600 首，没被 Codex / Antigravity / Claude 发布批次覆盖的）按统一标准重评（O-293 选项 B，JOSHUA 2026-12-23 拍板）。

走 Claude 订阅（sonnet，快速版，一次 10 首），结果存 trial/results-local/v33r-claude-sonnet/，旧分原样留在 lbn-gemma4-26b/ 不动，
另存一份 data/score-backups/gemma-before-unified-20261223.json（id → 总分 / 小项）方便对比和回退。
断点续跑：已在新目录里的跳过；已有 Codex / Antigravity / Claude 新标准分的不会进名单。

  uv run trial/rescore_unified.py plan             # 排名单 + 备份旧分
  uv run trial/rescore_unified.py run [--workers 16] [--max N]
  uv run trial/rescore_unified.py translate        # 评语译文：中文歌 → 英文，英文歌 → 中文（本机千问在线用千问，否则订阅）
  uv run trial/rescore_unified.py status
  uv run trial/rescore_unified.py compare          # 前后分布对比 → docs/RESCORE-20261223.md 用的数字
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import claude_eval as ce  # noqa: E402  导入时已把 v2 换成 v3.3
import cloud_eval  # noqa: E402
import review_standard as std  # noqa: E402
import rubric_v2 as v2  # noqa: E402

ROOT = std.ROOT
R = ce.R
OLD = R / "lbn-gemma4-26b"
PREFIX = "v33r"
MODEL = "claude:sonnet"
QUEUE = R / "rescore-unified-queue.txt"
BACKUP = ROOT / "data/score-backups/gemma-before-unified-20261223.json"
v2.PREFIX = PREFIX
LITE = "--lite" in sys.argv  # 「简单评分」那批（小模型 yes/no，data/lite-scores.json）；不带 --lite 是 gemma 那批
if LITE:
    QUEUE = R / "rescore-lite-queue.txt"
    BACKUP = ROOT / "data/score-backups/lite-before-unified-20261223.json"
    DOC = ROOT / "docs/RESCORE-LITE-20261223.md"
else:
    DOC = ROOT / "docs/RESCORE-20261223.md"
LITE_SCORES = ROOT / "data/lite-scores.json"


_LYR = {}


def old_score(i):
    """旧分：gemma 批读结果文件；简单评分批读 lite-scores.json"""
    if LITE:
        if "lite" not in _LYR:
            _LYR["lite"] = json.loads(LITE_SCORES.read_text())
        x = _LYR["lite"][i]
        return {"total": x["total"], "sub": None, "depth": None, "model": "lite-qwen3.5:4b"}
    j = json.loads((OLD / f"{i}.json").read_text())
    return {"total": j["total"], "sub": j.get("sub"), "depth": j.get("depth"), "model": j.get("meta", {}).get("model")}


def _static_lyrics():
    """静态歌词总表里的原文（补录的 lrclib / 公版 / YouTube 字幕歌词）；去掉时间标记。键是不带 z 的编号"""
    import re
    out = {}
    for line in (ROOT / ".cache/lyrics-static/lyrics.jsonl").open():
        r = json.loads(line)
        if r.get("kind") == "original" and r["song_id"] not in out:
            out[r["song_id"]] = "\n".join(re.sub(r"^\[\d+:\d+(?:\.\d+)?\]", "", x).strip() for x in r["body"].splitlines())
    return out


def lyrics_of(i, recs):
    if LITE:
        if "q" not in _LYR:
            _LYR["q"] = 1
            _LYR.update({s["id"]: s.get("lyrics") or "" for s in json.loads((ROOT / "trial/lite/queue-all.json").read_text())})
            _LYR["static"] = _static_lyrics()
        ly = _LYR.get(i, "")
        if len(cloud_eval.real_lines(night_eval_placeholder(ly))) < 4:  # 总表里原来没有歌词（占位）：看后来补录的静态歌词
            alt = _LYR["static"].get(i[1:]) or _LYR["static"].get(i) or ""
            if len(cloud_eval.real_lines(alt)) >= 4:
                return alt
        return ly
    return recs.get(int(i[1:]), {}).get("lyrics") or ""


def night_eval_placeholder(ly):
    return cloud_eval.night_eval.PLACEHOLDER.sub("", ly)


def released_ids():
    out = set()
    for f in (ROOT / "data/score-releases").glob("*.json"):
        for e in json.loads(f.read_text())["entries"]:
            out |= {e["id"], e["catalog_id"], std.catalog_key(e["id"])}
    return out


def targets():
    if LITE:
        scored = std.scored_ids()  # 所有评分目录里已有分的不重评（含刚重评完的 gemma 批）
        return sorted(k for k in json.loads(LITE_SCORES.read_text()) if not std.is_scored(k, scored))
    rel = released_ids()
    return sorted(f.stem for f in OLD.glob("z*.json") if f.stem[1:].isdigit() and f.stem not in rel)


def plan():
    ids = targets()
    recs = cloud_eval.zanmei_records({int(i[1:]) for i in ids})
    ok, skipped = [], {}
    for i in ids:
        rec = {**recs.get(int(i[1:]), {}), "lyrics": lyrics_of(i, recs)}
        why = cloud_eval.skip_reason(rec) if (int(i[1:]) in recs or LITE) else "总表里没有这首"
        if not why and LITE and any(p in rec["lyrics"] for p in ce.PLACEHOLDER) and len(cloud_eval.real_lines(rec["lyrics"])) < 6:
            why = "占位歌词"
        if why:
            skipped[why] = skipped.get(why, 0) + 1
            continue
        ok.append(i)
    QUEUE.write_text("\n".join(ok))
    old = {i: old_score(i) for i in ids}
    BACKUP.parent.mkdir(parents=True, exist_ok=True)
    note = "统一标准重评前，「简单评分」的旧分（data/lite-scores.json 原样保留）" if LITE else "统一标准重评前，本机 gemma 的旧分（原文件仍在 trial/results-local/lbn-gemma4-26b/）"
    BACKUP.write_text(json.dumps({"note": note, "scores": old}, ensure_ascii=False, sort_keys=True))
    print(f"旧分 {len(ids)} 首（已备份 {BACKUP.relative_to(ROOT)}），要重评 {len(ok)} 首，跳过 {skipped}")


def install_sources():
    q = QUEUE.read_text().split()
    recs = cloud_eval.zanmei_records({int(i[1:]) for i in q})
    ce.QUEUE = QUEUE
    ce.songs = lambda: {i: {"id": i, "lyrics": lyrics_of(i, recs)} for i in q}
    ce.titles = lambda ids: {i: {"title": recs.get(int(i[1:]), {}).get("title", ""), "artist": recs.get(int(i[1:]), {}).get("artist", ""),
                                "album": recs.get(int(i[1:]), {}).get("album", "")} for i in ids}


def run(workers, max_n):
    install_sources()
    ce.fast(workers, 10, max_n, MODEL)


EN_SYSTEM = """你是 TovCore 基督教歌评网的译者。把中文诗歌神学评鉴的评语译成自然、平实的英文。
要求：意思一字不改，不增不减；评语里引的中文歌词原句保留中文原文，放在英文引号 “ ” 里，不要翻译；
检查点代号（B1、F2、R6 这类）和经文出处（换成英文书名，如 约翰福音 3:16 → John 3:16）照常处理；
神学用语用通行说法（grace、gospel、atonement、Trinity、worship）。一次给多首，id 照抄，hits 按原顺序逐条译，条数和输入一样。只输出 JSON。"""


def translate_en(ids, d, model, out_dir=None):
    """中文原评鉴 → 英文评语，写 data/i18n/eval-en/<id>.json（格式和 src_hash 同旧译文，网站按 src_hash 认）；已译且源文没变的跳过"""
    import hashlib
    import re
    from concurrent.futures import ThreadPoolExecutor
    import translate_eval_zh as te
    out_dir = out_dir or ROOT / "data/i18n/eval-en"
    out_dir.mkdir(parents=True, exist_ok=True)
    src, codes = {}, {}
    for i in ids:
        f = d / f"{i}.json"
        if not f.exists():
            continue
        r = json.loads(f.read_text())
        if r["meta"]["output_language"] == "zh":
            src[i] = te.source(r["evaluation"])
            codes[i] = [h["code"] for h in r["evaluation"]["hits"]]
    digest = {i: hashlib.sha1(json.dumps(x, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12] for i, x in src.items()}
    todo = [i for i in src if not ((out_dir / f"{i}.json").exists() and json.loads((out_dir / f"{i}.json").read_text()).get("src_hash") == digest[i])]
    print(f"要译成英文的评语 {len(todo)} 首", flush=True)
    if not todo:
        return
    gen = v2.local_run.make_generator(model, EN_SYSTEM, ce.TR_SCHEMA)
    done = set()
    latin = lambda t: bool(re.search(r"[A-Za-z]{3}", t))  # noqa: E731

    def one(batch):
        for attempt in range(3):
            left = [i for i in batch if i not in done]
            if not left:
                return
            try:
                ask = json.dumps([{"id": i, "summary": src[i]["summary"], "hits": src[i]["hits"]} for i in left], ensure_ascii=False)
                got = json.loads(re.search(r"\{.*\}", gen(ask, attempt), re.S).group(0))["songs"]
            except Exception as e:
                print(f"  译 {left[0]} 出错：{str(e)[:150]}", flush=True)
                continue
            for x in got:
                i = x["id"]
                if i not in left or len(x["hits"]) != len(codes[i]) or not all(map(latin, [x["summary"], *[h for h in x["hits"] if h.strip()]])):
                    continue
                (out_dir / f"{i}.json").write_text(json.dumps({
                    "summary": x["summary"], "biblical_reason": "", "focus_reason": "", "clarity_reason": "",
                    "focus_questions": {k: "" for k in te.FQ},
                    "hits": [{"code": c, "why": w} for c, w in zip(codes[i], x["hits"])],
                    "src_hash": digest[i], "source_dir": d.name, "source_language": "zh", "target_language": "en", "codes": codes[i],
                    "model": model}, ensure_ascii=False, indent=1))
                done.add(i)

    with ThreadPoolExecutor(12) as ex:
        list(ex.map(one, [todo[k:k + 10] for k in range(0, len(todo), 10)]))
    print(f"英文评语译好 {len(done)} / {len(todo)}；没译上：{[i for i in todo if i not in done][:20]}", flush=True)


def translate_all():
    q = QUEUE.read_text().split()
    d = v2.out_dir(MODEL)
    done_ids = [i for i in q if (d / f"{i}.json").exists()]
    model = std.LOCAL_MODEL if std.local_llm_up() else MODEL
    print(f"评语译文用 {model}", flush=True)
    translate_en(done_ids, d, model)
    ce.translate_zh(done_ids, d, model)


def compare(write=True):
    """前后分布对比；写 docs/RESCORE-20261223.md"""
    import statistics as st
    q = QUEUE.read_text().split()
    d = v2.out_dir(MODEL)
    rows = []
    for i in q:
        f = d / f"{i}.json"
        if f.exists():
            o = old_score(i)
            n = json.loads(f.read_text())
            rows.append((i, o["total"], n["total"]))
    names = {"a": "典范 ≥9.5", "b": "优良 ≥8.5", "c": "简明 ≥7.0", "d": "斟酌 <7.0"}
    cnt = lambda idx, t: sum(std.tier_of(r[idx]) == t for r in rows)  # noqa: E731
    dif = [r[2] - r[1] for r in rows]
    recs = cloud_eval.zanmei_records({int(r[0][1:]) for r in rows})
    big = sorted(rows, key=lambda r: r[2] - r[1])
    title = lambda i: (recs.get(int(i[1:]), {}).get("title", "") + " / " + recs.get(int(i[1:]), {}).get("artist", ""))  # noqa: E731
    sc = sum(1 for i in q if (d / f"{i}.json").exists() and json.loads((d / f"{i}.json").read_text())["meta"].get("selfcheck_dropped"))
    who = "简单评分（小模型 yes/no）" if LITE else "gemma"
    keep = "data/lite-scores.json 原样保留" if LITE else "`trial/results-local/lbn-gemma4-26b/` 原样保留"
    skipnote = "没重评的（歌词不足 4 行、伴奏 / 演奏、占位歌词）保留原来的简单评分。" if LITE else "没重评的 214 首（歌词不足 4 行 197、伴奏 / 演奏 17）保留 gemma 旧分。"
    lines = [f"# {len(q)} 首{who}旧分按统一标准重评：前后对比（2026-12-23）\n",
             f"重评 {len(rows)} 首（名单 {len(q)} 首）。Claude 订阅 sonnet 快速版，标准 v{std.VERSION}；额外花费 ¥0（订阅额度）。旧分{keep}，另有 `{BACKUP.relative_to(ROOT)}`。\n",
             f"做法：Claude 订阅 sonnet 快速版（一次 10 首、不同时开太多路，没有按量计费）；快速版偶尔把「自己写着不扣」的检查点也列进去，已用 `selfcheck` 删掉这类自相矛盾的扣分并重算（{sc} 首，记在每首的 `meta.selfcheck_dropped`）；评语译文中文歌→英文、英文歌→中文，核对与网站相同的 `src_hash` 全部对上。{skipnote}\n",
             "## 总体", f"| | 旧分（{who}） | 新分（统一标准） |", "|---|---|---|",
             f"| 平均分 | {st.mean(r[1] for r in rows):.2f} | {st.mean(r[2] for r in rows):.2f} |",
             f"| 中位数 | {st.median(r[1] for r in rows):.1f} | {st.median(r[2] for r in rows):.1f} |",
             f"| 达到通过线 7.0 | {sum(r[1] >= std.PASS_LINE for r in rows)} 首（{sum(r[1] >= std.PASS_LINE for r in rows)/len(rows)*100:.0f}%） | {sum(r[2] >= std.PASS_LINE for r in rows)} 首（{sum(r[2] >= std.PASS_LINE for r in rows)/len(rows)*100:.0f}%） |"]
    for t in "abcd":
        lines.append(f"| {names[t]} | {cnt(1, t)} | {cnt(2, t)} |")
    lines += ["", f"平均变化 {st.mean(dif):+.2f}，平均绝对变化 {st.mean(abs(x) for x in dif):.2f}；"
              f"降了 {sum(x < -0.05 for x in dif)} 首、升了 {sum(x > 0.05 for x in dif)} 首、基本没变 {sum(abs(x) <= 0.05 for x in dif)} 首。",
              f"通过线上掉下去（≥7.0 → <7.0）{sum(r[1] >= 7 > r[2] for r in rows)} 首；爬上来（<7.0 → ≥7.0）{sum(r[1] < 7 <= r[2] for r in rows)} 首。",
              "", "## 降得最多的 15 首", "| 歌 | 旧 | 新 |", "|---|---|---|"]
    lines += [f"| {title(r[0])}（{r[0]}） | {r[1]} | {r[2]} |" for r in big[:15]]
    lines += ["", "## 升得最多的 10 首", "| 歌 | 旧 | 新 |", "|---|---|---|"]
    lines += [f"| {title(r[0])}（{r[0]}） | {r[1]} | {r[2]} |" for r in big[::-1][:10]]
    text = "\n".join(lines) + "\n"
    if write:
        DOC.write_text(text)
    print(text)


SELF_NEGATING = r"不扣|不记|不计|不成立|不应扣|无需扣|例外"


def selfcheck():
    """快速版偶尔把「不该扣」的检查点也列进 hits（why 里自己写着「不扣 / 不成立」，程序照样扣了）。
    只删这种自相矛盾的扣分检查点（B / F / C 码，why 自己说不扣），再用同一套把关 + 算分重算；删了哪些记在 meta.selfcheck_dropped。其余不动。"""
    import re
    q = QUEUE.read_text().split()
    recs = cloud_eval.zanmei_records({int(i[1:]) for i in q})
    d = v2.out_dir(MODEL)
    changed = 0
    for i in q:
        f = d / f"{i}.json"
        if not f.exists():
            continue
        r = json.loads(f.read_text())
        raw = r["guard"]["raw_hits"]
        bad = [h for h in raw if h["code"][0] in "BFC" and re.search(SELF_NEGATING, h.get("why", ""))]
        if not bad or r["meta"].get("selfcheck_dropped"):
            continue
        before = r["total"]
        r["guard"]["raw_hits"] = [h for h in raw if h not in bad]
        r["meta"]["selfcheck_dropped"] = [{"code": h["code"], "why": h.get("why", "")} for h in bad]
        r = v2.finish(r, lyrics_of(i, recs))
        r["meta"]["selfcheck_before"] = before
        f.write_text(json.dumps(r, ensure_ascii=False, indent=2))
        changed += 1
    print(f"自相矛盾的扣分检查点已删并重算：{changed} 首")


def status():
    q = QUEUE.read_text().split()
    d = v2.out_dir(MODEL)
    print(f"已重评 {sum((d / f'{i}.json').exists() for i in q)} / {len(q)}（{d.name}）")


if __name__ == "__main__":
    a = sys.argv[1:]
    opt = lambda k, dflt: a[a.index(k) + 1] if k in a else dflt  # noqa: E731
    cmd = a[0] if a else "status"
    if cmd == "plan":
        plan()
    elif cmd == "run":
        run(int(opt("--workers", 16)), int(opt("--max", 0)))
    elif cmd == "selfcheck":
        install_sources()
        selfcheck()
    elif cmd == "compare":
        compare()
    elif cmd == "translate":
        install_sources()
        translate_all()
    else:
        status()
