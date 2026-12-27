#!/usr/bin/env python3
"""电台规则的参考实现：只用来证明 test-vectors 自洽、给三端对照着写。

跑：python3 recommendation/reference.py   （全过打印 ok，失败列出用例号）
三端各自实现、各自读同一批 JSON；这里不进任何 App。规则说明见 SPEC.md，数字全在 rules-v1.json。
"""
import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).parent
R = json.loads((HERE / "rules-v1.json").read_text())
EPS = 1e-4


def nudge(w, d):
    if d == 0:
        return w
    s = 1 if d > 0 else -1
    return max(R["weight"]["min"], min(R["weight"]["max"], w + d * (1 - w * s)))


def contributions(features, weights):
    """c_i = 1.5 × w_i ÷ n，n = 命中且权重非 0 的特征数（同 RecoEngine.tasteMatch）"""
    hit = [(k, weights[k]) for k in dict.fromkeys(features) if weights.get(k, 0) != 0]
    n = len(hit)
    return {k: R["score"]["taste_exponent"] * w / n for k, w in hit} if n else {}


# ── §3 反馈 ──────────────────────────────────────────────
def feedback(inp):
    long, sess = dict(inp["long"]), dict(inp["session"])
    feats, act = inp["features"], inp["action"]
    out = {"event": False, "long": long, "session": sess}
    sig = R["signals"].get(act)
    if act == "DOWNWEIGHT_FEATURE":
        chosen = inp.get("chosen", [])
        if not chosen:
            return out
        if len(chosen) > sig["max_features"]:
            out["error"] = "too_many"
            return out
        for k in chosen:
            long[k] = nudge(long.get(k, 0.0), sig["long"])
    elif act == "BOOST_FEATURE":
        merged = {k: long.get(k, 0) + sess.get(k, 0) for k in set(long) | set(sess)}
        c = {k: v for k, v in contributions(feats, merged).items() if v >= R["explain"]["boost_min"]}
        if not c:
            out["error"] = "unavailable"
            return out
        k = max(c, key=c.get)
        long[k] = nudge(long.get(k, 0.0), sig["long"])
        out["target"] = k
    elif act == "NOT_NOW":
        for k in dict.fromkeys(feats):
            sess[k] = nudge(sess.get(k, 0.0), sig["session"])
    elif act == "EXCLUDE_SONG":
        out["excluded_songs"], out["blocked_artists"] = [inp["song"]], []
    elif act == "UNDO":
        u = inp["undo"]
        if u["age_seconds"] > R["undo_seconds"]:
            out["error"] = "expired"
            return out
        long[u["key"]] = u["old"]
    out["event"] = True
    return out


# ── §4 解释 ──────────────────────────────────────────────
TASTE_REASON = {"theme": "TASTE_THEME", "artist": "TASTE_ARTIST", "lang": "TASTE_LANG",
                "style": "TASTE_STYLE", "sound": "TASTE_SOUND"}
EXPLICIT = {"more_song": "EXPLICIT_MORE_SONG", "more_artist": "EXPLICIT_MORE_ARTIST",
            "followed_more": "FOLLOWED_MORE", "liked_artist": "LIKED_ARTIST"}


def explain(inp):
    ex = R["explain"]
    cands = []
    e = inp["explicit"]
    if e != "none":
        key = next((f for f in inp["features"] if f.startswith("artist:")), None) if e != "more_song" else None
        cands.append((EXPLICIT[e], key, math.log(R["score"]["explicit"][e])))
    for k, c in contributions(inp["features"], inp["weights"]).items():
        if c > 0:
            cands.append((TASTE_REASON[k.split(":")[0]], k, c))
    cands.sort(key=lambda x: -x[2])
    top = cands[0][2] if cands else 0.0
    if top >= ex["personal_min"]:
        r, k, v = cands[0]
        second = None
        if len(cands) > 1:
            r2, k2, v2 = cands[1]
            if v2 >= ex["second_reason_min"] and v2 >= ex["second_reason_ratio"] * v:
                second = {"reason": r2, "key": k2, "value": v2}
        return {"reason": r, "key": k, "top": v, "second": second}
    if inp["picked_by"] == "explore":
        return {"reason": "EXPLORE", "key": None, "top": top, "second": None}
    return {"reason": "LANE" if inp["lane"] else "GENERIC", "key": None, "top": top, "second": None}


# ── §5 三档 ──────────────────────────────────────────────
def tier(inp):
    t = R["tier"]
    w = inp["weight"]
    direction = "less" if w < 0 else "more"
    if inp["pinned"]:
        return {"tier": "CONFIRMED", "direction": direction}
    same, opp = ("pos", "neg") if direction == "more" else ("neg", "pos")
    days = [d for d in inp["days"] if d["age"] <= t["window_days"]]

    def agg(side):
        ds = [d for d in days if d[side + "_n"] > 0]
        return {"score": sum(d[side] for d in ds), "n": sum(d[side + "_n"] for d in ds), "days": len(ds),
                "sessions": sum(d[side + "_sessions"] for d in ds), "strong": sum(d[side + "_strong"] for d in ds),
                "last_age": min((d["age"] for d in ds), default=None)}
    s, o = agg(same), agg(opp)
    reversed_ = (o["score"] >= t["reverse_ratio"] * s["score"] and o["days"] >= t["reverse_min_days"]
                 and o["sessions"] >= t["reverse_min_sessions"] and o["score"] > 0)
    if reversed_:
        return {"tier": "OBSERVE", "direction": direction}
    formed_now = (abs(w) >= t["formed_min_abs"] and s["n"] >= t["formed_min_events"] and s["days"] >= t["formed_min_days"]
                  and s["sessions"] >= t["formed_min_sessions"] and s["strong"] >= t["formed_min_strong"])
    if formed_now:
        return {"tier": "FORMED", "direction": direction}
    if inp["current"] == "FORMED":
        quiet = s["last_age"] is None or s["last_age"] >= t["demote_quiet_days"]
        if abs(w) < t["demote_below_abs"] and quiet:
            return {"tier": "OBSERVE", "direction": direction}
        return {"tier": "FORMED", "direction": direction}
    return {"tier": "OBSERVE", "direction": direction}


# ── §6 快慢票 ────────────────────────────────────────────
def tempo(inp):
    tv = R["tempo_vote"]
    st = dict(inp["state"])
    st.setdefault("prior_status", None)
    votes = {}          # user → (value, day, seq)
    audit = 0
    for seq, v in enumerate(inp["votes"]):
        day = v["day"]
        if st["status"] == "PROVISIONAL" and day - st["changed_day"] > tv["dispute_window_days"]:
            st["status"] = "SETTLED"
        old = votes.get(v["user"])
        if old and old[0] == v["value"]:
            continue                                   # 重复投同一边只算一票
        votes[v["user"]] = (v["value"], day, seq)
        if st["status"] == "PROVISIONAL":
            since = {u: x for u, x in votes.items() if x[1] >= st["changed_day"]}
            backers = [u for u, x in since.items() if x[0] == st["effective"]]
            if not backers and v["value"] == (st["previous"] or ""):
                # 投的人自己改回去、没有别人支持：恢复原样
                st.update(effective=st["previous"] or "", status=st["prior_status"], previous=None, changed_day=None)
                audit += 1
                continue
            recent = sorted(since.items(), key=lambda kv: -kv[1][2])[: tv["dispute_recent_voters"]]
            opp = [u for u, x in recent if x[0] != st["effective"]]
            if len(opp) >= tv["dispute_min_voters"] and len(opp) / len(recent) >= tv["dispute_ratio"]:
                st.update(effective=st["previous"] or "", previous=st["effective"], status="DISPUTED")
                audit += 1
            continue
        if st["status"] in ("AUTO", "SETTLED") and v["value"] != st["effective"]:
            st.update(prior_status=st["status"], previous=st["effective"], effective=v["value"],
                      status="PROVISIONAL", changed_day=day)
            audit += 1
    if st["status"] == "PROVISIONAL" and inp["today"] - st["changed_day"] > tv["dispute_window_days"]:
        st["status"] = "SETTLED"
    lanes = ["s", "f"] if st["status"] == "DISPUTED" else ([st["effective"]] if st["effective"] else [])
    prev = st["previous"]
    if prev == "":
        prev = None
    return {"effective": st["effective"], "status": st["status"], "previous": prev, "lanes": lanes, "audit": audit}


# ── §7 播放结束归类 ──────────────────────────────────────
UNAVAILABLE_CODES = {100, 101, 150}


def playback(inp):
    end, radio = inp["end"], inp["surface"] == "RADIO"
    if end == "USER_NEXT":
        if not inp["content_started"]:
            return {"kind": "PRE_START_SKIP", "signal": None, "reco_skip": False}
        if not radio:
            return {"kind": "USER_SKIP", "signal": None, "reco_skip": False}
        early = inp["listened"] < R["skip"]["early_seconds"]
        return {"kind": "USER_SKIP", "signal": "EARLY_SKIP" if early else "SKIP", "reco_skip": True}
    if end == "AUTO_END":
        return {"kind": "PLAY_COMPLETE", "signal": "COMPLETE", "reco_skip": False}
    if end == "ERROR":
        kind = "SOURCE_UNAVAILABLE" if inp["error_code"] in UNAVAILABLE_CODES else "SOURCE_ERROR"
        return {"kind": kind, "signal": None, "reco_skip": False, "error_code": inp["error_code"]}
    kind = {"BACKGROUND": "BACKGROUND_RESTRICTION", "START_TIMEOUT": "SOURCE_START_TIMEOUT",
            "STALL": "PLAYBACK_STALLED", "PAUSE": "PAUSED"}[end]
    return {"kind": kind, "signal": None, "reco_skip": False}


# ── §8 上报幂等 ──────────────────────────────────────────
def sync(inp):
    seen, accepted, per = set(), [], {}
    for batch in inp["batches"]:
        n = 0
        for e in batch:
            if e["eventId"] in seen:
                continue
            seen.add(e["eventId"])
            n += 1
            s = per.setdefault(e["song"], {"starts": 0, "completes": 0, "seconds": 0})
            s["starts"] += e["type"] == "PLAY_START"
            s["completes"] += e["type"] == "PLAY_COMPLETE"
            s["seconds"] += e["seconds"]
        accepted.append(n)
    return {"accepted": accepted, "per_song": per}


# ── 对照 ────────────────────────────────────────────────
def same(a, b):
    if isinstance(a, float) or isinstance(b, float):
        return isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) <= EPS
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same(x, y) for x, y in zip(a, b))
    return a == b


def main():
    fns = {"feedback": feedback, "explanation": explain, "taste-tier": tier,
           "tempo-vote": tempo, "playback-events": playback, "sync": sync}
    bad, total = [], 0
    for name, fn in fns.items():
        for c in json.loads((HERE / "test-vectors" / f"{name}.json").read_text())["cases"]:
            total += 1
            got = fn(c["input"])
            exp = c["expected"]
            got = {k: got.get(k) for k in exp}  # 只比期望里写了的字段
            if not same(got, exp):
                bad.append(f"{c['id']}: 期望 {exp}\n      得到 {got}")
    if bad:
        print("\n".join(bad))
        sys.exit(1)
    print(f"ok，{total} 条全过")


if __name__ == "__main__":
    main()
