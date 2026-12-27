#!/usr/bin/env python3
"""
把完整标题字体 scripts/fonts/TovCoreTitle-Bold.full.woff2（build-title-font.py 的产物，生成后拷到这里）
按「常用 / 生僻」切两份，global.css 用 unicode-range 声明：页面上只有用到生僻字时才下载第二份。
常用 = ASCII + 标点 + 界面文字 + 歌名里出现最多的 1500 字（覆盖约 99% 的歌名字符）。
用法（web/ 目录；要 fontTools + brotli）：python3 scripts/split-title-font.py，把打印的 CSS 贴进 global.css
"""
import collections, glob, json, re
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

FULL = Path("scripts/fonts/TovCoreTitle-Bold.full.woff2")
TOP = 1500
cnt = collections.Counter()
for r in json.load(open("dist/search-index.json")):
    cnt.update(r[1])
ui = "".join(Path(p).read_text() for p in glob.glob("src/**/*.astro", recursive=True) + glob.glob("src/**/*.ts", recursive=True))
common = {chr(c) for c in range(0x20, 0x7F)}
common |= set(re.findall(r"[\u2000-\u303f\uff00-\uffef·—…“”‘’]", ui))
common |= set(re.findall(r"[\u4e00-\u9fff]", ui))
common |= {c for c, _ in cnt.most_common(TOP)}
allc = set(TTFont(FULL).getBestCmap().keys())
A = {c for c in common if ord(c) in allc}
B = {chr(u) for u in allc} - A

def build(chars, out):
    font = TTFont(FULL)
    opt = subset.Options(); opt.layout_features = ["*"]; opt.name_IDs = ["*"]
    sub = subset.Subsetter(opt); sub.populate(text="".join(chars)); sub.subset(font)
    font.flavor = "woff2"; font.save(out)
    print(f"{len(chars)} 字 → {out}（{Path(out).stat().st_size // 1024} KB）")

def ranges(chars):
    cps = sorted(ord(c) for c in chars); out = []; s = p = cps[0]
    for c in cps[1:] + [None]:
        if c is not None and c == p + 1: p = c; continue
        out.append(f"U+{s:X}" if s == p else f"U+{s:X}-{p:X}")
        if c is not None: s = p = c
    return ",".join(out)

build(A, "public/fonts/TovCoreTitle-Bold.woff2")
build(B, "public/fonts/TovCoreTitle-Bold-rare.woff2")
Path("scripts/fonts/ranges.css").write_text(
    f"/* 常用字 */\nunicode-range: {ranges(A)};\n/* 生僻字 */\nunicode-range: {ranges(B)};\n")
