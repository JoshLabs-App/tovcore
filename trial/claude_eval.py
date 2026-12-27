# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""用 Claude 订阅（本机 claude -p，D-133）按标准 v3.3 重评只有简单评分 / 还没评分的歌（JOSHUA 2026-10-31「小模型跑的不太准」）。

  uv run trial/claude_eval.py plan                     # 排名单 → trial/results-local/claude-queue.txt，打印数量
  uv run trial/claude_eval.py run [--workers 8] [--max N] [--model claude:sonnet]
  uv run trial/claude_eval.py fast [--workers 20] [--batch 10]   # 快速版（JOSHUA 2026-10-31「要快……需要的是评分」）：
        一次 5 首（标准 calibration.batch_size；抽检发现一次 10 首会串题），只出检查点 + 经文 + 一句话（低分写为什么不好），不写焦点四问 / 逐段 / 三项理由；把关、算分同完整版
  uv run trial/claude_eval.py status
  uv run trial/claude_eval.py songs <歌号…> | --channel "The Petersens"   # 新歌评分的正式入口（D-540）：
        歌词取静态总表，按 v3.3 快速版评，英文歌的评语顺手译成中文（data/i18n/eval-zh/）；已评已译的跳过；--dry 只看名单

歌词取 trial/lite/queue-all.json（和简单评分同一份）；已有完整评鉴（qwen v2 / DeepSeek / gemma）的不评；
占位歌词、伴奏、真正歌词不到 4 行的不评（同 cloud_eval.skip_reason）。结果存 trial/results-local/v33-claude-sonnet/，已评的跳过，断了重跑接着做。
订阅额度用完时 local_run 会等 10 分钟再试，不算失败。
"""
import json
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rubric_v3  # noqa: E402,F401  导入时把 v2.SYSTEM / 把关 / 算分换成 v3.3
import rubric_v2 as v2  # noqa: E402
import cloud_eval  # noqa: E402
import review_standard as std  # noqa: E402
import judge_guard as jg  # noqa: E402  入库前删掉与标准 / 歌词明显矛盾的条目

ROOT = v2.ROOT
R = ROOT / "trial/results-local"
QUEUE = R / "claude-queue.txt"
PLACEHOLDER = ("添加歌词", "暂无歌词", "纯音乐")
v2.PREFIX = "v33"


def songs():
    return {s["id"]: s for s in json.loads((ROOT / "trial/lite/queue-all.json").read_text())}


def titles(ids):
    zan = cloud_eval.zanmei_records({int(i[1:]) for i in ids if i.startswith("z") and i[1:].isdigit()})
    return {f"z{k}": {"title": d.get("title", ""), "artist": d.get("artist", ""), "album": d.get("album", "")} for k, d in zan.items()}


def plan():
    full = std.scored_ids()  # 统一评审标准：所有评分目录（含 codex / agy 已发布的）里已有分的都不再评
    lite = json.loads((ROOT / "data/lite-scores.json").read_text())
    out, skipped = [], {}
    for i, s in songs().items():
        if std.is_scored(i, full):
            continue
        ly = s.get("lyrics") or ""
        why = "占位歌词" if any(p in ly for p in PLACEHOLDER) and len(cloud_eval.real_lines(ly)) < 6 else cloud_eval.skip_reason({"lyrics": ly})
        if why:
            skipped[why] = skipped.get(why, 0) + 1
            continue
        out.append(i)
    out.sort(key=lambda i: i not in lite)  # 先重评有简单分的（网站上正显示着不准的分），再评没分的
    QUEUE.write_text("\n".join(out))
    print(f"名单 {len(out)} 首（其中有简单分 {sum(i in lite for i in out)}），跳过 {skipped}")


def run(workers, max_n, model):
    q = QUEUE.read_text().split()
    d = v2.out_dir(model)
    todo = [i for i in q if not (d / f"{i}.json").exists()][: max_n or None]
    meta = titles(todo)
    lib = songs()
    n, mu = [0], threading.Lock()
    print(f"== 开始 {datetime.now():%F %T}：{len(todo)} 首，{workers} 路，{model} → {d.name}", flush=True)

    def one(i):
        m = meta.get(i, {"title": "", "artist": ""})
        try:
            v2.evaluate(None, model, songs=[({"id": i}, m, lib[i]["lyrics"].strip())])
        except Exception as e:
            print(f"  {i} 出错：{str(e)[:200]}", flush=True)
        with mu:
            n[0] += 1
            if n[0] % 50 == 0:
                print(f"[{datetime.now():%m-%d %H:%M}] 本次 {n[0]}/{len(todo)}，目录里共 {len(list(d.glob('*.json')))}", flush=True)

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, todo))
    print(f"== 结束 {datetime.now():%F %T}", flush=True)


FAST_NOTE = """

【快速批量模式（覆盖上面「输出要求」里关于 focus_questions、sections、三小项理由的部分）】
这次一次给你多首歌，每首用「=== <id> ===」隔开。每首照上面的标准在心里逐段检查（「你」是谁、放进世俗歌是否成立），但不写出来，只输出：
- hits：所有扣分检查点和加分 R1–R10（规则同上，从严；line 是歌词原句 ≤15 字（英文 ≤10 词），why 一句 ≤25 字；R1/R2 的 why 要列出歌词原字写出的属性，R6/R7 的 why 写章节）；
- scripture：同上，最多 8 条；
- summary：一句（中文 ≤40 字；英文歌用英文 ≤25 词）。有扣分时必须写清楚为什么扣、哪里不好（如「没写出你是神，放进情歌也成立」）；没扣分写神学丰富度上的亮点或不足。
每首都要输出，id 照抄。只输出一个 JSON 对象 {"songs": [...]}。"""

FAST_SCHEMA = {"type": "object", "properties": {"songs": {"type": "array", "items": {
    "type": "object",
    "properties": {
        "id": {"type": "string"},
        "hits": v2.SCHEMA["properties"]["hits"],
        "scripture": v2.SCHEMA["properties"]["scripture"],
        "summary": {"type": "string"},
    },
    "required": ["id", "hits", "scripture", "summary"], "additionalProperties": False}}},
    "required": ["songs"], "additionalProperties": False}


def fast(workers, batch, max_n, model):
    import json as _j
    import re
    from datetime import timezone
    q = QUEUE.read_text().split()
    d = v2.out_dir(model)
    d.mkdir(parents=True, exist_ok=True)
    todo = [i for i in q if not (d / f"{i}.json").exists()][: max_n or None]
    lib = songs()
    meta = titles(todo)
    system = v2.SYSTEM + FAST_NOTE + "\n\n只输出一个 JSON 对象，符合这个 JSON Schema：\n" + _j.dumps(FAST_SCHEMA, ensure_ascii=False)
    gens = {}
    name = model.split(":", 1)[1]
    run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    # 中英分开成批（英文歌评语用英文）
    groups = {False: [i for i in todo if not v2.is_english(lib[i]["lyrics"])], True: [i for i in todo if v2.is_english(lib[i]["lyrics"])]}
    batches = [(en, ids[k:k + batch]) for en, ids in groups.items() for k in range(0, len(ids), batch)]
    batches.sort(key=lambda b: q.index(b[1][0]))  # 保持名单先后（先重评有简单分的）
    n, mu = [0], threading.Lock()
    print(f"== 快速版开始 {datetime.now():%F %T}：{len(todo)} 首，{len(batches)} 批，{workers} 路，{model} → {d.name}", flush=True)

    def one(b):
        en, ids = b
        with mu:
            if en not in gens:
                gens[en] = v2.local_run.make_generator(model, system + (v2.EN_NOTE if en else ""), FAST_SCHEMA)
        user = "\n\n".join(f"=== {i} ===\n歌曲资料：{_j.dumps(meta.get(i, {}), ensure_ascii=False)}\n歌词：\n{lib[i]['lyrics'].strip()}" for i in ids)
        got = {}
        for attempt in range(2):
            try:
                out = _j.loads(re.search(r"\{.*\}", gens[en](user, attempt), re.S).group(0))
                got = {x["id"]: x for x in out.get("songs", []) if x.get("id") in ids}
                if got:
                    break
            except Exception as e:
                print(f"  批 {ids[0]} 出错：{str(e)[:150]}", flush=True)
        redo = []
        for i in ids:
            x = got.get(i)
            if not x:
                continue
            ly = lib[i]["lyrics"].strip()
            peers = {j: lib[j]["lyrics"] for j in ids if j != i}
            kept, jdrop, cross = jg.filter_hits(x["hits"], ly, peers)
            if cross and len(ids) > 1:  # 一次评几首时串题（引了同批别的歌的句子）：这首单独重评一次
                redo.append(i)
                got.pop(i)
                continue
            x = {**x, "hits": kept}
            ev = {"focus_questions": {}, "sections": [], "hits": x["hits"], "scripture": x["scripture"],
                  "biblical_reason": "", "focus_reason": "", "clarity_reason": "", "summary": x["summary"]}
            src = ("zanmei", i[1:]) if i.startswith("z") else ("lite-queue", i)
            r = v2.finish({"id": i, "title": meta.get(i, {}).get("title", ""), "evaluation": ev, "model": model, "meta": {
                "lyrics_hash": v2.short_hash(ly), "lyrics_source_type": src[0], "lyrics_source_id": src[1],
                "rubric_version": v2.RUBRIC_VERSION, "prompt_version": "fast-" + v2.short_hash(system), "fast": True,
                "output_language": "en" if en else "zh", "pipeline_version": v2.PIPELINE_VERSION, "model": name,
                "model_mode": "fast-batch" if len(ids) > 1 else "fast-solo", "run_id": run_id, "evaluated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "source_language": "en" if en else "zh", "calibration": std.CALIBRATION.get("version"),
                **({"judge_dropped": [{"code": d["hit"]["code"], "line": d["hit"].get("line", ""), "why": d["hit"].get("why", ""), "reason": d["reason"]} for d in jdrop]} if jdrop else {})}}, ly)
            (d / f"{i}.json").write_text(_j.dumps(r, ensure_ascii=False, indent=2))
        for i in redo:
            one((en, [i]))
        with mu:
            n[0] += len(got)
            print(f"[{datetime.now():%H:%M:%S}] 批 {ids[0]} 回 {len(got)}/{len(ids)}，串题单独重评 {len(redo)} 首，本次共 {n[0]}/{len(todo)}", flush=True)

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, batches))
    print(f"== 结束 {datetime.now():%F %T}", flush=True)


def new_songs(ids, channel, dry, workers, model):
    """新歌：总表取歌词 → 评分 → 英文评语译中文。结果目录不进默认提交，收尾要 git add -f"""
    global songs, titles, QUEUE
    ch = {s["id"]: s for s in json.loads((ROOT / "data/channel-songs.json").read_text())["songs"]}
    if channel:
        ids = ids + [i for i, s in ch.items() if s["channel"] == channel and i not in ids]
    want, ly = set(ids), {}
    for line in (ROOT / ".cache/lyrics-static/lyrics.jsonl").open():
        r = json.loads(line)
        if r["song_id"] in want and r["kind"] == "original":
            ly.setdefault(r["song_id"], r["body"])
    scored = std.scored_ids()
    already = [i for i in ids if std.is_scored(i, scored) and not (v2.out_dir(model) / f"{i}.json").exists()]
    ok = [i for i in ids if i in ly and i not in already and not cloud_eval.skip_reason({"lyrics": ly[i]})]
    if already:
        print(f"别的评分目录里已有分，不重评：{already}")
    print(f"要评 {len(ok)} 首；没有歌词或歌词太短跳过 {[i for i in ids if i not in ok and i not in already]}")
    if dry or not ok:
        return
    zanmei_titles = titles
    songs = lambda: {i: {"id": i, "lyrics": ly[i]} for i in ok}  # noqa: E731
    titles = lambda x: {**zanmei_titles(x), **{i: {"title": ch[i]["title"], "artist": ch[i]["artist"], "album": ""} for i in x if i in ch}}  # noqa: E731
    QUEUE = R / "claude-queue-new.txt"
    QUEUE.write_text("\n".join(ok))
    fast(workers, std.CALIBRATION.get("batch_size", 8), 0, model)
    d = v2.out_dir(model)
    print("没评上：", [i for i in ok if not (d / f"{i}.json").exists()])
    # 评语译文是量大重复的活：本机千问在就交给它（D-366 JOSHUA「用本地翻译就好，不花钱的」），不在才用订阅
    translate_zh([i for i in ok if (d / f"{i}.json").exists()], d, std.LOCAL_MODEL if std.local_llm_up() else model)


TR_SCHEMA = {"type": "object", "properties": {"songs": {"type": "array", "items": {"type": "object", "properties": {
    "id": {"type": "string"}, "summary": {"type": "string"}, "hits": {"type": "array", "items": {"type": "string"}}},
    "required": ["id", "summary", "hits"], "additionalProperties": False}}}, "required": ["songs"], "additionalProperties": False}


def translate_zh(ids, d, model):
    """英文评语 → 中文，格式和 src_hash 同 translate_eval_zh.py；中文歌不用译"""
    import hashlib
    import re
    import translate_eval_zh as te
    from opencc import OpenCC
    t2s = OpenCC("t2s").convert
    src, codes = {}, {}
    for i in ids:
        r = json.loads((d / f"{i}.json").read_text())
        if r["meta"]["output_language"] == "en":
            src[i] = te.source(r["evaluation"])
            codes[i] = [h["code"] for h in r["evaluation"]["hits"]]
    digest = {i: hashlib.sha1(json.dumps(s, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12] for i, s in src.items()}
    out = lambda i: te.OUT / f"{i}.json"  # noqa: E731
    todo = [i for i in src if not (out(i).exists() and json.loads(out(i).read_text()).get("src_hash") == digest[i])]
    print(f"要译评语 {len(todo)} 首")
    if not todo:
        return
    gen = v2.local_run.make_generator(model, te.SYSTEM + '\n一次给多首，id 照抄，每首都要输出：{"songs":[{"id","summary","hits":[…]}]}', TR_SCHEMA)
    zh = lambda t: bool(re.search(r"[\u4e00-\u9fff]", t))  # noqa: E731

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
                if i not in left or len(x["hits"]) != len(codes[i]) or not all(map(zh, [x["summary"], *x["hits"]])):
                    continue
                out(i).write_text(json.dumps({
                    "summary": t2s(x["summary"]), "biblical_reason": "", "focus_reason": "", "clarity_reason": "",
                    "focus_questions": {k: "" for k in te.FQ},
                    "hits": [{"code": c, "why": t2s(w)} for c, w in zip(codes[i], x["hits"])],
                    "src_hash": digest[i], "model": model}, ensure_ascii=False, indent=1))
                done.add(i)

    done = set()
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(one, [todo[k:k + 10] for k in range(0, len(todo), 10)]))
    print("没译上：", [i for i in todo if i not in done])


def status(model):
    q = QUEUE.read_text().split()
    d = v2.out_dir(model)
    have = sum((d / f"{i}.json").exists() for i in q)
    print(f"已评 {have} / {len(q)}（{d.name}）")


if __name__ == "__main__":
    a = sys.argv[1:]
    opt = lambda k, dflt: a[a.index(k) + 1] if k in a else dflt  # noqa: E731
    model = opt("--model", "claude:sonnet")
    cmd = a[0] if a else "status"
    if cmd == "plan":
        plan()
    elif cmd == "fast":
        fast(int(opt("--workers", 20)), int(opt("--batch", std.CALIBRATION.get("batch_size", 10))), int(opt("--max", 0)), model)
    elif cmd == "songs":
        skip = {opt("--channel", ""), opt("--workers", ""), opt("--model", "")}
        new_songs([x for x in a[1:] if not x.startswith("--") and x not in skip], opt("--channel", ""), "--dry" in a, int(opt("--workers", 4)), model)
    elif cmd == "run":
        run(int(opt("--workers", 8)), int(opt("--max", 0)), model)
    else:
        status(model)
