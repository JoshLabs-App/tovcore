-- TovCore Cloud Recommendation & User Profile Engine v2 (Cloudflare D1 - $0 Free Plan Optimized)
-- Design principles:
-- 1. One-Row-Per-Actor Snapshot (`reco_profiles`): Combines recent listening stream, recent searches,
--    per-song feedback stats, 2-4 sub-taste clusters, Discover Weekly snapshot, shelf bandit counters,
--    and idempotent event ring-buffer into a single row UPSERT per batch flush (saves >95% D1 row writes).
-- 2. Incremental Co-occurrence & Sequential Worship Flow (`reco_cooccur`): Updated on playlist save
--    and consecutive song completions (A -> B), avoiding full-table batch scans on 10ms Free Workers.
-- 3. Bayesian Crowd Quality (`reco_song_quality`): Aggregates starts, completes, repeats, early skips,
--    and playlist additions across all listeners to smooth completion rate priors.

CREATE TABLE IF NOT EXISTS reco_profiles (
  actor_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('account', 'anon')),
  profile_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  last_active_day TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reco_profiles_kind_updated
  ON reco_profiles (kind, updated_at);

CREATE TABLE IF NOT EXISTS reco_cooccur (
  src_id TEXT NOT NULL,
  dst_id TEXT NOT NULL,
  co_weight REAL NOT NULL DEFAULT 0,
  seq_weight REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (src_id, dst_id)
);

CREATE INDEX IF NOT EXISTS idx_reco_cooccur_src_co
  ON reco_cooccur (src_id, co_weight DESC);

CREATE INDEX IF NOT EXISTS idx_reco_cooccur_src_seq
  ON reco_cooccur (src_id, seq_weight DESC);

CREATE TABLE IF NOT EXISTS reco_song_quality (
  song_id TEXT PRIMARY KEY,
  starts INTEGER NOT NULL DEFAULT 0,
  completes INTEGER NOT NULL DEFAULT 0,
  repeats INTEGER NOT NULL DEFAULT 0,
  early_skips INTEGER NOT NULL DEFAULT 0,
  playlist_adds INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reco_dirty_songs (
  song_id TEXT PRIMARY KEY,
  touched_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reco_dirty_songs_touched
  ON reco_dirty_songs (touched_at ASC);

CREATE TABLE IF NOT EXISTS reco_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
