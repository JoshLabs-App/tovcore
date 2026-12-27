"""D-225 风格标签：情绪基调（最多 2 个）/ 能量 / 曲风，给推荐用。词表 data/style-taxonomy.json。

用法：
  python3 trial/style_tag.py sample 100          # 从已打过 tags-v1 的歌里随机抽 100 首试打（本机 Qwen，不花钱）
  python3 trial/style_tag.py tag z123 z456 ...    # 指定歌
  python3 trial/style_tag.py report               # 统计分布 + 抽样列表
  --model local:qwen4-35b-a3b（默认）
结果：trial/results-local/style-v1-<模型>/<id>.json
"""
import json
import random
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import local_run  # noqa: E402

ROOT = local_run.ROOT
TAX = json.loads((ROOT / "data/style-taxonomy.json").read_text())
KEYS = (("moods", "moods", 2), ("energy", "energies", 1), ("styles", "styles", 3))  # D-319：风格多选，最多 3 个
LISTS = {"moods", "styles"}
VERSION = "style-v2"  # v1 风格单选；v2 起多选（D-319）


def out_dir(model):
    return ROOT / "trial/results-local" / f"{VERSION}-{model.split(':', 1)[1].replace(':', '-')}"


def schema():
    en = lambda k: [x["code"] for x in TAX[k]]  # noqa: E731
    return {"type": "object", "properties": {
        "moods": {"type": "array", "maxItems": 2, "items": {"type": "string", "enum": en("moods")}},
        "energy": {"type": "string", "enum": en("energies")},
        "styles": {"type": "array", "minItems": 1, "maxItems": 3, "items": {"type": "string", "enum": en("styles")}}},
        "required": ["moods", "energy", "styles"], "additionalProperties": False}


def system():
    table = lambda k: "\n".join(f"- {x['code']}（{x['zh']}）：{x['rule']}" for x in TAX[k])  # noqa: E731
    return f"""你是 TovCore 基督教诗歌网的风格标注员。根据歌词和歌曲资料，判断这首歌听起来是什么感觉，用于给喜欢相似风格的人推荐。不评神学对错，不解释。

规则：
- 只能用下面列出的 code。
- moods：整首歌的情绪基调，1–2 个，第一个是最主要的。
- energy：按歌词的口吻和结构推测快慢（欢呼、拍手、宣告多偏快；默想、祷告、认罪多偏慢）。
- styles：曲风，1–3 个，第一个是最主要的。每种曲风按它自己的说明单独判断：符合的才选，不符合的不要凑数；一首歌同时符合几种就都选上。参考音乐人、专辑、年代和歌词用语。

情绪基调 moods：
{table("moods")}

能量 energy：
{table("energies")}

曲风 style：
{table("styles")}

只输出一个 JSON 对象，符合这个 JSON Schema：
{json.dumps(schema(), ensure_ascii=False)}"""


def clean(raw):
    out = {}
    for key, k, n in KEYS:
        ok = [x["code"] for x in TAX[k]]
        v = raw.get(key)
        vals = [x for x in dict.fromkeys(v if isinstance(v, list) else [v]) if x in ok][:n]
        out[key] = vals if key in LISTS else (vals[0] if vals else None)
    return out


def tag(ids, model):
    sysmsg = system()
    gen = local_run.make_generator(model, sysmsg, schema())
    d = out_dir(model)
    d.mkdir(parents=True, exist_ok=True)
    for s, meta, lyrics in local_run.songs_to_eval(ids):
        if (d / f"{s['id']}.json").exists():
            continue
        raw = None
        for attempt in range(3):
            try:
                raw = json.loads(re.search(r"\{.*\}", gen(f"歌曲资料：\n{json.dumps(meta, ensure_ascii=False)}\n\n歌词：\n{lyrics}", attempt), re.S).group(0))
                break
            except Exception:
                raw = None
        if raw is None:
            print(s["id"], "输出不是合法 JSON，跳过", flush=True)
            continue
        r = {"id": s["id"], "title": meta["title"], "artist": meta.get("artist") or meta.get("publisher_or_ministry", ""),
             "tags": clean(raw), "raw": raw,
             "meta": {"version": VERSION, "model": model,
                      "evaluated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}}
        (d / f"{s['id']}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2))
        t = r["tags"]
        print(s["id"], meta["title"][:14], "|", t["moods"], t["energy"], t["styles"], flush=True)


def report(model):
    rs = [json.loads(f.read_text()) for f in sorted(out_dir(model).glob("*.json"))]
    zh = {x["code"]: x["zh"] for k in ("moods", "energies", "styles") for x in TAX[k]}
    print(f"共 {len(rs)} 首")
    for key in ("moods", "energy", "styles"):
        c = Counter(x for r in rs for x in (r["tags"][key] if key in LISTS else [r["tags"][key]]) if x)
        print(key, "  ".join(f"{zh[k]} {n}" for k, n in c.most_common()))
    for r in rs:
        t = r["tags"]
        print(f"{r['id']:<8}{r['title'][:16]:<18}{r['artist'][:10]:<12}{'/'.join(zh[m] for m in t['moods']):<12}{zh.get(t['energy'], '-'):<3}{'/'.join(zh[x] for x in t['styles'])}")


if __name__ == "__main__":
    args = sys.argv[1:]
    model = "local:qwen4-35b-a3b"
    if "--model" in args:
        i = args.index("--model")
        model = args[i + 1]
        del args[i:i + 2]
    local_run.THINK = False
    cmd = args[0]
    if cmd == "sample":
        pool = sorted(f.stem for f in (ROOT / "trial/results-local/tags-v1-deepseek-deepseek-v4-flash@low").glob("z*.json"))
        tag(set(random.Random(225).sample(pool, int(args[1]))), model)
    elif cmd == "tag":
        tag(set(args[1:]), model)
    else:
        report(model)
