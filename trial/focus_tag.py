"""D-429 歌词「焦点」标签：god 仰望神 / dialog 向神倾诉 / self 我的心路，本机小模型三选一。

用法：
  python3 trial/focus_tag.py sample 50     # 从推荐池随机抽 50 首试打
  python3 trial/focus_tag.py all           # 推荐池全部（已打过的跳过）
  python3 trial/focus_tag.py report        # 分布 + 列表
  python3 trial/focus_tag.py export        # 写 data/song-focus.json（网站目录 / 推荐池 / 三端电台读它）
调本机 llama.cpp（127.0.0.1:8080，OpenAI 兼容，服务端 -np 1）单路跑；2026-12-05 从 Ollama 迁来，Windows 隧道不再用。
结果：trial/results-local/focus-v2-<模型>/<id>.json
"""
import json
import os
import queue
import random
import socket
import subprocess
import sys
import threading
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import local_run  # noqa: E402

ROOT = local_run.ROOT
LLM_BASE = "http://127.0.0.1:8080/v1"  # 本机 llama.cpp，launchd 常驻
MODEL = os.environ.get("FOCUS_MODEL", "qwen4-35b-a3b")
VERSION = "focus-v2"
OUT = ROOT / "trial/results-local" / f"{VERSION}-{MODEL.replace(':', '-')}"
POOL = ROOT / "trial/results-local/style-v2-qwen3.5-4b"  # 推荐池 = 打过风格标签的歌
WORKERS = [("mac", LLM_BASE)]  # 服务端 -np 1，同一时间只处理一个请求，只开一路
ZH = {"god": "仰望神", "dialog": "向神倾诉", "self": "我的心路"}

SYSTEM = """你读一首基督教诗歌的歌词，回答两个问题。先通读全篇，尤其看副歌。
1. to（这首歌主要对谁唱）：
   - god：对神说话（「你 / 祢」指神：「你是我的神」「我要跟随你」「你让我不再孤单」）
   - people：对听众、朋友、彼此、未信的人说话（「耶稣爱你」「朋友你可知道」「我们一起走」），或互相劝勉、传福音
   - about：不对谁说，是在宣告、叙述、描写（「祂是王」「主耶稣是救主」）
2. about（主要在讲什么）：
   - god：神是谁、神做了什么——属性、作为、十架、救恩、主权、荣耀
   - us：我 / 我们和神之间——我爱你、我渴慕你、我需要你、你带领我、我献上、我认罪
   - me：我 / 我们自己——感受、经历、挣扎、见证、决心、人生道理，神在背景里
注意：「你」不一定是神，要看上下文；「我」多不等于讲自己。
reason 不超过 20 字，要具体引用歌词里的意思，不要套话。"""
SCHEMA = {"type": "object", "properties": {"to": {"enum": ["god", "people", "about"]},
                                           "about": {"enum": ["god", "us", "me"]},
                                           "reason": {"type": "string"}}, "required": ["to", "about", "reason"]}


def focus_of(d):
    """对人唱 / 讲自己 → self；讲神 → god；我和神之间 → dialog。"""
    if d["to"] == "people" or d["about"] == "me":
        return "self"
    return "god" if d["about"] == "god" else "dialog"


# ── 看资源跑（JOSHUA 2026-10-14「资源允许时就跑，紧张时就停一下」）──
CHECK_EVERY = 60  # 暂停时每分钟看一次


def _sh(*cmd):
    return subprocess.run(cmd, capture_output=True, text=True).stdout


def avail_gb():
    """空闲 + 可回收（inactive / purgeable / speculative）内存，GB。"""
    v = _sh("vm_stat")
    page = int(v.split("page size of ")[1].split()[0])
    n = {k.strip(): int(x.strip().rstrip(".")) for k, x in (ln.split(":") for ln in v.splitlines()[1:] if ":" in ln)
         if x.strip().rstrip(".").isdigit()}
    return sum(n.get(k, 0) for k in ("Pages free", "Pages inactive", "Pages purgeable", "Pages speculative")) * page / 2**30


def server_models():
    try:
        return [m["id"] for m in requests.get(f"{LLM_BASE}/models", timeout=5).json()["data"]]
    except Exception:  # noqa: BLE001
        return None


def unload():
    pass  # llama.cpp 由 launchd 常驻，不再按需卸载


def busy_reason():
    """返回暂停原因；空字符串 = 可以跑。"""
    if "AC Power" not in _sh("pmset", "-g", "batt"):
        return "在用电池"
    models = server_models()
    if models is None:
        return "本机模型服务（8080）没响应"
    if MODEL not in models:
        return f"服务里没有 {MODEL}：{models}"
    need = 3  # 模型常驻，只要留 3G 余量
    if avail_gb() < need:
        return f"内存紧（可用 {avail_gb():.0f}G < {need}G）"
    load1 = float(_sh("sysctl", "-n", "vm.loadavg").split()[1])
    if load1 > os.cpu_count() * 0.75:
        return f"CPU 忙（负载 {load1:.1f}）"
    return ""


def wait_for_room(name):
    if name == "win":
        return
    paused = False
    while (why := busy_reason()):
        if not paused:
            print(time.strftime("%H:%M"), "暂停：", why, flush=True)
            unload()
            paused = True
        time.sleep(CHECK_EVERY)
    if paused:
        print(time.strftime("%H:%M"), "资源够了，继续", flush=True)


def ask(base, title, lyrics):
    r = requests.post(f"{base}/chat/completions", timeout=600, json={
        "model": MODEL, "temperature": 0, "max_tokens": 400,
        "response_format": {"type": "json_object", "schema": SCHEMA},
        "chat_template_kwargs": {"enable_thinking": False},
        "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": f"歌名：{title}\n\n歌词：\n{lyrics[:3000]}"}]})
    r.raise_for_status()
    d = json.loads(r.json()["choices"][0]["message"]["content"])
    d["focus"] = focus_of(d)
    return d


def tag(ids):
    OUT.mkdir(parents=True, exist_ok=True)
    q = queue.Queue()
    for s, meta, lyrics in local_run.songs_to_eval(ids):
        if not (OUT / f"{s['id']}.json").exists():
            q.put((s["id"], meta, lyrics))
    workers = WORKERS
    print(f"待打 {q.qsize()} 首，机器：{[w[0] for w in workers]}", flush=True)
    done = Counter()

    def run(name, base):
        while True:
            try:
                sid, meta, lyrics = q.get_nowait()
            except queue.Empty:
                return
            wait_for_room(name)
            for attempt in range(3):
                try:
                    d = ask(base, meta["title"], lyrics)
                    break
                except Exception as e:  # noqa: BLE001
                    d = None
                    err = e
            if d is None:
                print(sid, "失败", name, err, flush=True)
                if name == "win":  # Windows 出错就把歌还回去，自己退出，交给 Mac
                    q.put((sid, meta, lyrics))
                    return
                continue
            (OUT / f"{sid}.json").write_text(json.dumps({
                "id": sid, "title": meta["title"], "artist": meta.get("artist") or meta.get("publisher_or_ministry", ""),
                "focus": d["focus"], "to": d["to"], "about": d["about"], "reason": d.get("reason", ""), "by": name,
                "meta": {"version": VERSION, "model": MODEL,
                         "evaluated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}},
                ensure_ascii=False, indent=2))
            done[name] += 1
            print(sid, meta["title"][:14], ZH[d["focus"]], d.get("reason", "")[:24], name, flush=True)

    ts = [threading.Thread(target=run, args=w) for w in workers]
    [t.start() for t in ts]
    [t.join() for t in ts]
    print("完成", dict(done), flush=True)


def report():
    rs = [json.loads(f.read_text()) for f in sorted(OUT.glob("*.json"))]
    print(f"共 {len(rs)} 首", "  ".join(f"{ZH[k]} {n}" for k, n in Counter(r["focus"] for r in rs).most_common()))
    for r in rs:
        print(f"{r['id']:<16}{r['title'][:16]:<18}{ZH[r['focus']]:<6}{r['reason']}")


def export():
    """data/song-focus.json：{id: god | dialog | self}，网站 lib/focus.ts 读它进 catalog.json / reco-pool.json"""
    rs = {f.stem: json.loads(f.read_text())["focus"] for f in sorted(OUT.glob("*.json"))}
    (ROOT / "data/song-focus.json").write_text(json.dumps(
        {"_note": f"D-429 歌词焦点（god 仰望神 / dialog 向神倾诉 / self 我的心路），trial/focus_tag.py export 生成，模型 {MODEL}",
         "focus": rs}, ensure_ascii=False, separators=(",", ":")) + "\n")
    print("写好 data/song-focus.json", len(rs), "首", dict(Counter(rs.values())))


if __name__ == "__main__":
    local_run.THINK = False
    cmd = sys.argv[1] if len(sys.argv) > 1 else "report"
    pool = sorted(f.stem for f in POOL.glob("*.json"))
    if cmd == "sample":
        tag(set(random.Random(429).sample(pool, int(sys.argv[2]))))
    elif cmd == "all":
        tag(set(pool))
    elif cmd == "export":
        export()
    else:
        report()
