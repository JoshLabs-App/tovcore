"""D-228：按新公式重算已有评鉴结果的丰富度 R 和总分，不重跑模型。可反复跑。

  python3 trial/rescore.py          # 改写网站读的两个结果目录
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import rubric_v2  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DIRS = ["trial/results-local/v2f-deepseek-deepseek-v4-flash@low", "trial/results-local/v2t-qwen3.8-27b"]

for rel in DIRS:
    n = changed = 0
    for f in sorted((ROOT / rel).glob("*.json")):
        try:
            raw = f.read_text()
            d = json.loads(raw)
        except Exception:
            continue
        sub = d.get("sub")
        if not isinstance(sub, dict) or "B" not in sub:
            continue
        if "R_raw" not in sub:  # 旧结果没存命中分：按原 3 分制倒推
            sub["R_raw"] = round(sub.get("R", 0) / 3 * rubric_v2.R_FULL, 1)
        old = d.get("total")
        d["total"] = rubric_v2.total_of(sub)
        n += 1
        if d["total"] != old:
            changed += 1
            f.write_text(json.dumps(d, ensure_ascii=False, indent=2 if raw.startswith("{\n") else None) + ("\n" if raw.endswith("\n") else ""))
    print(rel, "共", n, "改", changed)
