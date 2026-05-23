# Supabase設定メモ

## 必要な設定

### 1. プロジェクト作成
https://app.supabase.com で新規プロジェクトを作成する。

### 2. 取得する値 (Adminワーカーのsecretに設定)

| 値                   | 場所                                           |
|----------------------|------------------------------------------------|
| SUPABASE_URL         | Project Settings > API > Project URL          |
| SUPABASE_ANON_KEY    | Project Settings > API > anon public key      |
| SUPABASE_JWT_SECRET  | Project Settings > API > JWT Settings > Secret |

### 3. Auth設定 (Supabase Dashboard)

**Authentication > Settings:**
- Site URL: `https://admin.example.lg.jp`
- Disable email signup (管理者のみ招待)
- Enable email confirmations

### 4. ユーザー招待フロー

管理者が新規ユーザーを追加する手順:

1. Supabase Dashboard > Authentication > Users > 「Invite user」でメール招待
2. 招待されたユーザーがメールのリンクからパスワード設定
3. 管理画面(/users)で部署・ロールを設定

または Supabase Admin API で招待:
```bash
curl -X POST https://YOUR_PROJECT.supabase.co/auth/v1/invite \
  -H "apikey: YOUR_SERVICE_ROLE_KEY" \
  -H "Authorization: Bearer YOUR_SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"email": "user@city.example.lg.jp"}'
```

### 5. メール設定 (本番環境)

SMTP設定 (Authentication > Settings > SMTP Settings):
- 自治体のSMTPサーバーまたはSendGrid/Resendを設定
- From address: noreply@city.example.lg.jp

### 6. JWT有効期限

デフォルト1時間 → 1日(86400秒)に延長推奨:
- Project Settings > API > JWT Settings > JWT expiry limit

### 7. セキュリティ推奨設定

- Row Level Security (RLS): Supabase側のPostgreSQLは使わない (D1で管理) なので不要
- ただしSupabase Auth のユーザーデータには適切なアクセス制限がある
- Service Role Keyは絶対にフロントエンドに露出させない
