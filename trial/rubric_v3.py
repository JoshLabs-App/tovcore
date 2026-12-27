# /// script
# requires-python = ">=3.10"
# dependencies = ["requests"]
# ///
"""标准 v3 草案试跑（D-340，未定）：v2.3 全文 + docs/THEOLOGY-RUBRIC-v3草案.md，丰富度改「内容单元」、总分 = 7.0 + 丰富度 − 扣分。
只用来在测试集上对比，不进网站；结果在 trial/results-local/v3c-<模型>/。

  uv run trial/rubric_v3.py <名单文件> [--model deepseek:deepseek-v4-flash@low] [--workers 8] [--prefix v31c]
  uv run trial/rubric_v3.py rescore            # 改了单元 / 公式后，用已存的命中重算，不调模型
"""
import json
from datetime import datetime, timedelta, timezone
import time
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rubric_v2 as v2  # noqa: E402

ROOT = v2.ROOT
DRAFT = (ROOT / "docs/THEOLOGY-RUBRIC-v3草案.md").read_text()
import review_standard as std  # noqa: E402  v3.3 的数都在 data/review-standard.json（唯一来源）
UNITS = dict(std.STANDARD["richness_units"])
REPLACES = dict(std.STANDARD["richness_replaces"])  # 高档替代低档，不叠加
DIMS = dict(std.STANDARD["richness_dimensions"])
U_MAX, U_PT, BASE, PER = (std.FORMULA["unit_max"], std.FORMULA["points_per_unit"], std.FORMULA["base"],
                          std.FORMULA["per_deduction_point"])
v2.RUBRIC_VERSION = std.VERSION  # 结果文件 meta.rubric_version 记 3.3（原来读 v2.3 文档首行，v3.3 的结果都被记成 2.3）

v2.SYSTEM = v2.SYSTEM.replace("输出要求：", f"""【v3 草案：在上面 v2.3 的基础上改这些，冲突时以 v3 为准】
{DRAFT}

{std.calibration_note()}

输出要求：""").replace(
    "R1 / R2 的属性要歌词原字写出，并在 why 里列出是哪几种；R6 / R7 要写出章节；R9 要歌词明写基督 / 圣灵的名字或作为；R10 要两位以上位格都明写。",
    "R1–R10 按 v3 草案「内容单元」那张表的条件判断（R2 ≥4 种属性、R4 ≥3 件不同事件、R5 三环都在、R6 allusion 要独有措辞、R7 两段不同命题、R9 只有名字不算）；"
    "why 里写清这条的独立内容、和别的加分条有什么不同。高档成立时低档也照样列出（程序会替代）。summary 只写内容评价，不写任何分数（分数由程序算）。合乎圣经扣分前先判断这句是不是神学陈述（v3 草案第四节）。")


def units_of(hits):
    codes = {h["code"] for h in hits if h["code"] in UNITS}
    for hi, lo in REPLACES.items():
        if hi in codes:
            codes.discard(lo)
    u = sum(UNITS[c] for c in codes)
    return min(U_MAX, u), sorted(codes, key=lambda c: int(c[1:])), len({DIMS[c] for c in codes})


def score(hits):
    # 第 14 回：同一原因不重复扣——F4 成立不再扣 F1 / F3，C4 成立不再扣 C1（C2 / C3 照扣）
    codes = {h["code"] for h in hits}
    hits = [h for h in hits if not (("F4" in codes and h["code"] in ("F1", "F3")) or ("C4" in codes and h["code"] == "C1"))]
    sub, _ = SCORE_V2(hits)  # 三小项扣分照 v2.3（含 C4/C5 互斥、B5）
    u, codes, dims = units_of(hits)
    total = BASE + u * U_PT - (30 - sub["B"] - sub["F"] - sub["C"]) * PER
    if sub["B"] <= std.FORMULA["biblical_floor_threshold"]:
        total = min(total, std.FORMULA["biblical_floor_cap"])
    sub.update({"U": u, "U_codes": codes, "dims": dims})
    return sub, round(min(v2.TOTAL_MAX, max(1.0, total)), 1)


# —— v3 程序把关：照 v2 的，改四处（诊断集发现 v2 把关把 70/214 条 R 丢了，多数是误丢）——
RETRACT = re.compile(r"不记(?!念|得|住)|不计(?!较|其数)|撤回|修正\s*[:：为]|不算\s*(?:[BFCR]\d+|这条|此条|命中|加分|扣分|检查点|[。；;，,）)]|$)")
v2.ATTR_RE["慈爱"] = re.compile(v2.ATTRS["慈爱"] + "|仁慈|仁爱|仁愛")
v2.ATTR_RE["全能"] = re.compile(v2.ATTRS["全能"] + "|能力|无所不能|無所不能")
v2.ATTR_RE["圣洁"] = re.compile(v2.ATTRS["圣洁"] + "|耶和[华華][为為][圣聖]|[独獨]有[你祢]是[圣聖]的")
v2.ATTR_RE["信实"] = re.compile(v2.ATTRS["信实"] + r"|永[远遠]?不失信|[你祢]的道途[義义]哉[\s，,]*[誠诚]哉")
v2.ATTR_RE["良善"] = re.compile(v2.ATTRS["良善"] + "|[赞讚][祂他][为為]善|(?:主|神)本[是為为]善良")
v2.ATTR_RE["公义"] = re.compile(v2.ATTRS["公义"] + "|[你祢]的道途[義义]哉|耶和[華华]是正直的|在[祂他]毫[無无]不[義义]")
v2.ATTR_RE["主权"] = re.compile(v2.ATTRS["主权"] + "|[萬万]世之王")
v2.ATTR_RE["无所不在"] = re.compile(r"[无無]所不在")
v2.ATTR_RE["自有"] = re.compile(r"自有者")
v2.ATTR_RE["不变"] = re.compile(v2.ATTRS["不变"] + "|不更易")


_attrs_v2 = v2.attrs_written
_ATTR_KO = {"全能": re.compile(r"권능"), "荣耀": re.compile(r"영광")}
_ATTR_RO_TRISAGION = {
    "圣洁": re.compile(r"\bSfinte\b", re.I),
    "全能": re.compile(r"\bSfinte\s+tare\b", re.I),
}
_ATTR_ES = {
    "圣洁": re.compile(r"\bSanto\s+(?:Dios|eres,?\s+Señor)\b", re.I),
    "信实": re.compile(r"\bfidelidad\b", re.I),
    "公义": re.compile(r"\bjusticia\b", re.I),
    "慈爱": re.compile(r"\b(?:amor|misericordia)\b", re.I),
    "恩典": re.compile(r"\bgracia\b", re.I),
    "全能": re.compile(r"\btodopoderoso\b", re.I),
    "主权": re.compile(r"\bsoberano\b", re.I),
    "永恒": re.compile(r"\beterno\b", re.I),
    "良善": re.compile(r"\bbondad\b", re.I),
}
_LITERAL_UNCHANGING = re.compile(
    r"\b(?:unchanged|unchangeable)\b|\bYou\s+(?:remain|stay|will\s+be)\s+the\s+same\b"
    r"|\bYou(?:['’]re|\s+are)\s+not\s+changing\b"
    r"|\bYou(?:['’]ve|\s+have)\s+always\s+been\s+the\s+same\b", re.I)
_ETERNAL_GOD_TITLE = re.compile(
    r"\bWho\s+was\s+and\s+Who\s+is[,]?\s+and\s+Who\s+is\s+to\s+come\b", re.I)
_ATTR_EN_EXPLICIT = {
    "永恒": re.compile(
        r"\bThy\s+time\s+is\s+now\s+and\s+ever\s*more\b|\bYou\s+have\s+no\s+beginning\b"
        r"|\bWho\s+was\s+and\s+Who\s+is[,]?\s+and\s+Who\s+is\s+to\s+come\b", re.I),
    "信实": re.compile(
        r"\bYou\s+(?:are\s+truth\s+unending|have\s+never\s+lied)\b", re.I),
    "无所不在": re.compile(r"\b(?:Thy\s+place\s+is|You\s+are)\s+every\s*where\b", re.I),
    "不可见": re.compile(r"\binvisible\b", re.I),
    "不变": _LITERAL_UNCHANGING,
    "慈爱": re.compile(r"\bmercies\b", re.I),
    "全能": re.compile(
        r"\bnothing\s+You\s+(?:can['’]t|cannot|can\s+not)\s+do\b", re.I),
}


def attrs_written(h, lyrics):
    """按原词核对属性；双语歌词中的英文证据和理由所引原句也须实际存在。"""
    # Source lyric wrapping can split an actual Chinese word (e.g. 公 义).
    # Remove only whitespace between Chinese characters, preserving every letter.
    written = re.sub(r"(?<=[一-鿿])\s+(?=[一-鿿])", "", lyrics) if lyrics else lyrics
    got = _attrs_v2(h, written)
    if not lyrics:
        return got

    lexicons = [v2.ATTR_EN_RE, _ATTR_EN_EXPLICIT, _ATTR_ES]
    if re.search(r"\bDumnezeule\b", lyrics, re.I):
        lexicons.append(_ATTR_RO_TRISAGION)
    excerpts = [h.get("line", "")]
    excerpts += re.findall(r'[「“"]([^」”"]+)[」”"]', h.get("why", ""))
    flat = " ".join(lyrics.lower().split())
    if _ETERNAL_GOD_TITLE.search(flat) and any(
            re.search(r"\bwho was and who is\b|\band who is to come\b", excerpt, re.I)
            for excerpt in excerpts):
        got.add("永恒")
    for excerpt in excerpts:
        # Copy punctuation can fall inside quotation marks, and an original
        # phrase can span lines. Its words still have to appear in the lyrics.
        quote = " ".join(excerpt.lower().split()).strip(".,;:!?")
        # Korean particles attach to the quoted noun in the original line.
        if re.search(r"[가-힣]", quote) and quote in flat:
            got.update(k for k, pattern in _ATTR_KO.items() if pattern.search(quote))
        if quote and re.search(r"(?<!\w)" + re.escape(quote) + r"(?!\w)", flat):
            for lexicon in lexicons:
                got.update(k for k, pattern in lexicon.items() if pattern.search(quote))
    return got


v2.attrs_written = attrs_written


def retracted(h):
    """模型在理由里自己收回这一条：句末是「不记 / 不计入 / 不算 / 不成立 / 撤回」，或点名「不记 <本条代号>」。
    v2 的 RETRACT 句中任何「不记 / 不算」都算，「通用意象不算，此句算」「故不记 R2」（说的是别的条）都被误丢（三家 1,324 首里 23 条）。"""
    why = re.sub(r"[（(][^（()）]*[)）][。．.]?$", "", h.get("why", "").strip())  # 句末括号里的「泛称不算」是在说别的词
    en = r"|does(?:n't| not) count|not counted|(?:does(?:n't| not)|cannot|can't) (?:qualify|apply)|retract(?:ed)?|withdrawn"  # 英文歌英文理由（D-366）
    return bool(re.search(rf"(不记|不计入?|不算|不成立|撤回{en})\s*[。．.！!）)]*$", why, re.I)
                or re.search(rf"(不记|不计|不算|not count|retract)\s*{h['code']}(?!\d)", why, re.I))


def strong_two(items):
    """R7 程序能核对的必要条件：两条 quote / paraphrase，不同书卷或同卷不同章。命题是否不同仍由模型判断。"""
    locs = {(m.group(1), m.group(2)) for x in items if x.get("relation") in ("quote", "paraphrase")
            for m in [v2.REF.search(x.get("ref", ""))] if m}
    return len(locs) >= 2


# In this invocation, "Son" and "Spirit" name the divine persons explicitly.
# Keep the whole formula: bare family words or an unnamed spirit are insufficient.
_NAME_JOIN = r"[\s,]*(?:and\s+)?(?:the\s+)?"
TRIADIC_NAME = re.compile(
    r"\bin\s+the\s+name\s+of\s+(?:the\s+)?Father\b" + _NAME_JOIN
    + r"(?:Son\b" + _NAME_JOIN + r"(?:Holy\s+)?Spirit\b"
    + r"|(?:Holy\s+)?Spirit\b" + _NAME_JOIN + r"Son\b)", re.I)
TRIUNE_DECLARATION = re.compile(r"\bthree[\s-]+in[\s-]+one\b", re.I)
TRIUNE_PERSON_NAMES = tuple(re.compile(rf"\b{name}\b", re.I) for name in ("Father", "Son", "Spirit"))
TRIADIC_PRAISE = re.compile(
    r"\bpraise\s+the\s+Father\s*[,;]?\s*praise\s+the\s+Son\s*[,;]?\s*"
    r"praise\s+the\s+Spirit\s+now\s+in\s+us\b", re.I)
CHRIST_NAMES = re.compile(
    v2.CHRIST.pattern + r"|\bholy\s+ghost\b|\bincarnate\s+word\b"
    r"|예수|어린\s*양|イエス[・･]\s*キリスト|主イエス|イエス様"
    r"|\b(?:Jésus|Jesús|Jesucristo|Cristo|Hesus|Christe|Christus|Jesu)\b"
    r"|\bGod[’']?s\s+(?:(?:only|risen|perfect)\s+)?Son\b"
    r"|\bGod,?\s+the\s+Son\b(?!\s+of\b)"
    r"|\bthe\s+Word\s+(?:became|made)\s+flesh\b"
    r"|神(?:的)?羊羔|神羔|神之道|神的[愛爱]子|神的?[獨独]生[愛爱]子|神差[愛爱]子"
    r"|(?:道成肉身|化[为為]肉身的[圣聖]道|神子[\s,，]*肉身降[临臨])"
    r"|\bwhom?\s+the\s+Son\s+sets\s+free\b"
    r"|\bthe\s+Son[,\s]+the\s+Everlasting\s+God\b"
    r"|\bcomes\s+in\s+the\s+clouds[,\s]+Glorious\s+Son\b"
    r"|[猶犹]大支派的[獅狮]子"
    r"|和散那[\s，,！!]*[歸归][\s，,]*受膏的王[\s，,]*大[衛卫][圣聖][洁潔]子[孫孙]"
    r"|[卧臥][马馬]槽的[圣聖][婴嬰]"
    r"|[宝寶]座\s*(?:[上顶頂]|之上)的?\s*[圣聖][洁潔]羊羔", re.I)
DIVINE_PERSONS = (
    re.compile(v2.PERSONS[0].pattern + r"|하나님\s+아버지", re.I),
    re.compile(v2.PERSONS[1].pattern + r"|예수", re.I),
    re.compile(v2.PERSONS[2].pattern
               + r"|성령|\bholy\s+ghost\b|\bSpirit\s+of\s+life\s+in\s+Christ\s+Jesus\b", re.I),
)
# Direct address supplies the referent of "Your Son" across a short lyric break.
# An unnamed "you", a human parent or unrelated family words cannot supply it.
DIVINE_SON_SENDING = re.compile(
    r"\bGod[,!]\s*(?:[^\n]{0,80}\n){0,2}[^\n]{0,80}?\bYou\s+sent\s+Your\s+Son\b"
    r"|\bGod\s+so\s+loved\s+(?:His\s+children|the\s+world)[,\s]+(?:that\s+)?He\s+gave\s+His\s+only\s+Son\b"
    r"|\bGod\s+(?:gave|sent)\s+(?:the\s+world\s+)?His\s+(?:(?:own|only|beloved)\s+)?Son\b"
    r"|\bGod,?\s+His\s+Son\s+not\s+sparing[;,\s]+sent\s+Him\s+to\s+die\b"
    r"|\bpraise\s+the\s+wisdom\s+of\s+the\s+Father\s+who\s+has\s+spoken\s+through\s+His\s+Son\b"
    r"|(?:[圣聖]父[^。！？.!?]{0,28}?[赐賜][下給给]?[獨独]子"
    r"|阿爸[^。！？.!?\n]{0,22}?[你祢]的?[愛爱]子"
    r"|神差遣?[愛爱]子|神[赐賜]下?[愛爱]子(?:[，, \n]|祂名叫))"
    r"|(?:그\s+아들(?:을)?\s+주신\s+하나님|아들을\s+주신\s+하나님\s+아버지)"
    r"|\bGod\s+for\s+us\s+has\s+done\s+in\s+sending\s+His\s+beloved\s+Son\b"
    r"|\b(?:He|Him)\s+who\s+did\s+not\s+spare\s+His\s+(?:own\s+)?Son[,\s]+"
    r"but\s+gave\s+[Hh]im\s+(?:up\s+)?for\s+us\s+all\b"
    r"|\bthe\s+Father\s+loves\s+and\s+sends\s+His\s+Son[.,;\s]+"
    r"the\s+Son\s+lays\s+down\s+His\s+life\s+for\s+all\b"
    r"|\bFather\s+of\s+mercies\b[^.!?;]{0,90}\bthy\s+crucified\s+Son\b"
    r"|父在[愛爱]子[裏里裡][賜赐](?:下|的)?恩典"
    r"|神[愛爱]世人[，,\s]+甚至[將将][祂他]的[獨独]生[愛爱]?子[賜赐]"
    r"|神[願愿]意[讓让][祂他]的?[兒儿]子[\s,，]*[為为]我而死"
    r"|天上的真神[^。！？.!?]{0,25}差遣?[愛爱]子代死"
    r"|神\s*我[贊讚赞]美[祢你][\s,，]*差遣[愛爱]子耶[穌稣]"
    r"|除了父[\s，,]*[沒没]有人知道子[；;。\s]*除了子[^。！？.!?]{0,40}[沒没]有人知道父", re.I)


FATHER_SENDS_ONLY_SON = r"\bthe\s+Father\b[^.!?]{0,145}\bHe\s+sent\s+His\s+only\s+Son\b"
GOD_INCARNATE = r"\bGod\s+incarnate\b"
ABBA_FATHER = r"\bAbba\s+Father\b"
SON_GIVEN_FOR_ME = r"\bYou\s+gave\s+up\s+Your\s+Son\s+for\s+me[,]?\s+now\s+I\s+am\s+alive\s+and\s+free\b"
FATHER_OF_LIGHTS = r"\bFather\s+of\s+lights\b"
FATHER_CALLS_THROUGH_SON = r"\bthe\s+Father\b[^.!?]{0,100}\bHe\s+called\s+me\s+through\s+His\s+Son\b"
CHINESE_WAY_TRUTH_LIFE = r"道路[\s，、]*真理[\s，、]*(?:和)?生命"


# Some titles are exclusive only with the accompanying scriptural context.
# Require both lyric phrases to avoid accepting generic images and family words.
CHRIST_TITLE_CONTEXT = tuple(
    (re.compile(title, re.I), re.compile(context, re.I))
    for title, context in (
        (GOD_INCARNATE, FATHER_SENDS_ONLY_SON),
        (r"\bthe\s+God[-\s]+man\b", r"\bthe\s+blind\s+will\s+see\s+and\s+the\s+dead\s+will\s+rise\b"),
        (r"共戴和平之君", r"新天新地"),
        (SON_GIVEN_FOR_ME, ABBA_FATHER),
        (r"\btry\s+to\s+hide\s+the\s+Son\b", r"\bdrive\s+the\s+nails\s+in\s+my\s+hands\b"),
        (CHINESE_WAY_TRUTH_LIFE, r"降卑[為为]人世[間间]行"),
        (r"父[，,\s]*[祢你][廣广]大的[創创]造", r"差遣[愛爱]子[，,\s]*[為为]我[來来]死"),
        (r"[祂他][獨独]生[愛爱]子[\s，,]+[寶宝]血所[鋪铺]的路", r"天父全[備备]救恩"),
        (r"\bbright\s+and\s+morning\s+star\b", r"\blight\s+of\s+the\s+world\b"),
        (r"\bYou\s+are\s+the\s+Word[,\s]+You\s+are\s+the\s+Life\b", r"\bthe\s+man\s+of\s+grace\s+and\s+truth\b"),
        (r"\bbegotten\s+Son\s+born\s+into\s+Adam['’]s\s+earth\b", r"\bGod\s+has\s+come\s+to\s+dwell\s+with\s+us\b"),
        (r"\bI\s+am\s+the\s+good\s+Shepherd\b", r"\bas\s+the\s+Father\s+knows\s+me\b"),
        (r"\bthe\s+Nazarene\b", r"\bsurrendered\s+all\b[\s,]+so\s+that\s+we\s+might\s+be\s+born\s+again\b"),
        (r"\bthe\s+Prince\s+of\s+Peace\b", r"\bHe\s+has\s+brought\s+us\s+back\s+from\s+death\s+to\s+life\b"),
        (r"\b(?:our\s+)?infant\s+Redeemer\b", r"\bthe\s+babe\s+in\s+a\s+manger\b"),
        (r"\bthrough\s+Your\s+Son[,\s]+on\s+earth\s+You\s+came\b", r"\bsing\s+forever\s+to\s+You[,\s]+God\b"),
        (r"\bYou\s+sent\s+Your\s+Son\s+to\s+live\s+and\s+die\s+for\s+sinners\b", r"\bO\s+God\b"),
        (r"\bHe\s+gave\s+His\s+only\s+Son\b", r"\bcome\s+to\s+the\s+Father\b[\s\S]{0,220}\bpower\s+of\s+His\s+blood\b"),
        (r"\bthe\s+Way[,\s]+(?:and\s+)?the\s+Truth[,\s]+and\s+the\s+Life\b", r"\bthrough\s+death\s+into\s+glory\b"),
        (r"\bthe\s+Truth[,\s]+the\s+Light[,\s]+the\s+Way\b", r"\bHe\s+took\s+their\s+sins\s+away\b"),
        (CHINESE_WAY_TRUTH_LIFE, r"[尋寻]求天父\s*[當当][從从]主路而行|"
         r"因[祢你]的鞭[傷伤]|[你祢]是羊的[門门]|神前中保"),
        (r"我就是生命的[糧粮]", r"我就是世界的光"),
        (r"[贖赎]罪羊羔", r"使我[這这]人[與与]神和好"),
        (r"神子曾降卑", r"[這这][餅饼]和[這这]杯"),
        (r"\bthe\s+Son\s+was\s+killed\b", r"\bMy\s+God[,\s]+why\s+have\s+You\s+forsaken\s+me\b"),
        (r"\bthe\s+risen\s+King\b", r"\bYou\s+conquered\s+the\s+grave\b"),
        (r"\brisen\s+Son\b", r"\bnail[-\s]+scarred\s+hands\b|\bthe\s+One\s+who\s+came\s+to\s+set\s+us\s+all\s+free\b"),
        (r"\bYou\s+sent\s+Your\s+Son\b", r"\bHe\s+came\s+into\s+the\s+world\b[^.!?]{0,88}\bto\s+lead\s+us\s+from\s+our\s+sin\b"),
        (r"\bthe\s+Sinless\s+One[,\s]+His\s+only\s+Son\b", r"\bGod\s+laid\s+all\s+our\s+wrongs\b"),
        (r"\bHe\s+saved\s+me\s+through\s+His\s+only\s+Son\b", FATHER_OF_LIGHTS),
    )
)
DIVINE_RELATION_CONTEXT = tuple(
    (re.compile(relation, re.I), re.compile(context, re.I))
    for relation, context in (
        (FATHER_SENDS_ONLY_SON, GOD_INCARNATE),
        (SON_GIVEN_FOR_ME, ABBA_FATHER),
        (r"父[，,\s]*[祢你][廣广]大的[創创]造", r"差遣[愛爱]子[，,\s]*[為为]我[來来]死"),
        (FATHER_CALLS_THROUGH_SON, FATHER_OF_LIGHTS),
    )
)


# Explicit divine titles are distinct from the corresponding family words.
GOD_THE_PERSON = re.compile(r"\bGod[ \t]+the[ \t]+(Father|Son|Spirit)\b", re.I)
FATHER_THROUGH_SON = re.compile(
    r"(?:圣父|聖父)[^。！？；.!?;\n]{0,32}?[因藉][著着]?[圣聖]?子[的之]名")
TRIADIC_WORSHIP = re.compile(
    r"\bshare\s+in\s+the\s+love\s+of\s+the\s+Son\s+with\s+the\s+Father\s+and\s+the\s+Spirit\b"
    r"|\bpraise\s+the\s+eternal\s+One[\s,:]+Father\s*,\s*Spirit\s*,\s*Son\b", re.I)
CHRIST_SON_OF_FATHER = re.compile(
    r"\bChriste(?:\s+Salvator)?[\s,]+Filius\s+Patris\b", re.I)
TRIADIC_GLORIA = re.compile(r"\bGloria\s+Patri\s+et\s+Filio\s+et\s+Spiritui\s+Sancto\b", re.I)
SPANISH_FATHER_OF_CHRIST = re.compile(
    r"\bDios,?\s+el\s+Padre\s+del\s+Señor[\s,.:]+(?:en\s+)?Cristo\b", re.I)
INCARNATE_FATHERS_SON = re.compile(
    r"\bthe\s+Word\s+became\s+flesh\b[^.!?]{0,140}"
    r"\bthe\s+only\s+Son\s+from\s+the\s+Father\b", re.I)


def explicit_trinity(lyrics):
    return (v2.TRINITY.search(lyrics) or TRIADIC_NAME.search(lyrics) or TRIADIC_PRAISE.search(lyrics)
            or (TRIUNE_DECLARATION.search(lyrics) and all(p.search(lyrics) for p in TRIUNE_PERSON_NAMES))
            or len({name.casefold() for name in GOD_THE_PERSON.findall(lyrics)}) >= 2
            or FATHER_THROUGH_SON.search(lyrics) or TRIADIC_WORSHIP.search(lyrics)
            or CHRIST_SON_OF_FATHER.search(lyrics) or TRIADIC_GLORIA.search(lyrics)
            or INCARNATE_FATHERS_SON.search(lyrics) or SPANISH_FATHER_OF_CHRIST.search(lyrics)
            or any(relation.search(lyrics) and context.search(lyrics)
                   for relation, context in DIVINE_RELATION_CONTEXT))


def guard(ev, lyrics=None):
    """和 v2.guard 的差别：①「不记念」「不计其数」这类歌词词不当收回；②R9 名字在整首歌词里就行（v3.1：名字 + 身份 / 作为）；
    ③R6 / R7 章节可以写在理由里，也可以在 scripture 里；④证据句可以复用（v3 共识），不再丢「同一句已记过」。"""
    sc_refs = [(m.group(1), int(m.group(2)), int(m.group(3) or 0)) for x in ev.get("scripture", [])
               for m in [v2.REF.search(x.get("ref", ""))] if m]
    refs = [(m.group(1), int(m.group(2)), int(m.group(3) or 0)) for h in ev["hits"] if h["code"] in ("R6", "R7")
            for m in v2.REF.finditer(v2.en2zh(h.get("why", "")))] + sc_refs
    two_places = any(a[:1] != b[:1] or a[1] != b[1] or (a[2] and b[2] and abs(a[2] - b[2]) > 5)
                     for i, a in enumerate(refs) for b in refs[i + 1:])
    attr_all = set().union(*(attrs_written(h, lyrics) for h in ev["hits"] if h["code"] in ("R1", "R2")))
    keep, drop = [], []
    for h in ev["hits"]:
        c, why = h["code"], ""
        if retracted(h):
            why = "理由里自己收回（不记 / 不算 / 修正 / 撤回）"
        elif c == "R9" and not (CHRIST_NAMES.search(lyrics or h.get("line", ""))
                                or TRIADIC_PRAISE.search(lyrics or "")
                                or DIVINE_SON_SENDING.search(lyrics or "")
                                or any(title.search(lyrics or "") and context.search(lyrics or "")
                                       for title, context in CHRIST_TITLE_CONTEXT)):
            why = "R9 整首歌词没有明写基督 / 圣灵"
        elif bad := v2.bad_ref(v2.en2zh(h.get("why", ""))):
            why = "经文出处写错：" + bad
        elif c in ("R6", "R7") and not (v2.REF.search(v2.en2zh(h.get("why", ""))) or sc_refs):
            why = f"{c} 理由和 scripture 里都没有章节"
        elif c == "R7" and not two_places:
            why = "R7 出处只有一段"
        elif c == "R7" and not strong_two(ev.get("scripture", [])):
            why = "R7 scripture 里没有两条 quote / paraphrase 且不在同卷同章（allusion 不算，第 14 回）"
        elif c == "R10" and not explicit_trinity(lyrics or "") and not DIVINE_SON_SENDING.search(lyrics or "") and sum(bool(p.search(lyrics or "")) for p in DIVINE_PERSONS) < 2:
            why = "R10 歌词里没有两位位格的名字"
        elif c in ("R1", "R2") and len(attr_all) < (2 if c == "R1" else 4):
            why = f"{c} 歌词原字写出的属性只有 {len(attr_all)} 种（{'、'.join(sorted(attr_all))}）"
        (drop.append({"hit": h, "reason": why}) if why else keep.append(h))
    if "scripture" in ev:
        ev["scripture"], sdrop = v2.check_scripture(ev["scripture"], lyrics)
        drop += sdrop
        ev["scripture_refs"] = list(dict.fromkeys(x["ref"] for x in ev["scripture"]))
    return keep, drop


SCORE_V2 = v2.score
v2.score = score
v2.guard = guard
v2.PREFIX = "v3c"


def lyrics_of(i):
    global _LYR
    if "_LYR" not in globals():
        _LYR = {}
        for line in (ROOT / ".cache/zanmei/songs.jsonl").open():
            try:
                d = json.loads(line)
                _LYR[f"z{d['id']}"] = d.get("lyrics") or ""
            except Exception:
                pass
        yt = ROOT / ".cache/ytchan/lyrics.jsonl"  # 官方频道歌（yt-<视频id>，D-138）：rescore 也要拿到歌词，不然把关按「没歌词」走
        if yt.exists():
            for line in yt.open(encoding="utf-8"):
                try:
                    d = json.loads(line)
                    _LYR.setdefault(d["id"], d.get("lyrics") or "")
                except Exception:
                    pass
    return _LYR.get(i)


def peak_now():
    bj = datetime.now(timezone.utc) + timedelta(hours=8)
    return bj.weekday() < 5 and (9 <= bj.hour < 12 or 14 <= bj.hour < 18)


def main():
    args = sys.argv[1:]
    model = "deepseek:deepseek-v4-flash@low"
    workers = 8
    if "--model" in args:
        model = args[args.index("--model") + 1]
    if "--prefix" in args:  # 规则改版另存一个目录对比，如 v31c
        v2.PREFIX = args[args.index("--prefix") + 1]
    if "--think" in args:  # 本机模型（D-367）：off / on / low / medium / high（gpt-oss 只认档位），不写 = 开
        t = args[args.index("--think") + 1]
        v2.local_run.THINK = {"off": False, "on": True}.get(t, t)
    if model.startswith(v2.local_run.LOCAL_PREFIXES):  # 本机模型（D-367，ChatGPT 裁决 12 首后补）：短的敬拜歌只是没写神名，别当世俗歌连扣
        v2.SYSTEM += """

【补充（本机评鉴）】F3 / F4 / C4 只在歌词内容本身就是世俗题材（恋爱、励志、冒险故事、人生感悟）时才成立。
如果内容是典型的敬拜语言（如「你是我的力量 / 盾牌 / 帮助」「寻求你」「顺服你」），只是没写出神的称呼，
这是「对象没明写」的问题：整首都没写就记 C5，个别句子没写就记 C1，不要再记 F3 / F4 / C4。"""
    if "--max-out" in args:  # 本机模型输出上限（D-367），超了算这次失败、重试
        v2.local_run.NUM_PREDICT = int(args[args.index("--max-out") + 1])
    if "--workers" in args:
        workers = int(args[args.index("--workers") + 1])
    d = v2.out_dir(model)
    if args[0] == "rescore":
        for f in sorted(d.glob("*.json")):
            r = json.loads(f.read_text())
            r = v2.finish(r, lyrics_of(r["id"]))  # 从 raw_hits 重套 v3 把关 + 算分
            if r.get("cliff", {}).get("drop"):  # F4 / C4 二次核对不成立的去掉（trial/calib/cliff_check.py）
                r["evaluation"]["hits"] = [h for h in r["evaluation"]["hits"] if h["code"] not in r["cliff"]["drop"]]
                r["sub"], r["total"] = score(r["evaluation"]["hits"])
            f.write_text(json.dumps(r, ensure_ascii=False, indent=2))
        print("重算", len(list(d.glob("*.json"))), "首")
        return
    ids = [i for i in Path(args[0]).read_text().split() if not (d / f"{i}.json").exists()]
    def one(i):
        # DeepSeek 高峰（北京时间工作日 9–12、14–18 点）价格翻倍，等闲时再评（同 cloud_eval.peak_now；--allow-peak 不等）
        while model.startswith("deepseek:") and "--allow-peak" not in args and peak_now():
            time.sleep(300)
        v2.evaluate([i], model)

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, ids))


if __name__ == "__main__":
    main()
