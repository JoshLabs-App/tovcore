import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passage } from '../src/lib/scripture.ts';

// Private ops data is not in the public repo; data-dependent tests skip there.
import { existsSync as __existsSync } from 'node:fs';
const MISSING_PRIVATE_DATA = !__existsSync(new URL('../../data/bible/cuv-simp.json', import.meta.url));


test('passage collapses CUV merged-verse markers and expands range', { skip: MISSING_PRIVATE_DATA }, () => {
  const eph13 = passage('以弗所书 6:1-3');
  assert.ok(eph13);
  assert.deepEqual(
    eph13.zh.map(([k]) => k),
    ['1', '2-3'],
  );
  assert.ok(!eph13.zh.some(([, t]) => t.includes('并于上节')));

  const eph3 = passage('以弗所书 6:3');
  assert.ok(eph3);
  assert.equal(eph3.zh[0]?.[0], '2-3');
  assert.match(eph3.zh[0]?.[1] ?? '', /孝敬父母/);
  assert.deepEqual(
    eph3.en.map(([k]) => k),
    ['2', '3'],
  );

  const psa8 = passage('诗篇 8:6-8');
  assert.ok(psa8);
  assert.deepEqual(
    psa8.zh.map(([k]) => k),
    ['6-8'],
  );
});
