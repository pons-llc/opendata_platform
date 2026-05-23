# セキュリティレビュー結果

**実施日**: 2026-05-23  
**対象**: opendata-cms (Cloudflare Workers + D1 + R2 + Supabase Auth)  
**対象ブランチ**: ローカル作業ディレクトリ (git管理外)

---

## 総評

SQLインジェクションとXSSへの基本的な対策は良好。セッション管理の骨格（HttpOnly・Secure・SameSite=Lax Cookie、JWT署名検証）も適切に実装されていた。以下の問題を発見し、すべて修正済み。

---

## 発見された問題と対応状況

### [HIGH] `/debug-session` エンドポイントが認証なしで公開 ✅ 修正済み

**場所**: `packages/admin/src/index.js`

認証チェック（`getSession`）の**前**に配置されており、未認証のまま誰でもアクセス可能だった。有効なCookieを持つユーザーには `jwtSub`・`jwtExp`・DBのメールアドレス・ロール・`is_active` が JSON で返されていた。

**対応**: エンドポイントごと削除。

---

### [MEDIUM] セキュリティ関連レスポンスヘッダーが未設定 ✅ 修正済み

**場所**: `packages/admin/src/html.js`、`packages/public/src/index.js`

全レスポンスにセキュリティヘッダーが存在せず、クリックジャッキングやMIMEスニッフィングのリスクがあった。

**対応**: `htmlRes` 関数に以下を追加。

| ヘッダー | 値 (admin) | 値 (public) |
|---|---|---|
| `X-Frame-Options` | `DENY` | `SAMEORIGIN` |
| `X-Content-Type-Options` | `nosniff` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | `strict-origin-when-cross-origin` |
| `Content-Security-Policy` | `default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; object-src 'none';` | 同左 (`frame-ancestors` なし) |

> **注意**: CSP に `'unsafe-inline'` が含まれるのは、現在のコードがインラインスタイル・インラインスクリプトを多用しているため。将来的にはnonce方式への移行を検討。

---

### [MEDIUM] JWT の `aud` / `iss` クレームが未検証 ✅ 修正済み

**場所**: `packages/admin/src/auth.js`

署名と `exp` のみを検証し、発行者 (`iss`) と対象者 (`aud`) を確認していなかった。同じ Supabase JWT シークレットを共有する別プロジェクトのトークンが受け入れられるリスクがあった。

**対応**:
- `aud === 'authenticated'` を両アルゴリズム共通で検証
- `iss === ${SUPABASE_URL}/auth/v1` を ES256 (本番トークン) のみ検証
  - HS256 (DEV_MODE用トークン) は `iss` を付与しないため対象外

---

### [MEDIUM] JWKS エンドポイントを毎リクエスト取得（キャッシュなし） ✅ 修正済み

**場所**: `packages/admin/src/auth.js`

認証済みリクエストのたびに Supabase JWKS エンドポイントへ外部 HTTP リクエストが発生していた。Supabase 側が応答しない場合、全リクエストが認証エラーになる可能性があった。

**対応**: モジュールレベル変数でワーカーのアイソレートライフタイム中に JWKS を 1 時間キャッシュ。

---

### [MEDIUM] ファイルアップロードにサーバーサイドバリデーションなし ✅ 修正済み

**場所**: `packages/admin/src/routes/datasets.js`

HTMLの `accept` 属性とヒントテキスト「最大50MBまで」はクライアントサイドのみで、サーバー側でのファイルサイズ・拡張子チェックが未実装だった。

**対応**:
- ファイルサイズ上限 50MB をサーバー側で検証
- 許可拡張子ホワイトリスト (`csv, tsv, json, geojson, xml, xlsx, xls, pdf, zip, shp`) による検証

---

### [MEDIUM] スラッグのサーバーサイドバリデーション漏れ ✅ 修正済み

**場所**: `packages/admin/src/routes/departments.js`、`packages/admin/src/routes/categories.js`

- `createDepartment` はスラッグを正規表現検証していたが、**`updateDepartment` は未検証**
- `createCategory` / `updateCategory` もスラッグ形式を未検証

スラッグは Sync ワーカーで `departments/${slug}/datasets.json` のような R2 キーとして使われるため、不正なスラッグは意図しないキーへの上書きにつながるリスクがあった。

**対応**: `updateDepartment`・`createCategory`・`updateCategory` の全3箇所に `/^[a-z0-9-]+$/` による正規表現バリデーションを追加。

---

### [LOW] インラインJSへの `uid` の埋め込みにエスケープなし ✅ 修正済み

**場所**: `packages/admin/src/routes/users.js` — `deptPicker` 関数

```js
onclick="dptOpen('${uid}')"  // JSエスケープなし
```

現時点では `uid` は常にハードコード値かUUID（16進数+ダッシュ）のみのため実害なし。ただしコードパターンとして将来的な XSS につながりうる構造だった。

**対応**:
- `jsEsc()` 関数を `html.js` に追加してエクスポート
- HTML属性コンテキスト（`id="..."`）には `esc(uid)`
- JSイベントハンドラ内の文字列リテラルには `jsEsc(uid)` を適用

---

## 問題なしと判断した項目

| 項目 | 根拠 |
|---|---|
| SQLインジェクション | 全クエリがプリペアドステートメント (`.bind()`) を使用 |
| XSS | `esc()` 関数が全出力箇所で一貫して使用されている |
| CSRF | SameSite=Lax Cookie により、クロスサイトPOSTは Cookie が送信されない |
| Cookie設定 | `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400` — 適切 |
| JWT署名検証 | Web Crypto API による暗号学的検証を実施 |
| 権限分離 | admin/editor のロールチェックが各ルートで実施されている |
| DEV_MODE ガード | `/dev-login` は `DEV_MODE=true` のみ有効 |
| エラー情報漏洩 | スタックトレースは `DEV_MODE=true` のみ表示 |
| ユーザー無効化 | `is_active=0` のユーザーは `getSession` で弾かれる |
| オープンリダイレクト | ログイン後は常に `/` への固定リダイレクト |

---

## 残存するリスク（今後の対応推奨）

| リスク | 重要度 | 内容 |
|---|---|---|
| CSP の `unsafe-inline` | LOW | インラインJS/CSSを外部ファイル化し、nonce ベースの CSP に移行することでXSS防御が強化される |
| ログイン試行回数制限 | LOW | Supabase Auth のレート制限に依存。自前での試行回数制限は未実装 |
| R2ファイルの直接ダウンロード | INFO | `download_url` が公開ポータルの `/resources/...` を指しているが、公開ワーカーにそのルートがなく404になる。ファイル提供方法の設計確認が必要 |

---

