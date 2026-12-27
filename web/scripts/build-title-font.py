#!/usr/bin/env python3
"""
大标题字体 TovCoreTitle（D-28，照抄 03听到 scripts/build-title-font.py）：
思源宋体 Noto Serif SC（OFL）取 wght 700 再子集化成 woff2，自己托管。
字表 = 国标一级 3755 字 + 网站源码 / 评鉴结果 / 抓来的歌名里出现的中文字和标点 + ASCII。

新歌名出现生僻字时重跑（缺的字会落到系统宋体，不会乱码）。
繁体（D-365）：另出 TovCoreTitleTC-Bold.woff2，只装「简体字表转繁体后多出来的字」；
CSS 字体列表里排在 TovCoreTitle 后面，只有页面上真有这些字（选了繁体）时浏览器才下载。
用法（web/ 目录，要 fontTools + brotli）：
  uv run --no-project --with fonttools --with brotli python scripts/build-title-font.py
"""

import glob, json, re, subprocess
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

SRC = Path.home() / "Desktop/APP/圣经项目/03听到/配音室/01youtube/tools/fonts/NotoSerifSC-VF.ttf"
OUT = Path("public/fonts/TovCoreTitle-Bold.woff2")

chars = set()
for b1 in range(0xB0, 0xD8):            # GB2312 一级字（0xB0A1–0xD7F9）
    for b2 in range(0xA1, 0xFF):
        try:
            chars.add(bytes([b1, b2]).decode("gb2312"))
        except UnicodeDecodeError:
            pass

txt = ""
for f in glob.glob("src/**/*.astro", recursive=True) + glob.glob("src/**/*.ts", recursive=True):
    txt += Path(f).read_text()
for f in glob.glob("../trial/results/[0-9]*.json"):
    txt += json.loads(Path(f).read_text())["song"]["title"]
harvest = Path("../.cache/zanmei/songs.jsonl")
if harvest.exists():
    for line in harvest.read_text().splitlines():
        try:
            r = json.loads(line)
        except ValueError:
            continue
        txt += r.get("title", "") + r.get("artist", "")   # 只取歌名、音乐人，不碰歌词
chars |= set(re.findall(r"[　-〿一-鿿＀-￯·—…“”‘’]", txt))
chars |= {chr(c) for c in range(0x20, 0x7F)}

def build(chars, out, family):
    font = instantiateVariableFont(TTFont(SRC), {"wght": 700})
    opt = subset.Options(); opt.layout_features = ["*"]; opt.name_IDs = ["*"]
    sub = subset.Subsetter(opt); sub.populate(text="".join(chars)); sub.subset(font)
    for rec in font["name"].names:
        if rec.nameID in (1, 4, 16):
            rec.string = family
        elif rec.nameID == 6:
            rec.string = family + "-Bold"
    out.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = "woff2"
    font.save(out)
    print(f"{len(chars)} 字 → {out}（{out.stat().st_size // 1024} KB）")

build(chars, OUT, "TovCoreTitle")
# 繁体字表：用网站同一个 opencc-js（cn→tw）转，取多出来的字
han = "".join(sorted(c for c in chars if ord(c) > 0x2FFF))
tw = subprocess.run(["node", "-e", "const O=require('opencc-js');let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(O.Converter({from:'cn',to:'tw'})(s)))"],
                    input=han, capture_output=True, text=True, check=True).stdout
build(set(tw) - chars, OUT.with_name("TovCoreTitleTC-Bold.woff2"), "TovCoreTitleTC")
