#!/usr/bin/env python3
"""歌词改动人工抽查包：抽样（固定随机种子）+ 渲染。只读线上数据与 data/sub-review，不写线上。

  python3 scripts/lyrics_spotcheck_pack.py sample   # 抽样 -> data/sub-review/spotcheck/sample.json，并打印供自查
  python3 scripts/lyrics_spotcheck_pack.py render   # sample.json + judgement.json -> docs/LYRICS-SPOTCHECK-PACK.md / .html
读 jsonl 一律用 split("\\n")，别用 splitlines()。
"""
import difflib, html, json, random, re, sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SUB = ROOT / "data/sub-review"
OUT = SUB / "spotcheck"
SEED = 20261224
CAT = Path("/Users/joshua/Desktop/APP/圣经项目/01TovCore/.cache/sub-review/catalog.json")
N = {"lyrics": 40, "proof": 40, "timed": 10}
N_WORSE, N_THEO = 20, 20

KIND = {"mistranslation": "错译", "addition": "增译", "omission": "漏译", "term": "神学用词", "name": "专名",
        "untranslated": "未翻译", "typo": "错字", "garble": "乱码", "script": "繁简混杂"}
STREAM = {"lyrics": "译文", "proof": "原文校对", "timed": "滚动歌词"}
MISALIGN = re.compile(r"错位|串行|错行|错对|对应(?:的)?(?:上|下)一?行|位移|行序|对到|错放|移位")
THEO_ZH = re.compile(r"耶稣|圣灵|救恩|十字架|十架|称义|恩典|三位一体|三一|基督|耶和华|救赎|宝血|悔改|福音|救主|天父|圣父|圣子|(?<![精心眼出入失凝劳])神(?![奇秘情态采话经色韵])|上帝|主")
THEO_EN = re.compile(r"\b(God|Jesus|Holy Spirit|Spirit|grace|salvation|cross|justif\w*|Trinity|Christ|Lord|redeem\w*|redemption|gospel|repent\w*|Savior|Saviour|Father|Messiah|Jehovah|Yahweh)\b", re.I)


def rd(p):
    return [json.loads(l) for l in Path(p).read_text().split("\n") if l.strip()]


def key(stream, x):
    return f"{stream}|{x['id']}|{x['line']}"


def frags(a, b):
    """新旧句里不同的片段（中文按字，英文按词）"""
    ta = re.findall(r"[A-Za-z']+|\s+|.", a); tb = re.findall(r"[A-Za-z']+|\s+|.", b)
    out = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, ta, tb, autojunk=False).get_opcodes():
        if op != "equal":
            out.append("".join(ta[i1:i2])); out.append("".join(tb[j1:j2]))
    return " ".join(out)


def theo_hit(x):
    f = frags(x["old"], x["new"])
    if THEO_ZH.search(f) or THEO_EN.search(f):
        return True
    return False


def load():
    cat = {s["id"]: s for s in json.load(open(CAT))["songs"]}
    verify = {r["id"]: r for r in rd(SUB / "verify/results.jsonl")}
    reverted = {r["id"]: r for r in rd(SUB / "verify/reverted.jsonl")}
    allx = []
    for st in N:
        for x in rd(SUB / f"{st}/applied.jsonl"):
            k = key(st, x)
            x = dict(x, stream=st, key=k)
            v = verify.get(k)
            x["verdict"] = v["verdict"] if v else None
            x["why"] = v["why"] if v else ""
            x["reverted"] = k in reverted
            allx.append(x)
    return cat, allx


def song_of(st, x, cat):
    sid = x["id"].split(":")[0]
    if st == "timed":
        sid = sid[1:] if sid.startswith("T") else sid
    s = cat.get(sid, {})
    return sid, s.get("title") or "(目录里没有)", s.get("artist") or ""


def sample():
    cat, allx = load()
    rng = random.Random(SEED)
    live = [x for x in allx if not x["reverted"]]
    chosen, used = [], set()

    def take(pool, n, group):
        pool = sorted([x for x in pool if x["key"] not in used], key=lambda x: x["key"])
        for x in rng.sample(pool, n):
            used.add(x["key"]); chosen.append(dict(x, group=group))

    worse = [x for x in allx if x["reverted"]]
    take(worse, N_WORSE, "worse")
    theo = [x for x in live if x["kind"] == "term" or (x["stream"] != "proof" and theo_hit(x))]
    take(theo, N_THEO, "theo")
    for st, n in N.items():
        take([x for x in live if x["stream"] == st], n, "random")
    for x in chosen:
        x["sid"], x["title"], x["artist"] = song_of(x["stream"], x, cat)
        x["type"] = "错位" if x["stream"] != "proof" and MISALIGN.search(x.get("detail") or "") else KIND.get(x["kind"], x["kind"])
        x["theo_flag"] = bool(x["kind"] == "term" or theo_hit(x))
    OUT.mkdir(exist_ok=True)
    json.dump({"seed": SEED, "pool": {"worse": len(worse), "theo": len(theo), **{s: sum(1 for x in live if x["stream"] == s) for s in N}},
               "items": chosen}, open(OUT / "sample.json", "w"), ensure_ascii=False, indent=1)
    print(len(chosen), "条已抽，", Counter(x["group"] for x in chosen), "池", len(worse), len(theo))


def population_scan():
    """全量机械扫描：一眼能看出问题的模式"""
    cat, allx = load()
    live = [x for x in allx if not x["reverted"]]
    pats = {
        "新句开头带行号残留（如 11|）": lambda x: re.match(r"^\s*\d+\s*\|", x["new"]) and not re.match(r"^\s*\d+\s*\|", x["old"]),
        "英文译文里混进中文字": lambda x: x["stream"] != "proof" and x["id"].endswith(":en") and re.search(r"[一-鿿]", x["new"]) and not re.search(r"[一-鿿]", x["old"]),
        "新句为空": lambda x: not x["new"].strip(),
        "新句与原词(src)完全相同": lambda x: x.get("src") and x["new"].strip() == x["src"].strip(),
        "新句长度是旧句 3 倍以上或不足 1/3": lambda x: len(x["old"]) > 8 and (len(x["new"]) > 3 * len(x["old"]) or len(x["new"]) < len(x["old"]) / 3),
        "原文校对：改动字数超过 6 字": lambda x: x["stream"] == "proof" and sum(len(a) for a in re.findall(r"\S+", frags(x["old"], x["new"]))) > 12,
        "二次核对判相当(same)": lambda x: x["verdict"] == "same",
        "没有二次核对记录": lambda x: x["verdict"] is None,
    }
    for name, f in pats.items():
        hit = [x for x in live if f(x)]
        print(f"{name}: {len(hit)}", Counter(x["stream"] for x in hit))
        for x in hit[:3]:
            print("   ", x["key"], "|", x["old"][:60], "=>", x["new"][:60])


def esc(s):
    return html.escape(s or "")


def md(s):
    return (s or "").replace("|", "\\|").replace("\n", " ")


VER = {"better": "更好", "same": "相当", "worse": "更差（已改回旧句）"}
JV = {"ok": "对", "acc": "可接受", "bad": "有问题"}


def render():
    S = json.load(open(OUT / "sample.json"))
    J = json.load(open(OUT / "judgement.json")) if (OUT / "judgement.json").exists() else {}
    items = S["items"]
    for x in items:
        j = J.get(x["key"], ["", ""])
        x["j"], x["jn"] = j[0], j[1]
    sections = [
        ("A", "二次核对判更差、已被改回旧句（20 条）", "worse", "看当初模型为什么改、二次核对为什么判差；现在线上是「改前」那一句。"),
        ("B", "涉及神学用词的改动（20 条，线上现行）", "theo", "改动处出现神、耶稣、圣灵、恩典、十字架、基督等词，或类型本身是神学用词。线上现行是「改后」。"),
        ("C", "译文改动随机 40 条（线上现行）", "random:lyrics", ""),
        ("D", "原文校对改动随机 40 条（线上现行）", "random:proof", "只有改前、改后，没有对照原词。"),
        ("E", "滚动歌词译文改动随机 10 条（线上现行）", "random:timed", "行号处是时间码。"),
    ]

    def sel(spec):
        if spec.startswith("random:"):
            return [x for x in items if x["group"] == "random" and x["stream"] == spec[7:]]
        return [x for x in items if x["group"] == spec]

    cnt = Counter(x["j"] for x in items)
    n = len(items)
    # 统计（排除「改回的 worse 组」单看）
    def stat(xs):
        c = Counter(x["j"] for x in xs); t = len(xs)
        return c, t
    stats_rows = []
    for tag, title, spec, _ in sections:
        c, t = stat(sel(spec))
        stats_rows.append((tag, title, t, c["ok"], c["acc"], c["bad"]))
    live = [x for x in items if x["group"] != "worse"]
    cl = Counter(x["j"] for x in live)

    def table_md(xs):
        L = ["| # | 歌名 / 歌手 / 行 | 原词 | 改前 | 改后 | 类型 | 二次核对 | 我的判断 |", "|---|---|---|---|---|---|---|---|"]
        for i, x in enumerate(xs, 1):
            src = x.get("src") or "（原文校对，无对照）"
            who = f"{x['title']} / {x['artist']} / 歌号 {x['sid']} {x['id'].split(':')[1] if ':' in x['id'] else ''} 第 {x['line']} 行"
            ver = VER.get(x["verdict"], "无") + (f"：{x['why']}" if x["why"] else "")
            jj = JV.get(x["j"], "未判") + (f"：{x['jn']}" if x["jn"] else "")
            L.append(f"| {i} | {md(who)} | {md(src)} | {md(x['old'])} | {md(x['new'])} | {md(x['type'])}（{md(x.get('detail') or '')}） | {md(ver)} | {md(jj)} |")
        return "\n".join(L)

    head = (OUT / "intro.md").read_text() if (OUT / "intro.md").exists() else ""
    probs = [x for x in items if x["j"] == "bad"]
    parts = [head]
    parts.append("## 我的判断统计（同一家模型自评，不是人工）\n")
    parts.append("| 组 | 条数 | 对 | 可接受 | 有问题 | 有问题占比 |\n|---|---|---|---|---|---|")
    for tag, title, t, a, b, c in stats_rows:
        parts.append(f"| {tag} {title} | {t} | {a} | {b} | {c} | {c / t * 100:.1f}% |")
    parts.append(f"| 合计（含 A 组，A 组线上已是旧句） | {n} | {cnt['ok']} | {cnt['acc']} | {cnt['bad']} | {cnt['bad'] / n * 100:.1f}% |")
    parts.append(f"| 合计（只算线上现行的 B 至 E，共 {len(live)} 条） | {len(live)} | {cl['ok']} | {cl['acc']} | {cl['bad']} | {cl['bad'] / len(live) * 100:.1f}% |")
    parts.append("\n## 我判为「有问题」的条目\n")
    parts.append(table_md(probs) if probs else "无。")
    for tag, title, spec, note in sections:
        xs = sel(spec)
        parts.append(f"\n## {tag}. {title}\n")
        if note:
            parts.append(note + "\n")
        parts.append(table_md(xs))
    tail = (OUT / "outro.md").read_text() if (OUT / "outro.md").exists() else ""
    parts.append(tail)
    (ROOT / "docs/LYRICS-SPOTCHECK-PACK.md").write_text("\n".join(parts))

    # HTML
    css = """body{font:15px/1.6 -apple-system,'PingFang SC',sans-serif;margin:24px auto;max-width:1400px;padding:0 16px;color:#1a1a1a}
h1,h2{margin-top:32px}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border:1px solid #d0d0d0;padding:6px 8px;vertical-align:top;text-align:left}
th{background:#f3f3f3;position:sticky;top:0}.old{background:#fff4f4}.new{background:#f2faf2}.src{background:#f6f6fb}.bad{background:#ffe3e3}.acc{background:#fff8e0}
.meta{color:#666;font-size:13px}.who{min-width:150px}.t{min-width:220px}"""
    def tab(xs):
        r = ["<table><tr><th>#</th><th>歌 / 歌手 / 行</th><th>原词</th><th>改前</th><th>改后</th><th>类型</th><th>二次核对</th><th>我的判断</th></tr>"]
        for i, x in enumerate(xs, 1):
            src = x.get("src") or "（原文校对，无对照）"
            ver = VER.get(x["verdict"], "无") + (f"：{x['why']}" if x["why"] else "")
            jj = JV.get(x["j"], "未判") + (f"：{x['jn']}" if x["jn"] else "")
            cls = {"bad": "bad", "acc": "acc"}.get(x["j"], "")
            r.append(f"<tr class='{cls}'><td>{i}</td><td class='who'>{esc(x['title'])}<br><span class='meta'>{esc(x['artist'])}<br>歌号 {esc(x['sid'])} {esc(x['id'].split(':')[1] if ':' in x['id'] else '')}<br>第 {esc(str(x['line']))} 行</span></td>"
                     f"<td class='src t'>{esc(src)}</td><td class='old t'>{esc(x['old'])}</td><td class='new t'>{esc(x['new'])}</td>"
                     f"<td>{esc(x['type'])}<br><span class='meta'>{esc(x.get('detail') or '')}</span></td><td>{esc(ver)}</td><td>{esc(jj)}</td></tr>")
        r.append("</table>")
        return "\n".join(r)
    body = [f"<h1>歌词改动人工抽查包</h1><p class='meta'>说明、局限见同目录 LYRICS-SPOTCHECK-PACK.md；下面是同一批条目，左右并排。</p>"]
    body.append("<h2>我的判断统计（同一家模型自评，不是人工）</h2><table><tr><th>组</th><th>条数</th><th>对</th><th>可接受</th><th>有问题</th><th>有问题占比</th></tr>")
    for tag, title, t, a, b, c in stats_rows:
        body.append(f"<tr><td>{tag} {esc(title)}</td><td>{t}</td><td>{a}</td><td>{b}</td><td>{c}</td><td>{c / t * 100:.1f}%</td></tr>")
    body.append(f"<tr><td>合计（只算线上现行的 B 至 E，共 {len(live)} 条）</td><td>{len(live)}</td><td>{cl['ok']}</td><td>{cl['acc']}</td><td>{cl['bad']}</td><td>{cl['bad'] / len(live) * 100:.1f}%</td></tr></table>")
    body.append("<h2>我判为「有问题」的条目</h2>" + (tab(probs) if probs else "<p>无。</p>"))
    for tag, title, spec, note in sections:
        body.append(f"<h2>{tag}. {esc(title)}</h2><p class='meta'>{esc(note)}</p>" + tab(sel(spec)))
    (ROOT / "docs/lyrics-spotcheck-pack.html").write_text(f"<!doctype html><meta charset='utf-8'><title>歌词改动人工抽查包</title><style>{css}</style>" + "\n".join(body))
    print("rendered", n, dict(cnt))


if __name__ == "__main__":
    {"sample": sample, "scan": population_scan, "render": render}[sys.argv[1]]()
