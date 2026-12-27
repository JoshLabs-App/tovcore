// 个性化听歌频道网站版验收：同安卓 src/test/.../Reco*Test.kt、iOS TovCoreTests 同一批用例。跑：cd web && node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SeasonCalendar as C, seasonSeed, buildPool, eligible, workKeyOf, TAG_NONE, MemStore, newEvent, newStat, newSession,
  Engine, Reranker, Profile, Tracker, SkipIntent, Sync, noExplicit, emptySnapshot, seeded, intentJson, intentOf, defaultIntent,
  DAY, HOUR, SLOW, FAST, BALANCED, laneMode, isDefaultIntent, type RecoSong, type RecoSongStat, type RecoSignal, type Season,
} from '../src/lib/reco.ts';

const d = (y: number, m: number, day: number) => C.day(y, m, day);
const same = (a: Date, b: Date) => assert.equal(a.toISOString(), b.toISOString());
const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);

// ---------------- 第 1 步：节期、准入（RecoPolicyTest）----------------
test('复活节日期', () => { same(C.easter(2026), d(2026, 4, 5)); same(C.easter(2027), d(2027, 3, 28)); same(C.easter(2024), d(2024, 3, 31)); });
test('将临期、感恩节', () => { same(C.adventSunday(2026), d(2026, 11, 29)); same(C.thanksgiving(2026, 'CA'), d(2026, 10, 12)); same(C.thanksgiving(2026, 'US'), d(2026, 11, 26)); });
test('节期时间窗', () => {
  const set = (x: Set<Season>) => [...x].sort();
  assert.deepEqual(set(C.active(d(2026, 10, 9), 'CA')), ['THANKSGIVING']);
  assert.deepEqual(set(C.active(d(2026, 10, 9), 'US')), []);
  assert.ok(C.active(d(2026, 11, 29), 'CA').has('CHRISTMAS'));
  assert.ok(!C.active(d(2026, 11, 28), 'CA').has('CHRISTMAS'));
  assert.deepEqual(set(C.active(d(2027, 1, 3), 'CA')), ['CHRISTMAS', 'NEW_YEAR']);
  assert.deepEqual(set(C.active(d(2027, 1, 11), 'CA')), []);
  assert.ok(C.active(d(2026, 3, 29), 'CA').has('PASSION_EASTER'));
  assert.ok(C.active(d(2026, 4, 19), 'CA').has('PASSION_EASTER'));
  assert.ok(!C.active(d(2026, 4, 20), 'CA').has('PASSION_EASTER'));
});
test('歌名起步值', () => {
  assert.equal(seasonSeed('平安夜'), 'CHRISTMAS'); assert.equal(seasonSeed('O Holy Night'), 'CHRISTMAS'); assert.equal(seasonSeed('迎接新年'), 'NEW_YEAR');
  for (const x of ['愿你国降临', '以马内利', 'Eastern Gate', '奇异恩典']) assert.equal(seasonSeed(x), null, x);
});
const row = (id: string, title: string, theology: number | null, mp3 = true, yt = false, artist = 'A') => ({ id, title, artist, theology, hasMp3: mp3, hasYoutube: yt, lang: 'zh' });
test('D-412 没评的 yt- 歌用同音乐人平均分占位，没有用全站平均', () => {
  const ids = buildPool([row('a1', 'x', 9, true, false, 'M'), row('a2', 'y', 8, true, false, 'M'), row('b1', 'z', 5, true, false, 'L'),
    row('yt-1', 'p', null, true, false, 'M'), row('yt-2', 'q', null, true, false, 'L'), row('yt-3', 'r', null, true, false, 'N'), row('c', 's', null, true, false, 'M')]);
  // D-465：推荐池收全部有音源的歌，带上神学分（同安卓 RecoPolicyTest.placeholderScore）
  const th = new Map(ids.map((s) => [s.id, s.theo]));
  near(th.get('yt-1')!, 8.5); near(th.get('yt-2')!, 5); near(th.get('yt-3')!, 22 / 3); near(th.get('c')!, -1);
});
test('推荐池门槛', () => {
  // D-465：池里不再滤 7 分，门槛在 recoFilter（默认 7）/ 电台 RadioFilter.theo 里管（同安卓 poolThreshold）
  const pool = new Map(buildPool([row('a', 'x', 7), row('b', 'y', 6.9), row('c', 'z', null), row('d', 'w', 9, false, false)]).map((s) => [s.id, s]));
  assert.deepEqual([...pool.keys()], ['a', 'b', 'c']);
  near(pool.get('a')!.theo!, 7); near(pool.get('b')!.theo!, 6.9); near(pool.get('c')!.theo!, -1);
  const f = { sources: ['youtube', 'audio'], langs: ['zh'] };
  assert.equal(radioFilterAllows(f, pool.get('a')!), true); assert.equal(radioFilterAllows(f, pool.get('b')!), false);
  // D-476：没评的哪档门槛都不挡（评过的才比分）
  assert.equal(pool.get('c')!.rated, false); assert.equal(pool.get('a')!.rated, undefined);
  assert.equal(radioFilterAllows(f, pool.get('c')!), true); assert.equal(radioFilterAllows(radioFilterWithTheo(f, 9), pool.get('c')!), true); assert.equal(radioFilterAllows(radioFilterWithTheo(f, 9), pool.get('a')!), false);
  assert.equal(radioFilterAllows(radioFilterWithTheo(f, 6), pool.get('b')!), true); assert.equal(radioFilterAllows(radioFilterWithTheo(f, 0), pool.get('c')!), true);
});
test('准入', () => {
  const p = new Map(buildPool([row('xmas', '平安夜', 8), row('w', '婚礼祝福', 8), row('yt', 'Way Maker', 8, false, true), row('n', '奇异恩典', 8)]).map((s) => [s.id, s]));
  const none = new Set<Season>(), no = () => false;
  assert.ok(!eligible(p.get('xmas')!, none, no));
  assert.ok(eligible(p.get('xmas')!, new Set(['CHRISTMAS']), no));
  assert.ok(!eligible(p.get('w')!, new Set(['WEDDING', 'CHRISTMAS'] as Season[]), no));
  assert.ok(eligible(p.get('yt')!, none, no));
  assert.ok(!eligible(p.get('n')!, none, (id) => id === 'n'));
  assert.ok(eligible(p.get('xmas')!, none, no, new Map([['xmas', null]])));
  assert.ok(!eligible(p.get('n')!, none, no, new Map([['n', 'CHRISTMAS' as Season]])));
});

test('新抓未评鉴且未知/低分音乐人歌曲隔离在默认门槛外，选不限照放', () => {
  const pool = new Map(buildPool([
    { id: 'c1', title: 'Trusted Rated', artist: 'CityAlight', theology: 8.8, hasMp3: false, hasYoutube: true, lang: 'en' },
    { id: 'yt-new-trusted', title: 'New CityAlight', artist: 'CityAlight', theology: null, added: '2026-11-25', hasMp3: false, hasYoutube: true, lang: 'en' },
    { id: 'yt-new-unknown', title: 'New Unknown', artist: 'BrandNewBand', theology: null, added: '2026-11-25', hasMp3: true, hasYoutube: false, lang: 'zh' },
    { id: 'l1', title: 'Low Rated', artist: 'LowBand', theology: 5.5, hasMp3: true, hasYoutube: false, lang: 'zh' },
    { id: 'yt-new-low', title: 'New LowBand', artist: 'LowBand', theology: null, added: '2026-11-25', hasMp3: false, hasYoutube: true, lang: 'zh' },
  ]).map((s) => [s.id, s]));
  const fEn = { sources: ['youtube', 'audio'], langs: ['en', 'zh'] };
  assert.equal(pool.get('yt-new-trusted')!.untrustedUnrated, undefined);
  assert.equal(radioFilterAllows(fEn, pool.get('yt-new-trusted')!), true);
  assert.equal(pool.get('yt-new-unknown')!.theo, -1);
  assert.equal(pool.get('yt-new-unknown')!.untrustedUnrated, true);
  assert.equal(radioFilterAllows(fEn, pool.get('yt-new-unknown')!), false);
  assert.equal(radioFilterAllows(radioFilterWithTheo(fEn, 0), pool.get('yt-new-unknown')!), true);
  assert.equal(pool.get('yt-new-low')!.theo, -1);
  assert.equal(radioFilterAllows(fEn, pool.get('yt-new-low')!), false);
});

test('作品归一', () => {
  assert.equal(workKeyOf('', '奇异恩典（Live）'), workKeyOf('', '奇异恩典'));
  assert.equal(workKeyOf('Way Maker (Live)', 'x'), workKeyOf('Way Maker', 'y'));
});

// ---------------- 第 2 步：本机数据（RecoDbTest）----------------
const ev = (id: string, owner = '', at = 1000) => newEvent({ eventId: id, owner, sessionId: 's', type: 'PLAY_START', songId: 't01', occurredAt: at });
test('同一事件只存一次', async () => {
  const db = new MemStore(); await db.addEvent(ev('e1')); await db.addEvent(ev('e1'));
  assert.equal(await db.pendingCount(), 1); await db.markSynced(['e1']); assert.equal(await db.pendingCount(), 0);
});
test('清理留着最近和没报的', async () => {
  const db = new MemStore();
  await db.addEvent(ev('old-synced', '', 10)); await db.markSynced(['old-synced']);
  await db.addEvent(ev('old-pending', '', 10)); await db.addEvent(ev('very-old', '', 1)); await db.addEvent(ev('new', '', 100));
  await db.prune(50, 5);
  assert.deepEqual((await db.pendingEvents('')).map((e) => e.eventId), ['old-pending', 'new']);
});
test('登录并入匿名数据', async () => {
  const db = new MemStore();
  await db.addEvent(ev('a1'));
  await db.putStat({ ...newStat('', 't01'), plays: 3 }); await db.putStat({ ...newStat('u', 't01'), plays: 9 }); await db.putStat({ ...newStat('', 't02'), plays: 1 });
  await db.putTaste([{ owner: '', feature: 'theme', value: 'grace', weight: 0.5, evidence: 2, updatedAt: 1, sticky: false }]);
  await db.putTag({ owner: '', songId: 't03', tagKey: 'season', value: 'CHRISTMAS', updatedAt: 1, synced: false });
  await db.adoptAnonymous('u');
  assert.equal((await db.pendingEvents('u')).length, 1);
  assert.equal((await db.stat('u', 't01'))!.plays, 9); assert.equal((await db.stat('u', 't02'))!.plays, 1); assert.equal(await db.stat('', 't02'), null);
  assert.equal((await db.taste('u')).length, 1);
  assert.deepEqual((await db.tags('u')).map((t) => t.value), ['CHRISTMAS']); assert.equal((await db.tags('')).length, 0);
});
test('删号清本机', async () => {
  const db = new MemStore();
  await db.addEvent(ev('a1', 'u')); await db.putStat({ ...newStat('u', 't01'), plays: 1 }); await db.putStat({ ...newStat('v', 't01'), plays: 1 });
  await db.forget('u');
  assert.equal((await db.pendingEvents('u')).length, 0); assert.equal(await db.stat('u', 't01'), null); assert.ok(await db.stat('v', 't01'));
});
test('冷却查询', async () => {
  const db = new MemStore();
  await db.putStat({ ...newStat('u', 't01'), lastPlayedAt: 100 }); await db.putStat({ ...newStat('u', 't02'), lastPlayedAt: 10 });
  assert.deepEqual(await db.playedSince('u', 50), ['t01']);
});

// ---------------- 第 3–4 步：播放事件（RecoTrackerTest）----------------
function tracker(opts: { skip?: () => string | null; features?: (id: string) => string[]; onSignal?: (s: RecoSignal) => void } = {}) {
  const db = new MemStore(); const c = { clock: 1_000_000 };
  SkipIntent.take(Number.MAX_SAFE_INTEGER);
  const tr = new Tracker({ store: db, owner: () => '', songInfo: (id) => ({ work: `w-${id}`, artist: 'A' }), now: () => c.clock,
    ...(opts.skip ? { skipOrigin: opts.skip } : {}), features: opts.features, onSignal: opts.onSignal });
  const play = async (id: string, from: number, to: number, dur = 200_000, surface = '') => { for (let s = from; s <= to; s++) { await tr.tick(id, true, s * 1000, dur, 'MP3', surface); c.clock += 1000; } };
  const types = async () => (await db.pendingEvents('', 1000)).map((e) => [e.type, e.reason] as const);
  const switchTo = async (next: string, origin: string | null, transition = 'SEEK') => {
    if (origin) SkipIntent.mark(origin, c.clock);
    tr.transition(transition); await tr.tick(next, true, 0, 200_000, 'MP3', ''); c.clock += 1000;
  };
  const last = async (id: string) => (await db.pendingEvents('', 1000)).filter((e) => e.songId === id && e.type !== 'LISTEN_PROGRESS').at(-1)!;
  return { db, c, tr, play, types, switchTo, last };
}
test('听完 + 收听秒数', async () => {
  const { db, c, tr, play, types } = tracker();
  await play('a', 0, 64); tr.transition('AUTO'); await tr.tick('b', true, 0, 200_000, 'MP3', ''); c.clock += 1000;
  const e = await types();
  assert.equal(e[0][0], 'PLAY_START');
  assert.deepEqual(e.filter((x) => x[0] === 'LISTEN_PROGRESS').map((x) => x[1]), ['30;play', '30', '4']);
  assert.ok(e.some((x) => x[0] === 'PLAY_COMPLETE' && x[1] === ''));
  assert.equal((await db.stat('', 'a'))!.listenSec, 64); assert.equal((await db.stat('', 'a'))!.completes, 1); assert.equal((await db.stat('', 'b'))!.plays, 1);
});
test('早早切走是结束不是听完', async () => {
  const { db, tr, play, types } = tracker();
  await play('a', 0, 8); tr.transition('SEEK'); await tr.tick('b', true, 0, 200_000, 'MP3', '');
  assert.ok((await types()).some((x) => x[0] === 'PLAY_END' && x[1] === 'SEEK')); assert.equal((await db.stat('', 'a'))!.completes, 0);
});
test('拖进度不算', async () => {
  const { db, c, tr, play } = tracker();
  await play('a', 0, 5); await tr.tick('a', true, 150_000, 200_000, 'MP3', ''); c.clock += 1000;
  await play('a', 151, 155); await tr.tick('a', false, 156_000, 200_000, 'MP3', '');
  assert.equal((await db.stat('', 'a'))!.listenSec, 11);
});
test('暂停时间不算', async () => {
  const { db, c, tr, play } = tracker();
  await play('a', 0, 3); for (let i = 0; i < 60; i++) { await tr.tick('a', false, 4000, 200_000, 'MP3', ''); c.clock += 1000; }
  await play('a', 4, 6); await tr.flushNow();
  assert.equal((await db.stat('', 'a'))!.listenSec, 6);
});
test('单曲循环算重听', async () => {
  const { db, play, types } = tracker();
  await play('a', 195, 199); await play('a', 0, 2);
  const e = (await types()).map((x) => x[0]);
  assert.ok(e.includes('PLAY_COMPLETE') && e.includes('REPLAY')); assert.equal((await db.stat('', 'a'))!.plays, 2);
});
test('入口 + 停 30 分钟算新一场', async () => {
  const { db, c, tr, play } = tracker();
  await play('a', 0, 2, 200_000, 'HOME_PICKS'); const s1 = tr.sessionId;
  assert.equal((await db.pendingEvents(''))[0].surface, 'HOME_PICKS');
  await tr.tick(null, false, 0, 0, '', ''); c.clock += 31 * 60_000; await play('b', 0, 2);
  assert.notEqual(s1, tr.sessionId);
});
test('App 里下一首 = 主动跳过，推荐入口里才扣分', async () => {
  const { db, play, switchTo, last } = tracker();
  await play('a', 0, 8, 200_000, 'HOME_PICKS'); await switchTo('b', 'IN_APP');
  assert.equal((await last('a')).type, 'USER_SKIP'); assert.equal((await db.stat('', 'a'))!.recoSkips, 1);
});
test('锁屏下一首 = 主动跳过，自己歌单里不扣分', async () => {
  const { db, play, switchTo, last } = tracker();
  await play('a', 0, 8); await switchTo('b', 'MEDIA_SESSION');
  const e = await last('a'); assert.equal(e.type, 'USER_SKIP'); assert.equal(e.reason, 'MEDIA_SESSION'); assert.equal((await db.stat('', 'a'))!.recoSkips, 0);
});
test('自动切走从不算主动跳过', async () => {
  const { db, play, switchTo, last } = tracker();
  for (const [i, o] of ['BACKGROUND_YOUTUBE', 'SOURCE_ERROR', 'PREV', 'IN_APP_PICK', 'NOT_INTERESTED'].entries()) {
    await play(`s${i}`, 0, 8, 200_000, 'HOME_PICKS'); await switchTo(`x${i}`, o);
    const e = await last(`s${i}`); assert.equal(e.type, 'PLAY_END', o); assert.equal(e.reason, o);
    assert.equal((await db.stat('', `s${i}`))!.recoSkips, 0); await play(`x${i}`, 1, 2);
  }
});
test('视频放完 = 听完', async () => { const { play, switchTo, last } = tracker(); await play('a', 0, 8); await switchTo('b', 'VIDEO_ENDED'); assert.equal((await last('a')).type, 'PLAY_COMPLETE'); });
test('过期记号不算', async () => {
  const { c, play, switchTo, last } = tracker();
  SkipIntent.mark('IN_APP', c.clock); await play('a', 0, 8); await switchTo('b', null, 'AUTO');
  assert.equal((await last('a')).type, 'PLAY_COMPLETE');
});
test('快结束时跳 = 听完', async () => { const { play, switchTo, last } = tracker(); await play('a', 190, 197); await switchTo('b', 'IN_APP'); assert.equal((await last('a')).type, 'PLAY_COMPLETE'); });
test('锁屏记号不盖 App 自己的', () => {
  SkipIntent.mark('IN_APP', 100); SkipIntent.markExternal('MEDIA_SESSION', 500); assert.equal(SkipIntent.take(600), 'IN_APP');
  SkipIntent.markExternal('MEDIA_SESSION', 10_000); assert.equal(SkipIntent.take(10_100), 'MEDIA_SESSION'); assert.equal(SkipIntent.take(10_200), null);
});

// ---------------- 第 5、8 步：引擎（RecoEngineTest）----------------
const now = 100 * DAY;
const song = (id: string, artist = 'A', o: Partial<RecoSong> = {}): RecoSong => ({ id, artist, workKey: `w-${id}`, season: null, hasMp3: true, hasYoutube: false, themes: [], tempo: '', lang: 'zh', scenes: [], ...o });
const stat = (id: string, o: Partial<RecoSongStat> = {}): RecoSongStat => ({ ...newStat('', id), plays: 1, ...o });
test('显式偏好倍数同随机播放', () => {
  const e = { isMore: (id: string) => id === 'm', isMoreArtist: (a: string) => a === 'MA', followedMore: (id: string) => id === 'f', likedArtists: new Set(['L']) };
  assert.equal(Engine.explicit(song('m', 'MA'), e), 4); assert.equal(Engine.explicit(song('x', 'MA'), e), 2); assert.equal(Engine.explicit(song('f'), e), 2);
  assert.equal(Engine.explicit(song('y', 'L'), e), 1.5); assert.equal(Engine.explicit(song('z'), e), 1);
});
test('没数据就是显式分', () => near(Engine.score(song('a'), noExplicit(), emptySnapshot(), now), 1));
test('冷却（多听的不冷却）', () => {
  const s = stat('a', { lastPlayedAt: now - HOUR });
  assert.equal(Engine.cooldown(s, false, now), 0.05); assert.equal(Engine.cooldown(stat('a', { lastPlayedAt: now - 5 * HOUR }), false, now), 0.3);
  assert.equal(Engine.cooldown(stat('a', { lastPlayedAt: now - 2 * DAY }), false, now), 0.7); assert.equal(Engine.cooldown(stat('a', { lastPlayedAt: now - 4 * DAY }), false, now), 1);
  assert.equal(Engine.cooldown(s, true, now), 1);
});
test('推荐里跳过扣分 30 天后减半', () => {
  near(Engine.skipPenalty(stat('a', { recoSkips: 2, lastRecoSkipAt: now - DAY }), now), 0.36);
  near(Engine.skipPenalty(stat('a', { recoSkips: 2, lastRecoSkipAt: now - 40 * DAY }), now), 0.6);
});
test('口味和会话影响分数', () => {
  const snap = { ...emptySnapshot(), taste: new Map([['theme:grace', 0.8]]), session: new Map([['artist:B', -0.6]]) };
  assert.ok(Engine.score(song('a', 'A', { themes: ['grace'] }), noExplicit(), snap, now) > 1);
  assert.ok(Engine.score(song('b', 'B'), noExplicit(), snap, now) < 1);
});
test('快慢不进口味', () => {
  assert.ok(!Engine.features(song('a', 'A', { tempo: 'f' })).some((x) => x.startsWith('tempo:')));
  const snap = { ...emptySnapshot(), taste: new Map([['tempo:f', -1], ['tempo:s', 1]]) };
  near(Engine.score(song('a', 'A', { tempo: 'f' }), noExplicit(), snap, now), Engine.score(song('b', 'A', { tempo: 's' }), noExplicit(), snap, now));
});
test('两条路线硬切分', () => {
  const songs = Array.from({ length: 100 }, (_, i) => song(`s${i + 1}`, 'A', { tempo: i + 1 <= 40 ? 's' : i + 1 <= 90 ? 'f' : '' }));
  assert.ok(Engine.inLane(songs, SLOW).every((s) => s.tempo === 's'));
  assert.equal(Engine.inLane(songs, FAST).length, 50);
  assert.equal(Engine.inLane(songs.filter((s) => s.tempo !== 'f' || s.id === 's41'), FAST).length, 11);
  assert.equal(Engine.inLane(songs, BALANCED).length, songs.length); // D-312 平衡不分快慢
});
test('多听排最前 + 探索没听过的', () => {
  const songs = Array.from({ length: 200 }, (_, i) => song(`s${i + 1}`, `A${(i + 1) % 20}`));
  const stats = new Map(Array.from({ length: 100 }, (_, i) => [`s${i + 1}`, stat(`s${i + 1}`, { recoSkips: 3, lastRecoSkipAt: now - DAY })] as const));
  const got = Engine.pick(songs, 20, { ...noExplicit(), isMore: (id) => id === 's150' }, { ...emptySnapshot(), stats }, now, seeded(1));
  assert.equal(got.length, 20); assert.equal(new Set(got.map((s) => s.id)).size, 20); assert.equal(got[0].id, 's150');
  const unheard = got.filter((s) => +s.id.slice(1) > 100).length;
  assert.ok(unheard >= 15, `没听过的 ${unheard} / 20`);
});
test('同一种子同一批', () => {
  const songs = Array.from({ length: 50 }, (_, i) => song(`s${i}`));
  assert.deepEqual(Engine.pick(songs, 10, noExplicit(), emptySnapshot(), now, seeded(7)).map((s) => s.id), Engine.pick(songs, 10, noExplicit(), emptySnapshot(), now, seeded(7)).map((s) => s.id));
});
test('快照读本机库', async () => {
  const db = new MemStore();
  await db.putStat(stat('a', { completes: 1 }));
  await db.putTaste([{ owner: '', feature: 'theme', value: 'grace', weight: 0.5, evidence: 3, updatedAt: now, sticky: false }]);
  await db.putSession({ ...newSession('x', now), weights: '{"tempo:s":-0.4}' });
  await db.putTag({ owner: '', songId: 'x', tagKey: 'season', value: 'CHRISTMAS', updatedAt: now, synced: false });
  await db.putTag({ owner: '', songId: 'y', tagKey: 'season', value: TAG_NONE, updatedAt: now, synced: false });
  await db.putTag({ owner: '', songId: 'z', tagKey: 'season', value: 'NEW_YEAR', updatedAt: now, synced: false }); await db.dropTag('', 'z');
  const snap = await Engine.snapshot(db, '', now);
  assert.equal(snap.seasons.get('x'), 'CHRISTMAS'); assert.ok(snap.seasons.has('y') && snap.seasons.get('y') === null); assert.ok(!snap.seasons.has('z'));
  assert.equal(snap.stats.get('a')!.completes, 1); assert.equal(snap.taste.get('theme:grace'), 0.5); near(snap.session.get('tempo:s')!, -0.4);
});
test('调整电台的倍数 + JSON', () => {
  const slowPrayer = song('a', 'A', { themes: ['grace'], tempo: 's', scenes: ['prayer'] }), fast = song('b', 'B', { tempo: 'f', scenes: ['praise'] });
  near(Engine.intentBoost(slowPrayer, { ...defaultIntent(), mode: 'quiet' }), 4); near(Engine.intentBoost(fast, { ...defaultIntent(), mode: 'quiet' }), 0.5); // D-304：安静偏慢歌
  near(Engine.intentBoost(song('n', 'N', { scenes: ['prayer'] }), { ...defaultIntent(), mode: 'quiet' }), 2); // 没标节奏不动
  near(Engine.intentBoost(fast, { ...defaultIntent(), mode: 'lead' }), 2.5); near(Engine.intentBoost(slowPrayer, { ...defaultIntent(), mode: 'quiet', themes: ['grace'] }), 4); // D-295：主题不再加权
  near(Engine.intentBoost(song('c', 'C', { styles: ['hymn'], era: 'hymn' }), { ...defaultIntent(), style: ['hymn'], era: ['classic'] }), 1.8); // D-297：风格对上 ×3、年代对不上 ×0.6
  assert.equal(Engine.intentBoost(fast, defaultIntent()), 1);
  near(Engine.intentBoost(song('d', 'D', { sound: 'band' }), { ...defaultIntent(), sound: ['band'] }), 3); near(Engine.intentBoost(fast, { ...defaultIntent(), sound: ['band'] }), 0.6); // D-306 声音
  const fs = Engine.features(song('e', 'E', { styles: ['hymn'], sound: 'piano' }));
  assert.ok(fs.includes('style:hymn') && fs.includes('sound:piano')); assert.ok(!Engine.features(fast).some((k) => k.startsWith('style:') || k.startsWith('sound:'))); // D-306 进口味
  const i = { mode: 'quiet', lang: 'en', themes: ['grace', 'hope'], era: ['2010s'], style: ['hymn'], sound: ['piano'] };
  assert.deepEqual(intentOf(intentJson(i)), { ...i, vera: ['v15'] }); assert.deepEqual(intentOf('garbage'), defaultIntent()); // 没存过视频年份 = 默认 2015 年后（D-436）
  // D-436 视频年份：默认只选 2015 年后；老视频 ×0.6、没视频的不管；全取消存回来还是空
  near(Engine.intentBoost(song('o', 'O', { vera: 'v09' }), defaultIntent()), 0.6); near(Engine.intentBoost(song('p', 'P', { vera: 'v15' }), defaultIntent()), 3); assert.equal(Engine.intentBoost(fast, defaultIntent()), 1);
  assert.deepEqual(intentOf(intentJson({ ...defaultIntent(), vera: [] })).vera, []);
  // D-383 视频类型：对上 ×3、对不上（含没标）×0.6；不选不影响；存档读回来不丢、乱值丢掉
  near(Engine.intentBoost(song('v', 'V', { forms: ['live'] }), { ...defaultIntent(), form: ['live'] }), 3); near(Engine.intentBoost(fast, { ...defaultIntent(), form: ['live'] }), 0.6);
  near(Engine.intentBoost(song('v', 'V', { forms: ['live'] }), defaultIntent()), 1);
  assert.deepEqual(intentOf(intentJson({ ...defaultIntent(), form: ['mv', 'lyric'] })).form, ['lyric', 'mv']); assert.equal(intentOf('{"form":["x"]}').form, undefined);
  assert.ok(!isDefaultIntent({ ...defaultIntent(), form: ['mv'] }));
  // D-312：多选对上任一项 ×3；旧存档单个字符串照样读；平衡路线不分快慢、带「预备带敬拜」倾向
  near(Engine.intentBoost(song('r', 'R', { styles: ['rock'] }), { ...defaultIntent(), style: ['hymn', 'rock'] }), 3);
  near(Engine.intentBoost(song('r', 'R', { styles: ['rock'] }), { ...defaultIntent(), style: ['hymn', 'ccm'] }), 0.6);
  // D-319：歌也有多个风格，两边有交集就算对上；每个风格各一个口味特征
  near(Engine.intentBoost(song('m', 'M', { styles: ['children', 'ccm'] }), { ...defaultIntent(), style: ['ccm'] }), 3);
  near(Engine.intentBoost(song('m', 'M', { styles: ['children', 'ccm'] }), { ...defaultIntent(), style: ['hymn'] }), 0.6);
  assert.ok(['style:children', 'style:ccm'].every((k) => Engine.features(song('m', 'M', { styles: ['children', 'ccm'] })).includes(k)));
  assert.deepEqual(intentOf('{"mode":"lead","lang":"zh","themes":[],"era":"","style":"hymn"}').style, ['hymn']);
  assert.deepEqual(intentOf('{"style":"hymn"}').era, []);
  assert.ok(isDefaultIntent({ ...defaultIntent(), mode: 'lead' }));
  assert.equal(laneMode(SLOW), 'quiet'); assert.equal(laneMode(BALANCED), 'lead'); assert.equal(laneMode(FAST), '');
  // 光谱选项移除后，旧存档仍可读取，但不得影响任何一类歌曲的权重。
  near(Engine.intentBoost(song('l1', 'L', { lean: 'con' }), { ...defaultIntent(), lean: ['con'] }), 1);
  near(Engine.intentBoost(song('l2', 'L', { lean: 'cha' }), { ...defaultIntent(), lean: ['con'] }), 1);
  near(Engine.intentBoost(song('l3', 'L', { lean: 'mid' }), { ...defaultIntent(), lean: ['con'] }), 1);
  near(Engine.intentBoost(song('l4', 'L', {}), { ...defaultIntent(), lean: ['cha'] }), 1);
  near(Engine.intentBoost(song('l4', 'L', {}), { ...defaultIntent(), lean: ['none'] }), 1); // D-458 四格：没标算 none
  near(Engine.intentBoost(song('l5', 'L', { lean: 'cha' }), { ...defaultIntent(), lean: ['cha', 'con'] }), 1);
  assert.deepEqual(intentOf(intentJson({ ...defaultIntent(), lean: ['cha'] })).lean, ['cha']);
  assert.ok(isDefaultIntent({ ...defaultIntent(), lean: ['con'] }));
});
test('调整电台改变挑歌', () => {
  const songs = Array.from({ length: 100 }, (_, i) => song(`s${i + 1}`, `A${(i + 1) % 30}`, { scenes: i + 1 <= 50 ? ['praise'] : ['prayer'] }));
  // 抽样有起伏：看 10 个种子的平均；预备带敬拜 = 带敬拜场景 ×2.5、其他 ×0.5
  let sum = 0;
  for (let k = 1; k <= 10; k++) sum += Engine.pick(songs, 20, noExplicit(), emptySnapshot(), now, seeded(k), { ...defaultIntent(), mode: 'lead' }).filter((x) => x.scenes.includes('praise')).length;
  assert.ok(sum / 10 >= 13, `带敬拜平均 ${sum / 10} / 20`);
});

// ---------------- 第 6 步：重排（RecoRerankerTest）----------------
const s = (id: string, artist: string, work?: string) => song(id, artist, { workKey: work ?? `w-${id}` });
const artistOk = (l: RecoSong[]) => l.every((_, i) => {
  const c = new Map<string, number>(); for (const x of l.slice(i, i + Reranker.WINDOW)) if (x.artist) c.set(x.artist, (c.get(x.artist) ?? 0) + 1);
  return [...c.values()].every((n) => n <= Reranker.MAX_ARTIST);
});
test('每 10 首同一音乐人最多 2 首', () => {
  const out = Reranker.rerank([...Array.from({ length: 10 }, (_, i) => s(`a${i + 1}`, 'A')), ...Array.from({ length: 30 }, (_, i) => s(`x${i + 1}`, `X${(i + 1) % 6}`))], 20);
  assert.equal(out.length, 20); assert.ok(artistOk(out)); assert.equal(out[0].id, 'a1');
});
test('同一作品 10 首内不重复', () => assert.deepEqual(Reranker.rerank([s('1', 'A', 'grace'), s('2', 'B', 'grace'), s('3', 'C', 'love'), s('4', 'D', 'hope')], 3).map((x) => x.id), ['1', '3', '4']));
test('前面放过的也算', () => assert.deepEqual(Reranker.rerank([s('a', 'A'), s('b', 'B')], 1, [s('h1', 'A'), s('h2', 'A')]).map((x) => x.id), ['b']));
test('歌不够时放宽', () => {
  assert.equal(Reranker.rerank(Array.from({ length: 5 }, (_, i) => s(`a${i}`, 'A')), 5).length, 5);
  const out2 = Reranker.rerank([s('1', 'A', 'g'), s('2', 'B', 'g'), s('3', 'C', 'h')], 3);
  assert.equal(out2.length, 3); assert.ok(!out2.some((x, i) => i > 0 && out2[i - 1].workKey === x.workKey));
});

// ---------------- 第 7 步：口味（RecoProfileTest）----------------
const f = ['theme:grace', 'artist:A', 'tempo:s'];
test('权重始终在 ±1', () => {
  let w = 0; for (let i = 0; i < 50; i++) w = Profile.nudge(w, 0.3); assert.ok(w <= 1 && w > 0.99);
  for (let i = 0; i < 50; i++) w = Profile.nudge(w, -0.5); assert.ok(w >= -1 && w < -0.99);
});
test('14 天减半', () => {
  const t = { owner: '', feature: 'theme', value: 'grace', weight: 0.8, evidence: 1, updatedAt: now, sticky: false };
  near(Profile.decayed(t, now + 14 * DAY), 0.4); assert.equal(Profile.decayed({ ...t, sticky: true }, now + 140 * DAY), 0.8);
});
test('跳过只改会话', async () => {
  const db = new MemStore(); await db.putSession(newSession('s', now));
  await Profile.learn(db, '', f, 'EARLY_SKIP', now);
  assert.equal((await db.taste('')).length, 0); near(Profile.parse((await db.session())!.weights).get('tempo:s')!, -0.5);
  await Profile.learn(db, '', f, 'FAVORITE', now);
  const t = new Map((await db.taste('')).map((x) => [`${x.feature}:${x.value}`, x] as const));
  near(t.get('theme:grace')!.weight, 0.3); assert.ok(t.get('artist:A')!.sticky);
  const snap = await Engine.snapshot(db, '', now);
  near(snap.taste.get('artist:A')!, 0.3); assert.ok(snap.session.get('artist:A')! < 0);
});
test('tracker 学听完 / 推荐里早跳', async () => {
  const got: RecoSignal[] = []; let origin: string | null = null;
  const { db, tr, c } = tracker({ skip: () => { const o = origin; origin = null; return o; }, features: (id) => [`artist:${id}`], onSignal: (x) => got.push(x) });
  const play = async (id: string, from: number, to: number) => { for (let x = from; x <= to; x++) { await tr.tick(id, true, x * 1000, 100_000, 'MP3', 'RADIO'); c.clock += 1000; } };
  await play('a', 0, 100); tr.transition('AUTO'); await play('b', 0, 5); origin = 'IN_APP'; await play('c', 0, 1);
  assert.deepEqual(got, ['COMPLETE', 'EARLY_SKIP']);
  near((await db.taste('')).find((x) => x.value === 'a')!.weight, 0.04);
  assert.equal((await db.taste('')).find((x) => x.value === 'b'), undefined);
  assert.ok(Profile.parse((await db.session())!.weights).get('artist:b')! < 0);
});

// ---------------- 第 10–11 步：上报 / 拉回（RecoSyncTest）----------------
const sev = (id: string, owner = 'u', at = Date.now()) => newEvent({ eventId: id, owner, sessionId: 's', type: 'LISTEN_PROGRESS', songId: 't01', reason: '30;play', occurredAt: at });
const TZ = 'America/Toronto';
test('分批上报并标记', async () => {
  const db = new MemStore(); for (let i = 0; i < 450; i++) await db.addEvent(sev(`e${i}`)); await db.addEvent(sev('anon', ''));
  const sent: number[] = [];
  await Sync.run(db, 'u', async (fn, a) => { if (fn === 'tovcore_reco_ingest') sent.push((a.p_events as unknown[]).length); return null; }, { timeZone: TZ });
  assert.deepEqual(sent, [200, 200, 50]); assert.equal(await db.pendingCount('u'), 0); assert.equal(await db.pendingCount(''), 1);
});
test('失败留着下次报', async () => {
  const db = new MemStore(); await db.addEvent(sev('e1'));
  await assert.rejects(Sync.run(db, 'u', async () => { throw new Error('offline'); }, { timeZone: TZ }));
  assert.equal(await db.pendingCount('u'), 1);
});
test('事件按本地日期', () => {
  const o = Sync.eventsJson([sev('e1', 'u', 1_759_978_800_000)], TZ)[0];
  assert.equal(o.day, '2025-10-08'); assert.equal(o.reason, '30;play'); assert.equal(o.at, 1_759_978_800_000);
});
test('报票后撤票删掉', async () => {
  const db = new MemStore();
  await db.putTag({ owner: 'u', songId: 'a', tagKey: 'season', value: 'CHRISTMAS', updatedAt: 1, synced: false });
  await db.putTag({ owner: 'u', songId: 'b', tagKey: 'season', value: '', updatedAt: 1, synced: false });
  let votes = 0;
  await Sync.run(db, 'u', async (fn, a) => { if (fn === 'tovcore_season_vote') votes = (a.p_votes as unknown[]).length; return 0; }, { timeZone: TZ });
  assert.equal(votes, 2); assert.equal((await db.pendingTags('u')).length, 0); assert.deepEqual((await db.tags('u')).map((t) => t.songId), ['a']);
  await db.putTag({ owner: 'u', songId: 'a', tagKey: 'season', value: 'NONE', updatedAt: 2, synced: false }); assert.equal((await db.pendingTags('u')).length, 1);
});
const taste = (fe: string, v: string, w: number, t: number) => ({ owner: 'u', feature: fe, value: v, weight: w, evidence: 1, updatedAt: t, sticky: false });
test('只传游标之后改过的口味', async () => {
  const db = new MemStore(); await db.putTaste([taste('theme', 'a', 0.3, 100), taste('theme', 'b', 0.2, 500)]);
  let rows: Record<string, unknown>[] = [];
  const next = await Sync.run(db, 'u', async (fn, a) => { if (fn === 'tovcore_reco_taste_put') rows = a.p_rows as Record<string, unknown>[]; return null; }, { timeZone: TZ, tasteSince: 200, now: 1000 });
  assert.equal(rows.length, 1); assert.equal(rows[0].v, 'b'); assert.equal(next, 1000);
});
test('口味合并：新的赢', async () => {
  const db = new MemStore(); await db.putTaste([taste('theme', 'a', 0.3, 100), taste('theme', 'b', 0.2, 500)]);
  assert.ok(await Sync.merge(db, 'u', { taste: [{ f: 'theme', v: 'a', w: 0.6, n: 3, t: 300, s: true }, { f: 'theme', v: 'b', w: -0.4, n: 2, t: 400 }, { f: 'artist', v: 'X', w: 0.1, n: 1, t: 50 }], votes: [] }));
  const m = new Map((await db.taste('u')).map((x) => [`${x.feature}:${x.value}`, x] as const));
  near(m.get('theme:a')!.weight, 0.6, 1e-6); assert.ok(m.get('theme:a')!.sticky); near(m.get('theme:b')!.weight, 0.2, 1e-6); near(m.get('artist:X')!.weight, 0.1, 1e-6);
});
test('节期票合并：本机没报的为准，库里撤了本机也撤', async () => {
  const db = new MemStore();
  await db.putTag({ owner: 'u', songId: 'a', tagKey: 'season', value: 'NEW_YEAR', updatedAt: 10, synced: false });
  await db.putTag({ owner: 'u', songId: 'b', tagKey: 'season', value: 'CHRISTMAS', updatedAt: 10, synced: true });
  await db.putTag({ owner: 'u', songId: 'c', tagKey: 'season', value: 'CHRISTMAS', updatedAt: 10, synced: true });
  assert.ok(await Sync.merge(db, 'u', { taste: [], votes: [{ song: 'a', value: 'CHRISTMAS', t: 20 }, { song: 'c', value: 'NONE', t: 20 }, { song: 'd', value: 'WEDDING', t: 20 }] }));
  const m = new Map((await db.tags('u')).map((t) => [t.songId, t] as const));
  assert.equal(m.get('a')!.value, 'NEW_YEAR'); assert.equal(m.get('b'), undefined); assert.equal(m.get('c')!.value, 'NONE');
  assert.equal(m.get('d')!.value, 'WEDDING'); assert.ok(m.get('d')!.synced);
});

// D-327：电台音源 / 语言多选
import { radioFilterAllows, radioFilterByPrefs, radioFilterToggle, radioFilterOf, radioFilterTimed, radioFilterWithTheo, radioFilterTheo, radioCandidates, nextTheo } from '../src/lib/reco.ts';
test('radio filter', () => {
  const yt = { hasMp3: false, hasYoutube: true, lang: 'en' }, mp3 = { hasMp3: true, hasYoutube: false, lang: 'ko' };
  const def = radioFilterByPrefs(false, 'zh');
  assert.deepEqual(def.langs, ['zh', 'yue', 'ko', 'ja']);  // D-359：中文界面默认含粤语 / 韩文 / 日文
  assert.equal(radioFilterAllows(def, yt), false);
  assert.equal(radioFilterAllows(def, mp3), true);
  assert.equal(radioFilterAllows(radioFilterToggle(def, 'langs', 'ko'), mp3), false);  // 取消韩文就不放韩文歌
  const ytOnly = radioFilterToggle(def, 'sources', 'audio');
  assert.equal(radioFilterAllows(ytOnly, mp3), false);
  assert.equal(radioFilterAllows(radioFilterToggle(ytOnly, 'langs', 'en'), yt), true);
  assert.deepEqual(radioFilterToggle(ytOnly, 'sources', 'youtube'), ytOnly);  // 最后一个取消不了
  assert.deepEqual(radioFilterByPrefs(true, 'zh').langs, ['zh', 'yue', 'en', 'ko', 'ja']);
  assert.equal(radioFilterOf(null), null);
  assert.equal(radioFilterOf('{"sources":[],"langs":["en"]}'), null);
  assert.deepEqual(radioFilterOf(JSON.stringify({ ...ytOnly, v: 2 })), ytOnly);
  assert.deepEqual(radioFilterOf('{"sources":["youtube"],"langs":["zh"]}')!.langs, ['zh', 'yue', 'ko', 'ja']);  // 旧存档「中文」= 中文那一组
  assert.deepEqual(radioFilterOf('{"sources":["youtube"],"langs":["zh"],"v":2}')!.langs, ['zh']);
});

// D-463 / D-465：歌词、神学分门槛（同安卓 RadioFilter.timed / minTheo）
test('radio filter 歌词 / 神学分', () => {
  const def = radioFilterByPrefs(false, 'zh');
  assert.equal(radioFilterTheo(def), 7);
  const on = radioFilterTimed(def);
  assert.equal(on.timed, true);
  assert.deepEqual(radioFilterTimed(on), def);   // 关掉 = 和原来一模一样（默认值不带字段）
  const t8 = radioFilterWithTheo(on, 8);
  assert.equal(radioFilterTheo(t8), 8);
  assert.deepEqual(radioFilterWithTheo(t8, 7), on);
  assert.equal(radioFilterTheo(radioFilterWithTheo(def, 5)), 7);   // 不在档位里的当默认
  // 存档 / 上传格式同安卓 toJson：timed、theo 只在不是默认时带
  assert.deepEqual(radioFilterOf(JSON.stringify({ ...t8, v: 2 })), t8);
  assert.deepEqual(radioFilterOf(JSON.stringify({ ...def, v: 2, theo: 7, timed: false })), def);
  assert.equal(radioFilterOf(JSON.stringify({ ...def, v: 2, theo: 0 }))!.theo, 0);
  assert.deepEqual([7, 8, 9, 0, 6].map(nextTheo), [8, 9, 0, 6, 7]);   // 电视神学分键（同安卓 TvKeys.nextTheo）
});

test('电台先按语言再分快慢（D-464）', () => {
  // 中文慢歌够 30 首、英文歌没标快慢：原来先分快慢会把没标的英文歌全去掉
  const zh = Array.from({ length: 30 }, (_, i) => ({ ...song(`z${i}`, `Z${i}`), tempo: 's', lang: 'zh' }));
  const en = Array.from({ length: 40 }, (_, i) => ({ ...song(`e${i}`, `E${i}`), tempo: '', lang: 'en' }));
  const f = { sources: ['youtube', 'audio'], langs: ['en'] };
  const r = radioCandidates([...zh, ...en], f, SLOW);
  assert.equal(r.relaxed, false);
  assert.equal(r.cands.length, 40);
  // 滚动歌词开着、清单到了：只留有时间轴的（硬条件，从不放宽，D-468）
  const timedF = radioFilterTimed(f);
  assert.deepEqual(radioCandidates([...zh, ...en], timedF, SLOW, undefined, (id) => id === 'e3').cands.map((s) => s.id), ['e3']);
  const none = radioCandidates([...zh, ...en], timedF, SLOW, undefined, () => false);
  assert.equal(none.timedRelaxed, false); assert.equal(none.cands.length, 0);
  // 有时间轴的都已在队列（exclude）：不放没时间轴的，也不因为排完了就放宽语言（重复放交给 radioBatch）
  const done = radioCandidates([...zh, ...en], timedF, SLOW, undefined, (id) => id === 'e3' || id === 'z1', undefined, new Set(['e3']));
  assert.equal(done.relaxed, false); assert.equal(done.cands.length, 0);
  // 选的语言里一首有时间轴的都没有，才放宽语言（仍只放有时间轴的）
  assert.deepEqual(radioCandidates([...zh, ...en], timedF, SLOW, undefined, (id) => id === 'z1').cands.map((s) => s.id), ['z1']);
  // 先筛时间轴再分快慢：慢歌里有时间轴的不到 30 首，没标快慢的有时间轴的歌也进来
  const mix = [...zh.map((s) => ({ ...s, lang: 'en' })), ...en];
  assert.equal(radioCandidates(mix, timedF, SLOW, undefined, (id) => id === 'z1' || id === 'e5').cands.length, 2);
  // 清单还没到（null）先不筛
  assert.equal(radioCandidates([...zh, ...en], timedF, SLOW, undefined, null).cands.length, 40);
  // 神学分是硬条件：语言太少放宽时也不放门槛以下的
  const low = [...zh.map((s) => ({ ...s, theo: 6 })), { ...song('e0', 'E0'), lang: 'en', tempo: 's', theo: 9 }];
  const rl = radioCandidates(low, f, SLOW);
  assert.equal(rl.relaxed, false); assert.deepEqual(rl.cands.map((s) => s.id), ['e0']);
});

test('电台打乱（D-464）：选哪些歌照分数，顺序随机', () => {
  const cands = Array.from({ length: 60 }, (_, i) => song(`s${i}`, `A${i}`));
  const a = Reranker.radio(cands, 10, noExplicit(), emptySnapshot(), now, [], defaultIntent(), seeded(1)).map((s) => s.id);
  const b = Reranker.radio(cands, 10, noExplicit(), emptySnapshot(), now, [], defaultIntent(), seeded(2)).map((s) => s.id);
  assert.equal(a.length, 10); assert.equal(new Set(a).size, 10);
  assert.notDeepEqual(a, b);
});

// 视频类型从目录到推荐池不能丢失，否则没人投票的歌词 / 歌谱都筛不出来。
test('默认视频类型进入推荐池，歌词筛选优先与安卓一致', () => {
  const pool = buildPool([
    { id: 'lyric', title: '歌词版', artist: 'A', hasMp3: true, hasYoutube: true, forms: ['lyric'] },
    { id: 'chord', title: '和弦谱版', artist: 'B', hasMp3: false, hasYoutube: true, forms: ['lyric', 'chord'] },
    { id: 'live', title: '现场版', artist: 'C', hasMp3: false, hasYoutube: true, forms: ['live'] },
  ]);
  const intent = { ...defaultIntent(), form: ['lyric'] };
  assert.deepEqual(pool.filter((s) => (s.forms ?? []).includes('chord')).map((s) => s.id), ['chord']);
  assert.equal(Engine.intentBoost(pool[0], intent), 3);
  assert.equal(Engine.intentBoost(pool[1], intent), 3);
  assert.equal(Engine.intentBoost(pool[2], intent), 0.6);
});

test('平台发布日期：30天内20%，90天递减归零，缺失/未来/无效日期不加权', () => {
  const published = '2026-07-01', t = Date.parse(published + 'T00:00:00Z');
  near(Engine.freshness(published, t), 1.2);
  near(Engine.freshness(published, t + 30 * DAY), 1.2);
  near(Engine.freshness(published, t + 60 * DAY), 1.1);
  near(Engine.freshness(published, t + 90 * DAY), 1);
  for (const date of [undefined, '', '2026', '2026-02-30', 'bad', '2026-07-02']) near(Engine.freshness(date, t), 1);
});
