# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "psutil"]
# ///
"""全量神学评鉴夜跑（O-68 / D-113）：按热度从高到低，用 rubric_v2.py 一首首评，结果和试跑放同一个目录，网站自动读。

在另一台电脑（Windows / Mac）上跑见 docs/FULL-EVAL-RUNBOOK.md（D-116）。

用法：uv run trial/night_eval.py plan            # 重排待评清单 → trial/results-local/eval-queue.json，打印前 20
      uv run trial/night_eval.py run [--until 07:00] [--max N] [--min-free 20] [--no-commit]
                                                 # 按清单评，到点 / 评够 / Ctrl+C 就停，最后 ollama stop；
                                                 # 每 50 首提交一次结果（不在 main 上还会 push 到 origin 同名分支）
      uv run trial/night_eval.py status          # 进度：已评多少、还剩多少、每晚多少、预计几晚

热度（D-89 + 爱赞美）：①网站收藏人数 + 被加进歌单次数（Supabase）；②爱赞美排行榜（今日 / 昨日 / 本周 / 上周 / 总榜）
上榜；③同名歌被多少个音乐人唱过（翻唱多 = 传得广）。按 ①②③ 依次排，已评的跳过。
一首网站歌曲 = 爱赞美同音乐人同名的一组（伴奏 / 不同专辑合并，同 web/src/lib/songs.ts readHarvest），结果存 z<那组里有歌词的编号>.json，
网站按编号认回这一组。
"""
import json
import os
import re
import subprocess
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

if sys.platform == "win32" and os.environ.get("PYTHONUTF8") != "1":  # Windows 默认 GBK，歌词 / 标准读不对
    os.environ["PYTHONUTF8"] = "1"
    sys.exit(subprocess.run([sys.executable, *sys.argv]).returncode)

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "trial"))
MODEL = "local:qwen4-35b-a3b"
ZANMEI = ROOT / ".cache/zanmei/songs.jsonl"
QUEUE = ROOT / "trial/results-local/eval-queue.json"
STATE = ROOT / "trial/results-local/night-state.json"  # 失败次数、每晚记录
LOCK = ROOT / ".git/tovcore-night-eval.lock"
NEED_FREE_GB = 20  # 27B 关思考实测 11.5–18G，留够余量才开跑
TOP_LISTS = ["song", "week", "lastweek", "today", "yesterday"]

PLACEHOLDER = re.compile(r"协助平台为这首歌曲添加歌词，?将使更多家人受益")
NOT_SONGS = {"有声读物", "有声圣经"}
INSTRUMENTAL = re.compile(r"伴奏|演奏|纯音乐|默祷音乐|音乐|序曲|^序$|\b(music|instrumental|melody|inst|mr)\b", re.I)
INSTRUMENTAL_BARE = re.compile(r"伴奏|演奏|纯音乐|^序曲")
MARKER_PAREN = re.compile(r"\s*[（(]([^（）()]*)[）)]\s*")


def base_title(raw):
    """同 songs.ts cleanTitle + baseTitle（不做繁简转换，只用来合并同一首，差一点也只是多评一次）。"""
    t = re.sub(r"\s+-\s+[^-]+$", "", raw.strip())
    t = re.sub(r"^\d{1,4}\s*[.、．]\s*", "", t)
    t = re.sub(r"^\d{2,}(?=[一-鿿])", "", t).strip()
    marked = False

    def strip(m):
        nonlocal marked
        if INSTRUMENTAL.search(m.group(1)):
            marked = True
            return ""
        return m.group(0)
    b = MARKER_PAREN.sub(strip, t).strip() or t
    return b, marked or bool(INSTRUMENTAL_BARE.search(b))


def groups():
    """网站歌曲组：{组编号(最小编号): {"ids": [...], "eval_id": 有歌词的那条, "title", "artist"}}"""
    g = defaultdict(list)
    for line in ZANMEI.open():
        try:
            r = json.loads(line)
        except Exception:
            continue
        if r.get("status") != 200 or not r.get("title"):
            continue
        artist = (r.get("artist") or "").strip()
        if artist in NOT_SONGS:
            continue
        title, marked = base_title(r["title"])
        lyrics = PLACEHOLDER.sub("", r.get("lyrics") or "").strip()
        g[(title, artist)].append((int(r["id"]), marked, len(lyrics)))
    out = {}
    for (title, artist), recs in g.items():
        if all(m and not n for _, m, n in recs):
            continue
        with_lyrics = [x for x in recs if x[2] >= 20]
        if not with_lyrics:
            continue  # 没歌词没法评
        best = min(with_lyrics, key=lambda x: (x[1], x[0]))  # 优先不带伴奏标记、编号最小
        out[min(x[0] for x in recs)] = {"ids": sorted(x[0] for x in recs), "eval_id": best[0],
                                        "title": title, "artist": artist}
    return out


def site_heat():
    """网站真实行为（D-89）：{网站歌曲 id: 收藏人数 + 被加进歌单次数}。读不到库就返回空，不挡夜跑。"""
    env = Path.home() / ".config/supabase/tgobadhdylarhssudplc.env"
    try:
        url = re.search(r"DATABASE_URL=(\S+)", env.read_text()).group(1)
        sql = ("select song_id, count(*) from (select song_id from tovcore_reactions where kind='favorite' "
               "union all select unnest(song_ids) from tovcore_playlists where deleted_at is null) x group by 1")
        out = subprocess.run(["psql", url, "-Atc", sql], capture_output=True, text=True, timeout=60).stdout
        return {a: int(b) for a, b in (l.split("|") for l in out.splitlines() if "|" in l)}
    except Exception as e:
        print("读网站热度失败（跳过）：", e)
        return {}


def zanmei_top():
    """爱赞美排行榜：{编号: 上榜分}，越靠前分越高，多个榜相加。"""
    import requests
    score = Counter()
    for name in TOP_LISTS:
        try:
            h = requests.get(f"https://www.zanmei.ai/top/{name}", timeout=20,
                             headers={"User-Agent": "Mozilla/5.0 TovCore"}).text
        except Exception as e:
            print("爱赞美榜单读取失败（跳过）：", name, e)
            continue
        seen = []
        for m in re.finditer(r"/song/(\d+)\.html", h):
            if int(m.group(1)) not in seen:
                seen.append(int(m.group(1)))
        for rank, sid in enumerate(seen):
            score[sid] += len(seen) - rank
        time.sleep(1)
    return score


def done_ids():
    """已有评分的爱赞美编号：看所有评分目录（统一评审标准）。原来只看已不存在的 v2t-qwen4-35b-a3b，等于把全库当成没评过。"""
    import review_standard as std
    return {int(i[1:]) for i in std.scored_ids() if i.startswith("z") and i[1:].isdigit()}


def trial_ids():
    """试跑 01–10 对到的爱赞美编号（O-38，data/trial-zanmei.json）：这几组网站上已是 /song/t0x，不再评。"""
    p = ROOT / "data/trial-zanmei.json"
    return {v["zanmei"] for v in json.loads(p.read_text()).values() if isinstance(v, dict) and v.get("zanmei")} if p.exists() else set()


def load_state():
    return json.loads(STATE.read_text()) if STATE.exists() else {"fails": {}, "nights": []}


def plan(verbose=True):
    gs = groups()
    heat, top = site_heat(), zanmei_top()
    covers = Counter(g["title"].lower() for g in gs.values())
    done, fails = done_ids(), load_state()["fails"]
    done |= trial_ids()
    rows = []
    for gid, g in gs.items():
        if any(i in done for i in g["ids"]) or fails.get(str(g["eval_id"]), 0) >= 2:
            continue
        site = sum(heat.get(str(i), 0) for i in g["ids"])
        zt = max(top.get(i, 0) for i in g["ids"])
        rows.append({"gid": gid, "eval_id": g["eval_id"], "title": g["title"], "artist": g["artist"],
                     "site": site, "top": zt, "covers": covers[g["title"].lower()]})
    rows.sort(key=lambda r: (-r["site"], -r["top"], -r["covers"], r["gid"]))
    QUEUE.write_text(json.dumps({"planned_at": datetime.now().isoformat(timespec="seconds"),
                                 "songs": rows}, ensure_ascii=False))
    if verbose:
        print(f"网站歌曲组 {len(gs)}，已评 {len(gs) - len(rows)}，待评 {len(rows)}（网站有收藏 / 歌单的 "
              f"{sum(r['site'] > 0 for r in rows)}，爱赞美上榜 {sum(r['top'] > 0 for r in rows)}）")
        for r in rows[:20]:
            print(f"  z{r['eval_id']:<6} {r['title'][:14]:<14} {r['artist'][:10]:<10} 网站{r['site']} 榜{r['top']} 翻唱{r['covers']}")
    return rows


def free_gb():
    import psutil
    return psutil.virtual_memory().available / 2**30


def ollama_busy():
    """别的程序 / 会话正在用 Ollama 就返回加载着的模型名。"""
    out = subprocess.run(["ollama", "ps"], capture_output=True, text=True).stdout.splitlines()[1:]
    return [l.split()[0] for l in out if l.strip()]


def past(until):
    h, m = map(int, until.split(":"))
    now = datetime.now()
    # 23:00 开跑、07:00 收工：过了午夜、到了收工点才算到点
    return now.hour < 12 and (now.hour, now.minute) >= (h, m)


def take_lock():
    lock = open(LOCK, "w")
    try:
        if sys.platform == "win32":
            import msvcrt
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return lock
    except OSError:
        return None


def run(until, max_n, need_gb, commit):
    lock = take_lock()
    if not lock:
        print("已经有一个夜跑在跑，退出")
        return
    import local_run
    import rubric_v2
    local_run.THINK = False
    start = datetime.now()
    print(f"== 夜跑开始 {start:%F %T}，到 {until} 停{f'，最多 {max_n} 首' if max_n else ''}", flush=True)
    for wait in range(12):  # 有人在用 Ollama / 内存不够：每 10 分钟再看，最多等 2 小时
        busy, gb = ollama_busy(), free_gb()
        if not busy and gb >= need_gb:
            break
        print(f"  先不开跑：Ollama 在用 {busy or '无'}，可用内存 {gb:.1f}G（要 {need_gb}G），10 分钟后再看", flush=True)
        time.sleep(600)
    else:
        print("== 等了 2 小时还是不行，今晚不跑", flush=True)
        return
    rows = plan(verbose=False)
    state = load_state()
    n_ok = n_fail = 0
    d = rubric_v2.out_dir(MODEL)
    try:
        for r in rows:
            if (max_n and n_ok >= max_n) or (until and past(until)):
                break
            zid = f"z{r['eval_id']}"
            t0 = time.time()
            print(f"[{datetime.now():%H:%M}] {zid} {r['title']} / {r['artist']}", flush=True)
            try:
                rubric_v2.evaluate({zid}, MODEL)
            except Exception as e:  # Ollama 挂了之类：记一次失败，接着下一首
                print("  出错：", e, flush=True)
            if (d / f"{zid}.json").exists():
                n_ok += 1
            else:
                n_fail += 1
                state["fails"][str(r["eval_id"])] = state["fails"].get(str(r["eval_id"]), 0) + 1
            print(f"  用时 {time.time() - t0:.0f} 秒", flush=True)
            if commit and n_ok and n_ok % 50 == 0 and (d / f"{zid}.json").exists():
                commit_results(n_ok)
    finally:
        subprocess.run(["ollama", "stop", MODEL.split(":", 1)[1]], capture_output=True)
        state["nights"].append({"start": start.isoformat(timespec="seconds"),
                                "end": datetime.now().isoformat(timespec="seconds"), "ok": n_ok, "fail": n_fail})
        STATE.write_text(json.dumps(state, ensure_ascii=False, indent=1))
        print(f"== 夜跑结束 {datetime.now():%F %T}：评好 {n_ok}，失败 {n_fail}，已 ollama stop", flush=True)
        if commit and n_ok:
            commit_results(n_ok)


def commit_results(n):
    """只提交结果目录（不碰别人暂存的东西，CLAUDE.md 6.4b）；不在 main（另一台电脑的 local-scoring，D-106 / D-116）就推到 origin。
    部署仍由部署负责会话做（D-90）。"""
    rel = "trial/results-local/v2t-qwen4-35b-a3b"
    git = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)  # noqa: E731
    branch = git("branch", "--show-current").stdout.strip()
    git("add", rel)
    r = git("commit", "-q", "-m", f"全量评鉴 {datetime.now():%F %H:%M}：本次已评 {n} 首（O-68）", "--", rel)
    if r.returncode:
        print(f"提交没成：{(r.stderr or r.stdout).strip()[:200]}", flush=True)
        return
    print("结果已提交", flush=True)
    if branch and branch != "main":
        r = git("push", "-q", "origin", branch)
        print(f"已推到 origin/{branch}" if r.returncode == 0 else f"推送没成（下次再推）：{r.stderr.strip()[:200]}", flush=True)


def status():
    q = json.loads(QUEUE.read_text()) if QUEUE.exists() else {"songs": []}
    st = load_state()
    done = len(done_ids())
    left = len([r for r in q["songs"] if not (ROOT / f"trial/results-local/v2t-qwen4-35b-a3b/z{r['eval_id']}.json").exists()])
    print(f"已评（爱赞美）{done} 首；清单（{q.get('planned_at', '-')} 排的）还剩 {left} 首")
    for n in st["nights"][-7:]:
        print(f"  {n['start']} → {n['end'][11:16]}  评好 {n['ok']}  失败 {n['fail']}")
    real = [n for n in st["nights"] if n["ok"] >= 50]
    if real:
        per = sum(n["ok"] for n in real) / len(real)
        print(f"平均每晚 {per:.0f} 首，按这个速度还要约 {left / per:.0f} 晚")
    if os.path.exists(Path.home() / "Library/Logs/tovcore-night-eval.log"):
        print("日志：~/Library/Logs/tovcore-night-eval.log")


if __name__ == "__main__":
    a = sys.argv[1:]
    cmd = a[0] if a else "status"
    until = a[a.index("--until") + 1] if "--until" in a else ""
    max_n = int(a[a.index("--max") + 1]) if "--max" in a else 0
    need = float(a[a.index("--min-free") + 1]) if "--min-free" in a else NEED_FREE_GB
    {"plan": plan, "status": status, "run": lambda: run(until, max_n, need, "--no-commit" not in a)}[cmd]()
