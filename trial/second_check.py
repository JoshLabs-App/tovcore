# /// script
# requires-python = ">=3.10"
# dependencies = ["requests", "opencc-python-reimplemented"]
# ///
"""重扣分的第二个模型核对（2026-12-23 抽检：各扣 4 分的重扣站不住的占 42%，而这批没有跑 F4 / C4 二次核对）。

第一遍评鉴留下的重扣分（B3 B4 F2 F3 F4 C3 C4 C5），换一个模型单独读歌词、只判「这一条的证据成不成立」，必须引歌词原句：
  · 严格档（B4 / F4 / C4 / C5，扣 3–8 分）：判不成立或拿不准都去掉（C5 例外：拿不准保留，2026-12-23）；
  · 其余档（B3 / F2 / F3 / C3）：只有判「不成立」并引出反证原句才去掉；
  · 其余档判「不成立」时引的反证原句必须真在这首歌词里（程序核对），否则保留这条扣分。
去掉后用同一套算分重算，原来的扣分记在 meta.second_check_dropped，核对结果记在 second_check（格式同标准里的复核：pass / flag + issues）。
模型 / 路线在 data/review-standard.json 的 calibration.second_check；今天另一家的订阅都用不了（见那里的说明），暂用同订阅的 opus。

  uv run trial/second_check.py run <结果目录名> [--workers 4] [--ids 文件] [--model claude:opus]
  uv run trial/second_check.py status <结果目录名>
"""
import json
import re
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import judge_guard as jg  # noqa: E402
import review_standard as std  # noqa: E402
import rubric_v2 as v2  # noqa: E402
import rubric_v3 as v3  # noqa: E402

ROOT = std.ROOT
R = std.RESULTS
CFG = std.CALIBRATION.get("second_check", {})
STRICT = set(CFG.get("strict_codes", ["B4", "F4", "C4", "C5"]))
OTHER = set(CFG.get("other_codes", ["B3", "F2", "F3", "C3"]))
MODEL = CFG.get("backend", "claude:opus")
SCHEMA = {"type": "object", "properties": {"checks": {"type": "array", "items": {"type": "object", "properties": {
    "code": {"type": "string"}, "line": {"type": "string"},
    "verdict": {"type": "string", "enum": ["holds", "not_holds", "unsure"]},
    "evidence": {"type": "array", "items": {"type": "string"}},
    "downgrade": {"type": "string", "enum": ["none", "C1", "C2", "F1", "B1", "B2"]},
    "downgrade_line": {"type": "string"},
    "why": {"type": "string"}}, "required": ["code", "line", "verdict", "evidence", "downgrade", "downgrade_line", "why"], "additionalProperties": False}}},
    "required": ["checks"], "additionalProperties": False}

SYSTEM = f"""你是 TovCore 基督教歌评网的复核员。第一位评鉴员给一首歌记了几条「重扣分」，你不看他的结论，只对着歌词和下面的标准，逐条判断这一条扣分的证据成不成立。

【评分标准】
{(ROOT / "docs/THEOLOGY-RUBRIC.md").read_text()}

{std.calibration_note()}

判断方法：
- 先自己读完整首歌词，再看被判的这一条（代号 + 第一位评鉴员引的句子 + 他的理由）。
- 对照该代号的定义，只看歌词原文有没有符合定义的证据。理由写得再有道理，歌词里没有就是不成立。
- holds = 证据成立，扣这一条站得住；not_holds = 不成立（歌词里有反证，或没有定义要求的证据）；unsure = 拿不准。
- evidence 必须是歌词原句（一字不差，每条 ≤20 字，最多 4 条）：holds 时引支持这一扣分的句子（B4 / F4 / C4 要来自至少两处不同段落）；not_holds 时引反证的句子（如那一段里写了主 / 耶稣的那一句；没有这类句子就引「全文」两个字不行，要引最能说明问题的一句）。
- 各代号的特别要点：F4 要整首以人的需要、感受、得胜为中心，神只是帮手；信徒之间以神为根据的劝勉、得胜 / 医治宣告、个人见证都不是 F4。C4 要一半以上段落放进情歌 / 励志歌原样成立，并且别处一处也没写明「你」是神；歌词里写了神 / 主 / 耶稣就不成立。C5 要整首一处也没有神的称呼；有就不成立。C5 的「写明」按校准说明从严（2026-12-23 JOSHUA）：只化用经文里一两个词、只出现「良人」「我心所爱的」、整首照抄本身没指向神的经文（如林前 13 章），都不算写明，仍判 holds；只有整句引用且那句本身在讲神的经文、或唱了只有神能做的事，才算写明。另外两种也算写明（JOSHUA 2026-12-23）：整首是向神说话的祷告文（直接呼告主 / 神 / 耶和华 / 耶稣 / 天父，或整句引用经文里的呼告，如代上 4:10「甚愿你赐福于我」）；唱了神专属的作为但没称呼（创造天地、赦免罪、从死里复活、道成肉身降生、替人赎罪）。若这首自己拿到了神的作为 / 福音 / 基督 / 三一类加分（R3 R4 R5 R9 R10），C5 不成立（互斥），判 not_holds。B4 要把没有应许的事唱成对所有人的普遍应许；单人见证、祷告、心愿不是。B3 要明显模糊失真，比喻和祷告不是。F2 要盼望的根据落在人自己，不是神；F3 要放进世俗歌也原样成立，且这一段没有任何神的称呼。C3 要关键句读不出在讲神的什么。
- 拿不准就判 unsure，不要为了「平衡」硬判。
- 降为轻扣（downgrade）：判 not_holds / unsure 时，再想一步——这一条重扣去掉之后，同一件事还剩没剩一条轻的？C5 / C4 去掉但歌词里没有任何神的称呼、「你 / 祢 / 他」只能靠上下文猜：降为 C1；意象抽象词缺上下文：C2；一整段只讲人的感受没回到神：F1（B4 去掉后措辞仍可能被误解：B2）。有就在 downgrade 填那一条轻扣的代号、downgrade_line 填歌词原句（一字不差，≤20 字）；确实没有就填 none 和空字符串。判 holds 时一律 none。通篇只是「哈利路亚」之类没有要猜的称呼，填 none。
只输出一个 JSON 对象，符合这个 JSON Schema：
{json.dumps(SCHEMA, ensure_ascii=False)}"""


def lyrics_of(i):
    """歌词取法同 rescore_fix（zanmei 总表；简单评分那批取 trial/lite 总表 / 静态歌词）"""
    import rescore_fix as rf
    return rf.lyrics_of(i)


def heavy_hits(r):
    return [h for h in r["evaluation"]["hits"] if h["code"] in STRICT | OTHER]


def decide(code, verdict, evidence, lyrics):
    """返回 (去掉?, 说明)"""
    own = jg.key(lyrics)
    ev_ok = [e for e in evidence if jg.key(e) and jg.key(e) in own]
    if verdict == "holds":
        return False, "成立"
    if verdict == "not_holds":
        if code in STRICT:
            return True, "不成立"
        return (True, "不成立（引出反证原句）") if ev_ok else (False, "判不成立但没有引出歌词里的反证原句，保留")
    if code == "C5":   # JOSHUA 2026-12-23：「写明」从严，拿不准 C5 就保留（不再因拿不准去掉）
        return False, "拿不准，C5 保留"
    return (code in STRICT), "拿不准" + ("，严格档按不成立处理" if code in STRICT else "，保留")


def downgrade_hit(code, x, hit, lyrics, existing):
    """重扣被否决后，核对员给出的降级轻扣（C1 / C2 / F1 / B1 / B2）；原句必须真在歌词里，同一条（代号 + 原句）不重复记。
    补上这一步是因为只删不补会让「重扣被否决却没补轻扣」的歌直接回到 7.0 以上（2026-12-23 抽检 46 首）。"""
    dg, ln = x.get("downgrade", "none"), x.get("downgrade_line", "")
    if dg in ("", "none") or dg not in ("C1", "C2", "F1", "B1", "B2"):
        return None
    if not jg.key(ln) or jg.key(ln) not in jg.key(lyrics):
        return None
    if any(h.get("code") == dg and jg.key(h.get("line", "")) == jg.key(ln) for h in existing):
        return None
    return {"code": dg, "line": ln, "why": f"{code} 被第二次核对否决后降为轻扣：{x.get('why', '')}"[:200]}


def check_one(f, gen, model):
    r = json.loads(f.read_text())
    if "second_check" in r:
        return None
    hits = heavy_hits(r)
    if not hits:
        return None
    ly = lyrics_of(r["id"])
    user = f"歌名：{r.get('title', '')}\n\n歌词：\n{ly}\n\n要判断的扣分：\n" + "\n".join(
        f"- {h['code']}｜引句：{h.get('line', '')}｜第一位评鉴员的理由：{h.get('why', '')}" for h in hits)
    out = None
    for attempt in range(3):
        try:
            out = json.loads(re.search(r"\{.*\}", gen(user, attempt), re.S).group(0))["checks"]
            break
        except Exception as e:
            print(f"  {r['id']} 核对出错（第 {attempt + 1} 次）：{str(e)[:120]}", flush=True)
    if out is None:
        return None
    by = {}
    for x in out:
        by.setdefault(x["code"], []).append(x)
    issues, dropped, checks, added = [], [], [], []
    for h in hits:
        cand = by.get(h["code"], [])
        x = next((c for c in cand if jg.key(c.get("line", "")) == jg.key(h.get("line", ""))), cand[0] if cand else None)
        if not x:
            checks.append({"code": h["code"], "line": h.get("line", ""), "verdict": "no_answer", "dropped": False})
            continue
        drop, note = decide(h["code"], x["verdict"], x.get("evidence", []), ly)
        checks.append({"code": h["code"], "line": h.get("line", ""), "verdict": x["verdict"], "evidence": x.get("evidence", []), "why": x.get("why", ""), "dropped": drop})
        if drop:
            dropped.append(h)
            dg = downgrade_hit(h["code"], x, h, ly, r["evaluation"]["hits"] + added)
            if dg:
                added.append(dg)
                checks[-1]["downgraded_to"] = dg["code"]
            issues.append(std.make_issue("hit", h["code"], "；".join(x.get("evidence", []))[:200], f"第二个模型判「{note}」：{x.get('why', '')}"[:300]))
    r["second_check"] = std.make_result("score", r["id"], "flag" if issues else "pass", issues, prompt_version="second-" + v2.short_hash(SYSTEM),
                                        backend="claude", model=model.split(":", 1)[1])
    r["second_check"]["checks"] = checks
    if dropped:
        r["meta"]["second_check_dropped"] = [{"code": h["code"], "line": h.get("line", ""), "why": h.get("why", "")} for h in dropped]
        r["meta"]["second_check_before"] = r["total"]
        r["guard"]["raw_hits"] = [h for h in r["guard"]["raw_hits"] if h not in dropped]
        r = _rescore(r, dropped, ly, added)
        if added:
            r["meta"]["second_check_downgraded"] = added
    f.write_text(json.dumps(r, ensure_ascii=False, indent=2))
    return r["id"], len(dropped), len(hits)


def _rescore(r, dropped, ly, added=()):
    r["evaluation"]["hits"] = [h for h in r["evaluation"]["hits"] if h not in dropped] + list(added)
    r["sub"], r["total"] = v3.score(r["evaluation"]["hits"])
    if r.get("depth") is not None:
        pass
    return r


def run(dirname, workers, ids, model):
    d = R / dirname
    files = sorted(d.glob("z*.json"))
    if ids:
        want = set(ids)
        files = [f for f in files if f.stem in want]
    system_gen = v2.local_run.make_generator(model, SYSTEM, SCHEMA)
    n, tot, mu = [0, 0, 0], None, threading.Lock()
    todo = [f for f in files if "second_check" not in json.loads(f.read_text()) and heavy_hits(json.loads(f.read_text()))]
    print(f"== 二次核对开始 {datetime.now():%F %T}：{len(todo)} 首，{workers} 路，{model}", flush=True)

    def one(f):
        try:
            res = check_one(f, system_gen, model)
        except Exception as e:
            print(f"  {f.stem} 出错：{str(e)[:150]}", flush=True)
            return
        with mu:
            n[0] += 1
            if res:
                n[1] += res[1]
                n[2] += res[2]
            if n[0] % 20 == 0:
                print(f"[{datetime.now():%H:%M:%S}] 已核 {n[0]}/{len(todo)} 首，重扣分 {n[2]} 条里去掉 {n[1]} 条", flush=True)

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, todo))
    print(f"== 结束 {datetime.now():%F %T}：核 {n[0]} 首，重扣分 {n[2]} 条里去掉 {n[1]} 条", flush=True)


C5_SCHEMA = {"type": "object", "properties": {
    "verdict": {"type": "string", "enum": ["named", "not_named"]},
    "kind": {"type": "string", "enum": ["称呼", "整句经文", "神的作为", "祷告呼告", "无"]},
    "evidence": {"type": "array", "items": {"type": "string"}},
    "unnamed_line": {"type": "string"}, "why": {"type": "string"}},
    "required": ["verdict", "kind", "evidence", "unnamed_line", "why"], "additionalProperties": False}

C5_SYSTEM = f"""你是 TovCore 基督教歌评网的复核员。只判一件事：这首歌整首有没有「写明『你』是谁」（C5 的反面）。第一位评鉴员没有给这首记 C5，现在请你按下面的标准从严核对。

【评分标准】
{(ROOT / "docs/THEOLOGY-RUBRIC.md").read_text()}

{std.calibration_note()}

判断方法：先读完整首歌词。只有下面三种算「写明」，每种都要引歌词原句（一字不差，≤20 字，最多 3 句）：
1. 称呼：歌词里直接写了神 / 主 / 耶稣 / 上帝 / 天父 / 圣灵 / 耶和华 / 基督 / 救主 / Lord / God / Jesus 等（程序已查过这首没有这类字，通常不会是这一种）；
2. 整句经文：整句引用或明确转述一句描写神的经文，而且这一句本身就在讲神（神的名、属性、作为）。只化用一两个词（良人、我心所爱的、靠着加力量的、活水、展翅如鹰）不算；整首照抄本身没指向神的经文（如哥林多前书 13 章「爱是恒久忍耐」、书 1:8）不算；耶稣自己说的话整句引用（如约 13:34「我赐给你们一条新命令」）算；
3. 神的作为：唱了只有神能做的事（创造天地万物、舍命救赎 / 替人赎罪、赦罪、复活、道成肉身降生、审判、白白赐下永生、赐下圣灵、擦去眼泪等），不是「陪伴、爱我、带我走过」这类也可以写给恋人 / 朋友的话；
4. 祷告呼告：整首是向神说话的祷告文——直接呼告主 / 神 / 耶和华 / 耶稣 / 天父（程序查过这首没有这类字，通常不是这一种），或整句引用经文里的呼告（如代上 4:10「甚愿你赐福于我 扩张我的境界 常与我同在」、诗篇的呼求句、主祷文）。普通的「求你…」「愿你…」若只是几句口语化的话、不是整句引经，不算。
四种都没有 → not_named（kind 填「无」，evidence 留空，unnamed_line 填一句「你」没有写明是谁的歌词原句）。有 → named，kind 填是哪种，evidence 引原句。拿不准就判 not_named。
只输出一个 JSON 对象，符合这个 JSON Schema：
{json.dumps(C5_SCHEMA, ensure_ascii=False)}"""


def c5_recheck(dirname, workers, ids, model):
    """C5 补漏核对（2026-12-23 JOSHUA 把「写明」收紧后）：第一遍没记 C5、歌词里又找不到任何神的称呼的歌，让核对员从严再判一次；
    判「没写明」就补一条 C5（同一件事不再记 C1，去掉 C1），记在 meta.c5_recheck_added。已判过的（meta.c5_recheck）跳过。"""
    d = R / dirname
    gen = v2.local_run.make_generator(model, C5_SYSTEM, C5_SCHEMA)
    todo = []
    for i in ids:
        f = d / f"{i}.json"
        if not f.exists():
            continue
        r = json.loads(f.read_text())
        codes = {h["code"] for h in r["evaluation"]["hits"]}
        if "c5_recheck" in r["meta"] or codes & {"C5", "C4"} or codes & jg.C5_EXCLUDES or jg.names_god(lyrics_of(i)):   # 有神的作为 / 基督类加分的：C5 互斥，不用再判
            continue
        todo.append(i)
    print(f"== C5 补漏核对开始 {datetime.now():%F %T}：{len(todo)} 首，{workers} 路，{model}", flush=True)
    n, mu = [0, 0], threading.Lock()

    def one(i):
        f = d / f"{i}.json"
        r = json.loads(f.read_text())
        ly = lyrics_of(i)
        user = f"歌名：{r.get('title', '')}\n\n歌词：\n{ly}"
        res = None
        for attempt in range(3):
            try:
                res = json.loads(re.search(r"\{.*\}", gen(user, attempt), re.S).group(0))
                break
            except Exception as e:
                print(f"  {i} C5 补漏出错（第 {attempt + 1} 次）：{str(e)[:100]}", flush=True)
        if res is None:
            return
        own = jg.key(ly)
        ev = [e for e in res.get("evidence", []) if jg.key(e) and jg.key(e) in own]
        named = res["verdict"] == "named" and bool(ev)
        r["meta"]["c5_recheck"] = {"verdict": "named" if named else "not_named", "kind": res.get("kind"), "evidence": ev, "why": res.get("why", "")[:300], "model": model}
        if not named:
            from cloud_eval import real_lines
            ln = res.get("unnamed_line", "")
            if not (jg.key(ln) and jg.key(ln) in own):
                ln = (real_lines(ly) or [""])[0]
            hits = [h for h in r["evaluation"]["hits"] if h["code"] != "C1"]   # 同一件事不再记 C1
            hits.append({"code": "C5", "line": ln[:60], "why": "全文没有任何称呼，也没有整句引用且本身讲神的经文、没有只有神能做的事（C5 补漏核对：" + res.get("why", "")[:120] + "）"})
            r["meta"]["c5_recheck_added"] = True
            r["meta"].pop("summary_v2", None)   # 评语要按新的检查点重写
            r["meta"]["c5_recheck_before"] = r["total"]
            r["evaluation"]["hits"] = hits
            r["sub"], r["total"] = v3.score(hits)
        f.write_text(json.dumps(r, ensure_ascii=False, indent=2))
        with mu:
            n[0] += 1
            n[1] += not named
            if n[0] % 50 == 0:
                print(f"[{datetime.now():%H:%M:%S}] C5 补漏已核 {n[0]}/{len(todo)} 首，补记 C5 {n[1]} 首", flush=True)

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, todo))
    print(f"== 结束 {datetime.now():%F %T}：核 {n[0]} 首，补记 C5 {n[1]} 首", flush=True)


def status(dirname):
    d = R / dirname
    done = tot = 0
    for f in d.glob("z*.json"):
        r = json.loads(f.read_text())
        if heavy_hits(r) or "second_check" in r:
            tot += 1
            done += "second_check" in r
    print(f"{dirname}：有重扣分的 {tot} 首，已二次核对 {done} 首")


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a or a[0] not in ("run", "status"):
        sys.exit(__doc__)
    if a[0] == "status":
        status(a[1])
    else:
        w = int(a[a.index("--workers") + 1]) if "--workers" in a else 4
        m = a[a.index("--model") + 1] if "--model" in a else MODEL
        ids = Path(a[a.index("--ids") + 1]).read_text().split() if "--ids" in a else None
        run(a[1], w, ids, m)
