-- APIキーテーブル (データセットごとに発行)
CREATE TABLE IF NOT EXISTS dataset_api_keys (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,  -- 先頭12文字 (表示用)
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_api_keys_dataset ON dataset_api_keys(dataset_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_hash    ON dataset_api_keys(key_hash);
