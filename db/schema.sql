-- Cloudflare D1 schema (permanent store). Idempotent: safe to run again.
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_status ON posts(status, created_at DESC);
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
-- The background job queue was removed from the site.
DROP TABLE IF EXISTS jobs;
-- Likes, views and phone alerts were removed from the site.
DROP TABLE IF EXISTS post_stats;
DROP TABLE IF EXISTS post_views;
DROP TABLE IF EXISTS post_votes;
DROP TABLE IF EXISTS stat_jobs_done;
DROP TABLE IF EXISTS push_subs;

-- Additive only: preserves existing posts, media, settings and audit history.
CREATE TABLE IF NOT EXISTS studio_audit (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_studio_audit_at ON studio_audit(at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_feed ON posts(status, COALESCE(json_extract(body, '$.pinned'), 0) DESC, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category_feed ON posts(status, json_extract(body, '$.category'), COALESCE(json_extract(body, '$.pinned'), 0) DESC, created_at DESC, id DESC);

-- Publisher memory: every published feed version (removed 48 hours after it stops being current)
-- and small saved values (publish_state, needs_rebuild).
CREATE TABLE IF NOT EXISTS versions (
  v INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
