# /// script
# requires-python = ">=3.11"
# dependencies = ["requests"]
# ///
"""英文歌的英文评鉴 → 中文（D-366，JOSHUA 2026-10-11「英文用英文的话，会准，打分后，我们用本地翻译就好，不花钱的」）。

用法：uv run trial/translate_eval_zh.py [--dir v33-deepseek-deepseek-v4-flash@low] [--model qwen4-35b-a3b] [id …]
读 trial/results-local/<dir>/ 里 meta.output_language = "en" 的评鉴，用本机 llama.cpp（8080）翻成中文，
写 data/i18n/eval-zh/<id>.json（同 EvalEn 结构：summary / biblical_reason / focus_reason / clarity_reason /
focus_questions / hits[{code, why}]，另记 src_hash）。英文原文改了（重评）src_hash 对不上就重翻；已翻好的跳过。
网站 web/src/lib/songs.ts evaluationV2() 读它当中文界面的评鉴文字，没翻的中文界面先显示英文原文。
"""
import hashlib
import json
import re
import sys
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data/i18n/eval-zh"
LLM_URL = "http://127.0.0.1:8080/v1/chat/completions"  # 本机 llama.cpp，服务端 -np 1，串行调用
DEFAULT_MODEL = "qwen4-35b-a3b"
FQ = ("q1_final_object", "q2_role_of_I", "q3_source_of_hope", "q4_remove_god_test")

SYSTEM = """你是 TovCore 基督教歌评网的译者。把一首英文诗歌的神学评鉴从英文翻成简体中文。
要求：意思一字不改，不增不减，不加评论；语气平实，像中文神学评鉴员直接写的。
- 经文出处换成和合本书名全称 + 章:节（Galatians 2:20 →「加拉太书 2:20」）。
- 引的英文歌词原句保留英文原文，放在「」里，不要翻译。
- 检查点代号（B1、F2、R6 这类）原样保留。
- 神学用语按华人教会通用说法：grace 恩典、gospel 福音、atonement 赎罪 / 救赎、Trinity 三位一体、Lordship 主权、worship 敬拜。
- hits 按原顺序逐条翻，条数和输入一样。
只输出 JSON。"""

SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"}, "biblical_reason": {"type": "string"},
        "focus_reason": {"type": "string"}, "clarity_reason": {"type": "string"},
        "focus_questions": {"type": "object", "properties": {k: {"type": "string"} for k in FQ},
                            "required": list(FQ)},
        "hits": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["summary", "biblical_reason", "focus_reason", "clarity_reason", "focus_questions", "hits"],
}


def source(ev: dict) -> dict:
    return {"summary": ev.get("summary", ""), "biblical_reason": ev.get("biblical_reason", ""),
            "focus_reason": ev.get("focus_reason", ""), "clarity_reason": ev.get("clarity_reason", ""),
            "focus_questions": {k: (ev.get("focus_questions") or {}).get(k, "") for k in FQ},
            "hits": [h.get("why", "") for h in ev.get("hits", [])]}


def translate(model: str, src: dict) -> dict | None:
    for attempt in range(3):
        r = requests.post(LLM_URL, timeout=1800, json={
            "model": model, "temperature": 0.3 if attempt else 0.0,
            "response_format": {"type": "json_object", "schema": SCHEMA},
            "chat_template_kwargs": {"enable_thinking": False},
            "messages": [{"role": "system", "content": SYSTEM},
                         {"role": "user", "content": json.dumps(src, ensure_ascii=False, indent=1)}]})
        r.raise_for_status()
        try:
            out = json.loads(re.search(r"\{.*\}", r.json()["choices"][0]["message"]["content"], re.S).group(0))
        except Exception:
            continue
        if len(out.get("hits", [])) == len(src["hits"]) and re.search(r"[一-鿿]", out.get("summary", "")):
            return out
    return None


def main():
    a = sys.argv[1:]
    opt = lambda k, d: a[a.index(k) + 1] if k in a else d  # noqa: E731
    d = ROOT / "trial/results-local" / opt("--dir", "v33-deepseek-deepseek-v4-flash@low")
    model = opt("--model", DEFAULT_MODEL)
    only = {x for x in a if not x.startswith("--") and x not in (opt("--dir", ""), opt("--model", ""))}
    OUT.mkdir(parents=True, exist_ok=True)
    done = fail = 0
    for f in sorted(d.glob("*.json")):
        if only and f.stem not in only:
            continue
        r = json.loads(f.read_text())
        if r.get("meta", {}).get("output_language") != "en":
            continue
        src = source(r["evaluation"])
        h = hashlib.sha1(json.dumps(src, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]
        o = OUT / f.name
        if o.exists() and json.loads(o.read_text()).get("src_hash") == h:
            continue
        out = translate(model, src)
        if not out:
            fail += 1
            print(f.stem, "翻译失败，跳过", flush=True)
            continue
        hits = [{"code": x["code"], "why": w} for x, w in zip(r["evaluation"]["hits"], out["hits"])]
        o.write_text(json.dumps({**{k: out[k] for k in ("summary", "biblical_reason", "focus_reason", "clarity_reason",
                                                         "focus_questions")}, "hits": hits, "src_hash": h,
                                 "model": f"llamacpp:{model}"}, ensure_ascii=False, indent=1))
        done += 1
        print(f.stem, r.get("title", "")[:20], "|", out["summary"][:40], flush=True)
    print("翻好", done, "失败", fail)


if __name__ == "__main__":
    main()
