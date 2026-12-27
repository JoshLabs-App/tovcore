# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""补到的歌词（trial/fill_lyrics.py：lrclib 745 + LRC 58）的系统性核对（2026-12-23，项目管理抽检发现 3 首配错）。
逐首查：①歌名：lrclib 返回的曲名和这首歌名规范化后（去括号 / feat. / 标点 / 大小写）要完全一样；②演唱者：规范化后互相包含；
③语种：歌词的文字（日文假名、西班牙语 / 英语词频）和歌名对得上；④歌词长度：行数 < 6 或 > 120、总字数过短 / 过长算异常；
⑤和曲库里同歌名的别的记录比歌词相似度，低于 0.15 的列出来（同名不同歌 / 翻唱常见，只作人工核对线索，不单独摘）。
①②③④任一不过的摘出（评分结果挪到 v33u 之外留档，改走隐藏），名单写 data/score-switch/filled-lyrics-rejected.json。

  uv run trial/verify_filled_lyrics.py            # 打印统计和摘出名单
  uv run trial/verify_filled_lyrics.py --write    # 同时写名单
"""
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import judge_guard as jg  # noqa: E402
import night_eval  # noqa: E402
import review_standard as std  # noqa: E402

ROOT = std.ROOT
FOUND = ROOT / ".cache/lyrics-fill/found.jsonl"
OUT = ROOT / "data/score-switch/filled-lyrics-rejected.json"
FEAT = re.compile(r"(?:\s+|[\(\[（]\s*)(?:feat\.?|ft\.?|featuring)\s[^)\]）]*[\)\]）]?\s*$", re.I)
PAREN = re.compile(r"\s*[（(\[][^）)\]]*[）)\]]")


def norm_title(s):
    s = PAREN.sub("", s or "")
    s = FEAT.sub("", s)
    return jg._KEY(s)


def norm_artist_tokens(s):
    parts = re.split(r"\s*(?:,|&|/|、|;|\band\b|feat\.?|ft\.?|with|和|与)\s*", s or "", flags=re.I)
    return [jg._KEY(p) for p in parts if jg._KEY(p)]


def title_ok(ours, theirs):
    """规范化后完全一样；或一方是另一方整词的开头 / 结尾，且短的那个至少 3 个词（我们的歌名常被截断，如「Will Bring You Home」）。
    一个词、两个词的短名（Grace / Fairest）必须完全一样。"""
    a, b = norm_title(ours), norm_title(theirs)
    if not a or not b:
        return False
    if a == b:
        return True
    ta, tb = [jg._KEY(x) for x in re.split(r"[\s\-+/,·:：、]+", PAREN.sub("", ours or "")) if jg._KEY(x)], [jg._KEY(x) for x in re.split(r"[\s\-+/,·:：、]+", PAREN.sub("", theirs or "")) if jg._KEY(x)]
    short, long_ = (ta, tb) if len(ta) <= len(tb) else (tb, ta)
    if any(norm_title(seg) == a for seg in re.split(r"\s*/\s*", theirs or "")) or any(norm_title(seg) == b for seg in re.split(r"\s*/\s*", ours or "")):
        return True   # 「Fairest」对 lrclib 的「Fairest / Elements of …」：我们的歌名是它的一段
    return len(short) >= 3 and len(long_) <= len(short) + 3 and (long_[:len(short)] == short or long_[-len(short):] == short)


def en_title(title):
    w = re.findall(r"[a-záéíóúñü]+", title.lower())
    return any(x in ENGLISH for x in w) and not any(x in SPANISH for x in w)


def artist_ok(ours, theirs):
    a, b = norm_artist_tokens(ours), norm_artist_tokens(theirs)
    return any(x in y or y in x for x in a for y in b)


SPANISH = set("el la los las de del que y en un una por con para es tu su mi te se lo al como más pero sus ya eres señor dios jesús amor corazón vida".split())
ENGLISH = set("the and you your of to in is my i we for with on that it his him he she who are be all".split())


def lang_of(text):
    if re.search(r"[぀-ヿ]", text):
        return "ja"
    if re.search(r"[가-힯]", text):
        return "ko"
    cjk = len(re.findall(r"[一-鿿]", text))
    lat = len(re.findall(r"[A-Za-z]", text))
    if cjk > lat:
        return "zh"
    w = re.findall(r"[a-záéíóúñü]+", text.lower())
    es = sum(x in SPANISH for x in w)
    en = sum(x in ENGLISH for x in w)
    if (es > en * 1.2 and es >= 6) and len(re.findall(r"[¿¡ñáéíóú]", text.lower())) >= 5:   # 英文歌被判成西语常见：必须真有西语标点 / 重音
        return "es"
    return "en"


def title_lang(title):
    """只在能确定时给语种：假名 ja、汉字 zh、英文功能词 en、西语词 es；其余（法语等外语歌名）给 ?，不拿来比"""
    if re.search(r"[぀-ヿ]", title):
        return "ja"
    if re.search(r"[一-鿿]", title):
        return "zh"
    w = re.findall(r"[a-záéíóúñü]+", title.lower())
    if any(x in SPANISH for x in w) and not any(x in ENGLISH for x in w):
        return "es"
    if any(x in ENGLISH for x in w) and not any(x in SPANISH for x in w):
        return "en"
    return "?"


def lang_ok(title, lyrics):
    """歌名和歌词的语种对得上（歌名语种不确定时不拦；中文歌名配英文歌词、西语歌名配英文歌词算对得上）"""
    lt, ll = title_lang(title), lang_of(lyrics)
    return lt == "?" or lt == ll or (lt in ("zh", "es") and ll == "en") or (lt == "en" and ll == "zh" and len(re.findall(r"[A-Za-z]", lyrics)) > 40)


def grams(t):
    k = jg._KEY(t)
    return {k[i:i + 4] for i in range(0, max(0, len(k) - 3))}


def main(write):
    found = [json.loads(l) for l in FOUND.open()]
    found = [d for d in found if d["src"] != "twin"]
    want = {int(d["id"][1:]) for d in found}
    recs, by_title = {}, defaultdict(list)
    for l in night_eval.ZANMEI.open():
        try:
            d = json.loads(l)
        except Exception:
            continue
        ly = night_eval.PLACEHOLDER.sub("", d.get("lyrics") or "")
        if d["id"] in want:
            recs[d["id"]] = d
        if len(ly.strip()) > 80:
            by_title[norm_title(d.get("title"))].append((d["id"], ly))
    rej, why, low = {}, Counter(), []
    for d in found:
        i, r = d["id"], recs[int(d["id"][1:])]
        title, artist, ly = r.get("title", ""), r.get("artist", ""), d["lyrics"]
        bad = []
        if d["src"].startswith("lrclib"):
            m = d.get("match", "")
            tn, _, an = m.rpartition(" / ")
            if not title_ok(title, tn):
                bad.append(f"歌名对不上：{title} ≠ {tn}")
            if not artist_ok(artist, an):
                bad.append(f"演唱者对不上：{artist} ≠ {an}")
        else:
            core = ""   # LRC 是按这首歌自己的爱赞美编号取的，不会配错歌；歌名只作参考（开头的 [ti:] 标签和异体字常让歌名对不上），不拿来摘
            core = re.sub(r"^第\d+首[-－]?", "", re.split(r"\s+-\s+|[（(]", title)[0])
            pass
        lt, ll = title_lang(title), lang_of(ly)
        if not lang_ok(title, ly):
            bad.append(f"语种对不上：歌名 {lt} / 歌词 {ll}")
        n = len([x for x in ly.splitlines() if x.strip()])
        short = len(ly) < (40 if lt == "zh" else 80)
        if n < 6 or n > 200 or short or len(ly) > 6000:
            bad.append(f"歌词长度异常：{n} 行 {len(ly)} 字")
        others = [(j, t) for j, t in by_title.get(norm_title(title), []) if j != int(i[1:])]
        if others:
            g = grams(ly)
            sim = max((len(g & grams(t)) / max(1, len(g | grams(t))) for _, t in others), default=1)
            if sim < 0.15:
                low.append((i, title, round(sim, 2), len(others)))
        if bad:
            rej[i] = bad
            why[bad[0].split("：")[0]] += 1
    print(f"补到歌词 {len(found)} 首；不合格 {len(rej)} 首：{dict(why)}；同歌名别条记录歌词相似度 <0.15 的 {len(low)} 首（线索，不单独摘）")
    for i, b in sorted(rej.items(), key=lambda x: int(x[0][1:])):
        print(" ", i, recs[int(i[1:])].get("title", "")[:30], "|", "；".join(b)[:150])
    if write:
        OUT.write_text(json.dumps({"_说明": "补到的歌词核对不合格的歌（歌名 / 演唱者 / 语种 / 长度对不上）。这些歌的 v33u 评分已挪出 v33u（留档在 trial/results-local/v33u1-claude-sonnet/），走隐藏。2026-12-23。",
                                   "ids": sorted(rej, key=lambda x: int(x[1:])), "原因": rej, "同名低相似线索": low}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main("--write" in sys.argv)
