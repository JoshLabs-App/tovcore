import assert from 'node:assert/strict';
import test from 'node:test';
import { isTvPin, newTvPin, pinAutoConnectDelayMs, TV_PIN_LEN } from '../src/lib/tv-pin.ts';

test('遥控码：新生成的是 6 位、首位不为 0；4 位（旧电视页）和 6 位都认，其余不认', () => {
  for (let i = 0; i < 2000; i++) {
    const p = newTvPin();
    assert.equal(p.length, TV_PIN_LEN);
    assert.ok(/^[1-9]\d{5}$/.test(p), p);
    assert.ok(isTvPin(p));
  }
  assert.ok(isTvPin('1234'));
  assert.ok(isTvPin('0042'));
  assert.ok(isTvPin('123456'));
  for (const bad of ['', '123', '12345', '1234567', 'abcd', '12 34', '１２３４', null, undefined, 1234]) assert.ok(!isTvPin(bad), String(bad));
});

test('遥控码：随机性——2000 个新码里重复很少', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) seen.add(newTvPin());
  assert.ok(seen.size > 1990, `only ${seen.size} unique`);
});

test('输入框自动连接：6 位立刻连，4 位等一下（还可能在输后两位），其余不连', () => {
  assert.equal(pinAutoConnectDelayMs(6), 0);
  assert.ok((pinAutoConnectDelayMs(4) ?? 0) >= 800);
  for (const n of [0, 1, 2, 3, 5, 7]) assert.equal(pinAutoConnectDelayMs(n), null);
});
