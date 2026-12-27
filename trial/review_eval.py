# /// script
# requires-python = ">=3.10"
# dependencies = ["requests"]
# ///
"""二次复核（D-230）：在第一次评鉴的基础上改，不整首重评，免得别的分数跟着乱跳。

给模型看歌词 + 第一次的扣分命中，只做三件事：
  1. 整首有没有一处明写「你」是谁（没有 → 补 C5）；
  2. 第一次记的扣分里明显不成立的，删掉；
  3. 第一次漏掉的重的扣分（B3–B5、F2–F4、C3–C5），补上。
轻微检查点和丰富度加分不动。拿不准就维持原判。

  uv run trial/review_eval.py <名单文件> [--out 目录名] [--workers 6]
结果存 trial/results-local/<目录名>/（默认 review-D230-deepseek…），原结果不动。
"""
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "trial"))
import local_run  # noqa: E402
import rubric_v2  # noqa: E402

MODEL = "deepseek:deepseek-v4-flash@low"
SRC = ROOT / "trial/results-local/v2f-deepseek-deepseek-v4-flash@low"
HEAVY = ["B3", "B4", "B5", "F2", "F3", "F4", "C3", "C4", "C5"]

HIT = {"type": "object", "properties": {"code": {"type": "string"}, "line": {"type": "string"}, "why": {"type": "string"}},
       "required": ["code", "line", "why"]}
SCHEMA = {"type": "object", "properties": {
    "named": {"type": "boolean"}, "named_line": {"type": "string"},
    "remove": {"type": "array", "items": HIT}, "add": {"type": "array", "items": {**HIT, "properties": {**HIT["properties"], "code": {"type": "string", "enum": HEAVY}}}},
    "note": {"type": "string"}}, "required": ["named", "named_line", "remove", "add", "note"]}

SYSTEM = f"""你是 TovCore 基督教歌评网的神学复核员。另一位评鉴员已经按下面的标准评过这首歌，你只做复核，不重新评分。

【评分标准全文】
{(ROOT / "docs/THEOLOGY-RUBRIC.md").read_text()}

你只做三件事：
1. named：整首歌词里有没有至少一处写明「你 / 祢 / 他」是谁——神、主、耶稣、基督、父、圣灵、耶和华等称呼，引用或明确化用描写神的经文，唱只有神能做的事，都算写明。歌名、作者、专辑不算。named_line 写出那一句（没有就空字符串）。
2. remove：第一次记的扣分命中里，明显不成立的（违反「不可扣分原则」、引的歌词不支持、把经文原话当世俗歌等），列出来并说明理由。拿不准就不删。
3. add：第一次漏掉的重的扣分（只限 {"、".join(HEAVY)}），歌词明确支持才补，每条引歌词原句。C5 不用你补，程序按 named 自动处理。
轻微检查点（B1、B2、F1、C1、C2）和丰富度加分不要动。照经文原文唱不等于没有问题：断章取义、脱离上下文以致神学表达不明，照样可以扣分。
只输出一个 JSON 对象，符合这个 JSON Schema：
{json.dumps(SCHEMA, ensure_ascii=False)}"""


def lyrics_of(sid):
    for s, meta, lyrics in local_run.songs_to_eval([sid]):
        return meta, lyrics
    return None, None


def apply(first, rv, lyrics):
    """复核意见套到第一次的结果上：只删 / 补重的扣分（轻微的模型说删也不删）；没写明「你」是谁 → C5 代替 C1。"""
    hits = first["evaluation"]["hits"]
    # 删扣分只认 review_check.py 核对通过的（rv["checked"] 里 accept 的）；没核对过的一律不删（D-230）
    gone = {(h["code"], h["line"]) for h in rv.get("checked", []) if h.get("accept")}
    new = [h for h in hits if (h["code"], h["line"]) not in gone] + [h for h in rv["add"] if h["code"] in HEAVY and h["code"] != "C5"]
    if not rv["named"] and not any(h["code"] == "C4" for h in new):  # 已记 C4 的不再加 C5（D-230），C1 也照旧留着
        new = [h for h in new if h["code"] != "C1"] + [{"code": "C5", "line": "（整首）", "why": "整首一处也没写明「你」是谁"}]
    r = json.loads(json.dumps(first))
    r["evaluation"]["hits"] = new
    r["guard"] = {}  # 从复核后的命中重新把关
    return rubric_v2.finish(r, lyrics)


def review(sid, gen, out):
    first = json.loads((SRC / f"{sid}.json").read_text())
    meta, lyrics = lyrics_of(sid)
    if lyrics is None:
        print(sid, "没有歌词，跳过")
        return
    hits = first["evaluation"]["hits"]
    user = (f"歌曲资料：\n{json.dumps(meta, ensure_ascii=False, indent=2)}\n\n歌词：\n{lyrics}\n\n"
            f"第一次的扣分命中：\n{json.dumps([h for h in hits if h['code'] not in rubric_v2.BONUS], ensure_ascii=False, indent=2)}")
    rv = None
    for attempt in range(3):
        try:
            rv = json.loads(re.search(r"\{.*\}", gen(user, attempt), re.S).group(0))
            rv["named"], rv["remove"], rv["add"]
            break
        except Exception:
            rv = None
    if rv is None:
        print(sid, "输出不是合法 JSON，跳过")
        return
    r = apply(first, rv, lyrics)
    r["review"] = {**rv, "first_total": first["total"], "model": MODEL}
    (out / f"{sid}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2))
    print(sid, first["title"][:12], first["total"], "→", r["total"], "| 删", [h["code"] for h in rv["remove"]],
          "加", [h["code"] for h in rv["add"]], "| named", rv["named"], flush=True)


def reapply(out):
    """改了 apply 规则后，用已存的复核意见重算，不再问模型。"""
    for f in sorted(out.glob("*.json")):
        r = json.loads(f.read_text())
        first = json.loads((SRC / f.name).read_text())
        _, lyrics = lyrics_of(f.stem)
        n = apply(first, r["review"], lyrics)
        n["review"] = r["review"]
        f.write_text(json.dumps(n, ensure_ascii=False, indent=2))


def main():
    args = sys.argv[1:]
    if args[0] == "--reapply":
        return reapply(ROOT / "trial/results-local" / (args[1] if len(args) > 1 else "review-D230-deepseek-deepseek-v4-flash@low"))
    ids = Path(args[0]).read_text().split()
    name = args[args.index("--out") + 1] if "--out" in args else "review-D230-deepseek-deepseek-v4-flash@low"
    workers = int(args[args.index("--workers") + 1]) if "--workers" in args else 6
    out = ROOT / "trial/results-local" / name
    out.mkdir(parents=True, exist_ok=True)
    gen = local_run.make_generator(MODEL, SYSTEM, SCHEMA)
    todo = [i for i in ids if not (out / f"{i}.json").exists()]
    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(lambda i: review(i, gen, out), todo))


if __name__ == "__main__":
    main()
