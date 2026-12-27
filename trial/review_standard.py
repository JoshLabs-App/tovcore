"""统一评审标准的读取层（只用标准库，评分 / 翻译 / 复核脚本共用）。

唯一数据来源：data/review-standard.json；人话版：docs/REVIEW-STANDARD.md。
这里不放任何数字，只负责：读 JSON、给等级、判断「这首歌是不是已经有分了」（开跑前先查，免得重复花钱）、
把各种复核结果整理成同一种格式。
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STANDARD_PATH = ROOT / "data/review-standard.json"
RESULTS = ROOT / "trial/results-local"

STANDARD: dict = json.loads(STANDARD_PATH.read_text())
VERSION: str = STANDARD["version"]
SCALE: dict = STANDARD["scale"]
TOTAL_MAX: float = SCALE["max"]
TOTAL_MIN: float = SCALE["min"]
LINES: dict = STANDARD["lines"]
PASS_LINE: float = LINES["pass"]
FORMULA: dict = STANDARD["formula"]
VERDICTS: tuple = tuple(STANDARD["review"]["verdicts"])
CATEGORIES: tuple = tuple(STANDARD["review"]["categories"])
ISSUE_FIELDS: tuple = tuple(STANDARD["review"]["issue_fields"])


CALIBRATION: dict = STANDARD.get("calibration", {})  # 扣分准确度校准（2026-12-23 抽检后补）：提示词补充、入库前检查、二次核对


def calibration_note() -> str:
    """接进评分提示词的校准说明（只说什么时候该扣 / 不该扣，不改刻度、底分、通过线）"""
    notes = CALIBRATION.get("prompt_notes") or []
    if not notes:
        return ""
    return "【判分校准（" + CALIBRATION["version"] + "，抽检后补充；与上文冲突以本节为准。只规定什么时候该扣，不改刻度、底分和通过线）】\n" + "\n".join(f"{n + 1}. {t}" for n, t in enumerate(notes))


def checks() -> dict:
    """扣分表：代号 -> (每次扣多少, 上限)；B5 是 None（合乎圣经小项直接 1.0）。"""
    return {k: (tuple(v) if v else None) for k, v in STANDARD["deductions"].items()}


def tier_of(score) -> str:
    """神学分 -> 等级 id（a 典范 / b 优良 / c 简明 / d 斟酌 / u 未评）。0 或 None 记未评。"""
    if not score:
        return "u"
    for t in STANDARD["tiers"]:
        if score >= t["min"]:
            return t["id"]
    return "d"


def tier_name(score) -> str:
    names = {t["id"]: t["name"] for t in STANDARD["tiers"]}
    return names.get(tier_of(score), "未评")


def passes(score) -> bool:
    """达到通过线（进入推荐 / 选歌 / 电台）。没有分的不在这里判，调用方按 D-476 放行。"""
    return bool(score) and score >= PASS_LINE


# ---------------------------------------------------------------- 已有分数的歌不再花钱评

def catalog_key(song_id: str) -> str:
    """评分文件名 -> 目录里的歌号。补录歌词生成的 zyt-X / zen-X / ztNN 对应 yt-X / en-X / NN（同 web/src/lib/score-releases.ts）。"""
    s = str(song_id)
    if s.startswith(("zyt-", "zen-")):
        return s[1:]
    m = re.fullmatch(r"zt(\d+)", s)
    return m.group(1) if m else s


def result_dirs() -> list[Path]:
    names = list(STANDARD["skip_if_scored"]["result_dirs"])
    if RESULTS.is_dir():
        names += [p.name for p in RESULTS.glob("v33-*") if p.is_dir() and p.name not in names]
    return [RESULTS / n for n in names if (RESULTS / n).is_dir()]


def scored_ids(extra_dirs=()) -> set[str]:
    """所有评分目录里已有结果的歌号（含 z / zyt- / zen- / zt 两种写法），任何入口开跑前先排除它们。"""
    out: set[str] = set()
    for d in [*result_dirs(), *map(Path, extra_dirs)]:
        for f in d.glob("*.json"):
            out.add(f.stem)
            out.add(catalog_key(f.stem))
    return out


def is_scored(song_id: str, scored: set[str]) -> bool:
    s = str(song_id)
    return s in scored or catalog_key(s) in scored


# ---------------------------------------------------------------- 复核结果的统一格式

def make_issue(category: str, field: str = "", evidence: str = "", detail: str = "", **extra) -> dict:
    if category not in CATEGORIES:
        raise ValueError(f"unknown issue category: {category}")
    return {"category": category, "field": str(field), "evidence": str(evidence), "detail": str(detail), **extra}


def make_result(kind: str, item_id: str, verdict: str, issues: list[dict], *, prompt_version: str = "",
                backend: str = "", model: str = "", **extra) -> dict:
    """任何「检查 / 复核」的结果都长这样：pass 不带 issues，flag 至少一条，且带上用的是哪一版标准、哪家模型。"""
    if kind not in STANDARD["review"]["kinds"]:
        raise ValueError(f"unknown review kind: {kind}")
    if verdict not in VERDICTS:
        raise ValueError(f"unknown verdict: {verdict}")
    for i in issues:
        missing = [k for k in ISSUE_FIELDS if k not in i]
        if missing or i["category"] not in CATEGORIES:
            raise ValueError(f"invalid issue: {i}")
    if verdict == "pass" and issues:
        raise ValueError("pass verdict must have no issues")
    if verdict == "flag" and not issues:
        raise ValueError("flag verdict requires at least one issue")
    return {"id": item_id, "kind": kind, "verdict": verdict, "issues": issues, "standard": VERSION,
            "prompt_version": prompt_version, "backend": backend, "model": model,
            "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), **extra}


# ---------------------------------------------------------------- 本机模型优先

LOCAL_URL = "http://127.0.0.1:8080/v1/models"
LOCAL_MODEL = "local:qwen4-35b-a3b"


def local_llm_up(timeout: float = 2.0) -> bool:
    """本机 llama.cpp（千问）在不在。量大重复的活（评语译文、标签、歌词译稿）在的话先交给它，不花订阅 / DeepSeek。"""
    import urllib.request
    try:
        with urllib.request.urlopen(LOCAL_URL, timeout=timeout) as r:
            return r.status == 200
    except Exception:
        return False
