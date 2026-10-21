# 自治体オープンデータCMS

Cloudflare Workers + D1 + R2 + Supabase Auth で構築した自治体向けオープンデータ管理システム。

→ [画面イメージ](samples/画面イメージ.md)

## アーキテクチャ

```
公開ポータル (opendata.example.lg.jp) ← 任意: 公開Workerによるブラウザ向けHTML配信
  └── Public Worker → R2 (JSON読み取りのみ、D1不使用)

公開API (PUBLIC_DOMAIN/*)
  └── R2カスタムドメイン直接配信 (Workerなし)

管理画面 (admin.example.lg.jp) ← Cloudflare WAFでIP制限
  └── Admin Worker → D1 (CRUD) + R2 (ファイルアップロード)
      認証: Supabase Auth (Cookie + JWT / ES256)

アップロードAPI (admin.example.lg.jp/api/upload/*)
  └── Admin Worker → D1 (APIキー検証) + R2 (ファイル保存)
      認証: データセットごとのAPIキー (Bearer トークン)

Sync Worker (Cronで定期実行)
  └── D1(公開中データセット) → R2 (JSON生成)
      日次バッチでR2孤立ファイルのクリーンアップも実行
```

## R2のファイル構成

```
opendata-data/
├── metadata.json                       最終同期日時・統計
├── datasets/
│   ├── index.json                      全公開データセット一覧
│   └── {id}.json                       個別データセット詳細
├── departments/
│   ├── index.json                      部署一覧
│   └── {slug}/datasets.json            部署別データセット
├── categories/
│   ├── index.json                      カテゴリー一覧
│   └── {slug}/datasets.json            カテゴリー別データセット
└── resources/
    └── {datasetId}/{filename}           アップロードされたファイル
```

---

## デプロイチェックリスト

### Step 1 — Supabase

- [ ] [app.supabase.com](https://app.supabase.com) で新規プロジェクトを作成
- [ ] **Authentication > Settings** でメールサインアップを無効化（招待制にする）
  - "Disable sign ups" をオン
- [ ] **Authentication > Settings** でJWT有効期限を `86400`（1日）に変更
- [ ] 以下の値を控える（後でSecretとして設定）

  | 値 | 場所 |
  |----|------|
  | `SUPABASE_URL` | Project Settings > API > Project URL |
  | `SUPABASE_ANON_KEY` | Project Settings > API > anon public |
  | `SUPABASE_JWT_SECRET` | Project Settings > API > JWT Settings > JWT Secret |

---

### Step 2 — 設定ファイルの準備

```bash
# wrangler.sample.jsonc → wrangler.jsonc にコピーして値を書き換える
cp packages/admin/wrangler.sample.jsonc  packages/admin/wrangler.jsonc
cp packages/sync/wrangler.sample.jsonc   packages/sync/wrangler.jsonc

# 公開ポータルを使う場合
cp packages/public/wrangler.sample.jsonc packages/public/wrangler.jsonc

# ローカル開発用
cp packages/admin/.dev.vars.sample packages/admin/.dev.vars
cp packages/sync/.dev.vars.sample  packages/sync/.dev.vars
```

---

### Step 3 — Cloudflare リソース作成

```bash
npx wrangler login
npx wrangler d1 create opendata-db    # → 表示された database_id をメモ
npx wrangler r2 bucket create opendata-data
```

- [ ] `packages/admin/wrangler.jsonc` の `database_id` を書き換える
- [ ] `packages/sync/wrangler.jsonc` の `database_id` を書き換える
- [ ] `packages/admin/wrangler.jsonc` の `vars` に `SUPABASE_URL`・`SITE_NAME`・`PUBLIC_DOMAIN` を設定する
- [ ] `packages/sync/wrangler.jsonc` の `vars` に `PUBLIC_DOMAIN` を設定する
- [ ] （公開ポータルを使う場合）`packages/public/wrangler.jsonc` の `vars` に `SITE_NAME`・`PUBLIC_DOMAIN` を設定する

> `PUBLIC_DOMAIN` は Step 7 で設定する R2 カスタムドメイン（例: `opendata.example.lg.jp`）

---

### Step 4 — D1 マイグレーション

```bash
npm run migrate
```

`packages/admin/wrangler.jsonc` の D1 設定を参照し、`migrations/` 内のすべてのマイグレーションを順番に適用する。

- [ ] エラーなく完了すること

---

### Step 5 — デプロイ

```bash
# 管理画面 + Sync Worker をデプロイ（リポジトリのルートで実行）
npm run deploy

# 公開ポータル（HTML）も使う場合は追加でデプロイ
npm run deploy:public
```

- [ ] `opendata-admin` デプロイ成功
- [ ] `opendata-sync` デプロイ成功
- [ ] （任意）`opendata-public` デプロイ成功

> **Sync Cronの設定について**
>
> `packages/sync/wrangler.jsonc` の `triggers.crons` は用途に応じて使い分ける:
>
> | 設定 | 用途 |
> |------|------|
> | `["*/15 * * * *", "0 3 * * *"]` | **本番推奨**: 15分ごとにsync、毎日03:00 UTCにsync+cleanup |
> | `["0 3 * * *"]` | **開発時推奨**: R2のClass A操作（書き込み）を抑えるため1日1回にまとめる |
>
> R2のClass A操作（`put`）は無料枠を消費するため、開発中は日次1本に設定することを推奨。
> 本番デプロイ前に `["*/15 * * * *", "0 3 * * *"]` に変更すること。

---

### Step 6 — Secrets 設定

デプロイ後、Cloudflare Dashboard から設定する。

> **Workers & Pages > [ワーカー名] > Settings > Variables and Secrets**
> 「+ Add」で変数名と値を入力し、種別を **Secret** にして保存。

**opendata-admin** に設定する項目:

| 変数名 | 値 |
|--------|----|
| `SUPABASE_JWT_SECRET` | Supabase > Project Settings > API > JWT Secret |
| `SUPABASE_ANON_KEY` | Supabase > Project Settings > API > anon public |
| `SITE_NAME` | 例: `○○市` |

**opendata-sync** に設定する項目:

| 変数名 | 値 |
|--------|----|
| `SYNC_SECRET` | 手動トリガー用の任意の文字列（推測されにくいもの） |

- [ ] opendata-admin に3項目すべて設定済み
- [ ] opendata-sync に1項目設定済み

---

### Step 7 — R2 カスタムドメイン設定（公開API）

Worker不要。R2バケットにカスタムドメインを直接紐付ける。

> **Cloudflare Dashboard > R2 > opendata-data > Settings > Custom Domains > Connect Domain**

1. `opendata.example.lg.jp` を入力して Connect
2. DNSレコードが自動追加される（ドメインがCloudflareで管理されている必要あり）
3. 数分でHTTPS配信が有効になる

- [ ] カスタムドメインで `https://opendata.example.lg.jp/metadata.json` にアクセスできること

**CORS設定（必要な場合）:**

> R2 > opendata-data > Settings > CORS Policy

```json
[
  {
    "AllowedOrigins": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "MaxAgeSeconds": 900
  }
]
```

---

### Step 8 — 管理画面ドメイン設定

> Workers & Pages > opendata-admin > Settings > Triggers > Custom Domains

- [ ] `admin.example.lg.jp` を `opendata-admin` に設定

または `packages/admin/wrangler.jsonc` の `routes` にコメントアウトされている行を記入してデプロイしても可。

---

### Step 9 — 初期管理者の作成

```bash
# 1. Supabase でメール招待
#    Dashboard > Authentication > Users > "Invite user"
#    → 自分のメールアドレスを入力して招待

# 2. 招待メールのリンクからパスワードを設定して管理画面にログイン
#    https://admin.example.lg.jp/login

# 3. 初回ログインで user_profiles に editor として自動登録される
#    → D1 で admin に昇格
npx wrangler d1 execute opendata-db --remote \
  --command "UPDATE user_profiles SET role='admin' WHERE email='your@email.com'"
```

- [ ] 管理画面にログインできること
- [ ] 管理画面 > 部署管理 で部署を追加
- [ ] 管理画面 > ユーザー管理 で自分の部署を設定

---

### Step 10 — 動作確認

```bash
# Sync を手動実行して R2 にデータを書き出す
curl "https://opendata-sync.YOUR_SUBDOMAIN.workers.dev/trigger?secret=YOUR_SYNC_SECRET"

# 公開APIで JSON が返ることを確認 (PUBLIC_DOMAIN は Step 7 で設定した R2 カスタムドメイン)
curl "https://PUBLIC_DOMAIN/metadata.json"
curl "https://PUBLIC_DOMAIN/datasets/index.json"
```

- [ ] Sync が正常終了 (`ok: true` が返る)
- [ ] R2カスタムドメインで各JSONが取得できる

---

## ローカル開発

```bash
npm install

# 管理画面 (http://localhost:8788)
npm run dev:admin

# 公開ポータル (http://localhost:8789)
npm run dev:public
```

`packages/admin/.dev.vars` がローカル用の環境変数ファイル。
`http://localhost:8788/dev-login` を開くとユーザーを選んでログインできる（本番環境では無効）。

## ロール定義

| ロール   | 権限                                         |
|---------|----------------------------------------------|
| admin   | 全データセット編集、ユーザー管理、部署・カテゴリー管理 |
| editor  | 所属部署のデータセットのみ編集可能（複数部署対応）    |

## セキュリティ

- **IP制限**: Cloudflare WAF で管理画面ドメインにアクセス制限
- **HTTP-Only Cookie**: セッショントークンはJS非アクセスのCookieに保存（XSS対策）
- **JWT検証**: Supabase発行のJWTをES256（ECC P-256）で署名検証、HS256（DEV用）にも対応
- **部署ロール制御**: editorは所属部署のデータセットのみ編集可（複数部署対応）
- **APIキー認証**: アップロードAPIはデータセット単位でAPIキーを発行。DBにはSHA-256ハッシュのみ保存（平文は発行時のみ表示）
- **R2分離**: 公開APIはWorkerなしR2直接配信 → D1に一切触れない
- **CORS**: R2バケットのCORSポリシーで制御

## 公開API

R2カスタムドメインから直接配信（Workerなし）:

| エンドポイント | 内容 |
|--------------|------|
| `GET /metadata.json` | 同期メタデータ |
| `GET /datasets/index.json` | 全公開データセット一覧 |
| `GET /datasets/{id}.json` | データセット詳細 |
| `GET /departments/index.json` | 部署一覧 |
| `GET /departments/{slug}/datasets.json` | 部署別データセット |
| `GET /categories/index.json` | カテゴリー一覧 |
| `GET /categories/{slug}/datasets.json` | カテゴリー別データセット |

## アップロードAPI

管理画面ドメイン経由でファイルをプログラムからアップロードできるAPI。外部システムとの連携やバッチ処理に使用する。

**APIキーの発行**: 管理画面 > データセット編集 > 「🔑 APIキー」ボタン

**エンドポイント:**

```
POST /api/upload/{dataset_id}
Authorization: Bearer odk_xxxxxxxxxxxxxxxxxxxxxxxxxxxx
Content-Type: multipart/form-data
```

| フィールド | 必須 | 内容 |
|-----------|------|------|
| `file` | ✓ | アップロードするファイル（最大50MB） |
| `name` | | リソース名（省略時はファイル名） |
| `description` | | 説明 |
| `format` | | フォーマット（省略時は拡張子から自動判定） |
| `encoding` | | 文字コード（省略時は自動検出） |

**使用例:**

```bash
curl -X POST \
  -H "Authorization: Bearer odk_xxxxxxxxxxxxxxxxxxxxxxxxxxxx" \
  -F "file=@population_2024.csv" \
  https://admin.example.lg.jp/api/upload/{dataset_id}
```

**レスポンス (201):**

```json
{
  "ok": true,
  "resource": {
    "id": "...",
    "dataset_id": "...",
    "name": "population_2024",
    "format": "CSV",
    "r2_key": "resources/{dataset_id}/....csv",
    "file_size": 12345,
    "encoding": "UTF-8"
  }
}
```

**備考:**
- APIキーはデータセット単位で発行（他のデータセットへのアップロード不可）
- DBにはSHA-256ハッシュのみ保存。平文キーは発行時のみ表示されるため必ずコピーすること
- アップロード後、Sync Workerの次回実行で公開APIに反映される

## 技術スタック

- **ランタイム**: Cloudflare Workers (V8) — admin・sync・public（任意）
- **公開API**: Cloudflare R2 カスタムドメイン直接配信
- **データベース**: Cloudflare D1 (SQLite)
- **ストレージ**: Cloudflare R2 (S3互換)
- **認証**: Supabase Auth (JWT/ES256 + HS256 DEV用)
- **フロントエンド**: Vanilla JS / サーバーレンダリング MPA
- **依存パッケージ**: なし（Wrangler以外はゼロ依存）

## ライセンス

Apache License 2.0 — 詳細は [LICENSE](LICENSE) を参照。
