import { test } from 'node:test';
import assert from 'node:assert/strict';
import { authorHtml, scoreListHtml } from '../src/scripts/original-render.ts';

const MEDIA = 'https://dl.tovcore.com/';
const toUrl = (p: string) => MEDIA + p;
const label = (n: number) => `歌谱 ${n}`;

/** 把输出里的标签和属性拆出来（值里不应再出现引号，转义后引号只会以实体形式出现在值里） */
function tags(html: string) {
  const out: Array<{ tag: string; attrs: Record<string, string> }> = [];
  for (const m of html.matchAll(/<([a-z]+)((?:\s+[a-z-]+="[^"<>]*")*)\s*\/?>/g)) {
    const attrs: Record<string, string> = {};
    for (const a of m[2]!.matchAll(/([a-z-]+)="([^"]*)"/g)) attrs[a[1]!] = a[2]!;
    out.push({ tag: m[1]!, attrs });
  }
  return out;
}

test('M13 歌谱列表：路径带引号、尖括号时输出里不出现可执行的标签或事件属性', () => {
  const evil = [
    'originals/u/a" onerror="alert(1)',
    'originals/u/a"><script>alert(1)</script>.pdf',
    "originals/u/a' onload='x",
    'originals/u/<img src=x onerror=alert(1)>.png',
  ];
  const html = scoreListHtml(evil, 'T"><b>', toUrl, label);
  // 没有 script / b 标签，也没有脚本事件属性；只出现预期的 a、img 两种标签
  assert.ok(!/<script|<b>|<\/script/i.test(html), html);
  const found = tags(html);
  assert.deepEqual([...new Set(found.map((x) => x.tag))].sort(), ['a', 'img']);
  for (const { attrs } of found) {
    for (const k of Object.keys(attrs)) assert.ok(['href', 'target', 'rel', 'src', 'alt', 'loading', 'decoding', 'class'].includes(k), `出现了不该有的属性 ${k}`);
  }
  // 原始的引号和尖括号一个都不在属性值里（输出里的 < 只用来开合预期标签）
  assert.equal((html.match(/</g) ?? []).length, found.length + (html.match(/<\/a>/g) ?? []).length);
});

test('M13 歌谱列表：正常路径照旧输出（PDF 只放链接，图片放缩略图）', () => {
  const html = scoreListHtml(['originals/u/abcdefghij12.pdf', 'originals/u/abcdefghij13.png'], '标题', toUrl, label);
  const found = tags(html);
  assert.equal(found.length, 3);
  assert.deepEqual(found[0]!.attrs, { class: 'btn', href: MEDIA + 'originals/u/abcdefghij12.pdf', target: '_blank', rel: 'noopener' });
  assert.equal(found[1]!.attrs.href, MEDIA + 'originals/u/abcdefghij13.png');
  assert.equal(found[2]!.tag, 'img');
  assert.equal(found[2]!.attrs.src, MEDIA + 'originals/u/abcdefghij13.png');
  assert.ok(html.includes('歌谱 1（PDF）'));
});

test('M13 作者署名：名字和主页码带引号、尖括号时被转义；正常署名照旧', () => {
  const bad = authorHtml('<img src=x onerror=1>', '1" onmouseover="x');
  assert.ok(!/<img|onmouseover="/.test(bad), bad);
  assert.deepEqual(tags(bad).map((x) => x.tag), ['a']);
  assert.equal(authorHtml('小明', '100001'), '<a href="/u/100001">小明</a>');
  assert.equal(authorHtml('小明', null), '小明');
});
