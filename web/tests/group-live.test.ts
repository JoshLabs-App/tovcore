import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeTargetPos,
  DRIFT_DEADBAND_SEC,
  evaluateMemberDrift,
  extractGroupCodeFromUrl,
  findActiveLyricIndex,
  parseGroupLyrics,
  SEEK_COOLDOWN_MS,
  SEEK_LEAD_SEC,
  type GroupPlaybackState,
} from '../src/lib/group-sync-math.ts';
import {
  buildGroupQrMatrix,
  formatGroupCopyText,
  POSTER_HEIGHT,
  POSTER_WIDTH,
  QR_QUIET_ZONE_MODULES,
} from '../src/lib/group-poster.ts';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '..');

function makePlayingState(posSec: number, durSec = 240): GroupPlaybackState {
  return {
    rev: 3,
    trackIdx: 0,
    songId: 'yt:dQw4w9WgXcQ',
    sourceKind: 'youtube',
    vid: 'dQw4w9WgXcQ',
    status: 'playing',
    posSec,
    durSec,
  };
}

test('computeTargetPos relies strictly on monotonic performance.now() delta + DO elapsedMs and ignores Date.now() clock skew', () => {
  const state = makePlayingState(30, 200);
  const realDateNow = Date.now;
  try {
    // Simulate +5000ms wall-clock jump on phone
    Date.now = () => 1_900_000_005_000;
    const t1 = computeTargetPos(state, 500, 10_000, 12_000);
    // Simulate -5000ms wall-clock jump on phone
    Date.now = () => 1_899_999_995_000;
    const t2 = computeTargetPos(state, 500, 10_000, 12_000);

    assert.equal(t1, t2, 'System Date.now() skew must have zero effect on target position');
    // 30s + (500ms + 2000ms)/1000 + 0.15s network compensation = 32.65s
    assert.ok(Math.abs(t1 - 32.65) < 1e-6);

    const pausedState: GroupPlaybackState = { ...state, status: 'paused', posSec: 42.5 };
    assert.equal(computeTargetPos(pausedState, 5000, 10_000, 25_000), 42.5);
  } finally {
    Date.now = realDateNow;
  }
});

test('evaluateMemberDrift enforces 2.0s deadband, +0.3s lead seek, 6s cooldown, and buffering guard', () => {
  assert.equal(DRIFT_DEADBAND_SEC, 2.0);
  assert.equal(SEEK_COOLDOWN_MS, 6000);
  assert.equal(SEEK_LEAD_SEC, 0.3);

  const targetPosSec = 50.15;
  // 1) 1.2s drift -> inside 2.0s deadband -> NO seek
  const smallDrift = evaluateMemberDrift({
    localPosSec: targetPosSec - 1.2,
    targetPosSec,
    lastSeekPerfMs: 0,
    nowPerfMs: 1000,
    isBuffering: false,
  });
  assert.equal(smallDrift.shouldSeek, false);

  // 2) 3.5s drift -> outside deadband -> single seek to targetPos + 0.3s
  const largeDrift = evaluateMemberDrift({
    localPosSec: targetPosSec - 3.5,
    targetPosSec,
    lastSeekPerfMs: 0,
    nowPerfMs: 1000,
    isBuffering: false,
  });
  assert.equal(largeDrift.shouldSeek, true);
  assert.ok(Math.abs(largeDrift.seekToSec - (targetPosSec + 0.3)) < 1e-6);

  // 3) Within 6s cooldown after seek -> NO repeated seek loop
  const duringCooldown = evaluateMemberDrift({
    localPosSec: 42.0,
    targetPosSec,
    lastSeekPerfMs: 1000,
    nowPerfMs: 4500, // 3.5s after seek at t=1000 (< 6000ms)
    isBuffering: false,
  });
  assert.equal(duringCooldown.shouldSeek, false);

  // 4) Buffering -> NO seek
  const whileBuffering = evaluateMemberDrift({
    localPosSec: 40.0,
    targetPosSec,
    lastSeekPerfMs: 1000,
    nowPerfMs: 9000,
    isBuffering: true,
  });
  assert.equal(whileBuffering.shouldSeek, false);
});

test('buildGroupQrMatrix and formatGroupCopyText enforce /g/<code>, quietZone >= 4, and strip hostToken leaks', () => {
  assert.equal(POSTER_WIDTH, 1080);
  assert.equal(POSTER_HEIGHT, 1440);
  assert.ok(QR_QUIET_ZONE_MODULES >= 4);

  const rawLeakedUrl = 'https://tovcore.com/g/23456789?hostToken=secret123&token=abc';
  const m1 = buildGroupQrMatrix(rawLeakedUrl);
  const m2 = buildGroupQrMatrix('https://tovcore.com/g/23456789');

  assert.equal(m1.url, 'https://tovcore.com/g/23456789');
  assert.ok(m1.quietZone >= 4);
  assert.equal(m1.totalModules, m1.moduleCount + m1.quietZone * 2);
  assert.equal(m1.moduleCount, m2.moduleCount);
  for (let r = 0; r < m1.moduleCount; r++) {
    for (let c = 0; c < m1.moduleCount; c++) {
      assert.equal(m1.isDark(r, c), m2.isDark(r, c));
    }
  }

  const copy = formatGroupCopyText('周五敬拜小组', 5, rawLeakedUrl);
  assert.equal(copy, '【周五敬拜小组（5首）】点链接手机静音同步跟唱：https://tovcore.com/g/23456789');
  assert.ok(!copy.includes('secret123'));
});

test('extractGroupCodeFromUrl and lyric timeline helpers handle unambiguous 8-char codes & LRC/plain text', () => {
  assert.equal(extractGroupCodeFromUrl('/g/23456789', ''), '23456789');
  assert.equal(extractGroupCodeFromUrl('/g/ABCDEFGH/', ''), 'abcdefgh');
  assert.equal(extractGroupCodeFromUrl('/group/', '?c=23456789'), '23456789');
  // Ambiguous chars 0, 1, i, l, o must be rejected
  assert.equal(extractGroupCodeFromUrl('/g/01iloooo', ''), '');

  const lrc = parseGroupLyrics('[00:10.00]奇异恩典\n[00:22.50]何等甘甜', 60);
  assert.equal(lrc.timed, true);
  assert.equal(findActiveLyricIndex(lrc.lines, 15), 0);
  assert.equal(findActiveLyricIndex(lrc.lines, 23), 1);

  const plain = parseGroupLyrics('第一行\n第二行\n第三行', 90);
  assert.equal(plain.timed, false);
  assert.equal(plain.lines.length, 3);
});

test('Web routing, member page touch targets (>= 44px), and playlist single share button contracts', () => {
  const redirects = readFileSync(resolve(webRoot, 'public/_redirects'), 'utf8');
  assert.match(redirects, /\/g\/\*\s+\/group\/\s+200/);
  assert.match(redirects, /\/p\/\*\s+\/sing\/\s+200/);

  const groupAstro = readFileSync(resolve(webRoot, 'src/pages/group.astro'), 'utf8');
  const unlockHeight = groupAstro.match(/\.gm-unlock-btn\s*\{[^}]*min-height:\s*(\d+)px/);
  assert.ok(unlockHeight && Number(unlockHeight[1]) >= 56, 'Unlock button must be >= 56px');
  const barBtnHeight = groupAstro.match(/\.gm-bar-btn\s*\{[^}]*min-height:\s*(\d+)px/);
  assert.ok(barBtnHeight && Number(barBtnHeight[1]) >= 44, 'Bottom bar buttons must be >= 44px');
  assert.ok(!groupAstro.includes('auth-btn'), 'Member page must have zero login wall');

  const playlistsAstro = readFileSync(resolve(webRoot, 'src/pages/playlists.astro'), 'utf8') + readFileSync(resolve(webRoot, 'src/pages/_playlists/client.ts'), 'utf8');
  assert.match(playlistsAstro, /data-op="group-sync"/);
  assert.ok(!playlistsAstro.includes('data-op="private-share"'), 'Playlist card must not keep duplicate share buttons');
});

test('P0-1, P0-3, P1-1 & P1-2: GroupMemberClient sends resync on open, Pages proxy preserves WebSocket upgrade, and standby/readonly UX contracts hold', async () => {
  const sentFrames: string[] = [];
  const origFetch = globalThis.fetch;
  const g = globalThis as Record<string, unknown>;
  const origWS = g.WebSocket;

  class MemberMockWS {
    static OPEN = 1;
    readyState = 1;
    onopen: (() => void) | null = null;
    onmessage: ((ev: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    constructor(_url: string) {
      queueMicrotask(() => this.onopen?.());
    }
    send(data: string): void {
      sentFrames.push(data);
    }
    close(): void {
      this.readyState = 3;
    }
  }

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        code: '23456789',
        title: '周五查经敬拜',
        songs: { items: [{ id: 'yt:dQw4w9WgXcQ', title: '奇异恩典', artist: '赞美之泉', vid: 'dQw4w9WgXcQ' }] },
        state: null,
        elapsedMs: 0,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
  g.WebSocket = MemberMockWS;

  try {
    const { GroupMemberClient } = await import('../src/lib/group-member-client.ts');
    const client = new GroupMemberClient(
      '23456789',
      {
        onSessionLoaded: () => {},
        onPlaylistUpdated: () => {},
        onSyncFrame: () => {},
        onEndedOrError: () => {},
      },
    );
    await client.start();
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(
      sentFrames.some((s) => JSON.parse(s).type === 'resync'),
      'GroupMemberClient must send {type:"resync"} immediately on WebSocket open',
    );
    client.destroy();
  } finally {
    globalThis.fetch = origFetch;
    g.WebSocket = origWS;
  }

  const pagesRoute = readFileSync(resolve(webRoot, 'functions/api/[[route]].ts'), 'utf8');
  assert.match(pagesRoute, /upgrade.*websocket[\s\S]*return fetch\(target,\s*request\)/i);

  const groupAstro = readFileSync(resolve(webRoot, 'src/pages/group.astro'), 'utf8');
  assert.match(groupAstro, /id="gm-standby-card"/);

  const memberPageTs = readFileSync(resolve(webRoot, 'src/scripts/group-member-page.ts'), 'utf8');
  assert.match(memberPageTs, /当前跟随组长同屏中，可点「循环练唱」自由切歌/);
  assert.match(memberPageTs, /点上方「循环练唱」或任选一首随时练唱；聚会时组长开播将自动手机同步看歌词/);
  assert.match(memberPageTs, /聚会同屏已结束 · 随时点上方「循环练唱」或点任意歌曲练唱/);
});

test('English worship song sync: bilingual LRC + plain translation pairing and source-matched YouTube vs MP3 timeline selection', async () => {
  // 1) Timed English LRC + Chinese trans LRC with [offset] inheritance
  const biTimed = parseGroupLyrics(
    '[offset:500]\n[00:10.50]Yet not I, but through Christ in me\n[00:18.00]The night is dark, but I am not forsaken',
    240,
    {
      transText: '[00:10.50]不再是我，乃是基督在我里面活\n[00:18.00]黑夜虽深，我却不被撇弃',
    },
  );
  assert.equal(biTimed.timed, true);
  assert.equal(biTimed.lines.length, 2);
  assert.ok(Math.abs(biTimed.lines[0]!.sec - 10.0) < 1e-6);
  assert.equal(biTimed.lines[0]!.text, 'Yet not I, but through Christ in me');
  assert.equal(biTimed.lines[0]!.trans, '不再是我，乃是基督在我里面活');
  assert.equal(biTimed.lines[1]!.trans, '黑夜虽深，我却不被撇弃');

  // 2) Inline same-timestamp bilingual LRC lines merge cleanly instead of skipping line 1
  const inlineBi = parseGroupLyrics(
    '[00:12.00]Amazing grace how sweet the sound\n[00:12.00]奇异恩典何等甘甜\n[00:20.00]That saved a wretch like me\n[00:20.00]我罪已得赦免',
    180,
  );
  assert.equal(inlineBi.timed, true);
  assert.equal(inlineBi.lines.length, 2);
  assert.equal(inlineBi.lines[0]!.text, 'Amazing grace how sweet the sound');
  assert.equal(inlineBi.lines[0]!.trans, '奇异恩典何等甘甜');
  assert.equal(findActiveLyricIndex(inlineBi.lines, 13), 0);

  // 3) Plain English + plain Chinese translation line-aligned pairing
  const biPlain = parseGroupLyrics(
    'Holy, holy, holy\nLord God Almighty',
    120,
    { plainTransText: '圣哉，圣哉，圣哉\n全能神主宰' },
  );
  assert.equal(biPlain.timed, false);
  assert.equal(biPlain.lines.length, 2);
  assert.equal(biPlain.lines[0]!.trans, '圣哉，圣哉，圣哉');
  assert.equal(biPlain.lines[1]!.trans, '全能神主宰');

  // 4) fetchTrackBilingualLyrics selects YouTube-specific LRC+trans over studio MP3 LRC when playing YouTube
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        'en-cityalight': {
          t: [
            { lang: 'en', zanmei_id: 9991, youtube: null, lrc: '[00:05.00]Studio intro line\n[00:12.00]Line 2', trans: null },
            {
              lang: 'en-yt',
              zanmei_id: null,
              youtube: 'hwc2d1Xt8gM',
              lrc: '[00:32.00]What gift of grace is Jesus my redeemer\n[00:40.00]There is no more for heaven now to give',
              trans: '[00:32.00]耶稣我救主，何等恩典赏赐\n[00:40.00]天上再无更美恩赐可给',
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

  try {
    const { fetchTrackBilingualLyrics } = await import('../src/scripts/group-member-media.ts');
    const ytRes = await fetchTrackBilingualLyrics(
      { id: 'en-cityalight', title: 'Yet Not I', artist: 'CityAlight', vid: 'hwc2d1Xt8gM', audioId: '9991' },
      { sourceKind: 'youtube', vid: 'hwc2d1Xt8gM' },
    );
    assert.match(ytRes.rawText, /\[00:32\.00\]What gift of grace/);
    assert.match(ytRes.transText, /耶稣我救主/);

    const mp3Res = await fetchTrackBilingualLyrics(
      { id: 'en-cityalight', title: 'Yet Not I', artist: 'CityAlight', vid: 'hwc2d1Xt8gM', audioId: '9991' },
      { sourceKind: 'mp3', vid: '' },
    );
    assert.match(mp3Res.rawText, /\[00:05\.00\]Studio intro line/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
