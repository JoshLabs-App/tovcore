"""几套 v2 评鉴结果并排对比，出一个本地网页（D-133）。

用法：python3 trial/compare_page.py v2t-claude-opus v2t-qwen3.8-27b [更多目录] [-o trial/评鉴对比-v2.html] [id ...]
目录名相对 trial/results-local/；不给 id 就取第一套有、且至少还有一套也有的试跑歌。
"""
import html
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "trial/results-local"
LABEL = {"B": "合乎圣经", "F": "神学焦点", "C": "表达清晰", "R": "丰富度"}
e = html.escape


def load(d, i):
    p = RES / d / f"{i}.json"
    return json.loads(p.read_text()) if p.exists() else None


def side(name, r):
    if r is None:
        return f"<div class=side><h3>{e(name)}</h3><p class=muted>没有结果</p></div>"
    ev, sub = r["evaluation"], r["sub"]
    subs = "".join(f"<span>{LABEL[k]} <b>{sub[k]}</b></span>" for k in "BFCR")
    hits = "".join(f"<li class={'bonus' if h['code'][0] == 'R' else 'minus'}><code>{e(h['code'])}</code> 「{e(h['line'])}」 {e(h['why'])}</li>"
                   for h in ev["hits"]) or "<li class=muted>无</li>"
    sc = "".join(f"<li><code>{e(x['relation'])}</code> {e(x['ref'])} ← 「{e(x['line'])}」</li>" for x in ev.get("scripture", []))
    extra = (f"<p class=muted>深度 {e(r.get('depth', ''))}　复核标记 {e('、'.join(r.get('review_flags', [])) or '无')}</p>"
             f"<details open><summary>经文对应（{len(ev['scripture'])}）</summary><ul>{sc or '<li class=muted>无</li>'}</ul></details>"
             if "scripture" in ev else "")
    drops = "".join(f"<li><code>{e(x.get('hit', {}).get('code') or (x.get('scripture') or {}).get('ref') or '经文')}</code> {e(x['reason'])}</li>" for x in r["guard"]["dropped"])
    return f"""<div class=side><h3>{e(name)} <span class=total>{r['total']}</span></h3>
<div class=subs>{subs}</div>
<p class=sum>{e(ev['summary'])}</p>
{extra}
<details open><summary>命中（扣分 / 加分）</summary><ul>{hits}</ul></details>
<details><summary>三项理由</summary><p><b>合乎圣经：</b>{e(ev['biblical_reason'])}</p><p><b>神学焦点：</b>{e(ev['focus_reason'])}</p><p><b>表达清晰：</b>{e(ev['clarity_reason'])}</p>
<p class=muted>经文：{e('；'.join(ev.get('scripture_refs', [])))}</p></details>
{f'<details><summary>程序把关丢掉 {len(r["guard"]["dropped"])} 条</summary><ul>{drops}</ul></details>' if drops else ''}
{f'<details><summary>自检</summary><p class=muted>{e(ev["self_check"])}</p></details>' if ev.get('self_check') else ''}</div>"""


TAX = json.loads((ROOT / "data/taxonomy.json").read_text())
ZH = {k: {x["code"]: x["zh"] for x in TAX[k]} for k in ("themes", "occasions", "service_positions", "song_types", "persons")}


def tags_html(i):
    """B 内容标签（D-150）：每个 tags-* 目录一行。"""
    rows = []
    for d in sorted(RES.glob("tags-*")):
        f = d / f"{i}.json"
        if not f.exists():
            continue
        t = json.loads(f.read_text())["tags"]
        cell = lambda key, k: "、".join(ZH[k].get(c, c) for c in t.get(key) or []) or "—"  # noqa: E731
        rows.append(f"<tr><td>{e(d.name)}</td><td>{e(cell('themes', 'themes'))}</td><td>{e(cell('occasions', 'occasions'))}</td>"
                    f"<td>{e(cell('service_positions', 'service_positions'))}</td><td>{e(cell('song_type', 'song_types'))}</td>"
                    f"<td>{e(ZH['persons'].get(t.get('person'), '—'))}</td><td class=muted>{e('、'.join(t.get('_dropped', [])))}</td></tr>")
    if not rows:
        return ""
    return ("<details open><summary>内容标签（主题按重要性排，第一个是主主题）</summary><div style='overflow-x:auto'><table>"
            "<tr><th>来源</th><th>主题</th><th>节期</th><th>聚会环节</th><th>形式</th><th>人称</th><th>程序丢掉</th></tr>"
            + "".join(rows) + "</table></div></details>")


def main():
    args = sys.argv[1:]
    out = ROOT / "trial/评鉴对比-v2.html"
    if "-o" in args:
        i = args.index("-o")
        out = Path(args[i + 1]).resolve()
        del args[i:i + 2]
    dirs = [x for x in args if (RES / x).is_dir()]
    ids = [x for x in args if x not in dirs]
    if not ids:
        ids = sorted(p.stem for p in (RES / dirs[0]).glob("[0-9]*.json")
                     if any((RES / d / p.name).exists() for d in dirs[1:]))
    rows, nav = [], []
    for i in ids:
        rs = [load(d, i) for d in dirs]
        title = next(r for r in rs if r)["title"]
        ts = [(r or {}).get("total") for r in rs]
        got = [t for t in ts if t is not None]
        diff = len(got) > 1 and max(got) - min(got) >= 0.5
        nav.append(f"<a href=#s{e(i)}{' class=diff' if diff else ''}>{e(i)}</a>")
        rows.append(f"<section id=s{e(i)}{' class=diff' if diff else ''}><h2>{e(i)} {e(title)} <small>{' ／ '.join(f'{e(d)} {t}' for d, t in zip(dirs, ts))}</small></h2>"
                    f"<div class=pair style='--n:{len(dirs)}'>{''.join(side(d, r) for d, r in zip(dirs, rs))}</div>{tags_html(i)}</section>")
    out.write_text(f"""<!doctype html><html lang=zh><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>评鉴对比 v2</title><style>
:root{{--bg:#fafaf7;--fg:#222;--muted:#777;--card:#fff;--line:#e3e1da;--hl:#fff4c2;--minus:#b3402a;--plus:#2a7a3e}}
@media (prefers-color-scheme:dark){{:root{{--bg:#1a1a18;--fg:#e8e6e0;--muted:#999;--card:#242422;--line:#3a3935;--hl:#4a3f12;--minus:#e58a76;--plus:#7cc98f}}}}
body{{background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,"PingFang SC",sans-serif;margin:0;padding:16px;max-width:1300px;margin:auto}}
nav{{position:sticky;top:0;background:var(--bg);padding:6px 0;border-bottom:1px solid var(--line);display:flex;gap:8px;flex-wrap:wrap}}
nav a{{padding:2px 8px;border-radius:6px;color:var(--fg);text-decoration:none;border:1px solid var(--line)}} nav a.diff,section.diff h2{{background:var(--hl)}}
.pair{{display:grid;grid-template-columns:repeat(var(--n),1fr);gap:12px}} @media (max-width:800px){{.pair{{grid-template-columns:1fr}}}}
.side{{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px;min-width:0}}
.total{{font-size:1.4em}} .subs span{{margin-right:12px;font-size:.9em}} .sum{{font-weight:600}}
li.minus code{{color:var(--minus)}} li.bonus code{{color:var(--plus)}} .muted{{color:var(--muted)}} h2 small{{font-weight:normal;font-size:.7em;color:var(--muted)}}
ul{{padding-left:18px}} table{{border-collapse:collapse;font-size:.9em}} td,th{{border:1px solid var(--line);padding:4px 8px;text-align:left;vertical-align:top}} li{{margin:3px 0}}
</style><h1>神学评鉴对比（v2 标准）</h1><p class=muted>从左到右：{" ／ ".join(map(e, dirs))}。黄底 = 总分差 0.5 以上。同一套提示词和程序把关（trial/rubric_v2.py）。</p>
<nav>{''.join(nav)}</nav>{''.join(rows)}</html>""")
    print(out)


if __name__ == "__main__":
    main()
