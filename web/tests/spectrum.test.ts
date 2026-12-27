// 光谱：没出处 / 编辑判断的音乐人按票加权（D-376 补 14，同 iOS testSpectrumCrowd / 安卓 spectrumCrowd）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crowdLean } from '../src/lib/spectrum.ts';

test('默认中间 50，1 票只偏一点，净多 2 票换段，两边对称', () => {
  assert.deepEqual(crowdLean(0, 0), { band: 'mid', score: 50 });
  assert.equal(crowdLean(1, 0).band, 'mid');
  assert.equal(crowdLean(0, 1).band, 'mid');
  assert.equal(crowdLean(2, 0).band, 'cha');
  assert.equal(crowdLean(0, 2).band, 'con');
  assert.equal(crowdLean(3, 2).band, 'mid');
  assert.ok(crowdLean(20, 0).score > crowdLean(2, 0).score);
  assert.ok(crowdLean(0, 20).score < crowdLean(0, 2).score);
});
