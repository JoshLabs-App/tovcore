#!/usr/bin/env python3
"""D-365：列出三端代码里带中文、但没包在 L() / t() / h() / ia() / zh= 里的字符串字面量。
数据表（中英成对的元组）、正则、日志会误报；看新增的那几行就行。
用法：python3 scripts/i18n-leak-scan.py"""
import re,sys,pathlib
# 找字符串字面量里带中文、但不在 L( / t( / h( / T zh= / ia( 调用里的

cjk=re.compile(r'[一-鿿]')
strlit=re.compile(r'"((?:[^"\\\n]|\\.)*)"|\'((?:[^\'\\\n]|\\.)*)\'|`((?:[^`\\]|\\.)*)`')
import os
os.chdir(pathlib.Path(__file__).resolve().parent.parent)
for root,exts in (('ios/TovCore',['swift']),('android/app/src/main/java',['kt']),('web/src/scripts',['ts'])):
    for p in pathlib.Path(root).rglob('*'):
        if p.suffix[1:] not in exts or 'Tests' in str(p) or 'test' in p.name.lower(): continue
        for i,line in enumerate(p.read_text(errors='ignore').splitlines(),1):
            s=line.strip()
            if s.startswith(('//','///','*','/*','#')): continue
            code=re.sub(r'\s//\s.*$','',line)
            for m in strlit.finditer(code):
                v=next(g for g in m.groups() if g is not None)
                if not cjk.search(v): continue
                pre=code[:m.start()]
                # 在翻译调用里：前面最近的未闭合 ( 前是 L / t / h / tr / ia / T
                depth=0;j=len(pre)-1;fn=''
                while j>=0:
                    c=pre[j]
                    if c==')':depth+=1
                    elif c=='(':
                        if depth==0:
                            fn=re.search(r'([A-Za-z_]\w*)\s*$',pre[:j]); fn=fn.group(1) if fn else ''; break
                        depth-=1
                    j-=1
                if fn in ('L','t','h','tr','ia','Lt','i18n','lt'): continue
                if re.search(r'zh\s*[=:]\s*$',pre): continue
                print(f'{p}:{i}: {s[:140]}')
