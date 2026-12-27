#!/usr/bin/env node
/**
 * TovCore V2 Corpus Compiler
 * Splits monolithic 16MB catalog.json + 25-40MB evaluations.json + 2.7MB verses.json
 * into:
 *   1. Dictionary-encoded Columnar Hot Index (`dist/corpus/hot-index.<sha8>.json` + `.gz`)
 *   2. 1,024 FNV-1a Hash-Bucketed Detail Shards (`dist/corpus/shards/0..1023.json`)
 *   3. Atomic SHA-256 `dist/corpus/corpus-meta.json` receipt
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const V2_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(V2_ROOT, '..');
const DIST_CORPUS = path.join(V2_ROOT, 'dist', 'corpus');
const SHARD_COUNT = 1024;

function fnv1aShard(songId) {
  let h = 0x811c9dc5;
  for (let i = 0; i < songId.length; i++) {
    h = Math.imul(h ^ songId.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h % SHARD_COUNT;
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function normalizeAsciiAndCjk(raw) {
  if (!raw) return '';
  const lower = String(raw).toLowerCase();
  let out = '';
  for (let i = 0; i < lower.length; i++) {
    const code = lower.charCodeAt(i);
    if ((code >= 48 && code <= 57) || (code >= 97 && code <= 122) || code >= 0x00c0) {
      out += lower[i];
    }
  }
  return out;
}

const SongFlags = {
  LANG_ZH: 0,
  LANG_EN: 1,
  LANG_KO: 2,
  LANG_JA: 3,
  TEMPO_FAST: 1 << 2,
  TEMPO_SLOW: 1 << 3,
  HAS_EVAL: 1 << 4,
  IS_BETHEL: 1 << 5,
  BIBLE_TEXT: 1 << 6,
  YT_USER: 1 << 7,
};

async function loadSourceData() {
  const appDir = path.join(REPO_ROOT, 'web', 'dist', 'app');
  const catPath = path.join(appDir, 'catalog.json');
  const catBinPath = path.join(REPO_ROOT, 'web', 'dist', '__large', 'catalog.bin');
  const evalPath = path.join(appDir, 'evaluations.json');
  const versesPath = path.join(appDir, 'verses.json');

  let catalogRaw;
  if (fs.existsSync(catPath)) {
    catalogRaw = fs.readFileSync(catPath, 'utf8');
  } else if (fs.existsSync(catBinPath)) {
    catalogRaw = zlib.gunzipSync(fs.readFileSync(catBinPath)).toString('utf8');
  } else {
    throw new Error(`Missing source catalog at ${catPath} (or ${catBinPath})`);
  }

  const catalog = JSON.parse(catalogRaw);
  const evalBinPath = path.join(appDir, 'evaluations.bin');
  const evaluationsDoc = fs.existsSync(evalPath)
    ? JSON.parse(fs.readFileSync(evalPath, 'utf8'))
    : fs.existsSync(evalBinPath)
      ? JSON.parse(zlib.gunzipSync(fs.readFileSync(evalBinPath)).toString('utf8'))
      : { evaluations: {} };
  const versesDoc = fs.existsSync(versesPath)
    ? JSON.parse(fs.readFileSync(versesPath, 'utf8'))
    : { verses: {} };
  const addedPath = path.join(REPO_ROOT, 'data', 'song-added.json');
  const songAdded = fs.existsSync(addedPath)
    ? JSON.parse(fs.readFileSync(addedPath, 'utf8'))
    : {};

  return {
    catalog,
    evaluations: evaluationsDoc.evaluations || {},
    verses: versesDoc.verses || {},
    songAdded,
  };
}

async function main() {
  const t0 = performance.now();
  const tmpDir = fs.mkdtempSync(path.join(V2_ROOT, '.tmp-corpus-'));

  const cleanupTmp = () => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  };
  process.on('SIGINT', () => { cleanupTmp(); process.exit(130); });
  process.on('SIGTERM', () => { cleanupTmp(); process.exit(143); });

  try {
    const { catalog, evaluations, verses, songAdded } = await loadSourceData();
    const bethelPlay = Boolean(catalog.bethel_play);

    // 1. Build dictionaries
    const artistMap = new Map();
    const artists = [];
    const artistsEn = [];

    for (const a of catalog.artists || []) {
      const idx = artists.length;
      artistMap.set(a.name, idx);
      artists.push(a.name);
      artistsEn.push(a.en || '');
    }

    const ensureArtist = (name) => {
      const key = name || '未知音乐人';
      let idx = artistMap.get(key);
      if (idx === undefined) {
        idx = artists.length;
        artistMap.set(key, idx);
        artists.push(key);
        artistsEn.push('');
      }
      return idx;
    };

    const channelMap = new Map();
    const channels = [];
    const ensureChannel = (ch) => {
      if (!ch) return -1;
      let idx = channelMap.get(ch);
      if (idx === undefined) {
        idx = channels.length;
        channelMap.set(ch, idx);
        channels.push(ch);
      }
      return idx;
    };

    const themes = (catalog.themes || []).map((t) => ({
      code: t.code,
      zh: t.name,
      en: t.en,
      group: t.group,
      groupEn: t.group_en || t.group,
    }));
    const themeMap = new Map(themes.map((t, idx) => [t.code, idx]));

    const scenes = (catalog.scenes || []).map((s) => ({
      key: s.key,
      zh: s.name,
      en: s.en,
      g: s.g,
    }));

    const books = (catalog.books || []).map((b) => ({
      code: b.code,
      zh: b.name,
      en: b.en,
      count: b.count || 0,
    }));
    const bookMap = new Map(books.map((b, idx) => [b.code, idx]));

    const styles = (catalog.styles || [
      { code: 'hymn', name: '传统圣诗', en: 'Hymn' },
      { code: 'modern_worship', name: '现代敬拜', en: 'Modern Worship' },
      { code: 'ccm', name: '福音流行', en: 'CCM' },
      { code: 'scripture_song', name: '经文诗歌', en: 'Scripture Song' },
      { code: 'children', name: '儿童诗歌', en: 'Children' },
      { code: 'choral', name: '诗班合唱', en: 'Choral' },
    ]).map((st) => ({ code: st.code, zh: st.name, en: st.en }));
    const styleCodeToBitVal = new Map(styles.map((st, i) => [st.code, i + 1]));

    const focusDict = (catalog.focus || [
      { code: 'god', name: '仰望神', en: 'About God' },
      { code: 'dialog', name: '向神倾诉', en: 'To God' },
      { code: 'self', name: '我的心路', en: 'My Journey' },
    ]).map((fc) => ({ code: fc.code, zh: fc.name, en: fc.en }));
    const focusCodeToBitVal = new Map(focusDict.map((fc, i) => [fc.code, i + 1]));
    const eraCodeToBitVal = new Map([
      ['hymn', 1],
      ['classic', 2],
      ['2000s', 3],
      ['2010s', 4],
      ['recent', 5],
    ]);

    const popularNames = (catalog.popular?.[0]?.artists || []);
    const popularArtistIdxs = popularNames
      .map((name) => artistMap.get(name))
      .filter((idx) => idx !== undefined);

    const normArtists = [];
    for (let a = 0; a < artists.length; a++) {
      const name = artists[a] || '';
      const nameEn = artistsEn[a] || '';
      const norm = name.length >= 2 ? normalizeAsciiAndCjk(name) : '';
      const normEn = nameEn.length >= 3 ? normalizeAsciiAndCjk(nameEn) : '';
      if (norm.length >= 2 || normEn.length >= 3) {
        normArtists.push({ idx: a, norm, normEn });
      }
    }
    const artistByAnyName = new Map(artistMap);
    for (let a = 0; a < artistsEn.length; a++) {
      const ne = artistsEn[a];
      if (ne && !artistByAnyName.has(ne)) artistByAnyName.set(ne, a);
    }

    // 2. Initialize 1,024 detail shards
    const shardBuckets = Array.from({ length: SHARD_COUNT }, (_, shard) => ({
      shard,
      songs: {},
      verses: {},
    }));

    const rows = [];
    let evalCount = 0;

    for (const s of catalog.songs || []) {
      const id = String(s.id);
      const ev = evaluations[id];
      const hasEval = Boolean(ev);
      if (hasEval) evalCount++;

      let flags = SongFlags.LANG_ZH;
      if (s.lang === 'en') flags = SongFlags.LANG_EN;
      else if (s.lang === 'ko') flags = SongFlags.LANG_KO;
      else if (s.lang === 'ja') flags = SongFlags.LANG_JA;

      if (s.tempo === 'f') flags |= SongFlags.TEMPO_FAST;
      else if (s.tempo === 's') flags |= SongFlags.TEMPO_SLOW;
      if (hasEval) flags |= SongFlags.HAS_EVAL;
      if (s.bethel) flags |= SongFlags.IS_BETHEL;
      if (s.bible_text) flags |= SongFlags.BIBLE_TEXT;
      if (s.youtube_user) flags |= SongFlags.YT_USER;

      const primaryStyle = s.styles?.[0] || s.style || '';
      const styleVal = styleCodeToBitVal.get(primaryStyle) || 0;
      const focusVal = focusCodeToBitVal.get(s.focus || '') || 0;
      const eraVal = eraCodeToBitVal.get(s.era || '') || 0;
      flags |= (styleVal & 0b111) << 8;
      flags |= (focusVal & 0b11) << 11;
      flags |= (eraVal & 0b111) << 13;

      const isBlockedBethel = Boolean(s.bethel) && !bethelPlay;
      const audioId = isBlockedBethel ? '' : String(s.audio_id || '');
      const ytId = isBlockedBethel ? '' : String(s.youtube || '');
      const channelIdx = ytId ? ensureChannel(s.youtube_channel || '') : -1;

      const scoreRaw = typeof s.score === 'number' ? s.score : typeof ev?.score === 'number' ? ev.score : null;
      const scoreDeci = scoreRaw != null ? Math.round(scoreRaw * 10) : -1;

      const themeIdxs = (s.themes || [])
        .map((code) => themeMap.get(code))
        .filter((idx) => idx !== undefined);
      const bookIdxs = (s.books || [])
        .map((code) => bookMap.get(code))
        .filter((idx) => idx !== undefined);

      const title = String(s.title || '');
      const titleEn = String(s.title_en || ev?.en?.title_en || '');
      const extraTerms = [s.alt_title, s.original_title, s.work]
        .filter((x) => x && x !== title && x !== titleEn)
        .join('');
      const altSearch = normalizeAsciiAndCjk(extraTerms);

      rows.push([
        id,
        title,
        titleEn,
        ensureArtist(s.artist),
        scoreDeci,
        flags,
        audioId,
        ytId,
        channelIdx,
        themeIdxs,
        bookIdxs,
        altSearch,
      ]);

      // Populate cold detail shard
      const bucketIdx = fnv1aShard(id);
      const bucket = shardBuckets[bucketIdx];

      const meta = {};
      if (s.alt_title) meta.altTitle = s.alt_title;
      if (s.lyricist) meta.lyricist = s.lyricist;
      if (s.composer) meta.composer = s.composer;
      if (s.translator) meta.translator = s.translator;
      if (s.year) meta.year = s.year;
      if (s.publisher) meta.publisher = s.publisher;
      if (s.albums?.length) meta.albums = s.albums;
      if (s.scripture?.length) meta.scripture = s.scripture;
      if (s.scenes?.length) meta.scenes = s.scenes;
      if (s.era) meta.era = s.era;
      if (s.bethel) meta.bethel = s.bethel;
      if (s.bethel_en) meta.bethelEn = s.bethel_en;
      if (s.bible_text) meta.bibleText = s.bible_text;
      if (s.performers?.length) meta.performers = s.performers;

      const evalPayload = ev
        ? {
            score: typeof ev.score === 'number' ? ev.score : typeof s.score === 'number' ? s.score : (ev.theology ?? 0) * 2,
            rubricVersion: String(ev.rubricVersion || '2.0'),
            sub: ev.sub,
            summary: ev.summary || '',
            biblicalReason: ev.biblicalReason,
            focusReason: ev.focusReason,
            clarityReason: ev.clarityReason,
            focusQuestions: ev.focusQuestions,
            hits: ev.hits,
            scriptureRefs: ev.scriptureRefs,
            contentTags: ev.contentTags,
            en: ev.en ?? null,
          }
        : undefined;

      if (evalPayload || Object.keys(meta).length > 0) {
        bucket.songs[id] = {
          ...(evalPayload ? { eval: evalPayload } : {}),
          ...(Object.keys(meta).length > 0 ? { meta } : {}),
        };
      }

      // Attach referenced Bible verses directly into this shard for 1-RTT detail loading
      const refs = new Set([...(s.scripture || []), ...(ev?.scriptureRefs || [])]);
      for (const ref of refs) {
        if (verses[ref] && !bucket.verses[ref]) {
          bucket.verses[ref] = verses[ref];
        }
      }
    }

    const generatedAt = new Date().toISOString();
    const activeAdded = {};
    for (const r of rows) {
      const sid = r[0];
      if (songAdded[sid]) activeAdded[sid] = String(songAdded[sid]);
    }
    const channelToArtistIdx = new Array(channels.length).fill(-1);
    for (let c = 0; c < channels.length; c++) {
      const chRaw = channels[c] || '';
      if (!chRaw) continue;
      const exactIdx = artistByAnyName.get(chRaw);
      if (exactIdx !== undefined) {
        channelToArtistIdx[c] = exactIdx;
        continue;
      }
      const chNorm = normalizeAsciiAndCjk(chRaw);
      let bestIdx = -1;
      let bestLen = 0;
      for (const cand of normArtists) {
        if (cand.norm.length >= 2 && chNorm.includes(cand.norm) && cand.norm.length > bestLen) {
          bestIdx = cand.idx;
          bestLen = cand.norm.length;
        } else if (cand.normEn.length >= 4 && chNorm.includes(cand.normEn) && cand.normEn.length > bestLen) {
          bestIdx = cand.idx;
          bestLen = cand.normEn.length;
        }
      }
      channelToArtistIdx[c] = bestIdx;
    }
    const hotIndex = {
      schemaVersion: 2,
      generatedAt,
      bethelPlay,
      dicts: {
        artists,
        artistsEn,
        channels,
        themes,
        scenes,
        books,
        styles,
        focus: focusDict,
      },
      popularArtistIdxs,
      channelToArtistIdx,
      aliases: catalog.aliases || {},
      added: activeAdded,
      rows,
    };

    // Build compact OTA delta (`catalog-delta.json`) for songs added >= 2026-11-01 (post O-200 baseline)
    const DELTA_SINCE = '2026-11-01';
    const deltaArtistMap = new Map();
    const deltaArtists = [];
    const deltaArtistsEn = [];
    const deltaChannelMap = new Map();
    const deltaChannels = [];
    const deltaAdded = {};
    const deltaRows = [];
    const deltaDetails = {};
    const deltaVerses = {};
    const deltaIdSet = new Set();

    for (const r of rows) {
      const sid = r[0];
      const ad = activeAdded[sid];
      if (!ad || ad < DELTA_SINCE) continue;
      deltaIdSet.add(sid);
      deltaAdded[sid] = ad;
      const origAIdx = r[3];
      const aName = artists[origAIdx] || '未知音乐人';
      let daIdx = deltaArtistMap.get(aName);
      if (daIdx === undefined) {
        daIdx = deltaArtists.length;
        deltaArtistMap.set(aName, daIdx);
        deltaArtists.push(aName);
        deltaArtistsEn.push(artistsEn[origAIdx] || '');
      }
      let dcIdx = -1;
      if (r[8] >= 0) {
        const cName = channels[r[8]] || '';
        if (cName) {
          dcIdx = deltaChannelMap.get(cName);
          if (dcIdx === undefined) {
            dcIdx = deltaChannels.length;
            deltaChannelMap.set(cName, dcIdx);
            deltaChannels.push(cName);
          }
        }
      }
      deltaRows.push([
        r[0], r[1], r[2], daIdx, r[4], r[5], r[6], r[7], dcIdx, r[9], r[10], r[11],
      ]);
      const shardEntry = shardBuckets[fnv1aShard(sid)]?.songs?.[sid];
      if (shardEntry) {
        const { eval: _eval, ...lite } = shardEntry;
        if (Object.keys(lite).length > 0) deltaDetails[sid] = lite;
        for (const ref of shardEntry.meta?.scripture || []) {
          if (verses[ref]) deltaVerses[ref] = verses[ref];
        }
      }
    }
    const deltaAliases = {};
    for (const [k, v] of Object.entries(catalog.aliases || {})) {
      if (deltaIdSet.has(String(v))) deltaAliases[k] = String(v);
    }
    const catalogDelta = {
      schemaVersion: 2,
      generatedAt,
      since: DELTA_SINCE,
      dicts: {
        artists: deltaArtists,
        artistsEn: deltaArtistsEn,
        channels: deltaChannels,
      },
      aliases: deltaAliases,
      added: deltaAdded,
      rows: deltaRows,
      details: deltaDetails,
      verses: deltaVerses,
    };

    const hotIndexJson = Buffer.from(JSON.stringify(hotIndex), 'utf8');
    const hotIndexGz = zlib.gzipSync(hotIndexJson, { level: 9 });
    const hotSha = sha256Hex(hotIndexJson);
    const hotShortSha = hotSha.slice(0, 10);
    const hotFilename = `hot-index.${hotShortSha}.json`;

    const shardsTmpDir = path.join(tmpDir, 'shards');
    fs.mkdirSync(shardsTmpDir, { recursive: true });

    fs.writeFileSync(path.join(tmpDir, hotFilename), hotIndexJson);
    fs.writeFileSync(path.join(tmpDir, `${hotFilename}.gz`), hotIndexGz);
    // Stable alias for local file:// / WebView boot
    fs.writeFileSync(path.join(tmpDir, 'hot-index.json'), hotIndexJson);
    fs.writeFileSync(path.join(tmpDir, 'catalog-delta.json'), JSON.stringify(catalogDelta));

    let totalShardBytes = 0;
    const deflatedBlocks = new Array(SHARD_COUNT + 1);
    for (let i = 0; i < SHARD_COUNT; i++) {
      // Online standalone shard keeps referenced verses inline for 1-RTT network fetch
      const onlineBuf = Buffer.from(JSON.stringify(shardBuckets[i]), 'utf8');
      totalShardBytes += onlineBuf.length;
      fs.writeFileSync(path.join(shardsTmpDir, `${i}.json`), onlineBuf);

      // Offline pack deduplicates verses globally into bucket #1024 (3x smaller pack!)
      const dedupedBucket = { shard: i, songs: shardBuckets[i].songs, verses: {} };
      deflatedBlocks[i] = zlib.deflateRawSync(Buffer.from(JSON.stringify(dedupedBucket), 'utf8'), { level: 9 });
    }
    // Bucket #1024 stores the entire bilingual Bible verse dictionary once!
    deflatedBlocks[SHARD_COUNT] = zlib.deflateRawSync(Buffer.from(JSON.stringify(verses), 'utf8'), { level: 9 });

    // Build TOVPACK2 single-file compressed dictionary (`tovcore-offline.pack`)
    const PACK_BUCKETS = SHARD_COUNT + 1;
    const dirHeaderLen = 16 + PACK_BUCKETS * 8;
    let totalDeflatedBytes = 0;
    for (const b of deflatedBlocks) totalDeflatedBytes += b.length;

    const packBuf = Buffer.allocUnsafe(dirHeaderLen + totalDeflatedBytes);
    packBuf.write('TOVPACK2', 0, 8, 'ascii');
    packBuf.writeUInt32LE(PACK_BUCKETS, 8);
    packBuf.writeUInt32LE(0, 12);

    let cursor = dirHeaderLen;
    for (let i = 0; i < PACK_BUCKETS; i++) {
      const blk = deflatedBlocks[i];
      const entryPos = 16 + i * 8;
      packBuf.writeUInt32LE(cursor, entryPos);
      packBuf.writeUInt32LE(blk.length, entryPos + 4);
      blk.copy(packBuf, cursor);
      cursor += blk.length;
    }

    const packSha = sha256Hex(packBuf);
    const packFilename = `tovcore-offline.${packSha.slice(0, 10)}.pack`;
    fs.writeFileSync(path.join(tmpDir, packFilename), packBuf);
    fs.writeFileSync(path.join(tmpDir, 'tovcore-offline.pack'), packBuf);
    fs.writeFileSync(path.join(tmpDir, 'pack-dir.bin'), packBuf.subarray(0, dirHeaderLen));
    const estAvgShardGzBytes = Math.round(totalDeflatedBytes / SHARD_COUNT);

    const meta = {
      schemaVersion: 2,
      generatedAt,
      hotIndex: {
        filename: hotFilename,
        sha256: hotSha,
        bytes: hotIndexJson.length,
        gzipBytes: hotIndexGz.length,
        songCount: rows.length,
        evalCount,
      },
      detailShards: {
        shardCount: SHARD_COUNT,
        totalRawBytes: totalShardBytes,
        avgRawBytes: Math.round(totalShardBytes / SHARD_COUNT),
        avgGzipBytes: estAvgShardGzBytes,
      },
      offlinePack: {
        filename: packFilename,
        sha256: packSha,
        bytes: packBuf.length,
      },
    };
    fs.writeFileSync(path.join(tmpDir, 'corpus-meta.json'), JSON.stringify(meta, null, 2));

    // Atomic swap into dist/corpus (preserve previous until ready)
    fs.mkdirSync(path.dirname(DIST_CORPUS), { recursive: true });
    const oldBackup = `${DIST_CORPUS}.prev-${Date.now()}`;
    if (fs.existsSync(DIST_CORPUS)) {
      fs.renameSync(DIST_CORPUS, oldBackup);
    }
    fs.renameSync(tmpDir, DIST_CORPUS);
    if (fs.existsSync(oldBackup)) {
      fs.rmSync(oldBackup, { recursive: true, force: true });
    }

    const elapsedMs = Math.round(performance.now() - t0);
    console.log(
      `[V2 Corpus] Compiled ${rows.length.toLocaleString()} songs + ${evalCount.toLocaleString()} evaluations into ${SHARD_COUNT} shards in ${elapsedMs}ms`,
    );
    console.log(
      `[V2 Corpus] Hot Index: ${(hotIndexJson.length / 1024 / 1024).toFixed(2)} MB raw -> ${(hotIndexGz.length / 1024 / 1024).toFixed(2)} MB gzip (vs V1 16.29 MB catalog + 24.79 MB evaluations)`,
    );
    console.log(
      `[V2 Corpus] Avg Detail Shard: ${(meta.detailShards.avgRawBytes / 1024).toFixed(1)} KB raw (~${(estAvgShardGzBytes / 1024).toFixed(1)} KB deflated)`,
    );
    console.log(
      `[V2 Corpus] One-Click Full Offline Pack (TOVPACK2): ${(meta.offlinePack.bytes / 1024 / 1024).toFixed(2)} MB (SHA-256: ${meta.offlinePack.sha256.slice(0, 12)}…)`,
    );
  } finally {
    cleanupTmp();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
