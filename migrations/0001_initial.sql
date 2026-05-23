-- 自治体オープンデータCMS: 初期スキーマ

-- 部署テーブル
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ユーザープロファイル (Supabase Authと連携)
CREATE TABLE IF NOT EXISTS user_profiles (
  id TEXT PRIMARY KEY,         -- Supabase Auth の user ID (UUID)
  email TEXT NOT NULL UNIQUE,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'editor' CHECK(role IN ('admin', 'editor')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ユーザー・部署の多対多テーブル
CREATE TABLE IF NOT EXISTS user_departments (
  user_id       TEXT NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  department_id TEXT NOT NULL REFERENCES departments(id)   ON DELETE CASCADE,
  is_primary    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, department_id)
);

-- カテゴリーテーブル
CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- データセットテーブル
CREATE TABLE IF NOT EXISTS datasets (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  title TEXT NOT NULL,
  description TEXT,
  notes TEXT,
  department_id TEXT NOT NULL REFERENCES departments(id),
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  license TEXT NOT NULL DEFAULT 'CC BY 4.0',
  tags TEXT NOT NULL DEFAULT '[]',   -- JSON配列 ["タグ1","タグ2"]
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'published', 'archived')),
  created_by TEXT REFERENCES user_profiles(id) ON DELETE SET NULL,
  updated_by TEXT REFERENCES user_profiles(id) ON DELETE SET NULL,
  published_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- データセットリソーステーブル (ファイル・外部リンク)
CREATE TABLE IF NOT EXISTS dataset_resources (
  id TEXT PRIMARY KEY DEFAULT (lower(hex(randomblob(16)))),
  dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  format TEXT NOT NULL,       -- CSV, JSON, XML, PDF, XLSX, etc.
  url TEXT,                   -- 外部URL (R2以外の場合)
  r2_key TEXT,                -- R2ストレージキー
  file_size INTEGER,
  encoding TEXT,              -- UTF-8, Shift_JIS, EUC-JP など (バイナリ形式はNULL)
  last_modified TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- インデックス
CREATE INDEX IF NOT EXISTS idx_datasets_department      ON datasets(department_id);
CREATE INDEX IF NOT EXISTS idx_datasets_category        ON datasets(category_id);
CREATE INDEX IF NOT EXISTS idx_datasets_status          ON datasets(status);
CREATE INDEX IF NOT EXISTS idx_datasets_published_at    ON datasets(published_at);
CREATE INDEX IF NOT EXISTS idx_dataset_resources_dataset ON dataset_resources(dataset_id);
CREATE INDEX IF NOT EXISTS idx_user_departments_user    ON user_departments(user_id);
CREATE INDEX IF NOT EXISTS idx_user_departments_dept    ON user_departments(department_id);

-- 初期データ: カテゴリー
INSERT OR IGNORE INTO categories (id, name, slug, description, sort_order) VALUES
  ('cat-population',     '人口・世帯',   'population',     '人口統計、世帯数など',             1),
  ('cat-finance',        '財政',         'finance',        '予算、決算、財政状況など',         2),
  ('cat-education',      '教育',         'education',      '学校、教育機関に関するデータ',     3),
  ('cat-welfare',        '福祉・健康',   'welfare',        '社会福祉、医療・健康に関するデータ', 4),
  ('cat-environment',    '環境',         'environment',    '環境、自然、廃棄物に関するデータ', 5),
  ('cat-infrastructure', '都市・インフラ', 'infrastructure', '道路、公共施設、都市計画など',   6),
  ('cat-economy',        '産業・経済',   'economy',        '産業、商業、農業などに関するデータ', 7),
  ('cat-safety',         '安全・防災',   'safety',         '消防、警察、防災に関するデータ',   8),
  ('cat-other',          'その他',       'other',          'その他のデータ',                   99);
