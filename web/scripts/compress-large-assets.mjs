import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

// The original URLs are served by Pages Functions. Compress only these two
// unusually large generated files; preserve every original response byte.
export async function compressLargeAssets(directory) {
  const entries = [
    { source: 'app/catalog.json', asset: '__large/catalog.bin' },
    { source: 'top/c/index.html', asset: '__large/top-c.bin' },
  ];
  await mkdir(new URL('__large/', directory), { recursive: true });
  const manifest = [];
  for (const entry of entries) {
    const original = await readFile(new URL(entry.source, directory));
    const compressed = gzipSync(original, { level: 9 });
    if (!gunzipSync(compressed).equals(original)) throw new Error(`Compression verification failed: ${entry.source}`);
    await writeFile(new URL(entry.asset, directory), compressed);
    manifest.push({ ...entry, bytes: original.length, compressedBytes: compressed.length, sha256: createHash('sha256').update(original).digest('hex') });
  }
  await writeFile(new URL('__large/manifest.json', directory), JSON.stringify(manifest));
  for (const entry of entries) await unlink(new URL(entry.source, directory));
  return manifest;
}
