# /// script
# requires-python = ">=3.10"
# dependencies = ["requests"]
# ///
"""复核要删的重扣分再过一关（D-230，和 ChatGPT 讨论后定）。

  ① 规则例外类：复核说整首别处已写明「你」是神，所以删 F3 / C4 → 程序核对它引的那句确实在歌词里，对得上才删；
  ② 其余（F4、F2、C3、B3–B5、别的理由删 F3 / C4）→ 另一个模型（DeepSeek Pro）单项判「这一条扣分成立吗」，
     也说不成立才删；成立或拿不准就保留原判，标 pending（待 JOSHUA 看）。
结果写回复核文件的 review.checked，再用 review_eval.py --reapply 重算。

  uv run trial/review_check.py [复核目录名] [--workers 8]
"""
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "trial"))
import local_run  # noqa: E402
import review_eval  # noqa: E402

MODEL = "deepseek:deepseek-v4-pro"
SCHEMA = {"type": "object", "properties": {"holds": {"type": "boolean"}, "why": {"type": "string"}}, "required": ["holds", "why"]}
SYSTEM = f"""你是 TovCore 基督教歌评网的神学审核员。按下面的标准，只判断一条扣分是否成立。

【评分标准全文】
{(ROOT / "docs/THEOLOGY-RUBRIC.md").read_text()}

规则：
- 只看这一条扣分的定义和歌词证据，不评整首、不给分。
- 「写明」和「能推断」要分清：只有歌词直接称呼神 / 主 / 耶稣等、引用或明确化用描写神的经文、唱只有神能做的事，才算写明「你」是神；靠敬拜场景、神学常识、模糊的典故才认得出的，不算。
- F4 看整首歌实际在讲什么，是不是以人的需要、感受、成长、得胜为中心；不能只凭有没有「我」字判断。
- 照经文原文唱不等于没有问题：只唱经文里某件事、没有指向神的，焦点照样可以有问题。
- 拿不准就判成立（holds = true）。
只输出一个 JSON 对象，符合这个 JSON Schema：
{json.dumps(SCHEMA, ensure_ascii=False)}"""

EXCEPTION = {"F3", "C4"}


def squash(s):
    return re.sub(r"\s+", "", s or "")


def check(f, gen):
    r = json.loads(f.read_text())
    rv = r["review"]
    if "checked" in rv and "--redo" not in sys.argv:
        return
    first = json.loads((review_eval.SRC / f.name).read_text())
    meta, lyrics = review_eval.lyrics_of(f.stem)
    first_hits = first["evaluation"]["hits"]
    out = []
    for h in rv["remove"]:
        if h["code"] not in review_eval.HEAVY:
            continue
        orig = next((x for x in first_hits if x["code"] == h["code"] and x["line"] == h["line"]), None)
        if orig is None:
            out.append({**h, "accept": False, "by": "none", "note": "第一次的命中里找不到这一条"})
            continue
        line = squash(rv.get("named_line"))
        if h["code"] in EXCEPTION and rv["named"] and not (line and line[:8] in squash(lyrics)):
            out.append({**h, "accept": False, "by": "rule", "note": "复核说别处写明，但引的那句歌词里找不到"})
            continue
        # 规则例外类引句对得上也要再判：那句算「写明」还是只是「能推断」（ChatGPT 提醒），一起交给盲判
        user = (f"歌曲资料：\n{json.dumps(meta, ensure_ascii=False, indent=2)}\n\n歌词：\n{lyrics}\n\n"
                f"要判断的扣分：\n{json.dumps(orig, ensure_ascii=False, indent=2)}\n\n这一条扣分成立吗？")  # 盲判：不给看复核员要删的理由，免得被带着走
        v = None
        for attempt in range(3):
            try:
                v = json.loads(re.search(r"\{.*\}", gen(user, attempt), re.S).group(0))
                v["holds"]
                break
            except Exception:
                v = None
        if v is None:
            out.append({**h, "accept": False, "by": "error", "note": "第三次判输出不合法，保留原判"})
            continue
        out.append({**h, "accept": not v["holds"], "by": MODEL, "note": v["why"], "pending": bool(v["holds"])})
    rv["checked"] = out
    f.write_text(json.dumps(r, ensure_ascii=False, indent=2))
    print(f.stem, first["title"][:12], [(x["code"], "删" if x["accept"] else "留") for x in out], flush=True)


def main():
    args = sys.argv[1:]
    name = next((a for a in args if not a.startswith("--") and not a.isdigit()), "review-D230-deepseek-deepseek-v4-flash@low")
    workers = int(args[args.index("--workers") + 1]) if "--workers" in args else 8
    d = ROOT / "trial/results-local" / name
    gen = local_run.make_generator(MODEL, SYSTEM, SCHEMA)
    files = [f for f in sorted(d.glob("*.json")) if any(h["code"] in review_eval.HEAVY for h in json.loads(f.read_text())["review"]["remove"])]
    print("要核对", len(files), "首", flush=True)
    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(lambda f: check(f, gen), files))


if __name__ == "__main__":
    main()
