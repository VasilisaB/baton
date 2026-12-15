PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS archive_import_runs (
  id TEXT PRIMARY KEY, source_label TEXT NOT NULL, scope TEXT NOT NULL,
  original_count INTEGER NOT NULL, original_bytes INTEGER NOT NULL,
  original_manifest_key TEXT NOT NULL, processing_manifest_key TEXT NOT NULL,
  verified_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS archive_files (
  sha256 TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK(bytes > 0),
  r2_key TEXT NOT NULL, b2_key TEXT NOT NULL, b2_version_id TEXT,
  primary_verified_at TEXT NOT NULL, backup_verified_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS archive_assets (
  id TEXT PRIMARY KEY, file_sha256 TEXT NOT NULL REFERENCES archive_files(sha256),
  filename TEXT NOT NULL, media_type TEXT NOT NULL CHECK(media_type = 'image/jpeg'),
  width INTEGER NOT NULL, height INTEGER NOT NULL, capture_date TEXT,
  capture_local_timestamp TEXT, capture_timezone_known INTEGER NOT NULL,
  source_mtime_ns TEXT NOT NULL, render_contract_id TEXT NOT NULL,
  colour_policy TEXT NOT NULL, import_run_id TEXT NOT NULL REFERENCES archive_import_runs(id),
  UNIQUE(id,file_sha256)
);
CREATE INDEX IF NOT EXISTS archive_assets_date ON archive_assets(capture_date);
CREATE TABLE IF NOT EXISTS archive_derivatives (
  asset_id TEXT NOT NULL REFERENCES archive_assets(id), render_contract_id TEXT NOT NULL,
  edge INTEGER NOT NULL CHECK(edge IN (256,768,2048)), sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
  r2_key TEXT NOT NULL, verified_at TEXT NOT NULL,
  PRIMARY KEY(asset_id,render_contract_id,edge)
);
CREATE TABLE IF NOT EXISTS archive_publications (
  revision TEXT PRIMARY KEY, manifest_key TEXT NOT NULL, manifest_sha256 TEXT NOT NULL,
  asset_count INTEGER NOT NULL, prepared_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS archive_publication_assets (
  revision TEXT NOT NULL REFERENCES archive_publications(revision),
  asset_id TEXT NOT NULL, file_sha256 TEXT NOT NULL, PRIMARY KEY(revision,asset_id),
  FOREIGN KEY(asset_id,file_sha256) REFERENCES archive_assets(id,file_sha256)
);
