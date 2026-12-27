# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""「重扣被去掉后是否该降为轻扣」的逐首复判（2026-12-23，抽检发现：第二次核对只删不补，46 首歌词里找不到任何对神的称呼的歌，
上一轮的重扣（C5 / C4）被去掉后一条扣分都不剩，直接回到 7.0 以上）。

对每首歌：把上一轮（v33r）被扣的重扣、这一轮（v33s）剩下的命中、歌词一起给订阅模型，只问一件事——
  release   这首确实没问题，放行（歌词本身没有可记的轻扣）
  add_light 该补轻扣分（C1 / C2 / F1 / B1 / B2，每条必须引歌词原句，原句程序核对在歌词里）
  standard  属于「改标准」的问题（q2 照经文原文唱通篇没指向神 / q3 只有「良人」一个词的情歌 / q4 那一段出现祂或神的作为），先不动，记下来等 JOSHUA 定
结果写到 trial/results-local/v33t-claude-sonnet/（v33s 的副本 + 补的轻扣 + meta.light_review），不接入网站。

  uv run trial/light_review.py run <名单json> [--workers 3] [--model claude:opus] [--src v33s-claude-sonnet] [--prev v33r-claude-sonnet] [--out v33t-claude-sonnet]
  uv run trial/light_review.py table <名单json> [--out v33t-claude-sonnet]     # 列表（markdown）
"""
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import judge_guard as jg  # noqa: E402
import review_standard as std  # noqa: E402
import rubric_v2 as v2  # noqa: E402
import rubric_v3 as v3  # noqa: E402

ROOT = std.ROOT
R = std.RESULTS
LIGHT = ["C1", "C2", "F1", "B1", "B2"]
SCHEMA = {"type": "object", "properties": {
    "decision": {"type": "string", "enum": ["release", "add_light", "standard"]},
    "std_question": {"type": "string", "enum": ["none", "q2", "q3", "q4"]},
    "light": {"type": "array", "items": {"type": "object", "properties": {
        "code": {"type": "string", "enum": LIGHT}, "line": {"type": "string"}, "why": {"type": "string"}},
        "required": ["code", "line", "why"], "additionalProperties": False}},
    "reason": {"type": "string"}},
    "required": ["decision", "std_question", "light", "reason"], "additionalProperties": False}

SYSTEM = f"""你是 TovCore 基督教歌评网的复核员。一首歌上一轮被记了「重扣分」（C5 整首没明写「你」是谁 / C4 放进情歌也成立 等），这一轮重评把重扣去掉了，结果一条扣分都不剩、分数直接回到 7.0 以上。现在只判一件事：去掉重扣之后，这首歌的歌词里有没有该记的**轻扣分**。

【评分标准】
{(ROOT / "docs/THEOLOGY-RUBRIC.md").read_text()}

{std.calibration_note()}

判断方法（先自己读完整首歌词）：
- 轻扣分只能从这几个里选：C1（「你 / 祢 / 他」没明写，只能从上下文猜是神）、C2（意象、抽象词缺上下文，神学指向可有不同理解）、F1（一整段主要讲人的经历、感受，这一段里没回到神）、B1（简化得不够严谨）、B2（个别措辞可能被误解成不准确的陈述）。
- 每条 line 必须是歌词原句（一字不差，≤20 字）。
- 歌词里出现「你」「祢」「他」却整首找不到神 / 主 / 耶稣 / 父 / 圣灵等称呼：多半是 C1（上一轮的重扣被去掉，至少还剩「只能猜」这一条轻扣）；若通篇「你」都指向很明确的神的作为，才可以放行。
- 通篇只是「哈利路亚」「赞美主」之类、没有「你」要猜、没有别的内容，也没有一段在讲人的感受：放行（release）。
- 歌词是整段照抄经文原文的（如哥林多前书 13 章）而全篇没有任何指向神的称呼：这是「改标准」的问题 q2，选 standard + q2，light 留空，reason 里写清楚。
- 只因「良人」「我心所爱的」等雅歌用语就算写明了对象、而别处没有任何称呼：q3（standard + q3）。
- 那一段（F1 所指的段落）里有「祂」或神的作为却被记成人的感受、需要入库检查另补：q4。
- 拿不准就选 release 并在 reason 里写明拿不准在哪，不要硬补。不要补重扣分，也不要加丰富度加分。
只输出一个 JSON 对象，符合这个 JSON Schema：
{json.dumps(SCHEMA, ensure_ascii=False)}"""


def run(ids, workers, model, src, prev, out):
    import local_run
    import rescore_fix as rf
    gen = local_run.make_generator(model, SYSTEM, SCHEMA)
    od = R / out
    od.mkdir(parents=True, exist_ok=True)

    def one(i):
        f = od / f"{i}.json"
        if f.exists():
            return i, "已有"
        s = json.loads((R / src / f"{i}.json").read_text())
        p = json.loads((R / prev / f"{i}.json").read_text())
        ly = rf.lyrics_of(i)
        old = [h for h in p["evaluation"]["hits"] if h["code"] not in v3.UNITS]
        user = (f"歌名：{s.get('title', '')}\n\n歌词：\n{ly}\n\n上一轮的扣分：\n" +
                "\n".join(f"- {h['code']}｜引句：{h.get('line', '')}｜理由：{h.get('why', '')}" for h in old) +
                "\n\n这一轮剩下的命中：\n" + "\n".join(f"- {h['code']}｜{h.get('line', '')}" for h in s["evaluation"]["hits"]))
        res = None
        for attempt in range(3):
            try:
                res = json.loads(re.search(r"\{.*\}", gen(user, attempt), re.S).group(0))
                break
            except Exception as e:
                print(f"  {i} 出错（第 {attempt + 1} 次）：{str(e)[:100]}", flush=True)
        if res is None:
            return i, "失败"
        own = jg.key(ly)
        keep = [x for x in res["light"] if jg.key(x["line"]) and jg.key(x["line"]) in own]
        bad = len(res["light"]) - len(keep)
        t = json.loads(json.dumps(s))
        before = t["total"]
        if res["decision"] == "add_light" and keep:
            for x in keep:
                t["evaluation"]["hits"].append({"code": x["code"], "line": x["line"], "why": "重扣被去掉后补的轻扣：" + x["why"]})
            t["sub"], t["total"] = v3.score(t["evaluation"]["hits"])
        t["meta"]["light_review"] = {"decision": res["decision"], "std_question": res["std_question"], "reason": res["reason"],
                                     "added": keep, "dropped_unverified": bad, "before": before, "prev_total": p["total"], "model": model}
        f.write_text(json.dumps(t, ensure_ascii=False, indent=2))
        return i, f"{res['decision']} {res['std_question']} {p['total']}→{before}→{t['total']}"

    with ThreadPoolExecutor(workers) as ex:
        for i, msg in ex.map(one, ids):
            print(i, msg, flush=True)


def table(ids, out, src="v33s-claude-sonnet", prev="v33r-claude-sonnet"):
    rows = ["| 歌号 | 歌名 | v33r | v33s | 新分 | 判断 | 补的轻扣 | 理由 |", "|---|---|---|---|---|---|---|---|"]
    for i in ids:
        f = R / out / f"{i}.json"
        if not f.exists():
            rows.append(f"| {i} | | | | | 未跑 | | |")
            continue
        t = json.loads(f.read_text())
        lr = t["meta"]["light_review"]
        add = "、".join(f"{x['code']}「{x['line']}」" for x in lr["added"]) or "—"
        d = {"release": "放行", "add_light": "补轻扣", "standard": "待标准"}[lr["decision"]] + (f"（{lr['std_question']}）" if lr["std_question"] != "none" else "")
        rows.append(f"| {i} | {t.get('title', '')} | {lr['prev_total']} | {lr['before']} | {t['total']} | {d} | {add} | {lr['reason'].replace('|', '/')[:120]} |")
    print("\n".join(rows))


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) < 2 or a[0] not in ("run", "table"):
        sys.exit(__doc__)
    ids = json.loads(Path(a[1]).read_text())["ids"]
    opt = lambda k, d: a[a.index(k) + 1] if k in a else d  # noqa: E731
    if a[0] == "run":
        run(ids, int(opt("--workers", 3)), opt("--model", "claude:opus"), opt("--src", "v33s-claude-sonnet"), opt("--prev", "v33r-claude-sonnet"), opt("--out", "v33t-claude-sonnet"))
    else:
        table(ids, opt("--out", "v33t-claude-sonnet"))
