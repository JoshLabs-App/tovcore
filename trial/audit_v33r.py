"""只读核对：把「统一标准重评」第一批（v33r-claude-sonnet）的新分和旧分、歌词对一遍，数各类问题。
  python3 trial/audit_v33r.py [结果目录名]      # 需要 .cache/zanmei（主目录软链）
不改任何数据、不调用任何模型。"""
import json, re, sys
from collections import Counter
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "trial"))
import cloud_eval  # noqa: E402
import review_standard as std  # noqa: E402

DIR = ROOT / "trial/results-local" / (sys.argv[1] if len(sys.argv) > 1 else "v33r-claude-sonnet")
OLD = json.loads((ROOT / "data/score-backups/gemma-before-unified-20261223.json").read_text())["scores"]
GOD = re.compile(r"神|上帝|主|耶稣|耶穌|基督|圣灵|聖靈|耶和华|耶和華|祢|Lord|God|Jesus|Christ|Spirit|Father", re.I)
LIGHT = {"F1", "C1", "C2", "B1", "B2"}
SOFT = re.compile(r"轻微|属祷告|祷告|勉强|不算|不成立|不严重|可接受|尚可|影响不大|不影响|无大碍|并非|不是")


def load():
    rows = {}
    for f in DIR.glob("z*.json"):
        r = json.loads(f.read_text())
        if r["id"] in OLD:
            rows[r["id"]] = r
    return rows


def main():
    rows = load()
    ids = sorted(rows, key=lambda i: int(i[1:]))
    recs = cloud_eval.zanmei_records({int(i[1:]) for i in ids})
    ly = {i: (recs.get(int(i[1:]), {}).get("lyrics") or "") for i in ids}
    drop = [i for i in ids if OLD[i]["total"] >= 7.0 and rows[i]["total"] < 7.0]
    up = [i for i in ids if OLD[i]["total"] < 7.0 and rows[i]["total"] >= 7.0]
    print(f"第一批 {len(ids)} 首；掉线 {len(drop)}，爬上 {len(up)}")
    print("meta.rubric_version:", Counter(rows[i]["meta"].get("rubric_version") for i in ids))
    print("有 cliff 二次核对字段:", sum("cliff" in rows[i] for i in ids))
    codes = lambda r: [h["code"] for h in r["evaluation"]["hits"]]
    pen = lambda r: [c for c in codes(r) if c[0] in "BFC"]
    print("掉线里丰富度单元 U=0:", sum(rows[i]["sub"].get("U", 0) == 0 for i in drop), "；全部新分 U=0:", sum(rows[i]["sub"].get("U", 0) == 0 for i in ids))
    print("新分正好 6.9：全部", sum(rows[i]["total"] == 6.9 for i in ids), "；掉线里", sum(rows[i]["total"] == 6.9 for i in drop), "；新分 6.8-6.9 掉线", sum(6.8 <= rows[i]["total"] <= 6.9 for i in drop))
    cnt_all, cnt_drop = Counter(), Counter()
    for i in ids:
        for c in set(pen(rows[i])):
            cnt_all[c] += 1
            if i in drop:
                cnt_drop[c] += 1
    print("扣分码（歌数）全部/掉线:", {c: (cnt_all[c], cnt_drop[c]) for c in sorted(cnt_all)})
    hits_all = Counter(c for i in ids for c in pen(rows[i]))
    print("扣分码（条数）:", dict(sorted(hits_all.items())))
    # 各掉线歌的分类
    only_light = [i for i in drop if pen(rows[i]) and set(pen(rows[i])) <= LIGHT]
    heavy = [i for i in drop if set(pen(rows[i])) - LIGHT]
    print(f"掉线：只有 F1/C1/C2/B1/B2 轻扣分 {len(only_light)}；含其它（重）扣分 {len(heavy)}；没有扣分码 {len(drop) - len(only_light) - len(heavy)}")
    # 自相矛盾
    c1 = [(i, h) for i in ids for h in rows[i]["evaluation"]["hits"] if h["code"][0] in "BFC" and SOFT.search(h.get("why", ""))]
    print(f"扣分理由带「轻微/祷告/勉强/不算/不成立…」仍扣：{len(c1)} 条 / {len({i for i, _ in c1})} 首（宽口径）")
    NEG = re.compile(r"轻微|属祷告|勉强|不成立|不算|不严重")
    c1n = [(i, h) for i, h in c1 if NEG.search(h.get("why", ""))]
    print(f"  其中窄口径（轻微/属祷告/勉强/不成立/不算/不严重）：{len(c1n)} 条 / {len({i for i, _ in c1n})} 首；掉线里 {len({i for i, _ in c1n} & set(drop))} 首")
    c2 = [(i, h) for i in ids for h in rows[i]["evaluation"]["hits"] if h["code"][0] == "R" and re.search(r"不算|不成立|勉强|不记|不足|未达|没有明写|并无|缺", h.get("why", ""))]
    print(f"加分理由带「不算/不成立/勉强/不足/缺…」仍加：{len(c2)} 条 / {len({i for i, _ in c2})} 首")
    NEG2 = re.compile(r"不算|不成立|勉强|不严格")
    c2n = [(i, h) for i, h in c2 if NEG2.search(h["why"])]
    print(f"  窄口径（不算/不成立/勉强/不严格）：{len(c2n)} 条 / {len({i for i, _ in c2n})} 首")
    # F4+C4
    both = [i for i in ids if "F4" in codes(rows[i]) and "C4" in codes(rows[i])]
    print("F4 与 C4 同扣:", len(both), "；F4 歌", cnt_all["F4"], "C4 歌", cnt_all["C4"], "；各扣4分(F4/C4/B4) 歌", len({i for i in ids if set(codes(rows[i])) & {"F4", "C4", "B4"}}))
    # C5 与歌词
    c5 = [i for i in ids if "C5" in codes(rows[i])]
    c5g = [i for i in c5 if GOD.search(ly[i])]
    print(f"C5 {len(c5)} 首，歌词里有神/主/耶稣/祢等字样 {len(c5g)} 首")
    # 串题：引句（hit.line）在本歌歌词里找不到，且在同批（编号相邻）别的歌里找得到
    try:
        from opencc import OpenCC
        t2s = OpenCC("t2s").convert
    except Exception:
        t2s = lambda x: x  # noqa: E731
    key = lambda s: re.sub(r"[\W_]+", "", t2s(s)).lower()
    byk = {i: key(ly[i]) for i in ids}
    pos = {i: n for n, i in enumerate(ids)}
    miss, conf = [], []
    for i in ids:
        for h in rows[i]["evaluation"]["hits"]:
            k = key(h.get("line", ""))
            if k and byk[i] and k not in byk[i]:
                miss.append((i, h))
                if any(k in byk[j] for j in ids[max(0, pos[i] - 30): pos[i] + 31] if j != i):
                    conf.append((i, h))
    print("最终命中里引句在本歌找不到（已去繁简/标点）:", len(miss), "条 /", len({i for i, _ in miss}), "首；"
          "其中在编号相邻 ±30 首别的歌里能找到（确凿串题）:", len(conf), "条 /", len({i for i, _ in conf}), "首")
    print("  串题条里的码:", Counter(h["code"] for _, h in conf))
    print("  串题条落在掉线歌里:", len({i for i, _ in conf} & set(drop)), "首")
    print("  找不到但不是串题的样例:", [(i, h["code"], h["line"]) for i, h in miss if (i, h) not in conf][:6])
    sc = [(i, d) for i in ids for d in rows[i]["guard"].get("dropped", []) if isinstance(d, dict) and "出处写错" in d.get("reason", "")]
    print("被判出处写错而丢掉的经文/加分:", len(sc), "条；含「腓立比」:", sum("腓立比" in json.dumps(d, ensure_ascii=False) for _, d in sc), "；样例原因:", [d["reason"][:40] for _, d in sc[:4]])
    sets = {"drop": drop, "up": up, "only_light": only_light, "heavy": heavy, "selfneg_pen": sorted({i for i, _ in c1n}),
            "selfneg_bonus": sorted({i for i, _ in c2n}), "both44": both, "c5_god": c5g, "mismatch": sorted({i for i, _ in conf})}
    json.dump(sets, open("/tmp/audit/sets.json", "w"), ensure_ascii=False)


main()


def extra():
    """补充口径：去掉自相矛盾条后会不会过线；F1 那一段里其实有神；B2 理由的写法；C5 与称呼"""
    import rubric_v3 as v3
    rows = load()
    ids = sorted(rows, key=lambda i: int(i[1:]))
    recs = cloud_eval.zanmei_records({int(i[1:]) for i in ids})
    ly = {i: (recs.get(int(i[1:]), {}).get("lyrics") or "") for i in ids}
    S = json.loads(Path("/tmp/audit/sets.json").read_text())
    NEG = re.compile(r"轻微|属祷告|勉强|不成立|不算|不严重")
    NEG2 = re.compile(r"不算|不成立|勉强|不严格")

    def without(i, pred):
        hs = [h for h in rows[i]["evaluation"]["hits"] if not pred(h)]
        return v3.score(hs)[1]
    cross = lambda ids_, pred: [i for i in ids_ if (rows[i]["total"] >= 7.0) != (without(i, pred) >= 7.0)]
    pen = lambda h: h["code"][0] in "BFC" and NEG.search(h.get("why", ""))
    bon = lambda h: h["code"][0] == "R" and NEG2.search(h.get("why", ""))
    c = cross(S["selfneg_pen"], pen)
    print(f"自相矛盾扣分去掉后：{len(S['selfneg_pen'])} 首里 {len(c)} 首过线情况改变（掉线→过线 {sum(rows[i]['total'] < 7 for i in c)}）")
    c = cross(S["selfneg_bonus"], bon)
    print(f"自相矛盾加分去掉后：{len(S['selfneg_bonus'])} 首里 {len(c)} 首过线情况改变（过线→掉线 {sum(rows[i]['total'] >= 7 for i in c)}）；其中旧分<7 的升入歌 {len([i for i in c if OLD[i]['total'] < 7 <= rows[i]['total']])} 首")
    # F1
    GODW = re.compile(r"神|上帝|主|耶稣|耶穌|基督|圣灵|聖靈|耶和华|耶和華|天父|救主|Lord|God|Jesus|Christ|Father", re.I)
    f1n = f1bad = 0; f1songs = set()
    for i in ids:
        paras = [p for p in re.split(r"\n\s*\n", ly[i]) if p.strip()]
        for h in rows[i]["evaluation"]["hits"]:
            if h["code"] != "F1":
                continue
            f1n += 1
            k = re.sub(r"\W+", "", h.get("line", "")).lower()
            for p in paras:
                if k and k in re.sub(r"\W+", "", p).lower():
                    if GODW.search(p):
                        f1bad += 1; f1songs.add(i)
                    break
    print(f"F1 共 {f1n} 条；它所指那一段里有神/主/耶稣/上帝/基督/圣灵/天父/Lord/God/Jesus 等字样 {f1bad} 条 / {len(f1songs)} 首（掉线里 {len(f1songs & set(S['drop']))}）")
    b2 = [h for i in ids for h in rows[i]["evaluation"]["hits"] if h["code"] == "B2"]
    print(f"B2 {len(b2)} 条；理由含「可能/容易/易/或被/恐/会被」+误解 {sum(bool(re.search('误解|误导|曲解|误会', h.get('why',''))) for h in b2)}；理由含「比喻/俗语/见证/愿望/祷告/修辞」 {sum(bool(re.search('比喻|俗语|见证|愿望|祷告|修辞|夸张', h.get('why',''))) for h in b2)}")
    god2 = re.compile(r"神|上帝|耶稣|耶穌|基督|圣灵|聖靈|耶和华|耶和華|天父|救主|主|God|Jesus|Christ|Lord", re.I)
    c5 = [i for i in ids if any(h["code"] == "C5" for h in rows[i]["evaluation"]["hits"])]
    c5b = [i for i in c5 if god2.search(ly[i])]
    print(f"C5 {len(c5)} 首；歌词里有神/上帝/耶稣/基督/圣灵/耶和华/天父/救主/主/God/Jesus/Lord {len(c5b)} 首；掉线里的 C5 {len(set(c5) & set(S['drop']))}，其中有这类字样 {len(set(c5b) & set(S['drop']))}")
    def only_c5_fix(i):
        return v3.score([h for h in rows[i]["evaluation"]["hits"] if h["code"] != "C5"])[1]
    fix = [i for i in c5b if rows[i]["total"] < 7 <= only_c5_fix(i)]
    print(f"  这些 C5 去掉后掉线→过线 {len(fix)} 首")


extra()
