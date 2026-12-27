"""入库前检查（judge_guard）、书卷简写、校准说明的测试。运行：cd trial && python3 -m unittest test_judge_guard -v"""
import json
import unittest

import judge_guard as jg
import review_standard as std
import rubric_v2 as v2
import rubric_v3 as v3

H = lambda code, line="", why="": {"code": code, "line": line, "why": why}  # noqa: E731
LY = "我们走过风雨\n笑着流着泪\n日子一天天过去\n\n主的恩典 够我用\n十架上主的伤痛\n主慈爱的眷顾"


class Guard(unittest.TestCase):
    def drops(self, hits, ly=LY, peers=None):
        k, d, x = jg.filter_hits(hits, ly, peers)
        return [h["code"] for h in k], [e["reason"] for e in d], x

    def test_self_negating_penalty_is_dropped(self):
        kept, why, _ = self.drops([H("F2", "笑着流着泪", "盼望落在自己，不成立"), H("C1", "日子一天天过去", "你没写明，勉强算轻微")])
        self.assertEqual(kept, [])
        self.assertEqual(len(why), 2)

    def test_b1_light_simplification_is_not_self_negating(self):
        kept, _, _ = self.drops([H("B1", "走过风雨", "措辞简化，但不算错")])
        self.assertEqual(kept, ["B1"])  # B1 本义就是轻微简化

    def test_figures_prayers_testimony_do_not_count_as_b2(self):
        kept, _, _ = self.drops([H("B2", "走过风雨", "比喻可能被误解"), H("B2", "走过风雨", "措辞可能被误解，但属祷告")])
        self.assertEqual(kept, [])
        kept, _, _ = self.drops([H("B2", "走过风雨", "说得过于绝对，容易被当成教义")])
        self.assertEqual(kept, ["B2"])

    def test_f1_dropped_when_that_stanza_names_god(self):
        kept, why, _ = self.drops([H("F1", "走过风雨", "整段没回到神")])
        self.assertEqual(kept, ["F1"])  # 第一段确实没有神
        kept, why, _ = self.drops([H("F1", "十架上主的伤痛", "这一段没回到神")])
        self.assertEqual(kept, [])

    def test_c5_c4_dropped_when_lyrics_name_god(self):
        self.assertEqual(self.drops([H("C5", "走过风雨", "整首没写明你是谁")])[0], [])
        self.assertEqual(self.drops([H("C4", "走过风雨", "放进情歌成立")])[0], [])
        self.assertEqual(self.drops([H("C5", "走过风雨", "整首没写明你是谁")], ly="我们走过风雨\n笑着流着泪")[0], ["C5"])

    def test_shen_in_other_words_is_not_god(self):
        for t in ("最神奇的就是爱", "使神州大地", "精神与体力", "自主的人生", "主要的原因"):
            self.assertFalse(jg.names_god(t), t)
        for t in ("神的恩典", "主耶稣", "Lord of all", "万主之主"):
            self.assertTrue(jg.names_god(t), t)

    def test_self_negating_bonus_is_dropped(self):
        kept, _, _ = self.drops([H("R3", "十架上主的伤痛", "提到十架，只是泛称，不成立"), H("R9", "十架上主的伤痛", "基督的作为写明了十架与伤痛")])
        self.assertEqual(kept, ["R9"])
        kept, _, _ = self.drops([H("R3", "十架上主的伤痛", "神使地上发芽结实，是具体的供应作为，不算单纯属性")])
        self.assertEqual(kept, ["R3"])  # 「不算」后面接别的话，是正面描述

    def test_line_from_another_song_is_crosstalk(self):
        kept, why, cross = self.drops([H("R3", "我要高唱哈利路亚", "具体行动")], peers={"z2": "我要高唱哈利路亚\n荣耀归主"})
        self.assertTrue(cross)
        self.assertEqual(kept, [])
        kept, why, cross = self.drops([H("R3", "我要高唱哈利路亚", "具体行动")])
        self.assertFalse(cross)
        self.assertEqual(kept, [])  # 不在本歌也不在别人歌里：删，但不算串题

    def test_merged_two_lines_quote_is_fine(self):
        kept, _, _ = self.drops([H("R10", "主的恩典 够我用 十架上主的伤痛", "")])
        self.assertEqual(kept, ["R10"])

    def test_f4_and_c4_not_both_kept(self):
        ly = "我们走过风雨\n笑着流着泪"
        kept, _, _ = self.drops([H("F4", "走过风雨", "神只是工具"), H("C4", "笑着流着泪", "像情歌")], ly=ly)
        self.assertEqual(kept, ["C4"])


class Scripture(unittest.TestCase):
    def test_book_short_names_are_recognized(self):
        for t, book in (("腓立比 3:14", "腓立比书"), ("哀歌 3:22-23", "耶利米哀歌"), ("列王记上 19:12", "列王纪上"), ("哈伯谷书 2:3", "哈巴谷书"), ("腓立比书 2:9-11", "腓立比书")):
            m = v2.REF.search(t)
            self.assertTrue(m, t)
            self.assertEqual(m.group(1), book)
            self.assertIsNone(v2.bad_ref(t))

    def test_scripture_kept_with_short_name(self):
        keep, drop = v2.check_scripture([{"ref": "腓立比 3:14", "line": "向着标杆奔跑", "relation": "paraphrase"}], "我向着标杆奔跑")
        self.assertEqual(len(keep), 1)
        self.assertEqual((keep[0]["ref"], keep[0]["book_id"]), ("腓立比书 3:14", "PHP"))
        self.assertEqual(drop, [])


class Calibration(unittest.TestCase):
    def test_pass_line_and_base_not_touched(self):
        self.assertEqual((std.PASS_LINE, v3.BASE), (7.0, 7.0))
        self.assertEqual(v3.score([])[1], 7.0)

    def test_notes_are_in_the_prompt_and_batch_is_small(self):
        self.assertIn("判分校准", v2.SYSTEM)
        for code in ("F1", "B2", "C2", "C5"):
            self.assertTrue(any(n.startswith(code) for n in std.CALIBRATION["prompt_notes"]), code)
        self.assertLessEqual(std.CALIBRATION["batch_size"], 5)

    def test_second_check_codes_are_real_deductions(self):
        cfg = std.CALIBRATION["second_check"]
        for c in cfg["strict_codes"] + cfg["other_codes"]:
            self.assertIn(c, std.checks())


class SecondCheck(unittest.TestCase):
    LY = "主的恩典 够我用\n十架上主的伤痛"

    def test_policy(self):
        import second_check as sc
        self.assertEqual(sc.decide("F4", "holds", [], self.LY)[0], False)
        self.assertEqual(sc.decide("F4", "not_holds", [], self.LY)[0], True)          # 严格档：不成立就去掉
        self.assertEqual(sc.decide("F4", "unsure", [], self.LY)[0], True)             # 严格档：拿不准也去掉
        self.assertEqual(sc.decide("C5", "unsure", [], self.LY)[0], False)            # C5：「写明」从严，拿不准保留
        self.assertEqual(sc.decide("C5", "not_holds", [], self.LY)[0], True)
        self.assertEqual(sc.decide("F2", "unsure", [], self.LY)[0], False)            # 其余档：拿不准保留
        self.assertEqual(sc.decide("F2", "not_holds", ["主的恩典 够我用"], self.LY)[0], True)   # 引出了歌词里的反证
        self.assertEqual(sc.decide("F2", "not_holds", ["歌词里没有的一句"], self.LY)[0], False)  # 反证原句不在歌词里：保留

    def test_downgrade_after_drop(self):
        """重扣被否决后，核对员给的降级轻扣：原句必须在歌词里，已有的同一条不重复补"""
        import second_check as sc
        x = {"downgrade": "C1", "downgrade_line": "主的恩典 够我用", "why": "没有称呼"}
        self.assertEqual(sc.downgrade_hit("C5", x, {}, self.LY, [])["code"], "C1")
        self.assertIsNone(sc.downgrade_hit("C5", {**x, "downgrade_line": "歌词里没有的一句"}, {}, self.LY, []))   # 原句不在歌词里
        self.assertIsNone(sc.downgrade_hit("C5", {**x, "downgrade": "none"}, {}, self.LY, []))                  # 不降
        self.assertIsNone(sc.downgrade_hit("C5", {**x, "downgrade": "F4"}, {}, self.LY, []))                    # 只能降到轻扣
        self.assertIsNone(sc.downgrade_hit("C5", x, {}, self.LY, [{"code": "C1", "line": "主的恩典 够我用"}]))   # 不重复

    def test_bonus_self_negation_words(self):
        for w in ("加分理由不够具体", "这是非神的作为", "不算具体的作为", "此处不应记", "内容单薄"):
            self.assertTrue(jg.NEG_BONUS.search(w), w)


class C5Recheck(unittest.TestCase):
    """C5 补漏核对：没写明就补 C5（同时去掉 C1），写明了（证据句在歌词里）不动；证据句不在歌词里按没写明处理"""

    def run_one(self, verdict, evidence, lyrics="你是我的力量\n带我走过黑夜\n你的爱不离不弃\n有你就够了"):
        import tempfile
        from pathlib import Path
        import second_check as sc
        tmp = Path(tempfile.mkdtemp())
        d = tmp / "x-claude-sonnet"
        d.mkdir()
        r = {"id": "z1", "title": "t", "total": 7.0, "sub": {}, "meta": {}, "evaluation": {"hits": [{"code": "C1", "line": "你是我的力量", "why": "猜"}]}, "guard": {}}
        (d / "z1.json").write_text(json.dumps(r, ensure_ascii=False))
        old_r, old_ly, old_mk = sc.R, sc.lyrics_of, sc.v2.local_run.make_generator
        sc.R, sc.lyrics_of = tmp, lambda i: lyrics
        sc.v2.local_run.make_generator = lambda m, s, sch: (lambda u, a: json.dumps({"verdict": verdict, "kind": "整句经文", "evidence": evidence, "unnamed_line": "你的爱不离不弃", "why": "x"}, ensure_ascii=False))
        try:
            sc.c5_recheck("x-claude-sonnet", 1, ["z1"], "claude:opus")
        finally:
            sc.R, sc.lyrics_of, sc.v2.local_run.make_generator = old_r, old_ly, old_mk
        return json.loads((d / "z1.json").read_text())

    def test_not_named_adds_c5_and_drops_c1(self):
        r = self.run_one("not_named", [])
        self.assertEqual([h["code"] for h in r["evaluation"]["hits"]], ["C5"])
        self.assertTrue(r["meta"]["c5_recheck_added"])
        self.assertLess(r["total"], 6.5)

    def test_named_with_verified_evidence_is_left_alone(self):
        r = self.run_one("named", ["你的爱不离不弃"])
        self.assertEqual([h["code"] for h in r["evaluation"]["hits"]], ["C1"])
        self.assertEqual(r["meta"]["c5_recheck"]["verdict"], "named")

    def test_named_with_made_up_evidence_counts_as_not_named(self):
        r = self.run_one("named", ["歌词里根本没有的一句话"])
        self.assertEqual([h["code"] for h in r["evaluation"]["hits"]], ["C5"])


class StandardTwo(unittest.TestCase):
    """2026-12-23 JOSHUA 定的五条里的程序部分：F1 那一段有「祂」不记；同一句歌词只算一类加分；C5 说明已收紧"""

    def test_f1_dropped_when_stanza_has_zu_or_god_acts(self):
        ly = "我走过风雨 日子一天天\n我心里很孤单\n\n祂的爱从不改变\n祂拯救了我"
        keep, drop, _ = jg.filter_hits([{"code": "F1", "line": "祂的爱从不改变", "why": "这一段讲人的经历"}], ly)
        self.assertEqual(keep, [])
        self.assertIn("祂", drop[0]["reason"])
        keep, _, _ = jg.filter_hits([{"code": "F1", "line": "我走过风雨 日子一天天", "why": "这一段整段没有神"}], ly)
        self.assertEqual([h["code"] for h in keep], ["F1"])   # 前一段确实没有祂：照记

    def test_same_line_one_bonus_class(self):
        hits = [{"code": "R3", "line": "因你为我的罪来承担", "why": "a"}, {"code": "R9", "line": "因你为我的罪来承担", "why": "b"},
                {"code": "R6", "line": "享受展翅如鹰的自在", "why": "c"}]
        keep, drop = jg.dedupe_bonus(hits)
        self.assertEqual([h["code"] for h in keep], ["R3", "R6"])
        self.assertEqual(drop[0]["hit"]["code"], "R9")

    def test_same_line_keeps_highest_unit_and_same_class(self):
        keep, _ = jg.dedupe_bonus([{"code": "R3", "line": "祂为我舍命复活", "why": ""}, {"code": "R5", "line": "祂为我舍命复活", "why": ""}])
        self.assertEqual([h["code"] for h in keep], ["R5"])          # R5 1.5 > R3 1
        keep, _ = jg.dedupe_bonus([{"code": "R1", "line": "全能慈爱的主", "why": ""}, {"code": "R2", "line": "全能慈爱的主", "why": ""}])
        self.assertEqual(len(keep), 2)                                # 同一类：高档替代低档由算分处理，不在这里删
        keep, _ = jg.dedupe_bonus([{"code": "R3", "line": "他医治我", "why": ""}, {"code": "R9", "line": "完全不同的另一句话", "why": ""}])
        self.assertEqual(len(keep), 2)                                # 不同句：都算

    def test_same_line_applies_in_filter_hits(self):
        ly = "因你为我的罪来承担\n如何感谢你的付出"
        keep, drop, _ = jg.filter_hits([{"code": "R3", "line": "因你为我的罪来承担", "why": "具体作为"}, {"code": "R9", "line": "因你为我的罪来承担", "why": "耶稣"}], ly)
        self.assertEqual([h["code"] for h in keep], ["R3"])
        self.assertTrue(any("只算一类" in d["reason"] for d in drop))

    def test_calibration_text_has_the_new_rules(self):
        note = std.calibration_note()
        for w in ("整句引用", "良人", "照经文原文", "祂", "同一句歌词只算一类加分"):
            self.assertIn(w, note)
        self.assertEqual(std.CALIBRATION["version"], "2026-12-23f")
        self.assertEqual((std.PASS_LINE, std.FORMULA["base"]), (7.0, 7.0))     # 通过线和底分不动


class FilledLyricsGate(unittest.TestCase):
    """补歌词的匹配门槛（项目管理抽检发现 3 首配错：日语歌词、西语另一首、另一首 Hillsong）"""

    def test_title_gate(self):
        import verify_filled_lyrics as vf
        self.assertTrue(vf.title_ok("Be Lifted (Live From Kansas)", "Be Lifted"))
        self.assertTrue(vf.title_ok("With One Voice", "With One Voice"))
        self.assertTrue(vf.title_ok("Will Bring You Home", "I Will Bring You Home"))      # 我们的歌名被截断，≥3 词
        self.assertTrue(vf.title_ok("Fairest", "Fairest / Elements of Fairest Lord Jesus"))
        self.assertFalse(vf.title_ok("Grace", "Grace to Grace"))                           # z13568：另一首
        self.assertFalse(vf.title_ok("Bless His Mighty Name", "Bless His Mighty Name We've Come to Bless Your Name Great and Mighty is the Lord"))

    def test_artist_gate(self):
        import verify_filled_lyrics as vf
        self.assertTrue(vf.artist_ok("Don Moen", "Don Moen feat. Paul Wilbur & Aline Barros"))
        self.assertFalse(vf.artist_ok("Hillsong Worship", "Brooklyn Tabernacle Choir"))

    def test_language_gate(self):
        import verify_filled_lyrics as vf
        self.assertFalse(vf.lang_ok("The Love That I Bear", "今すぐ君に会いに行こう\n僕の中にはいつだって"))    # z24109 日语
        self.assertFalse(vf.lang_ok("You Won't Let Go", "El centro de todo eres Jesús\n¿Qué puedo dar? ¿Qué puedo ofrecer? Mi corazón es tuyo Señor\nTe ofrezco todo lo que soy ¡Gloria! ¿Quién como tú? más y más " * 2))
        self.assertTrue(vf.lang_ok("Señor Me Entrego", "¿Qué puedo dar?\nMi corazón es tuyo Señor"))
        self.assertTrue(vf.lang_ok("Mi Abuelito", "The moon is shining on the mountains"))      # 西语歌名、英文歌词是对的（Fernando Ortega）
        self.assertTrue(vf.lang_ok("荣耀归他", "荣耀归祂 尊荣归祂\n祂是万王之王"))


class C5Caliber(unittest.TestCase):
    """2026-12-23 项目管理抽检后 JOSHUA 定的 C5 口径：与神的作为 / 基督类加分互斥；祷告文、神专属作为算写明（提示词里写明）"""

    LY = "你为我降生在世上\n你带我走过黑夜"

    def test_c5_dropped_when_song_has_act_or_christ_bonus(self):
        for bonus in ("R3", "R4", "R5", "R9", "R10"):
            keep, drop, _ = jg.filter_hits([{"code": "C5", "line": "你为我降生在世上", "why": "全文没有称呼"}, {"code": bonus, "line": "你带我走过黑夜", "why": "作为"}], self.LY)
            self.assertEqual([h["code"] for h in keep], [bonus], bonus)
            self.assertIn("互斥", drop[0]["reason"])

    def test_c5_kept_with_other_bonus(self):
        keep, _, _ = jg.filter_hits([{"code": "C5", "line": "你为我降生在世上", "why": "全文没有称呼"}, {"code": "R6", "line": "你带我走过黑夜", "why": "化用诗篇"}], self.LY)
        self.assertEqual(sorted(h["code"] for h in keep), ["C5", "R6"])    # R6 经文类加分不互斥

    def test_invalid_bonus_does_not_trigger_exclusion(self):
        """加分理由自带「误列 / 仅泛称 / 拿不准 / 持续看顾」等字样：不算加分、不触发互斥，C5 照记（项目管理第二轮抽检）"""
        for why in ("误列", "未写具体事件，仅泛称赞美", "神赐恩典是具体行动；但较泛称，拿不准", "神在困境中托住信徒，属持续看顾", "作为较笼统", "仅有罪与恩的模糊暗示，福音三环不全"):
            keep, drop, _ = jg.filter_hits([{"code": "C5", "line": "你为我降生在世上", "why": "全文没有称呼"}, {"code": "R3", "line": "你带我走过黑夜", "why": why}], self.LY)
            self.assertEqual([h["code"] for h in keep], ["C5"], why)
            self.assertTrue(any("不算加分" in d["reason"] for d in drop), why)

    def test_valid_bonus_still_triggers_exclusion(self):
        for why in ("神赦免罪是具体作为", "转述迷羊比喻，神寻找失丧之人的具体行动", "明写祂为我舍命这一具体行动"):
            keep, _, _ = jg.filter_hits([{"code": "C5", "line": "你为我降生在世上", "why": "全文没有称呼"}, {"code": "R3", "line": "你带我走过黑夜", "why": why}], self.LY)
            self.assertEqual([h["code"] for h in keep], ["R3"], why)

    def test_other_codes_not_dropped_by_ignore_reason(self):
        keep, _, _ = jg.filter_hits([{"code": "R6", "line": "你带我走过黑夜", "why": "化用诗篇，较泛"}], self.LY)
        self.assertEqual([h["code"] for h in keep], ["R6"])    # 只管互斥类加分

    def test_c5_prompt_knows_jesus_words(self):
        import second_check as sc
        self.assertIn("耶稣自己说的话", sc.C5_SYSTEM)
        self.assertIn("耶稣自己说的话", std.calibration_note())

    def test_f3_and_c5_same_fact_keep_c5(self):
        """F3 与 C5 是同一件事：同时命中只留较重的 C5（z11785 抽检后）"""
        hits = [{"code": "F3", "line": "你为我降生在世上", "why": "放进情歌原样成立，别处也没交代你是神"}, {"code": "C5", "line": "你带我走过黑夜", "why": "全文没有称呼"}]
        keep, drop, _ = jg.filter_hits(hits, self.LY)
        self.assertEqual([h["code"] for h in keep], ["C5"])
        self.assertTrue(any("同一事实只扣一次" in d["reason"] for d in drop))
        keep, _, _ = jg.filter_hits(hits[:1], self.LY)      # 没有 C5 时 F3 照留
        self.assertEqual([h["code"] for h in keep], ["F3"])

    def test_notes_say_f3_c5_once(self):
        self.assertIn("同一件事只扣一次", std.calibration_note())

    def test_notes_carry_the_new_caliber(self):
        note = std.calibration_note()
        for w in ("祷告文", "创造天地", "赦免罪", "从死里复活", "互斥", "良人"):
            self.assertIn(w, note)

    def test_second_check_prompts_know_prayer_and_acts(self):
        import second_check as sc
        for w in ("祷告", "互斥", "创造天地"):
            self.assertIn(w, sc.SYSTEM)
        for w in ("祷告呼告", "替人赎罪"):
            self.assertIn(w, sc.C5_SYSTEM)


if __name__ == "__main__":
    unittest.main()
