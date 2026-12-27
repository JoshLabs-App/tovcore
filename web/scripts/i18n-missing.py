#!/usr/bin/env python3
"""列出还没有英文的主题 / 音乐人（D-43）。抓歌会带进新主题、新音乐人，英文界面上它们只显示中文。
用法：cd web && npx astro build && python3 scripts/i18n-missing.py
补法：把输出的词翻好加进 data/i18n/topics-en.json / artists-en.json，再部署。"""
import json, os, urllib.parse
from pathlib import Path

web = Path(__file__).resolve().parent.parent
i18n = web.parent / 'data/i18n'
for kind, file in [('topic', 'topics-en.json'), ('artist', 'artists-en.json')]:
    have = json.loads((i18n / file).read_text())
    d = web / 'dist' / kind
    if not d.exists():
        raise SystemExit('先 npx astro build')
    miss = sorted(n for n in (urllib.parse.unquote(x) for x in os.listdir(d)) if n not in have)
    print(f'{file}：缺 {len(miss)} 个', *miss, sep='\n  ' if miss else '')
