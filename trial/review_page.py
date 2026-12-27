"""把 DeepSeek 已评的歌出成一个本地网页，人工抽查用（O-68）。
用法：python3 trial/review_page.py [-o trial/评鉴抽查.html]"""
import html, json, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "trial/results-local/v2f-deepseek-deepseek-v4-flash@low"
OUT = ROOT / (sys.argv[sys.argv.index("-o") + 1] if "-o" in sys.argv else "trial/评鉴抽查.html")
e = html.escape
q = {s["id"]: s for s in json.load(open(ROOT / "trial/results-local/cloud-queue.json"))["songs"]}
rows = []
for f in D.glob("*.json"):
    j = json.loads(f.read_text())
    if isinstance(j.get("total"), (int, float)):
        rows.append(j)
rows.sort(key=lambda j: j["total"])
def card(j):
    ev, s, info = j.get("evaluation", {}), j.get("sub", {}), q.get(j["id"], {})
    fq = "".join(f"<li>{e(str(v))}</li>" for v in (ev.get("focus_questions") or {}).values())
    hits = "".join(f"<li><b>{e(h.get('code',''))}</b> {e(h.get('line',''))} — {e(h.get('why',''))}</li>" for h in (j.get("guard") or {}).get("raw_hits", ev.get("hits", [])))
    flags = ", ".join(map(str, j.get("review_flags") or []))
    t = j["total"]; cls = "lo" if t < 6 else "mid" if t < 8.5 else "hi"
    return f"""<details class="{cls}" data-t="{t}"><summary><span class="t">{t:.1f}</span> {e(j.get('title',''))} <span class="a">{e(info.get('artist',''))} · {e(info.get('tier',''))} · {e(j['id'])}</span>{' <span class=f>⚑ '+e(flags)+'</span>' if flags else ''}</summary>
<p class="sum">{e(ev.get('summary',''))}</p>
<p>合乎圣经 {s.get('B')} · 神学焦点 {s.get('F')} · 表达清晰 {s.get('C')} · 丰富度 {s.get('R')}（原 {s.get('R_raw')}）· 深度 {e(str(j.get('depth','')))}</p>
<p><b>合乎圣经：</b>{e(ev.get('biblical_reason',''))}</p><p><b>焦点：</b>{e(ev.get('focus_reason',''))}</p><p><b>清晰：</b>{e(ev.get('clarity_reason',''))}</p>
<p><b>四问：</b></p><ul>{fq}</ul><p><b>丰富度命中：</b></p><ul>{hits}</ul>
<p><b>经文：</b>{e('、'.join(ev.get('scripture_refs') or []))}</p></details>"""
buckets = {}
for j in rows: buckets[int(j["total"])] = buckets.get(int(j["total"]), 0) + 1
dist = " · ".join(f"{k} 分段 {v} 首" for k, v in sorted(buckets.items()))
OUT.write_text(f"""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>评鉴抽查</title>
<style>:root{{--bg:#fff;--fg:#222;--mut:#777;--lo:#fde8e8;--mid:#f6f6f6;--hi:#e8f6ec}}@media(prefers-color-scheme:dark){{:root{{--bg:#16161a;--fg:#ddd;--mut:#999;--lo:#3a2224;--mid:#24242a;--hi:#1f3326}}}}
body{{background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,sans-serif;max-width:860px;margin:auto;padding:16px}}
details{{border-radius:8px;margin:6px 0;padding:6px 10px}}details.lo{{background:var(--lo)}}details.mid{{background:var(--mid)}}details.hi{{background:var(--hi)}}
summary{{cursor:pointer}}.t{{font-weight:700;display:inline-block;width:2.6em}}.a,.sum{{color:var(--mut);font-size:13px}}.f{{color:#c60}}
input{{font-size:15px;padding:6px;width:100%;box-sizing:border-box;margin:8px 0}}</style>
<h1>DeepSeek 评鉴抽查（{len(rows)} 首）</h1><p>{dist}</p><p>从低分到高分排。点一首展开看理由。红 = 6 分以下，绿 = 8.5 以上。</p>
<input id=s placeholder="搜歌名 / 音乐人"><div id=l>{''.join(map(card, rows))}</div>
<script>s.oninput=()=>{{const v=s.value.trim();for(const d of l.children)d.style.display=!v||d.querySelector('summary').textContent.includes(v)?'':'none'}}</script>""")
print(OUT, len(rows))
