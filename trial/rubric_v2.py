# /// script
# requires-python = ">=3.10"
# dependencies = ["requests"]
# ///
"""神学性 v2.0 评鉴（D-98）：模型只找命中的检查点，分数由这里算，10 分制一位小数。

用法：uv run trial/rubric_v2.py eval [id ...]     # 本机 Ollama，结果存 trial/results-local/v2-<模型>/
      uv run trial/rubric_v2.py report            # 列出分数和 v1 对比
      uv run trial/rubric_v2.py reguard [id ...]  # 不重跑模型，对已有结果重套程序把关（O-67）
      uv run trial/rubric_v2.py tag [id ...]      # B 内容标签（D-150），默认 deepseek:deepseek-v4-flash@low
      --model local:qwen4-35b-a3b（默认）  --think（默认关思考，D-88）
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "trial"))
import local_run  # noqa: E402  复用歌词路径和 Ollama 调用

import review_standard as std  # noqa: E402  扣分表 / 刻度 / 丰富度参数都在 data/review-standard.json（唯一来源）

# 代号: (每次扣分, 上限)；None = 小项直接 1.0
CHECKS = std.checks()
BONUS = {f"R{i}": std.STANDARD["legacy_v2"]["bonus_per_hit"] for i in range(1, 11)}  # 神学丰富度 10 条（D-98 A2，切细）
R_FULL = std.STANDARD["legacy_v2"]["r_full"]  # 丰富度折算基准：命中 7 条 = 满分（D-114，模型实际最多拿到 6–7 条）
R_MAX = std.STANDARD["legacy_v2"]["r_max"]   # D-228：丰富度满 2 分（原 3 分），内容正确占 8 分（原 7 分）
NEEDS = dict(std.STANDARD["legacy_v2"]["needs"])  # 「多」那档要先有「有」那档

SCHEMA = {
    "type": "object",
    "properties": {
        "focus_questions": {
            "type": "object",
            "properties": {k: {"type": "string"} for k in
                           ("q1_final_object", "q2_role_of_I", "q3_source_of_hope", "q4_remove_god_test")},
            "required": ["q1_final_object", "q2_role_of_I", "q3_source_of_hope", "q4_remove_god_test"],
            "additionalProperties": False,
        },
        "sections": {"type": "array", "description": "逐段（主歌 / 副歌 / 桥段）检查，先做这一步再找检查点", "items": {
            "type": "object",
            "properties": {
                "first_line": {"type": "string", "description": "这一段第一句，≤15 字"},
                "who_is_you": {"type": "string", "description": "这一段的「你 / 祢 / 他」是谁；歌词里有没有明写（神、主、耶稣、圣灵、耶和华、十架、救恩等），没明写就说「没明写」"},
                "secular_ok": {"type": "boolean", "description": "把这一段原样放进一首情歌、亲情歌或励志歌里，是否也说得通"},
                "secular_why": {"type": "string", "description": "一句，30 字以内"},
            },
            "required": ["first_line", "who_is_you", "secular_ok", "secular_why"], "additionalProperties": False}},
        "hits": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "code": {"type": "string", "enum": list(CHECKS) + list(BONUS)},
                "line": {"type": "string", "description": "命中的歌词原句，≤15 字"},
                "why": {"type": "string", "description": "一句话：为什么命中这条"},
            },
            "required": ["code", "line", "why"], "additionalProperties": False}},
        "biblical_reason": {"type": "string"}, "focus_reason": {"type": "string"}, "clarity_reason": {"type": "string"},
        "scripture": {"type": "array", "maxItems": 8, "description": "歌词确实引用 / 转述 / 化用的经文（D-150）；只是主题相关的不收", "items": {
            "type": "object",
            "properties": {
                "ref": {"type": "string", "description": "和合本书名全称 + 章:节，如「加拉太书 2:20」「以赛亚书 40:28-31」"},
                "line": {"type": "string", "description": "对应的歌词原句，≤15 字，必须是歌词里的原文"},
                "relation": {"type": "string", "enum": ["quote", "paraphrase", "allusion"],
                             "description": "quote 直接引用经文原句；paraphrase 改写了这节经文的意思；allusion 明显借用这段经文的意象 / 故事 / 措辞"},
            },
            "required": ["ref", "line", "relation"], "additionalProperties": False}},
        "summary": {"type": "string", "description": "一句话总评，30 字以内"},
    },
    "required": ["focus_questions", "sections", "hits", "biblical_reason", "focus_reason", "clarity_reason",
                 "scripture", "summary"],
    "additionalProperties": False,
}

SYSTEM = f"""你是 TovCore 基督教歌评网的神学评鉴员。按下面公开、统一的标准评一首诗歌歌词的神学性。读者来自不同宗派，你要公平照标准评，不表达个人或宗派偏好。
底线：使徒信经、尼西亚信经。只评歌词明确写出来的内容。

【评分标准全文】
{(ROOT / "docs/THEOLOGY-RUBRIC.md").read_text()}

输出要求：
- 先回答神学焦点四个问题，再做 sections 逐段检查，最后才找检查点。
- 逐段检查时不要先假定「你」就是神：歌名、作者是基督徒、出现在诗歌网站，都不能当证据；只看这一段和整首歌词里有没有明写。
- 逐段检查的结论必须落到检查点：
  · 一段 secular_ok = true 且整首其它地方也没交代「你」是神 → 这一段记 F3；
  · 一半以上的段 secular_ok = true，且整首别处也没明写「你」是神 / 耶稣 → 记 C4，并记 F4（整首主要围绕我的感受 / 需要）；别处明写了的，那些段只记 C1，不记 C4 / F4；
  · 「你」没明写、只能从上下文猜是神 → 记 C1；
  · 整首一处也没交代「你」是谁（神、主、耶稣、父、圣灵、耶和华等称呼，引描写神的经文，唱只有神能做的事，全都没有），只能从「敬拜」「赞美」这类动作推断 → 记 C5 一次，同一件事不再记 C1（D-230）。
  宣告式、第一人称、情感化本身不算 secular_ok：只有内容放进世俗歌里也原样成立才算。
  歌词直接引用或明确化用描写神的经文（如雅歌、诗篇原句，「东离西有多远」「尽心尽性尽意尽力爱」「进入你的院宇」），或唱到只有神能做的事（赦免一切罪、从天上来的爱），就算这一段交代了「你」是神，secular_ok = false；歌名、作者照旧不算证据。
- hits 列出每一处命中：检查点代号、歌词原句（≤15 字）、一句理由。同一句只记一次，挑最重的那条；重复的副歌只记一次。
- 要仔细：逐句读一遍，凡确实落在 B1/B2/C1/C2/F1 这类轻微检查点描述里的都要记，不要因为整首歌好就放过；但不可扣分原则里的情况一条都不能记。
- 加分 R1–R10 也写进 hits：每条最多记一次，必须引出确实支撑它的歌词原句；歌词没明确写出来就不记，不要替歌词脚补。从严：拿不准就不记。R1 / R2 的属性要歌词原字写出，并在 why 里列出是哪几种；R6 / R7 要写出章节；R9 要歌词明写基督 / 圣灵的名字或作为；R10 要两位以上位格都明写。
- 一首歌没有任何扣分命中是可以的。
- 理由里写清楚，三小项理由各 2–4 句。每一项的理由只写这一项：合乎圣经只说有没有说错；内容多少、有没有交代神是谁、有没有深度，写到清晰度或交给丰富度，不要写进合乎圣经的理由（D-230）。
- scripture 只收歌词确实引用、转述或化用的经文（quote / paraphrase / allusion），每条写清对应哪句歌词原文；只是主题相关、神学背景相关的经文不收；拿不准就不收，最多 8 条。出处一律写和合本书名全称 + 章:节。"""


# —— 程序把关（O-67 方案 A）：模型给的命中先过这一道再算分，丢掉的记进结果的 guard 字段 ——
# 模型在理由里自己收回的。「不算」只认后面跟检查点 / 这条 / 加分扣分 / 句末的，「属轻微简化，不算错误」这种是 B1 本义，不丢
RETRACT = re.compile(r"不记|不计|撤回|修正\s*[:：为]|不算\s*(?:[BFCR]\d+|这条|此条|命中|加分|扣分|检查点|[。；;，,）)]|$)")
CHRIST = re.compile(r"耶稣|耶穌|基督|圣灵|聖靈|圣子|聖子|弥赛亚|彌賽亞|以马内利|以馬內利|羔羊|保惠师|保惠師|人子|救主|神儿子|神的儿子|独生子|獨生子|十架|十字架"
                    r"|\b(jesus|christ|holy spirit|spirit of god|lamb|savio(u)?r|son of god|son of man|messiah|emmanuel|immanuel|cross|calvary)\b", re.I)
_BOOK_NAMES = ["创世记", "出埃及记", "利未记", "民数记", "申命记", "约书亚记", "士师记", "路得记", "撒母耳记上", "撒母耳记下",
               "列王纪上", "列王纪下", "历代志上", "历代志下", "以斯拉记", "尼希米记", "以斯帖记", "约伯记", "诗篇", "箴言",
               "传道书", "雅歌", "以赛亚书", "耶利米书", "耶利米哀歌", "以西结书", "但以理书", "何西阿书", "约珥书", "阿摩司书",
               "俄巴底亚书", "约拿书", "弥迦书", "那鸿书", "哈巴谷书", "西番雅书", "哈该书", "撒迦利亚书", "玛拉基书",
               "马太福音", "马可福音", "路加福音", "约翰福音", "使徒行传", "罗马书", "哥林多前书", "哥林多后书", "加拉太书",
               "以弗所书", "腓立比书", "歌罗西书", "帖撒罗尼迦前书", "帖撒罗尼迦后书", "提摩太前书", "提摩太后书", "提多书",
               "腓利门书", "希伯来书", "雅各书", "彼得前书", "彼得后书", "约翰一书", "约翰二书", "约翰三书", "犹大书", "启示录"]
REF = re.compile(r"(" + "|".join(sorted(_BOOK_NAMES, key=len, reverse=True)) + r")\s*第?\s*(\d+)\s*章?(?:\s*[:：]\s*(\d+)(?:\s*[-–~]\s*(\d+))?)?"
                 r"(?:\s*[（(]([^（）()\d]{1,8})[）)])?")
# 书卷简写 / 异写（2026-12-23 抽检：「腓立比 3:14」「哀歌 3:22」「列王记上」被当成认不出出处，经文加分被误删）：先换成本表的全名再认
_BOOK_ALIAS = {"腓立比": "腓立比书", "哀歌": "耶利米哀歌", "哈伯谷书": "哈巴谷书", "哈伯谷": "哈巴谷书", "列王记上": "列王纪上", "列王记下": "列王纪下",
               "腓利门": "腓利门书", "以弗所": "以弗所书", "歌罗西": "歌罗西书", "希伯来": "希伯来书", "加拉太": "加拉太书", "罗马": "罗马书",
               "启示": "启示录", "雅各": "雅各书", "提多": "提多书", "犹大": "犹大书", "俄巴底亚": "俄巴底亚书", "那鸿": "那鸿书",
               "弥迦": "弥迦书", "约拿": "约拿书", "约珥": "约珥书", "西番雅": "西番雅书", "哈该": "哈该书", "玛拉基": "玛拉基书"}
_ALIAS_RE = re.compile(r"(?<![一-鿿])(" + "|".join(sorted(map(re.escape, _BOOK_ALIAS), key=len, reverse=True)) + r")(?=\s*第?\s*\d)")


def canon_books(text):
    return _ALIAS_RE.sub(lambda m: _BOOK_ALIAS[m.group(1)], text or "")


class _Ref:
    """REF 的包装：search / finditer 之前先把书卷简写换成全名（命中的位置是换过之后的文字里的）"""
    def __init__(self, rx):
        self.rx, self.pattern = rx, rx.pattern

    def search(self, text, *a):
        return self.rx.search(canon_books(text), *a)

    def finditer(self, text, *a):
        return self.rx.finditer(canon_books(text), *a)


REF = _Ref(REF)
PERSONS = (re.compile(r"父|阿爸|耶和华|耶和華|上帝|\b(father|abba|yahweh|jehovah)\b", re.I),
           re.compile(r"耶稣|耶穌|基督|圣子|聖子|弥赛亚|彌賽亞|以马内利|以馬內利|羔羊|人子|救主|神儿子|神的儿子|独生子|獨生子|十架|十字架"
                      r"|\b(jesus|christ|lamb|savio(u)?r|son of god|messiah|emmanuel|immanuel)\b", re.I),
           re.compile(r"圣灵|聖靈|圣神|保惠师|保惠師|\b(holy spirit|spirit of god|comforter)\b", re.I))
# 英文歌的评鉴理由用英文写（D-366）：理由里的英文书名先换成和合本书名再用 REF / bad_ref 核对，顺序同 _BOOK_NAMES
_EN_BOOKS = ["Genesis", "Exodus", "Leviticus", "Numbers", "Deuteronomy", "Joshua", "Judges", "Ruth", "1 Samuel", "2 Samuel",
             "1 Kings", "2 Kings", "1 Chronicles", "2 Chronicles", "Ezra", "Nehemiah", "Esther", "Job", "Psalms?", "Proverbs",
             "Ecclesiastes", "Song of (?:Songs|Solomon)", "Isaiah", "Jeremiah", "Lamentations", "Ezekiel", "Daniel", "Hosea", "Joel", "Amos",
             "Obadiah", "Jonah", "Micah", "Nahum", "Habakkuk", "Zephaniah", "Haggai", "Zechariah", "Malachi",
             "Matthew", "Mark", "Luke", "John", "Acts", "Romans", "1 Corinthians", "2 Corinthians", "Galatians",
             "Ephesians", "Philippians", "Colossians", "1 Thessalonians", "2 Thessalonians", "1 Timothy", "2 Timothy", "Titus",
             "Philemon", "Hebrews", "James", "1 Peter", "2 Peter", "1 John", "2 John", "3 John", "Jude", "Revelation"]
_EN_REF = re.compile(r"\b(" + "|".join(sorted((b.replace(" ", r"\s*") for b in _EN_BOOKS), key=len, reverse=True)) + r")\s+(?=\d+\s*[:：])", re.I)


def en2zh(text):
    """「Galatians 2:20」→「加拉太书 2:20」（只换后面跟着 章:节 的书名），给把关核对用，不改存下来的理由"""
    def sub(m):
        name = re.sub(r"\s+", " ", m.group(1)).lower()
        for en, zh in zip(_EN_BOOKS, _BOOK_NAMES):
            if re.fullmatch(en, name, re.I):
                return zh + " "
        return m.group(0)
    return _EN_REF.sub(sub, text or "")


TRINITY = re.compile(r"三一|三位一体|三位一體")
# R1 / R2 只认歌词原字写出的属性词（D-136）：同一类算一种；从作为推出来的（创造→全能、顾念→慈爱）不算
ATTRS = {"圣洁": "圣洁|聖潔|神圣|神聖|至圣|至聖|圣哉|聖哉", "信实": "信实|信實", "公义": "公义|公義|公正|公平",
         "慈爱": "慈爱|慈愛|慈悲|怜悯|憐憫|恩慈|爱|愛", "恩典": "恩典|恩惠", "全能": "全能|大能|权能|權能", "主权": "全权|全權|主权|主權|掌权|掌權",
         "全知": "全知", "永恒": "永恒|永恆|永在|昔在|自有永有", "智慧": "智慧", "荣耀": "荣耀|榮耀",
         "良善": "良善|全善|美善", "至高": "至高|威严|威嚴", "不变": "不变|不變|不改变|不改變|不会改变|不會改變|永不更改", "温柔": "温柔|溫柔",
         "忍耐": "忍耐|不轻易发怒|不輕易發怒"}
ATTR_RE = {k: re.compile(v) for k, v in ATTRS.items()}
# 英文歌（D-156）：同一类属性的英文原字；只认歌词里写了的
ATTRS_EN = {"圣洁": r"holy|holiness", "信实": r"faithful(ness)?", "公义": r"righteous(ness)?|justice|\bjust\b",
            "慈爱": r"\blove\b|loving|kindness", "恩典": r"grace|gracious", "全能": r"almighty|mighty|power(ful)?|omnipotent",
            "主权": r"sovereign(ty)?|\breigns?\b|\bking\b|\bthrone\b", "全知": r"all-knowing|omniscient", "永恒": r"eternal|everlasting|forever",
            "智慧": r"wis(e|dom)", "荣耀": r"glor(y|ious)", "良善": r"\bgood(ness)?\b", "至高": r"most high|majest(y|ic)",
            "不变": r"unchanging|never chang|changeless", "温柔": r"gentle|tender", "忍耐": r"patien(t|ce)|slow to anger"}
ATTRS_EN["慈爱"] += r"|mercy|merciful|compassion"  # 中文表里怜悯也归慈爱
ATTR_EN_RE = {k: re.compile(v, re.I) for k, v in ATTRS_EN.items()}


def is_english(text):
    # 按英文「词」数比汉字数（D-367：原来按字母数，中文歌夹一段英文 rap 就被当成英文歌，评鉴写成英文）
    return bool(text) and len(re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?", text)) > len(re.findall(r"[一-鿿]", text))


def attrs_written(h, lyrics):
    """命中里提到、且歌词原文确实有的属性类别。「爱」单字容易把人的爱算进来，只认命中原句里写的。"""
    line, text = h.get("line", ""), h.get("line", "") + h.get("why", "")
    if lyrics and is_english(lyrics):  # 英文歌：命中原句里写出的属性英文原字才算（几条 R1 / R2 合起来数）
        return {k for k, p in ATTR_EN_RE.items() if p.search(line)}
    got = set()
    for k, p in ATTR_RE.items():
        for m in p.finditer(text):
            w = m.group(0)
            if w in ("爱", "愛"):
                if w in line and (lyrics is None or w in lyrics):
                    got.add(k)
            elif lyrics is None or w in lyrics:
                got.add(k)
    return got
LINE_KEY = lambda line: re.sub(r"[\s，。、！？!?,.…「」“”‘’'\"]", "", line).lower()  # noqa: E731  比较两条命中是不是同一句（英文不分大小写、弯直引号）
NOT_NAME = set("是的为在我你祢他她它主神有不了与和之其被把要对向说也就都而")
_bible = None


def bible():
    """和合本（简）：书名 → {章: {节: 经文}}，书卷顺序和 _BOOK_NAMES 一样。"""
    global _bible
    if _bible is None:
        books = json.loads((ROOT / "data/bible/cuv-simp.json").read_text())["books"]
        _bible = dict(zip(_BOOK_NAMES, books.values()))
        _bible["全书"] = "".join(v for b in _bible.values() for c in b.values() for v in c.values())
    return _bible


def bad_ref(text):
    """经文出处明显写错就返回说明：章节不存在，或括号里的人名 / 词在圣经里有、却不在所引那一章（如「路加福音 19:20（撒迦利亚）」）。"""
    for m in REF.finditer(text):
        book, ch, v1, v2, note = m.groups()
        chap = bible()[book].get(ch)
        if chap is None:
            return f"{m.group(0)}：{book}没有第 {ch} 章"
        for v in (v1, v2):
            if v and v not in chap:
                return f"{m.group(0)}：{book} {ch} 章没有第 {v} 节"
        note = (note or "").strip()
        # 只查人名 / 地名这类专名；带「是 / 的 / 主……」的是转述（「腓立比书 2:11（耶稣是主）」），不按原文对
        if len(note) >= 2 and not set(note) & NOT_NAME and note in bible()["全书"]:
            near = "".join("".join(bible()[book].get(str(int(ch) + d), {}).values()) for d in (-1, 0, 1))
            if note not in near:
                return f"{m.group(0)}：「{note}」不在{book}第 {ch} 章"
    return None


def guard(ev, lyrics=None):
    """O-67 方案 A。返回 (留下的命中, 丢掉的 [{hit, reason}])；scripture_refs 里写错的也去掉。"""
    keep, drop, seen_r = [], [], {}
    # R7（D-137）：R6 / R7 理由里写的出处合起来，要有两处不在同一段（同卷同章、相隔 5 节以内算同一段）
    refs = [(m.group(1), int(m.group(2)), int(m.group(3) or 0)) for h in ev["hits"] if h["code"] in ("R6", "R7")
            for m in REF.finditer(h.get("why", ""))]
    two_places = any(a[:1] != b[:1] or a[1] != b[1] or (a[2] and b[2] and abs(a[2] - b[2]) > 5)
                     for i, a in enumerate(refs) for b in refs[i + 1:])
    attr_all = set().union(*(attrs_written(h, lyrics) for h in ev["hits"] if h["code"] in ("R1", "R2")))  # 几条 R1 / R2 合起来数
    for h in ev["hits"]:
        why = ""
        if RETRACT.search(h.get("why", "")):
            why = "理由里自己收回（不记 / 不算 / 修正 / 撤回）"
        elif h["code"] == "R9" and not CHRIST.search(h.get("line", "")):
            why = "R9 原句没有明写基督 / 圣灵（只写神、主、耶和华不算）"
        elif bad := bad_ref(h.get("why", "")):
            why = "经文出处写错：" + bad
        elif h["code"] in ("R6", "R7") and not REF.search(h.get("why", "")):
            why = f"{h['code']} 理由里没写出章节"
        elif h["code"] == "R7" and not two_places:
            why = "R7 出处只有一段（" + "、".join(sorted({f"{b}{c}" + (f":{v}" if v else "") for b, c, v in refs})) + "），同卷同章相隔 5 节以内算同一段"
        elif h["code"] == "R10" and not TRINITY.search(h.get("line", "")) and \
                sum(bool(p.search(h.get("line", ""))) for p in PERSONS) < 2:
            why = "R10 原句里没有两位位格的名字"
        elif h["code"] in ("R1", "R2") and (not attrs_written(h, lyrics) or len(attr_all) < (2 if h["code"] == "R1" else 4)):
            why = (f"{h['code']} 这句没写出属性原字" if not attrs_written(h, lyrics) else
                   f"{h['code']} 歌词原字写出的属性只有 {len(attr_all)} 种（{'、'.join(sorted(attr_all))}），不够 {2 if h['code'] == 'R1' else 4} 种")
        elif h["code"] in BONUS and (k := LINE_KEY(h.get("line", ""))) in seen_r:
            why = f"同一句歌词已记过 {seen_r[k]}（标准：同一句只记一次）"
        if not why and h["code"] in BONUS:
            seen_r[LINE_KEY(h.get("line", ""))] = h["code"]
        (drop.append({"hit": h, "reason": why}) if why else keep.append(h))
    if "scripture" in ev:  # D-150 新格式：经文三元组
        ev["scripture"], sdrop = check_scripture(ev["scripture"], lyrics)
        drop += sdrop
        ev["scripture_refs"] = list(dict.fromkeys(x["ref"] for x in ev["scripture"]))  # 网站旧字段照旧能读
        return keep, drop
    refs = ev.get("scripture_refs", [])
    bad_refs = [r for r in refs if bad_ref(r)]
    ev["scripture_refs"] = [r for r in refs if r not in bad_refs]
    drop += [{"scripture_ref": r, "reason": "经文出处写错：" + bad_ref(r)} for r in bad_refs]
    return keep, drop


USFM = ["GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH",
        "EST", "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON",
        "MIC", "NAM", "HAB", "ZEP", "HAG", "ZEC", "MAL", "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL",
        "EPH", "PHP", "COL", "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN",
        "JUD", "REV"]
RELATIONS = ("quote", "paraphrase", "allusion")
SCRIPTURE_MAX = 8


def check_scripture(items, lyrics):
    """D-150：经文三元组校验。出处能解析、章节存在、原句真在歌词里、relation 合法、最多 8 条；
    留下的补上 book_id / chapter / verse_start / verse_end，丢掉的写原因。"""
    keep, drop = [], []
    flat = LINE_KEY(lyrics) if lyrics else None
    for x in items:
        ref, line, rel = (x.get("ref") or "").strip(), (x.get("line") or "").strip(), x.get("relation")
        m = REF.search(ref)
        why = ("出处认不出书卷章节" if not m else
               "经文出处写错：" + bad if (bad := bad_ref(ref)) else
               f"relation 不是 {'/'.join(RELATIONS)}" if rel not in RELATIONS else
               "歌词原句太长（中文 ≤15 字，英文 ≤10 个词）" if (len(line.split()) > 10 if is_english(line) else len(LINE_KEY(line)) > 15) else
               "歌词里找不到这句原文" if flat is not None and (not LINE_KEY(line) or LINE_KEY(line) not in flat) else
               f"超过 {SCRIPTURE_MAX} 条" if len(keep) >= SCRIPTURE_MAX else "")
        if why:
            drop.append({"scripture": x, "reason": why})
            continue
        book, ch, v1, v2, _ = m.groups()
        keep.append({"ref": canon_books(ref), "line": line, "relation": rel, "book_id": USFM[_BOOK_NAMES.index(book)],
                     "chapter": int(ch), "verse_start": int(v1) if v1 else None,
                     "verse_end": int(v2 or v1) if v1 else None})
    return keep, drop


TOTAL_MAX = std.TOTAL_MAX  # JOSHUA 2026-10-07「不要有满分10分，高分到9.6就好」


def score(hits):
    sub = {"B": 10.0, "F": 10.0, "C": 10.0}
    used = {}
    floor_b = False
    bonus = 0.0
    c4 = any(h["code"] == "C4" for h in hits)  # D-230：C4 已含「没写明神」，记了 C4 就不再扣 C5
    for h in hits:
        c = h["code"]
        if c == "C5" and c4:
            continue
        if c in BONUS:
            if c not in used and (c not in NEEDS or any(x["code"] == NEEDS[c] for x in hits)):
                used[c] = 1
                bonus += BONUS[c]
            continue
        if CHECKS[c] is None:
            floor_b = True
            continue
        per, cap = CHECKS[c]
        add = min(per, cap - used.get(c, 0))
        if add > 0:
            used[c] = used.get(c, 0) + add
            sub[c[0]] -= add
    if floor_b:
        sub["B"] = 1.0
    sub = {k: round(max(1.0, v), 1) for k, v in sub.items()}
    sub["R_raw"] = round(bonus, 1)
    total = total_of(sub)
    return sub, total


def total_of(sub):
    """D-228：总分 = 内容正确（三小项平均 × 0.8，满 8）＋ 丰富度（满 2；命中 7 条 = 2.1 分就算满分）。
    两段各自先保留一位小数再相加，页面上「正确 x ＋ 丰富度 y ＝ 总分」对得上。会改写 sub["R"]。"""
    sub["R"] = round(min(R_MAX, sub["R_raw"] / R_FULL * R_MAX), 1)
    total = round(correct_of(sub) + sub["R"], 1)
    if sub["B"] <= 4.0:
        total = min(total, 4.0)
    return min(total, TOTAL_MAX)


def correct_of(sub):
    return round((sub["B"] + sub["F"] + sub["C"]) / 3 * 0.8, 1)


PREFIX = "v2f"  # D-150 新输出格式；旧格式结果留在 v2t-*（网站现在读 v2t-qwen3.8-27b），改读前不动它


def slug(model):
    return model.replace(":", "-") if model.startswith(("claude:", "deepseek:")) else model.split(":", 1)[1].replace(":", "-")


def out_dir(model):
    return ROOT / "trial/results-local" / f"{PREFIX}-{slug(model)}"


TAX = json.loads((ROOT / "data/taxonomy.json").read_text())
TAGS_MODEL = "deepseek:deepseek-v4-flash@low"  # B 内容标签默认用它（D-150；关思考不准，改低档）


def tags_dir(model=TAGS_MODEL):
    return ROOT / "trial/results-local" / f"{TAX['version']}-{slug(model)}"


RUBRIC_VERSION = re.search(r"v(\d+\.\d+)", (ROOT / "docs/THEOLOGY-RUBRIC.md").read_text().splitlines()[0]).group(1)
PIPELINE_VERSION = "D-150"


def short_hash(text):
    import hashlib
    return hashlib.sha1(text.encode()).hexdigest()[:12]


def depth_of(hits):
    """D-150：深度由程序按留下的丰富度条数算，不让模型判断。"""
    n = len({h["code"] for h in hits if h["code"] in BONUS})
    return "shallow" if n <= 2 else "moderate" if n <= 5 else "deep"


CROSS = (("十架|十字架", "cross"), ("复活", "resurrection"), ("圣灵|聖靈", ("holy_spirit", "spirit_filling")))


def review_flags(r, tags=None):
    """D-150：程序标出值得人看一眼的情况，不让模型自己说拿不准。"""
    ev, flags = r["evaluation"], []
    codes = {h["code"] for h in ev["hits"]}
    flags += [f"hit_{c}" for c in ("B3", "B4", "B5", "F4", "C4") if c in codes]
    if any("scripture" in x for x in r["guard"]["dropped"]):
        flags.append("scripture_dropped")
    if r.get("meta", {}).get("attempts", 1) > 1:
        flags.append("output_retried")
    if tags:
        text = " ".join(h.get("line", "") for h in ev["hits"]) + " ".join(x["line"] for x in ev.get("scripture", []))
        for pat, want in CROSS:
            want = (want,) if isinstance(want, str) else want
            if re.search(pat, text) and not set(want) & set(tags.get("themes", [])):
                flags.append(f"theme_cross_check:{want[0]}")
        flags += [f"tag_dropped:{x}" for x in tags.get("_dropped", [])]
    return flags


EN_NOTE = """

【英文歌（D-366）：这首歌词是英文，评鉴文字一律用英文写】
评分标准、检查点代号和判断方法完全不变，只是写的语言换成英文：
- 英文写：focus_questions 四问、sections 的 who_is_you / secular_why、hits 的 why、biblical_reason / focus_reason / clarity_reason、summary（一句，25 个英文词以内）。
- 歌词原句照抄英文原文：sections.first_line、hits.line、scripture.line。
- 理由里引经文用英文书名 + 章:节（如 Galatians 2:20）；scripture 的 ref 字段仍写和合本中文书名全称 + 章:节（如「加拉太书 2:20」），这一栏是给程序读的。
- 写完发现某条不成立要收回时，在那条 why 的最后写 does not count。"""


def evaluate(ids, model, songs=None):
    system = SYSTEM + "\n\n只输出一个 JSON 对象，符合这个 JSON Schema：\n" + json.dumps(SCHEMA, ensure_ascii=False)
    gens = {}  # 中文歌 / 英文歌各一个（英文歌在系统提示后面加 EN_NOTE，前面部分一样，缓存照样命中）

    def gen(user, attempt, en=False):
        if en not in gens:
            gens[en] = local_run.make_generator(model, system + (EN_NOTE if en else ""), SCHEMA)
        return gens[en](user, attempt)
    d = out_dir(model)
    d.mkdir(parents=True, exist_ok=True)
    from datetime import datetime, timezone
    run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    name, _, mode = model.partition("@")
    for s, meta, lyrics in songs if songs is not None else local_run.songs_to_eval(ids):  # z<编号> = 爱赞美缓存里的歌
        user = f"歌曲资料：\n{json.dumps(meta, ensure_ascii=False, indent=2)}\n\n歌词：\n{lyrics}"
        ev = None
        for attempt in range(3):
            try:
                ev = json.loads(re.search(r"\{.*\}", gen(user, attempt, is_english(lyrics)), re.S).group(0))
                [h["code"] for h in ev["hits"]]
                break
            except Exception:
                ev = None
        if ev is None:
            print(s["id"], "输出不是合法 JSON，跳过")
            continue
        src = ("zanmei", s["id"][1:]) if s["id"].startswith("z") else ("trial", s["id"])
        r = finish({"id": s["id"], "title": meta["title"], "evaluation": ev, "model": model, "meta": {
            "lyrics_hash": short_hash(lyrics), "lyrics_source_type": src[0], "lyrics_source_id": src[1],
            "rubric_version": RUBRIC_VERSION, "prompt_version": short_hash(system + (EN_NOTE if is_english(lyrics) else "")),
            "output_language": "en" if is_english(lyrics) else "zh", "pipeline_version": PIPELINE_VERSION,
            "model": name, "model_mode": mode or "default", "temperature": 0.3 if attempt else 0.0,
            "attempts": attempt + 1, "run_id": run_id, "evaluated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "source_language": "zh" if re.search(r"[\u4e00-\u9fff]", lyrics) else "en"}}, lyrics)
        (d / f"{s['id']}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2))
        print(s["id"], meta["title"][:12], "|", r["sub"], "→", r["total"], "|", " ".join(h["code"] for h in ev["hits"]),
              "| 把关丢掉", len(r["guard"]["dropped"]), flush=True)


def finish(r, lyrics=None):
    """把关 + 算分。原始命中留在 guard.raw_hits，重套把关（reguard）时从它开始，不会越丢越多。"""
    ev = r["evaluation"]
    raw = r.get("guard", {}).get("raw_hits", ev["hits"])
    raw_refs = r.get("guard", {}).get("raw_scripture_refs", ev.get("scripture_refs", []))
    ev["hits"], ev["scripture_refs"] = list(raw), list(raw_refs)
    if "scripture" in ev:
        raw_sc = r.get("guard", {}).get("raw_scripture", ev["scripture"])
        ev["scripture"] = [{k: x[k] for k in ("ref", "line", "relation") if k in x} for x in raw_sc]
    ev["hits"], dropped = guard(ev, lyrics)
    r["sub"], r["total"] = score(ev["hits"])
    r["guard"] = {"raw_hits": raw, "raw_scripture_refs": raw_refs, "dropped": dropped,
                  "raw_total": score(raw)[1]}
    if "scripture" in ev:
        r["guard"]["raw_scripture"] = raw_sc
    if "scripture" in ev or "raw_scripture" in r["guard"]:  # D-150 新格式
        r["depth"] = depth_of(ev["hits"])
        tf = tags_dir() / f"{r['id']}.json"
        r["review_flags"] = review_flags(r, json.loads(tf.read_text())["tags"] if tf.exists() else None)
    return r


def reguard(ids, model):
    """不重跑模型，对已有结果重新套一遍把关、重算分（O-67）。"""
    for f in sorted(out_dir(model).glob("*.json")):
        r = json.loads(f.read_text())
        if ids and r["id"] not in ids:
            continue
        before = r["total"]
        r = finish(r, next((ly for _, _, ly in local_run.songs_to_eval({r["id"]})), None))
        f.write_text(json.dumps(r, ensure_ascii=False, indent=2))
        print(r["id"], r["title"][:12], "|", before, "→", r["total"], "|",
              "; ".join(f"{x.get('hit', {}).get('code', '经文')} {x['reason']}" for x in r["guard"]["dropped"]) or "无丢弃")


def report(model):
    for f in sorted(out_dir(model).glob("*.json")):
        r = json.loads(f.read_text())
        s = {"id": r["id"]}
        v1 = {}
        for name, p in (("Opus", ROOT / f"trial/results/{s['id']}.json"),
                        ("27B", ROOT / f"trial/results-local/ollama-qwen3.8-27b-nothink/{s['id']}.json")):
            if p.exists():
                v1[name] = json.loads(p.read_text()).get("theology_total")
        print(f"{s['id']} {r['title'][:10]:<10} v2 {r['total']:>4}  B{r['sub']['B']} F{r['sub']['F']} C{r['sub']['C']} R{r['sub'].get('R', '-')}"
              f"  | v1 星 {v1}  | {' '.join(h['code'] for h in r['evaluation']['hits'])}")


# —— B 内容标签（D-150）：只看歌词和歌曲资料，不看 A 的结果；词表在 data/taxonomy.json，改了只重跑这一步 ——
TAG_KEYS = (("themes", "themes", 5), ("occasions", "occasions", 10), ("service_positions", "service_positions", 10),
            ("song_type", "song_types", 2))


def tag_schema():
    arr = lambda k, n: {"type": "array", "maxItems": n, "items": {"type": "string", "enum": [x["code"] for x in TAX[k]]}}  # noqa: E731
    props = {out: arr(k, n) for out, k, n in TAG_KEYS}
    props["person"] = {"type": "string", "enum": [x["code"] for x in TAX["persons"]]}
    return {"type": "object", "properties": props, "required": [k for k, _, _ in TAG_KEYS] + ["person"],
            "additionalProperties": False}


def tag_system():
    table = lambda k: "\n".join(f"- {x['code']}（{x['zh']}）：{x['rule']}" for x in TAX[k])  # noqa: E731
    return f"""你是 TovCore 基督教诗歌网的内容标注员。只根据歌词明确写出来的内容，从固定词表里给这首歌打标签。不评神学对错，不解释。

规则：
- 只能用下面列出的 code，不能自造新词；拿不准就不打；可以为空。
- themes：这首歌主要讲什么，最多 5 个，按重要程度排序，第一个是最主要的主题。
- occasions：只有歌词明写对应节期 / 场合才打。「感恩」主题不等于感恩节，「更新」不等于新年，提到十字架不等于受难日。
- service_positions：适合放在聚会的哪个环节，可以多选。
- song_type：歌的形式，最多 2 个，按主要程度排序。
- person：按歌词语法的人称，不按演唱人数。

主题 themes：
{table("themes")}

节期 / 场合 occasions：
{table("occasions")}

聚会环节 service_positions：
{table("service_positions")}

歌的形式 song_type：
{table("song_types")}

人称 person：
{table("persons")}"""


def clean_tags(raw):
    """程序校验：只留词表里的、去重、按上限截断；丢掉的记进 _dropped。"""
    out, dropped = {}, []
    for key, k, n in TAG_KEYS:
        ok = [x["code"] for x in TAX[k]]
        vals = []
        for v in raw.get(key) or []:
            if v not in ok:
                dropped.append(f"{key}={v}")
            elif v not in vals:
                vals.append(v)
        if len(vals) > n:
            dropped += [f"{key}={v}（超过 {n} 个）" for v in vals[n:]]
        out[key] = vals[:n]
    p = raw.get("person")
    out["person"] = p if p in [x["code"] for x in TAX["persons"]] else None
    if p and out["person"] is None:
        dropped.append(f"person={p}")
    out["_dropped"] = dropped
    return out


def tag(ids, model, songs=None):
    from datetime import datetime, timezone
    system = tag_system() + "\n\n只输出一个 JSON 对象，符合这个 JSON Schema：\n" + json.dumps(tag_schema(), ensure_ascii=False)
    gen = local_run.make_generator(model, system, tag_schema())
    d = tags_dir(model)
    d.mkdir(parents=True, exist_ok=True)
    name, _, mode = model.partition("@")
    for s, meta, lyrics in songs if songs is not None else local_run.songs_to_eval(ids):
        user = f"歌曲资料：\n{json.dumps(meta, ensure_ascii=False, indent=2)}\n\n歌词：\n{lyrics}"
        raw = None
        for attempt in range(3):
            try:
                raw = json.loads(re.search(r"\{.*\}", gen(user, attempt), re.S).group(0))
                break
            except Exception:
                raw = None
        if raw is None:
            print(s["id"], "标签输出不是合法 JSON，跳过")
            continue
        r = {"id": s["id"], "title": meta["title"], "tags": clean_tags(raw), "raw": raw, "meta": {
            "tag_prompt_version": TAX["version"] + "-" + short_hash(system), "lyrics_hash": short_hash(lyrics),
            "model": name, "model_mode": mode or "default", "attempts": attempt + 1,
            "evaluated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}}
        (d / f"{s['id']}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2))
        t = r["tags"]
        print(s["id"], meta["title"][:12], "|", t["themes"], t["occasions"], t["service_positions"], t["song_type"], t["person"],
              "| 丢掉", t["_dropped"] or "无", flush=True)
        for f in (ROOT / "trial/results-local").glob(f"{PREFIX}-*/{s['id']}.json"):  # 已有的 A 结果顺手刷新复核标记
            a = json.loads(f.read_text())
            if "review_flags" in a and model == TAGS_MODEL:
                a["review_flags"] = review_flags(a, t)
                f.write_text(json.dumps(a, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    args = sys.argv[1:]
    model = "local:qwen4-35b-a3b"
    if "--model" in args:
        i = args.index("--model")
        model = args[i + 1]
        del args[i:i + 2]
    local_run.THINK = "--think" in args
    args = [a for a in args if a != "--think"]
    cmd, ids = args[0], set(args[1:])
    if cmd == "tag" and "--model" not in sys.argv:
        model = TAGS_MODEL
    {"eval": lambda: evaluate(ids, model), "report": lambda: report(model),
     "reguard": lambda: reguard(ids, model), "tag": lambda: tag(ids, model)}[cmd]()
