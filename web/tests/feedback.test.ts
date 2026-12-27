import { test } from 'node:test';
import assert from 'node:assert/strict';
import { screenshotUrl } from '../src/lib/feedback.ts';
test('screenshots only allow JPEGs in the existing upload namespace', () => {
  const path = 'originals/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/abc123xyz789.jpg';
  assert.equal(screenshotUrl(path), `https://dl.tovcore.com/${path}`);
  for (const bad of ['javascript:alert(1)', 'https://evil.example/a.jpg', path + '?x=1', path.replace('.jpg', '.svg'), path.replace('abc123xyz789', '../abc123xyz789'), '']) assert.equal(screenshotUrl(bad), null);
});
