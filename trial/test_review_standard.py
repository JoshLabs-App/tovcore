"""统一评审标准的防漂移测试：data/review-standard.json 是唯一来源，抄了同一个数的地方必须对得上。

运行：cd trial && python3 -m unittest test_review_standard -v
"""
import json
import re
import tempfile
import unittest
from pathlib import Path

import review_standard as std
import rubric_v2 as v2
import rubric_v3 as v3

ROOT = std.ROOT


def read(rel):
    return (ROOT / rel).read_text()


class FormulaStaysPut(unittest.TestCase):
    """评分公式的数以前写死在代码里；挪进 JSON 后分数一分都不能变。"""

    def test_constants_equal_the_published_v33_values(self):
        self.assertEqual((v3.BASE, v3.PER, v3.U_PT, v3.U_MAX), (7.0, 0.27, 0.4, 6.5))
        self.assertEqual(v2.TOTAL_MAX, 9.6)
        self.assertEqual(v2.CHECKS["B4"], (4.0, 8.0))
        self.assertIsNone(v2.CHECKS["B5"])
        self.assertEqual(v2.CHECKS["C5"], (3.0, 3.0))
        self.assertEqual(v3.UNITS["R5"], 1.5)
        self.assertEqual(v3.REPLACES, {"R2": "R1", "R4": "R3", "R7": "R6"})
        self.assertEqual((v2.R_FULL, v2.R_MAX), (2.1, 2.0))

    def test_scores_of_known_hit_sets(self):
        hit = lambda *codes: [{"code": c} for c in codes]  # noqa: E731
        self.assertEqual(v3.score(hit())[1], 7.0)                       # 没问题也没内容：底分
        self.assertEqual(v3.score(hit("R1", "R3"))[1], 7.8)             # 2 单元 × 0.4
        self.assertEqual(v3.score(hit("R2", "R1"))[1], 7.8)             # R2 替代 R1，不叠加
        self.assertEqual(v3.score(hit("B4"))[1], 5.9)                   # 7.0 − 4×0.27 = 5.92
        self.assertEqual(v3.score(hit("B5"))[1], 4.0)                   # 合乎圣经 1.0 → 封顶 4.0
        self.assertEqual(v3.score(hit(*[f"R{i}" for i in range(1, 11)]))[1], 9.6)  # 封顶 9.6，不给满分

    def test_scale(self):
        for hits in ([], ["R1"], ["B5", "F4", "C4"], [f"R{i}" for i in range(1, 11)]):
            total = v3.score([{"code": c} for c in hits])[1]
            self.assertTrue(std.TOTAL_MIN <= total <= std.TOTAL_MAX, total)

    def test_new_results_are_stamped_with_the_live_version(self):
        self.assertEqual(v2.RUBRIC_VERSION, std.VERSION)  # 导入 rubric_v3 后；原来 v3.3 的结果都被记成 2.3

    def test_rubric_sources_are_what_the_prompt_is_built_from(self):
        self.assertIn("docs/THEOLOGY-RUBRIC-v3草案.md", std.STANDARD["rubric_sources"])
        self.assertEqual(v3.DRAFT, read("docs/THEOLOGY-RUBRIC-v3草案.md"))
        for rel in std.STANDARD["rubric_sources"]:
            self.assertTrue((ROOT / rel).is_file(), rel)


class ThresholdsAreNotCopiedWrong(unittest.TestCase):
    """网站、App、推荐里抄了同一个分数线的地方，和标准对一遍。"""

    def tiers(self):
        t = {x["id"]: x["min"] for x in std.STANDARD["tiers"]}
        return t["a"], t["b"], t["c"]

    def test_tier_cutoffs_in_web(self):
        a, b, c = self.tiers()
        for rel in ("web/src/lib/tier.ts", "web/src/lib/ssr/html.ts"):
            m = re.search(r"tierOf = .*?v >= ([\d.]+) \? 'a' : v >= ([\d.]+) \? 'b' : v >= ([\d.]+) \? 'c'", read(rel))
            self.assertIsNotNone(m, rel)
            self.assertEqual(tuple(map(float, m.groups())), (a, b, c), rel)

    def test_python_tier_helper(self):
        self.assertEqual([std.tier_of(x) for x in (9.6, 9.5, 9.4, 8.5, 8.4, 7.0, 6.9, 0, None)],
                         ["a", "a", "b", "b", "c", "c", "d", "u", "u"])

    def test_app_admission_floor_is_the_pass_line(self):
        src = read("v2/bundle/src/corpus.ts")
        self.assertIn(f"if (r[4] < {int(std.PASS_LINE * 10)}) continue;", src)  # 语料里分数 ×10 存

    def test_reco_worker_lines(self):
        src = read("workers/tovcore-reco/src/core/shelves.js")
        self.assertIn(f"minTheo = {std.PASS_LINE:.1f}", src)
        self.assertIn(f"isAllowed(card, {std.LINES['discover_weekly']})", src)
        self.assertIn(f"★ {std.LINES['deep_gem']}+", src)

    def test_reco_builder_reads_the_standard(self):
        src = read("scripts/build_and_upload_reco_r2.py")
        self.assertIn("std.PASS_LINE", src)
        self.assertIn("std.LINES['deep_gem']", src)

    def test_discover_page_uses_the_excellent_tier(self):
        self.assertIn(f"theology >= {self.tiers()[1]}", read("web/src/pages/discover.astro"))


class SkipWhatIsAlreadyScored(unittest.TestCase):
    def test_catalog_key(self):
        self.assertEqual(std.catalog_key("zyt-abc"), "yt-abc")
        self.assertEqual(std.catalog_key("zen-1f"), "en-1f")
        self.assertEqual(std.catalog_key("zt07"), "07")
        self.assertEqual(std.catalog_key("z123"), "z123")

    def test_scored_ids_sees_other_dirs_and_alias_spellings(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            for n in ("z1", "zyt-x", "zen-y"):
                (d / f"{n}.json").write_text("{}")
            scored = std.scored_ids(extra_dirs=[d])
            for n in ("z1", "yt-x", "en-y", "zyt-x"):
                self.assertTrue(std.is_scored(n, scored), n)
            self.assertFalse(std.is_scored("yt-never-scored-zzz", scored))


class ReviewResultFormat(unittest.TestCase):
    def issue(self):
        return std.make_issue("translation", "line 3", "Savior", "把 Savior 译成了「老师」", line=3)

    def test_pass_and_flag(self):
        ok = std.make_result("lyrics", "1:en", "pass", [], backend="claude", model="claude:sonnet")
        self.assertEqual((ok["verdict"], ok["issues"], ok["standard"]), ("pass", [], std.VERSION))
        bad = std.make_result("score", "z9", "flag", [self.issue()])
        self.assertEqual(bad["issues"][0]["field"], "line 3")

    def test_rules_are_enforced(self):
        with self.assertRaises(ValueError):
            std.make_result("lyrics", "1", "pass", [self.issue()])      # pass 不能带问题
        with self.assertRaises(ValueError):
            std.make_result("lyrics", "1", "flag", [])                  # flag 至少一条
        with self.assertRaises(ValueError):
            std.make_result("lyrics", "1", "maybe", [])                 # 只有 pass / flag
        with self.assertRaises(ValueError):
            std.make_issue("style", "x")                                # 类别只能用标准里的


class RoutingRules(unittest.TestCase):
    def test_no_vertex_anywhere_in_routes(self):
        r = std.STANDARD["routing"]
        text = json.dumps([r["purposes"], r["translate_order"], r["review_order"]]).lower()
        for name in r["forbidden"]:
            self.assertNotIn(name, text)

    def test_review_and_translate_default_grok_without_claude(self):
        r = std.STANDARD["routing"]
        self.assertEqual(r["translate_order"][0], "grok")
        self.assertEqual(r["review_order"][0], "grok")
        self.assertNotIn("claude", r["translate_order"])
        self.assertNotIn("claude", r["review_order"])


if __name__ == "__main__":
    unittest.main()
