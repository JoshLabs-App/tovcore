"""入库前的检查：评分模型写出来的扣分 / 加分条目，和标准或歌词明显矛盾的先删掉（2026-12-23 抽检后补）。

只删「理由自己说不成立」「与标准明文不扣的情形相符」「歌词里已经写了神」「引句不是这首歌的」这几类，不加分、不扣分、不改别的条目。
规则和正则都在 data/review-standard.json 的 calibration.guards（唯一来源）；删了哪些由调用方记进 meta.judge_dropped。
用法：kept, dropped, crosstalk = judge_guard.filter_hits(hits, lyrics, peers={别的歌id: 歌词})
"""
import re
import review_standard as std

G = std.CALIBRATION.get("guards", {})
GOD = re.compile(G.get("god_terms", r"神|耶稣"), re.I)
NEG_PEN = re.compile(G.get("self_negating_penalty", r"不扣"))
NEG_BONUS = re.compile(G.get("self_negating_bonus", r"不算"))
NOT_DOCTRINE = re.compile(G.get("b_not_doctrine", r"比喻"))
NOT_DOCTRINE_CODES = tuple(G.get("b_not_doctrine_codes", ["B1", "B2"]))
GOD_ACT = re.compile(G.get("f1_god_pronoun", r"祂"))   # F1 那一段里的「祂」/ 神的作为：也算回到了神（2026-12-23 JOSHUA 定）
IGNORE_BONUS = re.compile(G.get("c5_excludes_ignore_reason", r"误列"), re.I)
C5_EXCLUDES = set(G.get("c5_excludes_bonus_codes", []))   # 有这些加分就不能再记 C5（互斥）
UNITS = dict(std.STANDARD["richness_units"])
DIMS = dict(std.STANDARD["richness_dimensions"])
# B1 本义就是「轻微简化，不算错」，不能因为它写了「不算错」就删
NEG_PEN_B1 = re.compile(r"不扣|不记|不计|不計|不成立|不应扣|不應扣|无需扣|無需扣|例外")

try:
    from opencc import OpenCC
    _t2s = OpenCC("t2s").convert
except Exception:  # 没装繁简转换就原样比
    _t2s = lambda x: x  # noqa: E731

_KEY = lambda s: re.sub(r"[\W_]+", "", _t2s(s or "")).lower()  # noqa: E731
_SEG = re.compile(r"[\s，。、！？!?,.…；;:：「」“”‘’'\"()（）]+")


def key(text):
    return _KEY(text)


def segments(line):
    """引句按空格 / 标点拆成几句，每句都归一化；太短的（<3 字，英文 <2 词）不参与比对"""
    out = []
    for s in _SEG.split(line or ""):
        k = _KEY(s)
        if len(k) >= 3 and (len(s.split()) >= 2 or re.search(r"[一-鿿]", s)):
            out.append(k)
    return out


def names_god(text):
    return bool(GOD.search(text or ""))


def paragraph_of(line, lyrics):
    """歌词里含这句引句的那一段（按空行分段）；没有分段或找不到返回 None"""
    paras = [p for p in re.split(r"\n\s*\n", lyrics or "") if p.strip()]
    if len(paras) < 2:
        return None
    segs = segments(line)
    if not segs:
        return None
    for p in paras:
        kp = _KEY(p)
        if any(s in kp for s in segs):
            return p
    return None


def dedupe_bonus(hits):
    """同一句歌词只算一类加分（JOSHUA 2026-12-23）：几条加分（R 项）引的是同一句（有一句重合），而且分属不同类（属性 / 作为 / 福音 / 经文 / 张力 / 基督 / 三一），
    只留单元数最多的那一类（持平留先出现的）。同一类里的（R1 / R2、R3 / R4、R6 / R7）仍按「高档替代低档」。返回 (留下的, [{hit, reason}])"""
    idx = [k for k, h in enumerate(hits) if h["code"] in UNITS and (segments(h.get("line", "")) or _KEY(h.get("line", "")))]
    seg = {k: set(segments(hits[k].get("line", ""))) or {_KEY(hits[k].get("line", ""))} for k in idx}
    parent = {k: k for k in idx}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for a in idx:
        for b in idx:
            if a < b and seg[a] & seg[b]:
                parent[find(a)] = find(b)
    groups = {}
    for k in idx:
        groups.setdefault(find(k), []).append(k)
    dropped = {}
    for g in groups.values():
        if len({DIMS[hits[k]["code"]] for k in g}) < 2:
            continue
        best = max(g, key=lambda k: (UNITS[hits[k]["code"]], -k))
        for k in g:
            if DIMS[hits[k]["code"]] != DIMS[hits[best]["code"]]:
                dropped[k] = f"同一句歌词只算一类加分：已按 {hits[best]['code']}（{DIMS[hits[best]['code']]}）算，{hits[k]['code']}（{DIMS[hits[k]['code']]}）不再算"
    return [h for k, h in enumerate(hits) if k not in dropped], [{"hit": hits[k], "reason": r} for k, r in sorted(dropped.items())]


def filter_hits(hits, lyrics, peers=None):
    """返回 (留下的, 丢掉的 [{hit, reason}], crosstalk)。crosstalk=True 表示有引句在本歌找不到、却是同一批别的歌的歌词（串题）。"""
    keep, drop, cross = [], [], False
    own = _KEY(lyrics)
    peer_keys = {i: _KEY(t) for i, t in (peers or {}).items()}
    named = names_god(lyrics)
    for h in hits:
        c, why = h["code"], h.get("why", "")
        reason = ""
        if c[0] in "BFC":
            if re.search(NEG_PEN_B1 if c == "B1" else NEG_PEN, why):
                reason = "理由自己写了不成立 / 不算 / 勉强 / 不扣，但仍列为扣分"
            elif c in NOT_DOCTRINE_CODES and NOT_DOCTRINE.search(why):
                reason = "理由说的是比喻 / 祷告 / 心愿 / 见证 / 录入错字，标准明文不按字面教义扣"
            elif c == "C5" and G.get("c5_drop_if_lyrics_name_god", True) and named:
                reason = "C5 要求整首一处也没写明是谁，但歌词里写了神 / 主 / 耶稣等称呼"
            elif c == "C4" and G.get("c5_drop_if_lyrics_name_god", True) and named:
                reason = "C4 要求别处一处也没写明「你」是神，但歌词里写了神 / 主 / 耶稣等称呼"
            elif c == "F1" and G.get("f1_drop_if_stanza_names_god", True):
                p = paragraph_of(h.get("line", ""), lyrics)
                if p and (names_god(p) or GOD_ACT.search(p)):
                    reason = "F1 说这一段没回到神，但这一段里写了神 / 主 / 耶稣等称呼，或写了「祂」/ 神的作为"
        elif c[0] == "R" and NEG_BONUS.search(why):
            reason = "理由自己写了不算 / 不成立 / 勉强 / 泛称 / 缺少，但仍列为加分"
        if not reason and c in C5_EXCLUDES and IGNORE_BONUS.search(why):
            reason = "这条加分的理由自己写了误列 / 泛称 / 较笼统 / 拿不准 / 持续看顾 / 模糊等，不算加分（也不触发与 C5 的互斥）"
        if not reason and G.get("line_must_be_in_own_lyrics", True) and own:
            segs = segments(h.get("line", ""))
            if segs and not any(s in own for s in segs):
                if any(s in k for s in segs for k in peer_keys.values()):
                    cross = True
                    reason = "引句不在本歌歌词里，却是同一批别的歌的歌词（串题）"
                else:
                    reason = "引句不在本歌歌词里"
        (drop.append({"hit": h, "reason": reason}) if reason else keep.append(h))
    codes = {h["code"] for h in keep}
    if "F4" in codes and "C4" in codes:  # 同一件事不扣两个 −4：留 C4 的前提（别处没写明）已由上面把关，剩下两条都在的，只留 C4
        kept2 = []
        for h in keep:
            if h["code"] == "F4":
                drop.append({"hit": h, "reason": "F4 与 C4 用同一件事各扣 4 分，只留 C4（标准：同一个事实不重复扣）"})
            else:
                kept2.append(h)
        keep = kept2
    if C5_EXCLUDES and any(h["code"] == "C5" for h in keep) and any(h["code"] in C5_EXCLUDES for h in keep):
        c5 = [h for h in keep if h["code"] == "C5"]
        have = sorted({h["code"] for h in keep if h["code"] in C5_EXCLUDES})
        keep = [h for h in keep if h["code"] != "C5"]
        drop += [{"hit": h, "reason": f"C5 说整首没写明「你」是谁，但这首自己拿到了{'/'.join(have)}（神的作为 / 福音 / 基督 / 三一）加分，二者互斥"} for h in c5]
    if G.get("f3_c5_same_fact", True) and any(h["code"] == "C5" for h in keep) and any(h["code"] == "F3" for h in keep):
        # F3「放进世俗歌原样成立、别处没交代你是神」与 C5「整首没写明你是谁」是同一件事：同一事实只扣一次，留较重的（C5 −3 ≥ F3 最多 −3，持平留 C5）
        drop += [{"hit": h, "reason": "F3 与 C5 说的是同一件事（整首没交代「你」是神），同一事实只扣一次，留较重的 C5"} for h in keep if h["code"] == "F3"]
        keep = [h for h in keep if h["code"] != "F3"]
    if G.get("bonus_one_class_per_line", True):
        keep, d2 = dedupe_bonus(keep)
        drop += d2
    return keep, drop, cross
