import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchingTranslation, type EvalEn, type EvalTranslation } from '../src/lib/evaluation-translation.ts';

const zh: EvalEn = {
  summary: '赞美 “神” 🕊️\n下一行',
  biblical_reason: 'God\'s "mercy"',
  clarity_reason: '清楚\t明白',
  focus_reason: '对准\\主',
  focus_questions: {
    q1_final_object: '神',
    q2_role_of_I: '敬拜',
    q3_source_of_hope: '恩典',
    q4_remove_god_test: '失去焦点',
  },
  hits: [{ code: 'R1', why: '救赎\r\n' }, { code: 'R3', why: '喜乐' }],
};

const en: EvalEn = {
  summary: 'A hymn of praise',
  biblical_reason: 'Scriptural',
  clarity_reason: 'Clear',
  focus_reason: 'God-centered',
  focus_questions: {
    q1_final_object: 'God',
    q2_role_of_I: 'Worship',
    q3_source_of_hope: 'Grace',
    q4_remove_god_test: 'No focus',
  },
  hits: [{ code: 'R1', why: 'Redemption' }, { code: 'R3', why: 'Joy' }],
};

// Python hashlib.sha1(json.dumps(translate_eval_zh.source(ev),
// ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12].
const englishCache: EvalTranslation = { ...en, src_hash: 'd64bdacd1dc6', codes: ['R1', 'R3'] };
const chineseCache: EvalTranslation = { ...zh, src_hash: '3ae445b7997f' };

test('matches Python’s sorted JSON hash and accepts both translation directions', () => {
  assert.strictEqual(matchingTranslation(englishCache, zh), englishCache);
  assert.strictEqual(matchingTranslation(chineseCache, en), chineseCache);
});

test('rejects a missing or incorrect source hash and changed source prose', () => {
  assert.equal(matchingTranslation({ ...englishCache, src_hash: undefined }, zh), null);
  assert.equal(matchingTranslation({ ...englishCache, src_hash: chineseCache.src_hash }, zh), null);
  assert.equal(matchingTranslation(englishCache, { ...zh, summary: zh.summary + '。' }), null);
});

test('rejects incorrect hit order or count with a matching source hash', () => {
  assert.equal(matchingTranslation({ ...englishCache, hits: [...en.hits].reverse() }, zh), null);
  assert.equal(matchingTranslation({ ...englishCache, hits: en.hits.slice(0, 1) }, zh), null);
});

test('rejects empty or misordered optional codes with matching hits and source hash', () => {
  assert.equal(matchingTranslation({ ...englishCache, codes: [] }, zh), null);
  assert.equal(matchingTranslation({ ...englishCache, codes: ['R3', 'R1'] }, zh), null);
});
