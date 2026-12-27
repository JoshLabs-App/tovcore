import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readScoreReleases } from '../src/lib/score-releases.ts';
import { evaluationBindingHash, evaluationSourceHash } from '../src/lib/evaluation-translation.ts';

function fixture(run: (root: string, release: any, write: (rel: string, value: unknown) => Buffer) => void, id = 'z1') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tovcore-score-release-'));
  const write = (rel: string, value: unknown) => {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const raw = Buffer.from(JSON.stringify(value));
    fs.writeFileSync(target, raw);
    return raw;
  };
  const sha = (raw: Buffer) => createHash('sha256').update(raw).digest('hex');
  const evaluation = { summary: '已审', hits: [], biblical_reason: '', clarity_reason: '', focus_reason: '',
    focus_questions: { q1_final_object: '', q2_role_of_I: '', q3_source_of_hope: '', q4_remove_god_test: '' } };
  const binding = evaluationBindingHash(id, 'v33-codex-tight', 'zh', evaluation);
  const raw = write(`trial/results-local/v33-codex-tight/${id}.json`, {
    id, total: 7.6, meta: { lyrics_hash: 'lyrics', output_language: 'zh' }, evaluation,
  });
  const translated = write(`data/i18n/eval-en/${id}.json`, {
    ...evaluation, summary: 'Reviewed', source_dir: 'v33-codex-tight', target_language: 'en',
    source_language: 'zh', src_hash: evaluationSourceHash(evaluation), source_binding_hash: binding,
  });
  const release = { version: 1, status: 'approved', source_dir: 'v33-codex-tight', count: 1, entries: [{
    id, score_sha256: sha(raw), translation_sha256: sha(translated), lyrics_hash: 'lyrics',
    target_language: 'en', source_binding_hash: binding,
  }] };
  write('data/score-releases/batch.json', release);
  try { run(root, release, write); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('publishes only exact approved scores with their reviewed translation', () => fixture((root, _, write) => {
  write('trial/results-local/v33-codex-tight/unreviewed.json', { id: 'unreviewed', total: 10 });
  const scores = readScoreReleases(root);
  assert.deepEqual([...scores.keys()], ['z1']);
  assert.equal(scores.get('z1').total, 7.6);
  assert.equal(scores.get('z1').v33, true);
}));

test('fails closed when score or translation bytes change after approval', () => {
  fixture((root, _, write) => {
    write('trial/results-local/v33-codex-tight/z1.json', { id: 'z1', total: 10 });
    assert.throws(() => readScoreReleases(root), /changed/);
  });
  fixture((root, _, write) => {
    write('data/i18n/eval-en/z1.json', { summary: 'Stale source' });
    assert.throws(() => readScoreReleases(root), /changed/);
  });
});

test('rejects unapproved, incomplete, unsafe and conflicting release entries', () => {
  for (const change of [
    (r: any) => { r.status = 'pending'; },
    (r: any) => { r.count = 2; },
    (r: any) => { r.source_dir = '../other'; },
    (r: any) => { r.entries[0].id = '../z1'; },
    (r: any) => { r.entries[0].source_binding_hash = null; },
    (r: any) => { r.entries.push(r.entries[0]); r.count = 2; },
  ]) fixture((root, release, write) => {
    change(release);
    write('data/score-releases/batch.json', release);
    assert.throws(() => readScoreReleases(root));
  });
});

test('catalog aliases retain the reviewed score identity and reject unrelated aliases', () => {
  fixture((root, release, write) => {
    release.entries[0].catalog_id = 'yt-demo';
    write('data/score-releases/batch.json', release);
    const score = readScoreReleases(root).get('zyt-demo');
    assert.equal(score.id, 'zyt-demo');
    assert.equal(score.releaseCatalogId, 'yt-demo');
    release.entries[0].catalog_id = 'yt-other';
    write('data/score-releases/batch.json', release);
    assert.throws(() => readScoreReleases(root), /Invalid release entry/);
  }, 'zyt-demo');
});

test('recomputes source binding even if both manifest and translation contain the same fabricated hash', () => {
  fixture((root, release, write) => {
    const record = JSON.parse(fs.readFileSync(path.join(root, 'data/i18n/eval-en/z1.json'), 'utf8'));
    record.source_binding_hash = '0'.repeat(64);
    const raw = write('data/i18n/eval-en/z1.json', record);
    release.entries[0].source_binding_hash = record.source_binding_hash;
    release.entries[0].translation_sha256 = createHash('sha256').update(raw).digest('hex');
    write('data/score-releases/batch.json', release);
    assert.throws(() => readScoreReleases(root), /binding differs/);
  });
});
