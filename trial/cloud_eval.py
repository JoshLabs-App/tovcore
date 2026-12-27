# /// script
# requires-python = ">=3.10"
# dependencies = ["requests"]
# ///
"""全量神学评鉴，走 DeepSeek（D-150 新格式 A 评鉴 + B 标签；D-154 筛选；D-155 先后）。

用法：uv run trial/cloud_eval.py plan                 # 排清单 → trial/results-local/cloud-queue.json，打印各阶数量
      uv run trial/cloud_eval.py run [--tier 第一阶] [--max N] [--workers 10] [--no-commit]
                                                     # 按清单评：同时 N 路；北京时间工作日高峰（9–12、14–18 点）暂停等闲时；
                                                     # 余额低于 ¥2 就停；每 200 首提交一次结果；--allow-peak 高峰也跑（试跑用）；--ids 文件 只评名单里的
      uv run trial/cloud_eval.py status              # 进度、余额

先后（data/eval-priority.json）：试跑 01–10 → 第一阶艺人（含 YouTube 官方频道新歌 yt-…，D-156）→ 第二阶艺人 → 其余按热度（同 night_eval.py 的 plan）。
结果：A 存 trial/results-local/v2f-deepseek-deepseek-v4-flash@low/，B 存 tags-v1-deepseek-deepseek-v4-flash@low/。
已评过（A、B 两边都有文件）的跳过；失败两次的跳过。
"""
import json
import re
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "trial"))
import local_run  # noqa: E402
import night_eval  # noqa: E402
import review_standard as std  # noqa: E402
import rubric_v2  # noqa: E402

MODEL_A = "deepseek:deepseek-v4-flash@low"
MODEL_B = rubric_v2.TAGS_MODEL
QUEUE = ROOT / "trial/results-local/cloud-queue.json"
STATE = ROOT / "trial/results-local/cloud-state.json"
LOCK = ROOT / ".git/tovcore-cloud-eval.lock"
MIN_BALANCE = 2.0  # 元
COMMIT_EVERY = 200

# D-154：带歌词的伴奏 / 演奏组、真正歌词不到 4 行的组不评
INST = re.compile(r"纯音乐|轻音乐|伴奏|演奏|钢琴曲|钢琴版|器乐|instrumental|请欣赏", re.I)
CREDIT = re.compile(r"^\s*(词|曲|作词|作曲|编曲|演唱|主唱|伴奏|制作|监制|混音|录音|和声|吉他|钢琴|鼓|贝斯|弦乐|出品|发行|OP|SP|"
                    r"Lyric|Music|Arrange|Producer|Vocal|Composer|Lyricist)\s*[:：]", re.I)


def real_lines(lyrics):
    return [l for l in (x.strip() for x in lyrics.splitlines()) if l and not CREDIT.match(l) and not re.match(r"^\[?\d+:\d+", l)]


def skip_reason(rec):
    meta = f"{rec.get('title', '')} {rec.get('album') or ''}"
    lyrics = night_eval.PLACEHOLDER.sub("", rec.get("lyrics") or "")
    if INST.search(meta) or re.search(r"纯音乐|轻音乐|请欣赏", "\n".join(real_lines(lyrics))):  # 歌词里的「伴奏：某某」是署名，不算
        return "伴奏 / 演奏"
    if len(real_lines(lyrics)) < 4:
        return "歌词不到 4 行"
    return ""


def zanmei_records(ids):
    out = {}
    for line in night_eval.ZANMEI.open():
        try:
            d = json.loads(line)
        except Exception:
            continue
        if d.get("id") in ids:
            out[d["id"]] = d
    return out


def channel_songs():
    d = json.loads((ROOT / "data/channel-songs.json").read_text())
    return d if isinstance(d, list) else d.get("songs", [])


def channel_lyrics():
    p = ROOT / ".cache/ytchan/lyrics.jsonl"
    out = {}
    if p.exists():
        for line in p.open():
            try:
                d = json.loads(line)
                out[d["id"]] = (d.get("lyrics") or "").strip()
            except Exception:
                pass
    return out


def canon_artist(name, _alias={}):
    """音乐人别名表（data/artist-aliases.json，D-157）：原始写法 → 规范名，不分大小写；和网站 songs.ts canonArtist 同一张表"""
    if not _alias:
        for c, alts in json.loads((ROOT / "data/artist-aliases.json").read_text())["aliases"].items():
            for a in [c, *alts]:
                _alias[a.lower()] = c
    n = (name or "").strip()
    return _alias.get(n.lower(), n)


def priority():
    p = json.loads((ROOT / "data/eval-priority.json").read_text())
    return [(t["name"], {canon_artist(a) for a in t["artists"]}) for t in p["tiers"]]


def done(zid):
    return (rubric_v2.out_dir(MODEL_A) / f"{zid}.json").exists() and (rubric_v2.tags_dir(MODEL_B) / f"{zid}.json").exists()


def load_state():
    return json.loads(STATE.read_text()) if STATE.exists() else {"fails": {}, "runs": []}


def plan(verbose=True):
    rows = night_eval.plan(verbose=False)  # 按热度排好的爱赞美组（已排除试跑对到的那几组）
    recs = zanmei_records({r["eval_id"] for r in rows})
    tiers = priority()
    skipped = {}
    scored = std.scored_ids()  # 统一评审标准：任何目录里已有分的歌不再评，免得重复花 DeepSeek 的钱
    out = [{"id": f"{i:02d}", "title": "", "artist": "", "tier": "试跑"} for i in range(1, 11) if not std.is_scored(f"{i:02d}", scored)]
    for r in rows:
        if std.is_scored(f"z{r['eval_id']}", scored):
            skipped["已有评分"] = skipped.get("已有评分", 0) + 1
            continue
        why = skip_reason(recs.get(r["eval_id"], {}))
        if why:
            skipped[why] = skipped.get(why, 0) + 1
            continue
        tier = next((n for n, artists in tiers if canon_artist(r["artist"]) in artists), "其余")
        out.append({"id": f"z{r['eval_id']}", "title": r["title"], "artist": r["artist"], "tier": tier})
    chan_tier = next((t["name"] for t in json.loads((ROOT / "data/eval-priority.json").read_text())["tiers"] if t.get("channel_songs")), "其余")
    yt = channel_lyrics()
    for x in channel_songs():  # YouTube 官方频道新歌（D-138），有歌词的才评（D-154 同样筛）
        ly = yt.get(x["id"], "")
        why = "已有评分" if std.is_scored(x["id"], scored) else "歌词不到 4 行" if len(real_lines(ly)) < 4 else ""
        if why:
            skipped[why] = skipped.get(why, 0) + 1
            continue
        out.append({"id": x["id"], "title": x["title"], "artist": x["artist"], "tier": chan_tier})
    order = {n: k for k, (n, _) in enumerate([("试跑", 0)] + tiers)}
    out.sort(key=lambda r: order.get(r["tier"], 99))  # 稳定排序：同一阶里保持热度顺序
    QUEUE.write_text(json.dumps({"planned_at": datetime.now().isoformat(timespec="seconds"), "songs": out}, ensure_ascii=False))
    if verbose:
        from collections import Counter
        c = Counter(r["tier"] for r in out)
        print(f"清单 {len(out)} 首：" + "，".join(f"{k} {v}" for k, v in c.items()) + f"；按 D-154 去掉 {skipped}")
    return out


def peak_now():
    """DeepSeek 高峰：北京时间周一到五 9–12、14–18 点（法定节假日也算闲时，这里不管，保守按高峰停）。"""
    bj = datetime.now(timezone.utc) + timedelta(hours=8)
    return bj.weekday() < 5 and (9 <= bj.hour < 12 or 14 <= bj.hour < 18)


def balance():
    import requests
    from pathlib import Path as P
    import os
    key = os.environ.get("DEEPSEEK_API_KEY") or (P.home() / ".config/deepseek/key").read_text().strip()
    j = requests.get("https://api.deepseek.com/user/balance", headers={"Authorization": f"Bearer {key}"}, timeout=30).json()
    return sum(float(b["total_balance"]) for b in j.get("balance_infos", []) if b.get("currency") == "CNY")


def take_lock():
    import fcntl
    lock = open(LOCK, "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return lock
    except OSError:
        return None


def song_input(row, recs):
    """返回 rubric_v2.evaluate / tag 要的 (s, meta, lyrics)。"""
    if row["id"].startswith("yt-"):
        ly = recs.get(row["id"])
        x = next((c for c in channel_songs() if c["id"] == row["id"]), None)
        if not ly or not x:
            return None
        return ({"id": row["id"]}, {"title": x["title"], "artist": x["artist"], "year": x.get("year", ""),
                                    "writers": x.get("writers", "")}, ly)
    if not row["id"].startswith("z"):
        return next(iter(local_run.songs_to_eval({row["id"]})), None)
    d = recs.get(int(row["id"][1:]))
    if not d or not d.get("lyrics"):
        return None
    return ({"id": row["id"]}, {"title": d["title"], "artist": d.get("artist", ""), "album": d.get("album", "")},
            night_eval.PLACEHOLDER.sub("", d["lyrics"]).strip())


def commit_results(n):
    rels = [str(rubric_v2.out_dir(MODEL_A).relative_to(ROOT)), str(rubric_v2.tags_dir(MODEL_B).relative_to(ROOT))]
    git = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)  # noqa: E731
    git("add", *rels)
    r = git("commit", "-q", "-m", f"全量评鉴（DeepSeek）{datetime.now():%F %H:%M}：本次已评 {n} 首（O-68 / D-155）", "--", *rels)
    print("结果已提交" if r.returncode == 0 else f"提交没成：{(r.stderr or r.stdout).strip()[:200]}", flush=True)


def run(tier, max_n, workers, commit, allow_peak=False, ids_file=""):
    lock = take_lock()
    if not lock:
        print("已经有一个在跑，退出")
        return
    rows = json.loads(QUEUE.read_text())["songs"] if QUEUE.exists() else plan(verbose=False)
    state = load_state()
    rows = [r for r in rows if (not tier or r["tier"] == tier) and not done(r["id"]) and state["fails"].get(r["id"], 0) < 2]
    if ids_file:  # 只评名单里的（重评用，O-112）
        want = set(Path(ids_file).read_text().split())
        rows = [r for r in rows if r["id"] in want]
    if max_n:
        rows = rows[:max_n]
    recs = zanmei_records({int(r["id"][1:]) for r in rows if r["id"].startswith("z")})
    recs.update(channel_lyrics())
    start, n_ok, n_fail, since_commit = datetime.now(), 0, 0, 0
    bal0 = balance()
    print(f"== 开始 {start:%F %T}：{len(rows)} 首{f'（{tier}）' if tier else ''}，{workers} 路，余额 ¥{bal0:.2f}", flush=True)
    stop = threading.Event()
    mu = threading.Lock()

    def one(r):
        nonlocal n_ok, n_fail, since_commit
        if stop.is_set():
            return
        while peak_now() and not allow_peak and not stop.is_set():
            time.sleep(300)
        inp = song_input(r, recs)
        ok = False
        if inp:
            try:
                if not (rubric_v2.out_dir(MODEL_A) / f"{r['id']}.json").exists():
                    rubric_v2.evaluate(None, MODEL_A, songs=[inp])
                if not (rubric_v2.tags_dir(MODEL_B) / f"{r['id']}.json").exists():
                    rubric_v2.tag(None, MODEL_B, songs=[inp])
                ok = done(r["id"])
            except Exception as e:
                print(f"  {r['id']} 出错：{str(e)[:200]}", flush=True)
        with mu:
            if ok:
                n_ok += 1
                since_commit += 1
            else:
                n_fail += 1
                state["fails"][r["id"]] = state["fails"].get(r["id"], 0) + 1
            if (n_ok + n_fail) % 20 == 0:
                b = balance()
                print(f"[{datetime.now():%H:%M}] 已评 {n_ok}，失败 {n_fail}，余额 ¥{b:.2f}", flush=True)
                if b < MIN_BALANCE:
                    print("== 余额不足，停", flush=True)
                    stop.set()
            if commit and since_commit >= COMMIT_EVERY:
                commit_results(n_ok)
                since_commit = 0

    try:
        with ThreadPoolExecutor(workers) as ex:
            for f in as_completed([ex.submit(one, r) for r in rows]):
                f.result()
    except KeyboardInterrupt:
        stop.set()
        print("== 手动停", flush=True)
    finally:
        bal1 = balance()
        state["runs"].append({"start": start.isoformat(timespec="seconds"), "end": datetime.now().isoformat(timespec="seconds"),
                              "tier": tier, "ok": n_ok, "fail": n_fail, "spent": round(bal0 - bal1, 2)})
        STATE.write_text(json.dumps(state, ensure_ascii=False, indent=1))
        print(f"== 结束 {datetime.now():%F %T}：评好 {n_ok}，失败 {n_fail}，花了 ¥{bal0 - bal1:.2f}，余额 ¥{bal1:.2f}", flush=True)
        if commit and since_commit:
            commit_results(n_ok)


def status():
    q = json.loads(QUEUE.read_text())["songs"] if QUEUE.exists() else []
    from collections import Counter
    total, left = Counter(r["tier"] for r in q), Counter(r["tier"] for r in q if not done(r["id"]))
    print("各阶 已评 / 共：" + "，".join(f"{k} {total[k] - left[k]}/{total[k]}" for k in total))
    for r in load_state()["runs"][-5:]:
        print(f"  {r['start']} → {r['end'][11:16]} {r['tier'] or '全部'} 评好 {r['ok']} 失败 {r['fail']} 花 ¥{r['spent']}")
    print(f"余额 ¥{balance():.2f}；现在{'是高峰，跑起来会先等' if peak_now() else '是闲时'}")


if __name__ == "__main__":
    a = sys.argv[1:]
    cmd = a[0] if a else "status"
    opt = lambda k, d: a[a.index(k) + 1] if k in a else d  # noqa: E731
    {"plan": plan, "status": status,
     "run": lambda: run(opt("--tier", ""), int(opt("--max", 0)), int(opt("--workers", 10)), "--no-commit" not in a,
                           "--allow-peak" in a, opt("--ids", ""))}[cmd]()
