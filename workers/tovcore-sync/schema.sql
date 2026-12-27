-- TovCore Unified Cloudflare D1 Schema (tovcore-db)
-- Pure Cloudflare D1 + R2 + Workers architecture. Zero external database dependencies.

-- 1. Accounts, OTP, Sessions, TV Pairing & V2 Idempotent Op Log
CREATE TABLE IF NOT EXISTS tovcore_users (
  user_id TEXT PRIMARY KEY, -- 36-char lowercase UUID (preserves legacy R2 & reco keys)
  email TEXT UNIQUE,
  apple_sub TEXT UNIQUE,
  display_name TEXT,
  public_id TEXT UNIQUE,
  old_public_id TEXT UNIQUE,
  prefs_public INTEGER NOT NULL DEFAULT 1,
  playlist_auto_public INTEGER NOT NULL DEFAULT 1,
  radio_style TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleting')),
  server_seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_email ON tovcore_users(email);
CREATE INDEX IF NOT EXISTS idx_users_public_id ON tovcore_users(public_id);

CREATE TABLE IF NOT EXISTS tovcore_otp_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_sessions (
  session_id TEXT PRIMARY KEY,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  email TEXT,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL,
  is_tv INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON tovcore_sessions(user_id);

CREATE TABLE IF NOT EXISTS tovcore_tv_logins (
  device_hash TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  user_id TEXT,
  created_at INTEGER NOT NULL,
  approved_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tv_logins_code ON tovcore_tv_logins(code);

CREATE TABLE IF NOT EXISTS tovcore_applied_ops (
  user_id TEXT NOT NULL,
  op_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  op_type TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, op_id)
);

-- 2. Reactions, Artist Prefs, Playlists & Playlist Adds
CREATE TABLE IF NOT EXISTS tovcore_reactions (
  user_id TEXT NOT NULL,
  song_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('like', 'favorite', 'more', 'skip', 'more_artist', 'block_artist', 'block_label')),
  created_at TEXT NOT NULL,
  updated_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, song_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_reactions_song_kind ON tovcore_reactions(song_id, kind);
CREATE INDEX IF NOT EXISTS idx_reactions_user_kind ON tovcore_reactions(user_id, kind);

CREATE TABLE IF NOT EXISTS tovcore_artist_prefs (
  user_id TEXT NOT NULL,
  artist_name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('less', 'block')),
  updated_seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, artist_name)
);

CREATE TABLE IF NOT EXISTS tovcore_playlists (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  song_ids_json TEXT NOT NULL DEFAULT '[]',
  plan_json TEXT,
  public_id TEXT UNIQUE,
  old_public_id TEXT UNIQUE,
  published_at TEXT,
  forked_from TEXT,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  updated_seq INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_playlists_public ON tovcore_playlists(public_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_playlists_published ON tovcore_playlists(published_at DESC) WHERE public_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS tovcore_playlist_adds (
  user_id TEXT NOT NULL,
  playlist_id TEXT NOT NULL,
  song_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, playlist_id, song_id)
);
CREATE INDEX IF NOT EXISTS idx_playlist_adds_song ON tovcore_playlist_adds(song_id);

-- 3. Staged Blobs & Originals
CREATE TABLE IF NOT EXISTS tovcore_staged_blobs (
  upload_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('audio', 'score', 'screenshot')),
  r2_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'staged' CHECK (status IN ('staged', 'attached')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_staged_blobs_gc ON tovcore_staged_blobs(status, expires_at);

CREATE TABLE IF NOT EXISTS tovcore_originals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  request_id TEXT,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  credits TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'zh',
  lyrics TEXT NOT NULL,
  chords TEXT,
  note TEXT,
  audio_path TEXT,
  score_paths_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_originals_user_req ON tovcore_originals(user_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_originals_status_created ON tovcore_originals(status, created_at DESC);

CREATE TABLE IF NOT EXISTS tovcore_original_reports (
  original_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (original_id, user_id)
);

-- 4. 2A Community Dynamic Song Library (unified 5-state enum + tombstone lock)
CREATE TABLE IF NOT EXISTS tovcore_community_songs (
  song_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('youtube', 'audio_url', 'upload')),
  yt_id TEXT UNIQUE,
  audio_url TEXT UNIQUE,
  audio_path TEXT,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'zh' CHECK (lang IN ('zh', 'en', 'other')),
  lyrics TEXT,
  canonical_song_id TEXT,
  user_id TEXT,
  author_name TEXT NOT NULL DEFAULT '弟兄姊妹',
  ip_hash TEXT,
  report_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'hidden', 'withdrawn', 'removed', 'promoted')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_community_songs_active ON tovcore_community_songs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_songs_ip_created ON tovcore_community_songs(ip_hash, created_at DESC);

CREATE TABLE IF NOT EXISTS tovcore_community_song_reports (
  song_id TEXT NOT NULL,
  reporter_key TEXT NOT NULL,
  user_id TEXT,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (song_id, reporter_key)
);

-- 5. Social, Follows, Blocks, Bans & Now Playing
CREATE TABLE IF NOT EXISTS tovcore_follows (
  follower_id TEXT NOT NULL,
  followee_id TEXT NOT NULL,
  social INTEGER NOT NULL DEFAULT 0,
  radio INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (follower_id, followee_id)
);
CREATE INDEX IF NOT EXISTS idx_follows_followee ON tovcore_follows(followee_id);

CREATE TABLE IF NOT EXISTS tovcore_blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  blocked_handle TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS tovcore_banned_users (
  user_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  banned_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_now_playing (
  user_id TEXT PRIMARY KEY,
  song_id TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 6. Community Posts, Replies, Feedback & Contributions
CREATE TABLE IF NOT EXISTS tovcore_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  song_id TEXT,
  body TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  scripture TEXT,
  is_feedback INTEGER NOT NULL DEFAULT 0,
  screenshots_json TEXT NOT NULL DEFAULT '[]',
  feedback_request_id TEXT,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  reply_n INTEGER NOT NULL DEFAULT 0,
  amen_n INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  edited_at TEXT,
  deleted_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_feedback_req ON tovcore_posts(user_id, feedback_request_id) WHERE feedback_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_posts_created ON tovcore_posts(created_at DESC);

CREATE TABLE IF NOT EXISTS tovcore_post_replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  floor INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  quote_floor INTEGER,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  amen_n INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  edited_at TEXT,
  deleted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_post_replies_post ON tovcore_post_replies(post_id, floor);

CREATE TABLE IF NOT EXISTS tovcore_post_amens (
  kind TEXT NOT NULL CHECK (kind IN ('post', 'reply')),
  target INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (kind, target, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_post_saves (
  user_id TEXT NOT NULL,
  post_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

CREATE TABLE IF NOT EXISTS tovcore_post_reports (
  kind TEXT NOT NULL CHECK (kind IN ('post', 'reply')),
  target INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (kind, target, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_post_seen (
  user_id TEXT PRIMARY KEY,
  seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_contrib (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contrib_user ON tovcore_contrib(user_id);

-- 7. Lyrics Wiki, Timed Lyrics & PPT Revisions
CREATE TABLE IF NOT EXISTS tovcore_lyrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id TEXT NOT NULL,
  user_id TEXT,
  author_name TEXT NOT NULL DEFAULT '弟兄姊妹',
  kind TEXT NOT NULL DEFAULT 'original',
  lang TEXT NOT NULL DEFAULT 'zh',
  body TEXT NOT NULL,
  note TEXT,
  harvest_source TEXT,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lyrics_song ON tovcore_lyrics(song_id);

CREATE TABLE IF NOT EXISTS tovcore_lyric_revs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lyric_id INTEGER NOT NULL,
  song_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '弟兄姊妹',
  body TEXT NOT NULL,
  summary TEXT,
  restored_from INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lyric_revs_lyric ON tovcore_lyric_revs(lyric_id, id DESC);

CREATE TABLE IF NOT EXISTS tovcore_lyric_votes (
  lyric_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  stance INTEGER NOT NULL CHECK (stance IN (-1, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (lyric_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_lyric_reports (
  lyric_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (lyric_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_lyrics_timed (
  song_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  lrc TEXT NOT NULL,
  trans TEXT,
  youtube TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (song_id, lang)
);

CREATE TABLE IF NOT EXISTS tovcore_ppt_revs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id TEXT NOT NULL,
  lang TEXT NOT NULL,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '弟兄姊妹',
  body TEXT NOT NULL,
  summary TEXT,
  restored_from INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ppt_revs_song_lang ON tovcore_ppt_revs(song_id, lang, id DESC);

-- 8. Wiki Revisions, Admin Edits, Corrections, Objections, Warnings, Links & Submissions
CREATE TABLE IF NOT EXISTS tovcore_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  reason TEXT,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '弟兄姊妹',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reverted', 'voided', 'accepted')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revisions_target ON tovcore_revisions(kind, target, id DESC);

CREATE TABLE IF NOT EXISTS tovcore_revision_reports (
  revision_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (revision_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_editor_trust (
  user_id TEXT PRIMARY KEY,
  daily_limit INTEGER NOT NULL DEFAULT 30,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_limit_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'granted', 'denied')),
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS tovcore_admin_edits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  song_id TEXT NOT NULL DEFAULT '',
  artist TEXT NOT NULL DEFAULT '',
  album TEXT NOT NULL DEFAULT '',
  value TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_song_hidden (
  song_id TEXT PRIMARY KEY,
  reason TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_artist_recommend (
  artist TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_song_recommend (
  song_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  target TEXT NOT NULL,
  field TEXT NOT NULL,
  current_value TEXT,
  suggestion TEXT,
  reason TEXT NOT NULL,
  source_url TEXT,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_corrections_target ON tovcore_corrections(kind, target);

CREATE TABLE IF NOT EXISTS tovcore_correction_votes (
  correction_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  stance INTEGER NOT NULL CHECK (stance IN (-1, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (correction_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_correction_reports (
  correction_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (correction_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_objections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id TEXT NOT NULL,
  target TEXT NOT NULL,
  rubric_version TEXT,
  reason TEXT NOT NULL,
  scripture TEXT,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_objections_song ON tovcore_objections(song_id);

CREATE TABLE IF NOT EXISTS tovcore_objection_agrees (
  objection_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  stance INTEGER NOT NULL CHECK (stance IN (-1, 1)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (objection_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_objection_reports (
  objection_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (objection_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_artist_warnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  artist TEXT NOT NULL,
  person TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'note',
  summary TEXT NOT NULL,
  source_url TEXT,
  event_year INTEGER,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_artist_warnings_artist ON tovcore_artist_warnings(artist);

CREATE TABLE IF NOT EXISTS tovcore_artist_warning_reports (
  warning_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (warning_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_song_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  song_id TEXT NOT NULL,
  url TEXT NOT NULL,
  note TEXT,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_song_links_song ON tovcore_song_links(song_id);

CREATE TABLE IF NOT EXISTS tovcore_song_link_reports (
  link_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL,
  handled_at TEXT,
  PRIMARY KEY (link_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  from_page TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 9. Sitewide Votes, Listening Stats & Legacy Reco Taste Sync
CREATE TABLE IF NOT EXISTS tovcore_tag_votes (
  target_kind TEXT NOT NULL,
  target TEXT NOT NULL,
  kind TEXT NOT NULL,
  user_id TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (target_kind, target, kind, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_tempo_votes (
  song_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  tempo TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (song_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_tempo_state (
  song_id TEXT PRIMARY KEY,
  tempo TEXT NOT NULL,
  locked INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tovcore_version_votes (
  song_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  version TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (song_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_season_votes (
  song_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (song_id, user_id)
);

CREATE TABLE IF NOT EXISTS tovcore_listen_songs (
  user_id TEXT NOT NULL,
  song_id TEXT NOT NULL,
  plays INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, song_id)
);
CREATE INDEX IF NOT EXISTS idx_listen_songs_song ON tovcore_listen_songs(song_id);

CREATE TABLE IF NOT EXISTS tovcore_reco_taste (
  user_id TEXT NOT NULL,
  feature TEXT NOT NULL,
  value TEXT NOT NULL,
  weight REAL NOT NULL DEFAULT 0,
  evidence REAL NOT NULL DEFAULT 0,
  sticky INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  ignored INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, feature, value)
);

CREATE TABLE IF NOT EXISTS tovcore_reco_evidence_daily (
  user_id TEXT NOT NULL,
  device TEXT NOT NULL,
  feature TEXT NOT NULL,
  day TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, device, feature, day)
);

-- 10. Cron Idempotency / Deduplication Lock
CREATE TABLE IF NOT EXISTS tovcore_cron_runs (
  job_name TEXT NOT NULL,
  window_key TEXT NOT NULL,
  ran_at TEXT NOT NULL,
  sent_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (job_name, window_key)
);

-- 11. Group Live Sync Sessions (Host-controlled mute-by-default group singalong, isolated from tovcore_playlists)
CREATE TABLE IF NOT EXISTS tovcore_group_sessions (
  code TEXT PRIMARY KEY,
  host_token_hash TEXT NOT NULL,
  owner_user_id TEXT,
  title TEXT NOT NULL,
  theme TEXT DEFAULT '',
  scripture TEXT DEFAULT '',
  songs_json TEXT NOT NULL,
  state_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_group_sessions_expires ON tovcore_group_sessions(expires_at);

-- 12. OpenWorship Remote MCP & In-App AI Proposal Inbox (Two-Phase Owner Confirmation)
CREATE TABLE IF NOT EXISTS tovcore_mcp_proposals (
  proposal_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'worship_setlist',
  title TEXT NOT NULL,
  song_ids_json TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'remote-mcp',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mcp_proposals_user_status ON tovcore_mcp_proposals(user_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_proposals_user_idem ON tovcore_mcp_proposals(user_id, idempotency_key);

-- 13. MCP 投影片 deck（D-543 create_worship_slides；30 天过期，匿名按 IP 哈希限流）
CREATE TABLE IF NOT EXISTS tovcore_mcp_slide_decks (
  deck_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  theme TEXT NOT NULL DEFAULT 'dark',
  deck_json TEXT NOT NULL,
  creator_key TEXT NOT NULL,
  user_id TEXT,
  idempotency_key TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_slide_decks_creator ON tovcore_mcp_slide_decks(creator_key, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_slide_decks_idem ON tovcore_mcp_slide_decks(creator_key, idempotency_key) WHERE idempotency_key IS NOT NULL;
