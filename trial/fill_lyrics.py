# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""给「没有歌词、分数靠歌名猜」的歌补歌词（2026-12-23，JOSHUA 第三项）。只用已有的免费来源，不新增付费，不在本机跑模型：
  1 同标题 + 同艺人的另一条记录有歌词（曲库里同一首歌的别的版本）；
  2 本地已抓取的带时间轴 LRC（.cache/lyrics-static/timed.jsonl、.cache/zanmei-lrc/lrc.jsonl）去掉时间标记；
  3 lrclib.net 公开接口（免费、无 key；沿用 harvest/lrclib_fill.py 的同名不同歌防护：歌名 + 演唱者都要对上，伴奏跳过，并发 ≤2）。
结果存 .cache/lyrics-fill/found.jsonl（本机，不进 git；一行一首：id / src / lyrics），名单 data/score-switch/ 另记。

  uv run trial/fill_lyrics.py local            # 1 + 2，几秒
  uv run trial/fill_lyrics.py lrclib [--max N] # 3，断点续跑（.cache/lyrics-fill/lrclib-tried.json 记已查过的）
  uv run trial/fill_lyrics.py status
"""
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent / "harvest"))
import cloud_eval  # noqa: E402
import judge_guard as jg  # noqa: E402
import night_eval  # noqa: E402
import review_standard as std  # noqa: E402

ROOT = std.ROOT
OUT = ROOT / ".cache/lyrics-fill"
FOUND = OUT / "found.jsonl"
TRIED = OUT / "lrclib-tried.json"
TARGETS = ROOT / "data/score-switch/nolyrics-lite-targets.json"   # 没歌词、只有简单评分的歌（id 列表）


def targets():
    return json.loads(TARGETS.read_text())["ids"]


def clean(ly):
    return night_eval.PLACEHOLDER.sub("", ly or "")


def nreal(ly):
    return len(cloud_eval.real_lines(clean(ly)))


def strip_lrc(lrc):
    return "\n".join(re.sub(r"^\[\d+:\d+(?:\.\d+)?\]", "", x).strip() for x in lrc.splitlines())


def load_found():
    out = {}
    if FOUND.exists():
        for l in FOUND.open():
            d = json.loads(l)
            out[d["id"]] = d
    return out


def save_found(d):
    OUT.mkdir(parents=True, exist_ok=True)
    FOUND.write_text("".join(json.dumps(v, ensure_ascii=False) + "\n" for v in d.values()))


def local():
    t = targets()
    tn = {i[1:] for i in t}
    recs = {}
    for l in night_eval.ZANMEI.open():
        try:
            d = json.loads(l)
        except Exception:
            continue
        recs[d["id"]] = d
    key = lambda s: jg._KEY(re.sub(r"[（(].*?[）)]", "", s or ""))  # noqa: E731
    twins = {}
    for i, d in recs.items():
        if nreal(d.get("lyrics")) >= 4 and not cloud_eval.INST.search(f"{d.get('title', '')} {d.get('album') or ''}"):
            twins.setdefault((key(d.get("title")), key(d.get("artist"))), []).append(i)
    found = load_found()
    for i in t:
        d = recs.get(int(i[1:]))
        if d and (key(d.get("title")), key(d.get("artist"))) in twins and i not in found:
            tw = twins[(key(d.get("title")), key(d.get("artist")))]
            found[i] = {"id": i, "src": "twin", "twin": f"z{tw[0]}", "lyrics": clean(recs[tw[0]].get("lyrics"))}
    for f, lang_key, idk in ((ROOT / ".cache/lyrics-static/timed.jsonl", "lang", "song_id"), (ROOT / ".cache/zanmei-lrc/lrc.jsonl", None, "zanmei_id")):
        for l in f.open():
            r = json.loads(l)
            if str(r[idk]) in tn and (lang_key is None or str(r.get(lang_key, "zh")).startswith("zh")):
                ly = strip_lrc(r["lrc"])
                i = "z" + str(r[idk])
                if nreal(ly) >= 6 and i not in found:
                    found[i] = {"id": i, "src": "lrc:" + f.parent.name, "lyrics": ly}
    save_found(found)
    from collections import Counter
    print(f"本地来源补到 {len(found)} 首：{dict(Counter(v['src'].split(':')[0] for v in found.values()))}")


def lrclib(max_n):
    import lrclib_fill as lf
    import verify_filled_lyrics as vf
    import requests
    from opencc import OpenCC
    s2t = OpenCC("s2t")
    t = targets()
    recs = {}
    want = {int(i[1:]) for i in t}
    for l in night_eval.ZANMEI.open():
        try:
            d = json.loads(l)
        except Exception:
            continue
        if d["id"] in want:
            recs[f"z{d['id']}"] = d
    found = load_found()
    tried = set(json.loads(TRIED.read_text())) if TRIED.exists() else set()
    todo = [i for i in t if i not in found and i not in tried and i in recs and not cloud_eval.INST.search(f"{recs[i].get('title', '')} {recs[i].get('album') or ''}")]
    if max_n:
        todo = todo[:max_n]
    print(f"lrclib 要查 {len(todo)} 首", flush=True)
    sess = requests.Session()
    n = [0, 0]

    def one(i):
        d = recs[i]
        song = {"id": i, "title": d.get("title", ""), "artist": d.get("artist", "")}
        title = re.sub(r"\s*[（(][^）)]*[）)]\s*$", "", d.get("title", "")).strip()
        got = None
        for q in dict.fromkeys([title, s2t.convert(title)]):
            cands = lf.fetch_search(q, None, sess)
            time.sleep(0.4)
            # 收紧（2026-12-23 项目管理抽检发现 3 首配错）：歌名规范化后要一样（或整词开头 / 结尾且 ≥3 词）、演唱者要对上、歌词语种要和歌名对得上，lrclib 自己的宽松门槛只作第一道
            cs = [c for c in cands if c.get("plainLyrics") and lf.match_result({**song, "title": q}, c) is None
                  and vf.title_ok(d.get("title", ""), c.get("trackName", "")) and vf.artist_ok(d.get("artist", ""), c.get("artistName", ""))
                  and vf.lang_ok(d.get("title", ""), c["plainLyrics"])]
            if cs and nreal(cs[0]["plainLyrics"]) >= 6:
                got = cs[0]
                break
        n[0] += 1
        if got:
            n[1] += 1
            return i, {"id": i, "src": f"lrclib:{got.get('id')}", "lyrics": got["plainLyrics"], "match": f"{got.get('trackName')} / {got.get('artistName')}"}
        return i, None

    with ThreadPoolExecutor(2) as ex:
        for k, (i, r) in enumerate(ex.map(one, todo), 1):
            tried.add(i)
            if r:
                found[i] = r
            if k % 100 == 0:
                save_found(found)
                TRIED.write_text(json.dumps(sorted(tried)))
                print(f"[{time.strftime('%H:%M:%S')}] 已查 {k}/{len(todo)}，补到 {n[1]}", flush=True)
    save_found(found)
    TRIED.write_text(json.dumps(sorted(tried)))
    print(f"lrclib 查了 {len(todo)} 首，补到 {n[1]}", flush=True)


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        sys.exit(__doc__)
    if a[0] == "local":
        local()
    elif a[0] == "lrclib":
        lrclib(int(a[a.index("--max") + 1]) if "--max" in a else 0)
    elif a[0] == "status":
        f = load_found()
        from collections import Counter
        print(f"已补到 {len(f)} 首：{dict(Counter(v['src'].split(':')[0] for v in f.values()))}；目标 {len(targets())} 首")
