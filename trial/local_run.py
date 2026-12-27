# /// script
# requires-python = ">=3.10"
# dependencies = ["mlx-lm", "requests", "beautifulsoup4"]
# ///
"""本机模型试跑（D-23：不花 API 钱）。

  fetch    —— 抓 .cache/lyrics/<id>.json 里的来源网页，取出歌词存 .cache/lyrics-text/<id>.txt（内部分析用，不进仓库）
  eval     —— 本机模型按同一份标准评鉴，结果存 trial/results-local/<模型短名>/<id>.json
  compare  —— 和 Opus 结果（trial/results）逐项对比

用法：uv run trial/local_run.py fetch|eval|compare [--model mlx-community/Qwen3-4B-Instruct-2507-4bit | local:qwen4-35b-a3b（旧写法 ollama:<名> 也认）] [id ...]
"""
import json
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCAL_URL = "http://127.0.0.1:8080/v1/chat/completions"  # 本机 llama.cpp，launchd 常驻，服务端 -np 1（同一时间一个请求）
LOCAL_MODEL = "qwen4-35b-a3b"
LOCAL_PREFIXES = ("local:", "ollama:")  # ollama: 是旧写法，保留兼容
THINK = True  # --no-think 关掉模型的「先思考」（只对 ollama 有效）
NUM_PREDICT = -1  # ollama 最多输出多少词元；-1 = 不限（D-367：glm / gemma 开思考会停不下来）
SONGS = json.loads((ROOT / "trial/songs.json").read_text())
FOUND = ROOT / ".cache/lyrics"
TEXT = ROOT / ".cache/lyrics-text"
CJK = re.compile(r"[一-鿿]")
SKIP = ("youtube.com", "youtu.be", "apple.com", "line.me", "store", "bookstore", "shazam.com", "audiomack.com",
        "wikipedia.org")


def lyric_block(text: str) -> str:
    """网页文字里找最长的一段「短中文行」连续区，当作歌词。"""
    lines = [l.strip() for l in text.splitlines()]
    best, cur, gap = [], [], 0
    for l in lines:
        if not l:
            gap += 1
            if gap <= 2:
                cur.append("")
            continue
        gap = 0
        if len(l) <= 40 and len(CJK.findall(l)) >= max(2, len(l) * 0.4):
            cur.append(l)
        else:
            if sum(1 for x in cur if x) > sum(1 for x in best if x):
                best = cur
            cur = []
    if sum(1 for x in cur if x) > sum(1 for x in best if x):
        best = cur
    return "\n".join(best).strip()


def fetch(ids):
    import requests
    from bs4 import BeautifulSoup
    TEXT.mkdir(parents=True, exist_ok=True)
    for s in SONGS:
        if ids and s["id"] not in ids:
            continue
        info = json.loads((FOUND / f"{s['id']}.json").read_text())
        if info["lyrics"].strip():  # 找歌那一步已经给了歌词
            (TEXT / f"{s['id']}.txt").write_text(info["lyrics"])
            print(s["id"], "用已有歌词", len(info["lyrics"]), "字")
            continue
        cands = []
        for url in info["lyrics_sources"]:
            if any(k in url for k in SKIP):
                continue
            try:
                r = requests.get(url, timeout=20, headers={"User-Agent": "Mozilla/5.0"})
                r.encoding = r.apparent_encoding
                soup = BeautifulSoup(r.text, "html.parser")
                for t in soup(["script", "style", "nav", "header", "footer"]):
                    t.decompose()
                block = lyric_block(soup.get_text("\n"))
                cands.append((sum(1 for x in block.splitlines() if x.strip()), url, block))
            except Exception as ex:
                print(s["id"], "抓取失败", url, repr(ex)[:80])
        cands.sort(reverse=True)
        if cands and cands[0][0] >= 6:
            n, url, block = cands[0]
            (TEXT / f"{s['id']}.txt").write_text(block)
            print(s["id"], "取到", n, "行", "←", url)
        else:
            print(s["id"], "没取到歌词", [(c[0], c[1]) for c in cands])


def load_eval_bits():
    # 复用 API 版的系统提示词和 schema，保证标准一致；只 import 常量，不连 API
    src = (ROOT / "trial/run_trial.py").read_text()
    ns = {"Path": Path, "ROOT": ROOT, "json": json}
    start = src.index("def stars_item")
    end = src.index("def evaluate")
    exec(src[src.index("RUBRIC_VERSION ="):src.index("PRICE_IN")], ns)
    exec(src[start:end], ns)
    return ns["EVAL_SYSTEM"], ns["EVAL_SCHEMA"]


def make_generator(model_id, system, schema):
    """返回 gen(user, attempt) -> 原始文字。model_id 以 local: / ollama:（旧写法）开头走本机 llama.cpp 8080，
    claude: 开头走 Claude 订阅（本机 claude -p，去掉 ANTHROPIC_API_KEY 免得走花钱的 API，D-133），否则走 mlx。"""
    if model_id.startswith("claude:"):
        import os
        import subprocess
        import tempfile
        name = model_id.split(":", 1)[1]
        sp = tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False)
        sp.write(system)
        sp.close()
        env = {k: v for k, v in os.environ.items() if k not in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN")}

        cwd = tempfile.mkdtemp()  # 空目录里跑，不带进项目的 CLAUDE.md

        def gen(user, attempt):
            while True:  # 订阅额度用完（usage limit / rate limit）不算失败，等 10 分钟再试
                p = subprocess.run(["claude", "-p", "--model", name, "--system-prompt-file", sp.name,
                                    "--json-schema", json.dumps(schema, ensure_ascii=False), "--output-format", "json",
                                    "--tools", "", "--no-session-persistence", "--setting-sources", ""],
                                   input=user, capture_output=True, text=True, env=env, timeout=1800, cwd=cwd)
                try:
                    j = json.loads(p.stdout)
                except Exception:
                    j = {"is_error": True, "result": (p.stdout + p.stderr)[-300:]}
                msg = str(j.get("result", "")) if j.get("is_error") else ""
                if re.search(r"limit|overloaded|529|429", msg, re.I):
                    print(f"  [订阅额度 / 限流：{msg[:120]}，10 分钟后再试]", flush=True)
                    time.sleep(600)
                    continue
                break
            if j.get("is_error"):
                raise RuntimeError(j.get("result"))
            u = j.get("usage", {})
            print(f"  [输入 {u.get('input_tokens')} + 缓存 {u.get('cache_read_input_tokens')} 词元，输出 {u.get('output_tokens')} 词元，"
                  f"用时 {j.get('duration_ms', 0) / 1000:.0f} 秒，订阅]", flush=True)
            out = j.get("structured_output")
            return json.dumps(out, ensure_ascii=False) if out else j.get("result", "")
        return gen
    if model_id.startswith("deepseek:"):
        import os
        import requests
        name, _, effort = model_id.split(":", 1)[1].partition("@")  # deepseek-v4-flash@low / @off；不写 = 默认 high
        extra = {"thinking": {"type": "disabled"}} if effort == "off" else {"reasoning_effort": effort} if effort else {}
        key = os.environ.get("DEEPSEEK_API_KEY") or (Path.home() / ".config/deepseek/key").read_text().strip()

        def gen(user, attempt):
            r = requests.post("https://api.deepseek.com/chat/completions", timeout=1800,
                              headers={"Authorization": f"Bearer {key}"}, json={
                                  "model": name, "response_format": {"type": "json_object"}, **extra,
                                  "temperature": 0.3 if attempt else 0.0,
                                  "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]})
            r.raise_for_status()
            j = r.json()
            u = j.get("usage", {})
            print(f"  [输入 {u.get('prompt_tokens')}（缓存命中 {u.get('prompt_cache_hit_tokens')}）词元，"
                  f"输出 {u.get('completion_tokens')} 词元，DeepSeek API]", flush=True)
            return j["choices"][0]["message"]["content"]
        return gen
    if model_id.startswith(LOCAL_PREFIXES):
        import requests
        name = LOCAL_MODEL  # 兼容：任何 ollama:<旧模型名> / local:<名> 都映射到本机唯一模型（2026-12-05）

        def gen(user, attempt):
            # 服务中途退出时别当「输出不是合法 JSON」一路跳过（O-254），等 launchd 拉起再问同一首，最多等 30 分钟
            import time
            body = {"model": name, "temperature": 0.3 if attempt else 0.0,
                    "response_format": {"type": "json_object", "schema": schema},
                    "chat_template_kwargs": {"enable_thinking": THINK not in (False, "off", None)},
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]}
            if NUM_PREDICT and NUM_PREDICT > 0:
                body["max_tokens"] = NUM_PREDICT
            for wait in range(60):
                try:
                    r = requests.post(LOCAL_URL, timeout=1800, json=body)
                    if r.status_code < 500:
                        break
                    print(f"  [本机模型 {r.status_code}：{r.text[:120]}，30 秒后重试]", flush=True)
                except requests.ConnectionError:
                    print("  [本机模型服务（8080）连不上，30 秒后再试]", flush=True)
                time.sleep(30)
            r.raise_for_status()
            j = r.json()
            u, t = j.get("usage") or {}, j.get("timings") or {}
            msg = j["choices"][0]["message"]
            print(f"  [输入 {u.get('prompt_tokens')} 词元，输出 {u.get('completion_tokens')} 词元，"
                  f"思考 {len(msg.get('reasoning_content') or '')} 字，"
                  f"用时 {(t.get('prompt_ms', 0) + t.get('predicted_ms', 0)) / 1000:.0f} 秒]", flush=True)
            return msg["content"]
        return gen
    from mlx_lm import generate, load
    from mlx_lm.sample_utils import make_sampler
    model, tok = load(model_id)

    def gen(user, attempt):
        prompt = tok.apply_chat_template([{"role": "system", "content": system}, {"role": "user", "content": user}],
                                         add_generation_prompt=True, tokenize=False)
        return generate(model, tok, prompt=prompt, max_tokens=3000, sampler=make_sampler(temp=0.3 if attempt else 0.0))
    return gen


def songs_to_eval(ids):
    """试跑歌（01…10）读 .cache/lyrics-text；z<编号> 直接读爱赞美缓存 .cache/zanmei/songs.jsonl。"""
    for s in SONGS:
        if ids and s["id"] not in ids:
            continue
        p = TEXT / f"{s['id']}.txt"
        if not p.exists():
            print(s["id"], "没有歌词，跳过")
            continue
        info = json.loads((FOUND / f"{s['id']}.json").read_text())
        yield s, {k: info[k] for k in ("title", "publisher_or_ministry", "lyricist", "composer", "year",
                                       "is_translation", "original_title", "translator")}, p.read_text()
    yt = {i for i in ids if i.startswith("yt-")}  # YouTube 官方频道新歌（D-138 / D-156）：歌词在 .cache/ytchan/lyrics.jsonl
    bad = ROOT / "data/lyrics-bad.json"  # O-220：歌词抓错的不评
    yt -= set(json.loads(bad.read_text())["songs"]) if bad.exists() else set()
    if yt and (ROOT / ".cache/ytchan/lyrics.jsonl").exists():
        ch = json.loads((ROOT / "data/channel-songs.json").read_text())
        ch = {x["id"]: x for x in (ch if isinstance(ch, list) else ch.get("songs", []))}
        for line in (ROOT / ".cache/ytchan/lyrics.jsonl").open():
            d = json.loads(line)
            if d["id"] in yt and (d.get("lyrics") or "").strip() and d["id"] in ch:
                x = ch[d["id"]]
                yield {"id": d["id"]}, {"title": x["title"], "artist": x["artist"], "year": x.get("year", ""),
                                        "writers": x.get("writers", "")}, d["lyrics"].strip()
    want = {int(i[1:]) for i in ids if i.startswith("z")}
    if want:
        for line in (ROOT / ".cache/zanmei/songs.jsonl").open():
            d = json.loads(line)
            if d["id"] in want and d.get("lyrics"):
                yield {"id": f"z{d['id']}"}, {"title": d["title"], "artist": d.get("artist", ""),
                                              "album": d.get("album", "")}, d["lyrics"]


def evaluate(ids, model_id):
    system, schema = load_eval_bits()
    system += ("\n\n只输出一个 JSON 对象，不要任何其他文字、不要代码块标记。JSON 必须符合这个 JSON Schema：\n"
               + json.dumps(schema, ensure_ascii=False))
    gen = make_generator(model_id, system, schema)
    out_dir = result_dir(model_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    for s, meta, lyrics in songs_to_eval(ids):
        user = f"歌曲资料：\n{json.dumps(meta, ensure_ascii=False, indent=2)}\n\n歌词：\n{lyrics}"
        ev = None
        for attempt in range(3):
            raw = gen(user, attempt)
            m = re.search(r"\{.*\}", raw, re.S)
            try:
                ev = json.loads(m.group(0))
                [ev[k]["stars"] for k in ("biblical", "focus", "clarity")]
                break
            except Exception:
                ev = None
        if ev is None:
            print(s["id"], "输出不是合法 JSON，跳过")
            continue
        b, f, c = (int(ev[k]["stars"]) for k in ("biblical", "focus", "clarity"))
        avg = round((b + f + c) / 3 * 2) / 2
        total = min(avg, 2.0) if b <= 2 else avg
        (out_dir / f"{s['id']}.json").write_text(json.dumps(
            {"id": s["id"], "title": meta["title"], "theology_total": total, "evaluation": ev, "model": model_id},
            ensure_ascii=False, indent=2))
        print(s["id"], meta["title"][:12], "|", b, f, c, "→", total, flush=True)


def result_dir(model_id):
    return ROOT / "trial/results-local" / (model_id.split("/")[-1].replace(":", "-") + ("" if THINK else "-nothink"))


def compare(model_id):
    d = result_dir(model_id)
    diffs = []
    for s in SONGS:
        a, l = ROOT / f"trial/results/{s['id']}.json", d / f"{s['id']}.json"
        if not (a.exists() and l.exists()):
            continue
        A, L = json.loads(a.read_text()), json.loads(l.read_text())
        sa = [A["evaluation"][k]["stars"] for k in ("biblical", "focus", "clarity")]
        sl = [int(L["evaluation"][k]["stars"]) for k in ("biblical", "focus", "clarity")]
        diffs += [abs(x - y) for x, y in zip(sa, sl)]
        print(s["id"], A["song"]["title"][:10], "Opus", sa, A["theology_total"], "| 本机", sl, L["theology_total"])
    if diffs:
        print(f"小项一致 {sum(1 for x in diffs if x == 0)}/{len(diffs)}，差 1 星 {diffs.count(1)}，差 2 星以上 {sum(1 for x in diffs if x >= 2)}")


if __name__ == "__main__":
    args = sys.argv[1:]
    model = "mlx-community/Qwen3-4B-Instruct-2507-4bit"
    if "--model" in args:
        i = args.index("--model")
        model = args[i + 1]
        del args[i:i + 2]
    if "--no-think" in args:
        args.remove("--no-think")
        THINK = False
    cmd, ids = args[0], set(args[1:])
    {"fetch": lambda: fetch(ids), "eval": lambda: evaluate(ids, model), "compare": lambda: compare(model)}[cmd]()
