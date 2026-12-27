/**
 * TovCore V2 — `TOVP2` Dictionary-Style Compressed Block Pack (`.mdx` / Pleco Pattern)
 *
 * Binary Layout:
 *   Bytes 0..7    : ASCII Magic "TOVPACK2"
 *   Bytes 8..11   : uint32 LE bucketCount (1024)
 *   Bytes 12..15  : uint32 LE reserved (0)
 *   Bytes 16..(16 + bucketCount * 8 - 1):
 *     For each bucket i in 0..bucketCount-1:
 *       uint32 LE byteOffset (from start of file)
 *       uint32 LE byteLength (deflate-raw compressed bytes)
 *   Data Region   : Concatenated deflate-raw compressed JSON blocks
 *
 * Properties:
 *   - Single file download (1 HTTP GET, zero 1024-request overhead, resumable Range support).
 *   - Stays compressed on disk / IndexedDB Blob (zero unzip space bloat, < 1MB RAM).
 *   - O(1) random access: reading any song decompresses only its ~15KB block in < 0.5ms.
 */
import type { DetailShardFileV2 } from './protocol.ts';

export const TOVPACK_MAGIC = 'TOVPACK2';
export const TOVPACK_HEADER_FIXED = 16;

export interface PackDirectory {
  bucketCount: number;
  offsets: Uint32Array;
  lengths: Uint32Array;
}

export function parsePackHeader(headerBytes: Uint8Array): PackDirectory {
  if (headerBytes.byteLength < TOVPACK_HEADER_FIXED) {
    throw new Error('TOVPACK2 header too short');
  }
  const magic = new TextDecoder().decode(headerBytes.subarray(0, 8));
  if (magic !== TOVPACK_MAGIC) {
    throw new Error(`Invalid pack magic: ${magic}`);
  }
  const dv = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
  const bucketCount = dv.getUint32(8, true);
  const needed = TOVPACK_HEADER_FIXED + bucketCount * 8;
  if (headerBytes.byteLength < needed) {
    throw new Error(`TOVPACK2 directory truncated: need ${needed}, got ${headerBytes.byteLength}`);
  }
  const offsets = new Uint32Array(bucketCount);
  const lengths = new Uint32Array(bucketCount);
  for (let i = 0; i < bucketCount; i++) {
    const pos = TOVPACK_HEADER_FIXED + i * 8;
    offsets[i] = dv.getUint32(pos, true);
    lengths[i] = dv.getUint32(pos + 4, true);
  }
  return { bucketCount, offsets, lengths };
}

export async function inflateRawBytes(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  void writer.write(compressed as unknown as BufferSource);
  void writer.close();
  const res = new Response(ds.readable);
  return new Uint8Array(await res.arrayBuffer());
}

export async function readBucketFromPackBlob(
  packBlob: Blob,
  dir: PackDirectory,
  bucketIdx: number,
): Promise<DetailShardFileV2> {
  if (bucketIdx < 0 || bucketIdx >= dir.bucketCount) {
    throw new Error(`Bucket index out of range: ${bucketIdx}`);
  }
  const offset = dir.offsets[bucketIdx]!;
  const length = dir.lengths[bucketIdx]!;
  const slice = packBlob.slice(offset, offset + length);
  const compressed = new Uint8Array(await slice.arrayBuffer());
  const raw = await inflateRawBytes(compressed);
  const text = new TextDecoder().decode(raw);
  return JSON.parse(text) as DetailShardFileV2;
}
