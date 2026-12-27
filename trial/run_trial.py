# /// script
# requires-python = ">=3.10"
# dependencies = ["anthropic"]
# ///
"""【v1，已被 v2.0 取代（D-98）：新评鉴用 trial/rubric_v2.py】10 首歌试跑 AI 神学性评鉴（docs/HANDOFF.md 下一步 1）。

两段：
  find  —— 模型自己上网找歌词和资料，存进 .cache/lyrics/<id>.json（不进仓库）。
  eval  —— 按 docs/THEOLOGY-RUBRIC.md 评鉴，结果存 trial/results/<id>.json（不含歌词全文）。

用法：
  uv run trial/run_trial.py find [id ...]
  uv run trial/run_trial.py eval [id ...]
  uv run trial/run_trial.py report      # 汇总 → trial/results/summary.json + 费用
"""
import json
import sys
from pathlib import Path

import anthropic

ROOT = Path(__file__).resolve().parent.parent
SONGS = json.loads((ROOT / "trial/songs.json").read_text())
CACHE = ROOT / ".cache/lyrics"
RESULTS = ROOT / "trial/results"
MODEL = "claude-opus-5-5"
RUBRIC_VERSION = "1.0"
PROMPT_VERSION = "eval-v1"
PRICE_IN, PRICE_OUT, PRICE_CACHE_READ = 4.0, 20.0, 0.20  # $/MTok，claude-api 技能 2026-09-25 价格表


def api_key() -> str:
    # 用 01youtube 项目里的同一把 Anthropic key，只在运行时读，不复制进本仓库
    for line in (ROOT.parent / "01youtube/.env").read_text().splitlines():
        if line.startswith("ANTHROPIC_API_KEY="):
            return line.split("=", 1)[1].strip().strip('"')
    sys.exit("找不到 ANTHROPIC_API_KEY")


client = anthropic.Anthropic(api_key=api_key(), base_url="https://api.anthropic.com")


def call(**kw):
    """带 pause_turn 续跑 + 拒答兜底的一次调用；返回 (最终文本, usage 列表)。"""
    messages = kw.pop("messages")
    usages = []
    for _ in range(6):
        resp = client.beta.messages.create(
            model=MODEL,
            betas=["server-side-fallback-2026-07-01"],
            extra_body={"fallbacks": "default"},
            messages=messages,
            **kw,
        )
        usages.append(resp.usage.model_dump())
        if resp.stop_reason == "pause_turn":
            messages = messages + [{"role": "assistant", "content": resp.content}]
            continue
        if resp.stop_reason == "refusal":
            raise RuntimeError(f"refusal: {resp.stop_details}")
        if resp.stop_reason == "max_tokens":
            raise RuntimeError("max_tokens")
        text = "".join(b.text for b in resp.content if b.type == "text")
        return text, usages
    raise RuntimeError("pause_turn 次数过多")


# ---------- find ----------
FIND_SCHEMA = {
    "type": "object",
    "properties": {
        "found": {"type": "boolean"},
        "title": {"type": "string"},
        "publisher_or_ministry": {"type": "string", "description": "出处 / 事工，如 赞美之泉、公版圣诗"},
        "lyricist": {"type": "string"},
        "composer": {"type": "string"},
        "year": {"type": "string"},
        "is_translation": {"type": "boolean"},
        "original_title": {"type": "string"},
        "translator": {"type": "string"},
        "lyrics": {"type": "string", "description": "完整歌词，逐行，原样照录，段落之间空一行"},
        "lyrics_sources": {"type": "array", "items": {"type": "string"}, "description": "歌词来源网址"},
        "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
        "notes": {"type": "string", "description": "版本差异、出处存疑等"},
    },
    "required": ["found", "title", "publisher_or_ministry", "lyricist", "composer", "year",
                 "is_translation", "original_title", "translator", "lyrics", "lyrics_sources",
                 "confidence", "notes"],
    "additionalProperties": False,
}

FIND_SYSTEM = """你在为一个基督教诗歌资料库查资料。根据给定的描述，确定是哪一首中文诗歌，然后上网找到它**完整、准确**的中文歌词和基本资料。
- 歌词要逐字照录，不改写、不补全、不省略副歌重复；尽量用两个来源互相核对，不一致时以官方来源（出版方网站、官方视频说明）为准，并在 notes 写明差异。
- 繁体来源就保留繁体，不要转换。
- 出处、作词、作曲、年份查不到就填空字符串，不要猜；查到的资料和描述不符（例如出处其实不是描述里的事工），按描述里的替代规则处理，并在 notes 说明。
- 描述里只给了类别、没有指定歌名的，挑一首在华人教会确实广为传唱、符合该类别的歌，并在 notes 写为什么选它。"""


def find(song):
    text, usages = call(
        max_tokens=16000,
        system=FIND_SYSTEM,
        output_config={"effort": "medium", "format": {"type": "json_schema", "schema": FIND_SCHEMA}},
        tools=[{"type": "web_search_20260209", "name": "web_search", "max_uses": 6},
               {"type": "web_fetch_20260209", "name": "web_fetch", "max_uses": 6}],
        messages=[{"role": "user", "content": song["query"]}],
    )
    data = json.loads(text)
    CACHE.mkdir(parents=True, exist_ok=True)
    (CACHE / f"{song['id']}.json").write_text(json.dumps({**data, "_usage": usages}, ensure_ascii=False, indent=2))
    return data


# ---------- eval ----------
def stars_item(desc):
    return {
        "type": "object",
        "properties": {
            "stars": {"type": "integer", "enum": [1, 2, 3, 4, 5]},
            "reason": {"type": "string", "description": desc},
            "quoted_lines": {"type": "array", "items": {"type": "string"},
                             "description": "支撑判断的歌词短句（每句不超过 15 字，最多 3 句）"},
            "scripture_refs": {"type": "array", "items": {"type": "string"}, "description": "相关经文出处，如 约翰福音 3:16"},
        },
        "required": ["stars", "reason", "quoted_lines", "scripture_refs"],
        "additionalProperties": False,
    }


EVAL_SCHEMA = {
    "type": "object",
    "properties": {
        "biblical": stars_item("合乎圣经：理由，2–4 句"),
        "focus": {
            "type": "object",
            "properties": {
                "q1_final_object": {"type": "string"},
                "q2_role_of_I": {"type": "string"},
                "q3_source_of_hope": {"type": "string"},
                "q4_remove_god_test": {"type": "string"},
                **stars_item("神学焦点：理由，2–4 句")["properties"],
            },
            "required": ["q1_final_object", "q2_role_of_I", "q3_source_of_hope", "q4_remove_god_test",
                         "stars", "reason", "quoted_lines", "scripture_refs"],
            "additionalProperties": False,
        },
        "clarity": stars_item("神学表达清晰度：理由，2–4 句"),
        "content_tags": {"type": "array", "items": {"type": "string", "enum": [
            "福音内容", "十字架", "复活", "圣灵", "三一", "医治", "宣告式语言", "物质祝福",
            "认罪悔改", "哀歌求告", "感恩", "赞美神的属性", "委身奉献", "教会合一", "宣教",
            "属灵争战", "末世盼望", "神的话语", "亲密关系语言"]}},
        "theology_depth": {"type": "string", "enum": ["浅显", "适中", "深厚"]},
        "summary": {"type": "string", "description": "一句话总评，给普通信徒看，30 字以内"},
        "self_check": {"type": "string", "description": "对照「AI 容易犯的错」7 条自查：哪条有风险、怎么避免的"},
    },
    "required": ["biblical", "focus", "clarity", "content_tags", "theology_depth", "summary",
                 "self_check"],
    "additionalProperties": False,
}

EVAL_SYSTEM = f"""你是 TovCore 基督教歌评网的神学评鉴员。你按下面这份**公开、统一**的标准，给一首中文诗歌的歌词评「神学性」三小项。
你的评分会公开显示，并附理由和经文，读者来自不同宗派；你的任务是公平地照标准评，不是表达个人或某个宗派的偏好。

底线：使徒信经、尼西亚信经。宗派差异（预定论、灵恩、恩赐、医治、宣告等）不扣分，只在歌词字面出现时打内容标签。
只评歌词**明确写出来**的内容。理由要具体指向歌词，引用的歌词每句不超过 15 字。

以下是评分标准全文（版本 {RUBRIC_VERSION}）：

{(ROOT / "docs/THEOLOGY-RUBRIC-v1.md").read_text()}

输出要求：
- 三小项各给整数星 1–5，总分由系统按规则计算，你不用算。
- 神学焦点必须先逐一回答四个问题，再给星。
- content_tags 只选歌词里确实出现的；theology_depth 是标签，不影响星级。
- 不要轻易给满分。每一项先按 4 星看，要升到 5 星必须有依据：整首歌没有任何一句落在该项 ★4 的描述里（少量简化、个别措辞可能误解、较多篇幅讲人的经历、一两处留白），并在理由里写出支撑 5 星的具体歌词。只要有一句落在 ★4 描述里，就给 4 星。
- 这不是扣分：「不可扣分原则」里列的情况照样不扣；满分留给各项都无可挑剔的歌。"""


def evaluate(song, info):
    meta = {k: info[k] for k in ("title", "publisher_or_ministry", "lyricist", "composer", "year",
                                 "is_translation", "original_title", "translator")}
    head = f"歌曲资料：\n{json.dumps(meta, ensure_ascii=False, indent=2)}\n\n"
    if info["lyrics"].strip():
        user, tools, mode = head + f"歌词：\n{info['lyrics']}", [], "lyrics-given"
    else:
        # 模型不肯照录有版权的歌词，改成评鉴时自己去来源网页读（只读不抄）
        urls = "\n".join(info["lyrics_sources"])
        user = head + ("歌词请用 web_fetch 打开下面的网址阅读（至少读一个，能读两个就互相核对），读完按标准评鉴。"
                       "不要在输出里抄录歌词，只按要求引用短句。\n" + urls)
        tools, mode = [{"type": "web_fetch_20260209", "name": "web_fetch", "max_uses": 5}], "lyrics-fetched"
    text, usages = call(
        max_tokens=16000,
        tools=tools,
        system=[{"type": "text", "text": EVAL_SYSTEM, "cache_control": {"type": "ephemeral"}}],
        output_config={"effort": "high", "format": {"type": "json_schema", "schema": EVAL_SCHEMA}},
        messages=[{"role": "user", "content": user}],
    )
    ev = json.loads(text)
    b, f, c = ev["biblical"]["stars"], ev["focus"]["stars"], ev["clarity"]["stars"]
    avg = round((b + f + c) / 3 * 2) / 2  # 半星
    total = min(avg, 2.0) if b <= 2 else avg
    out = {
        "id": song["id"], "group": song["group"], "song": meta,
        "lyrics_sources": info["lyrics_sources"], "find_confidence": info["confidence"], "find_notes": info["notes"],
        "theology_total": total, "evaluation": ev,
        "run": {"model": MODEL, "rubric_version": RUBRIC_VERSION, "prompt_version": PROMPT_VERSION, "effort": "high", "lyrics_mode": mode},
        "_usage": usages,
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / f"{song['id']}.json").write_text(json.dumps(out, ensure_ascii=False, indent=2))
    return out


def cost(usages):
    t = 0.0
    for u in usages:
        t += (u.get("input_tokens", 0) + u.get("cache_creation_input_tokens", 0) * 1.25) * PRICE_IN / 1e6
        t += u.get("cache_read_input_tokens", 0) * PRICE_CACHE_READ / 1e6
        t += u.get("output_tokens", 0) * PRICE_OUT / 1e6
        st = u.get("server_tool_use") or {}
        t += (st.get("web_search_requests") or 0) * 0.01  # $10 / 1000 次
    return t


def report():
    rows, total_cost = [], 0.0
    for s in SONGS:
        p = RESULTS / f"{s['id']}.json"
        if not p.exists():
            continue
        r = json.loads(p.read_text())
        fc = cost(json.loads((CACHE / f"{s['id']}.json").read_text()).get("_usage", []))
        ec = cost(r["_usage"])
        total_cost += fc + ec
        e = r["evaluation"]
        rows.append({"id": s["id"], "title": r["song"]["title"], "from": r["song"]["publisher_or_ministry"],
                     "b": e["biblical"]["stars"], "f": e["focus"]["stars"], "c": e["clarity"]["stars"],
                     "total": r["theology_total"], "depth": e["theology_depth"], "review": e.get("needs_human_review", False),
                     "cost": round(fc + ec, 3)})
    (RESULTS / "summary.json").write_text(json.dumps({"rows": rows, "total_cost_usd": round(total_cost, 2)},
                                                     ensure_ascii=False, indent=2))
    for r in rows:
        print(r)
    print(f"总费用约 ${total_cost:.2f}")


if __name__ == "__main__":
    cmd, ids = sys.argv[1], set(sys.argv[2:])
    todo = [s for s in SONGS if not ids or s["id"] in ids]
    if cmd == "report":
        report()
        sys.exit()
    for s in todo:
        try:
            if cmd == "find":
                d = find(s)
                print(s["id"], d["title"], "|", d["publisher_or_ministry"], "|", d["confidence"],
                      "| 歌词", len(d["lyrics"]), "字", flush=True)
            elif cmd == "eval":
                info = json.loads((CACHE / f"{s['id']}.json").read_text())
                if not info["found"] or not (info["lyrics"].strip() or info["lyrics_sources"]):
                    print(s["id"], "没找到歌词，跳过", flush=True)
                    continue
                r = evaluate(s, info)
                e = r["evaluation"]
                print(s["id"], r["song"]["title"], "| 合乎圣经", e["biblical"]["stars"], "焦点", e["focus"]["stars"],
                      "清晰", e["clarity"]["stars"], "→", r["theology_total"], flush=True)
        except Exception as ex:  # 单首失败不影响其它
            print(s["id"], "失败：", repr(ex)[:300], flush=True)
