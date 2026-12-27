import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayLyrics, bilingualChunks } from '../src/scripts/bilingual-lyrics.ts';
const en = {kind:'original',lang:'en',body:'First line\nAgain\n\nAgain'};
const zh = {kind:'translation',lang:'zh-Hans',note:'中文参考译文，保留英文原词。',body:'第一行\n再次\n\n再次'};
test('either language shows English then Chinese, retaining repeats and stanza breaks without mutating records', () => {
  const before=JSON.stringify([en,zh]);
  for (const selected of [en,zh]) assert.equal(displayLyrics([en,zh],selected),'First line\n第一行\nAgain\n再次\n\nAgain\n再次');
  assert.equal(JSON.stringify([en,zh]),before);
});
test('mismatched lines preserve both complete texts without false alignment', () => {
  const bad={...zh,body:'第一行'};
  assert.equal(displayLyrics([en,bad],bad),en.body+'\n\n第一行');
});
test('unrelated adaptations, hidden translations and lone originals remain unchanged',()=>{
  const other={...zh,kind:'adaptation'};
  assert.equal(displayLyrics([en,other],other),other.body);
  assert.equal(displayLyrics([en,{...zh,status:'hidden'}],en),en.body);
  assert.equal(displayLyrics([en],en),en.body);
});

test('radio and TV keep pairs intact across long stanzas and translated headings', () => {
 const body = 'Chorus\n副歌\n' + Array.from({length: 7}, (_,i) => `Line ${i}\n第${i}行`).join('\n');
 assert.equal(bilingualChunks(body)?.length,8);
 assert.deepEqual(bilingualChunks(body)?.[7],['Line 6','第6行']);
});
