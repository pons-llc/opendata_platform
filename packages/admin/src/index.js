import { getSession, signDevJWT, buildSetCookie } from './auth.js';
import { htmlRes, redirect, esc } from './html.js';
import { handleLogin, handleLogout } from './routes/login.js';
import { handleDashboard } from './routes/dashboard.js';
import { handleDatasets } from './routes/datasets.js';
import { handleDepartments } from './routes/departments.js';
import { handleCategories } from './routes/categories.js';
import { handleUsers } from './routes/users.js';
import { handleApiKeys } from './routes/api_keys.js';
import { handleUpload } from './routes/upload.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // ---- 公開ルート (認証不要) ----
    if (path === '/login') return handleLogin(request, env);
    if (path === '/logout') return handleLogout(request, env);

    // ---- APIアップロードエンドポイント (APIキー認証) ----
    if (path.startsWith('/api/upload/')) return handleUpload(request, env);

    // ---- DEV_MODE専用: ワンクリックでadminとしてログイン ----
    if (path === '/dev-login' && env.DEV_MODE === 'true') {
      return handleDevLogin(request, env);
    }

    // ---- ヘルスチェック ----
    if (path === '/health') {
      return new Response(JSON.stringify({ ok: true, ts: Date.now() }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // ---- 認証チェック ----
    const user = await getSession(request, env);
    if (!user) {
      return redirect(`/login?error=${encodeURIComponent('ログインしてください')}`, 302);
    }

    // ---- 保護ルート ----
    try {
      if (path === '/' || path === '') return handleDashboard(request, env, user);

      if (path.match(/^\/datasets\/[^/]+\/api-keys/)) return handleApiKeys(request, env, user);
      if (path.startsWith('/datasets')) return handleDatasets(request, env, user);
      if (path.startsWith('/departments')) return handleDepartments(request, env, user);
      if (path.startsWith('/categories')) return handleCategories(request, env, user);
      if (path.startsWith('/users')) return handleUsers(request, env, user);

      return htmlRes(`<!DOCTYPE html>
        <html lang="ja"><head><meta charset="UTF-8"><title>404</title>
        <style>body{font-family:sans-serif;padding:48px;}</style></head>
        <body><h1>404 Not Found</h1><p><a href="/">ダッシュボードへ戻る</a></p></body></html>`, 404);
    } catch (err) {
      console.error('Unhandled error:', err);
      return htmlRes(`<!DOCTYPE html>
        <html lang="ja"><head><meta charset="UTF-8"><title>500</title>
        <style>body{font-family:sans-serif;padding:48px;}</style></head>
        <body><h1>500 Internal Server Error</h1>
        <pre>${env.DEV_MODE === 'true' ? esc(err.stack || String(err)) : 'サーバーエラーが発生しました'}</pre>
        <p><a href="/">ダッシュボードへ戻る</a></p></body></html>`, 500);
    }
  },
};

// ---- DEVユーザー定義 ----
const DEV_DEPARTMENTS = [
  { id: 'dev-dept-a', name: '総務企画部', slug: 'soumu', description: '総務・企画・財政担当' },
  { id: 'dev-dept-b', name: '市民生活部', slug: 'shimin', description: '市民サービス・環境担当' },
];

const DEV_USERS = [
  { id: 'dev-user-0001', email: 'admin@localhost',     display_name: '山田 太郎（管理者）',     department_ids: ['dev-dept-a'],               role: 'admin'  },
  { id: 'dev-user-0002', email: 'editor-a@localhost',  display_name: '鈴木 花子（総務編集者）',  department_ids: ['dev-dept-a'],               role: 'editor' },
  { id: 'dev-user-0003', email: 'editor-b@localhost',  display_name: '田中 一郎（市民・総務）',  department_ids: ['dev-dept-a', 'dev-dept-b'], role: 'editor' },
];

// DEV_MODEのみ: ユーザー選択ページ表示 & ログイン処理
async function handleDevLogin(request, env) {
  // 部署・ユーザーをD1にupsert (毎回上書きでOK)
  for (const d of DEV_DEPARTMENTS) {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO departments (id, name, slug, description) VALUES (?, ?, ?, ?)`
    ).bind(d.id, d.name, d.slug, d.description).run();
  }
  for (const u of DEV_USERS) {
    await env.DB.prepare(
      `INSERT OR REPLACE INTO user_profiles (id, email, display_name, role) VALUES (?, ?, ?, ?)`
    ).bind(u.id, u.email, u.display_name, u.role).run();
    await env.DB.prepare('DELETE FROM user_departments WHERE user_id=?').bind(u.id).run();
    for (const deptId of u.department_ids) {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (?, ?)'
      ).bind(u.id, deptId).run();
    }
  }

  // POST: 選ばれたユーザーでログイン
  if (request.method === 'POST') {
    const form = await request.formData();
    const userId = form.get('user_id');
    const user = DEV_USERS.find(u => u.id === userId);
    if (!user) return new Response('Invalid user', { status: 400 });
    const token = await signDevJWT(user.id, user.email, env.SUPABASE_JWT_SECRET);
    return redirect('/', 302, { 'Set-Cookie': buildSetCookie(token) });
  }

  // GET: ユーザー選択ページ
  const ROLE_LABEL = { admin: '管理者', editor: '編集者' };
  const ROLE_COLOR = { admin: '#ca6f1e', editor: '#2471a3' };
  const DEPT_MAP   = Object.fromEntries(DEV_DEPARTMENTS.map(d => [d.id, d.name]));

  const rows = DEV_USERS.map(u => `
    <form method="POST" action="/dev-login" style="margin:0">
      <input type="hidden" name="user_id" value="${esc(u.id)}">
      <button type="submit" class="user-btn">
        <span class="user-name">${esc(u.display_name)}</span>
        <span class="user-meta">
          <span class="badge" style="background:${ROLE_COLOR[u.role]}20;color:${ROLE_COLOR[u.role]}">${ROLE_LABEL[u.role]}</span>
          ${esc(u.department_ids.map(id => DEPT_MAP[id] || id).join('・'))}
        </span>
      </button>
    </form>`).join('');

  return htmlRes(`<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>DEV ログイン</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Hiragino Kaku Gothic ProN','Meiryo',sans-serif;
           background: #1a3a5c; display: flex; align-items: center;
           justify-content: center; min-height: 100vh; }
    .box { background: #fff; border-radius: 8px; padding: 32px; width: 400px;
           box-shadow: 0 4px 24px rgba(0,0,0,.2); }
    h1 { font-size: 16px; font-weight: bold; color: #1a3a5c; margin-bottom: 4px; }
    .sub { font-size: 12px; color: #e67e22; background: #fef9e7; border: 1px solid #f9e79f;
           border-radius: 4px; padding: 6px 10px; margin: 12px 0 20px; }
    .user-btn { width: 100%; display: flex; flex-direction: column; gap: 4px;
                padding: 12px 14px; background: #f8fafc; border: 1px solid #dde3ea;
                border-radius: 6px; cursor: pointer; text-align: left; margin-bottom: 8px;
                transition: border-color .15s, background .15s; }
    .user-btn:hover { border-color: #2980b9; background: #eaf4fb; }
    .user-name { font-size: 14px; font-weight: bold; color: #2c3e50; }
    .user-meta { display: flex; align-items: center; gap: 8px; font-size: 12px; color: #7f8c8d; }
    .badge { display: inline-block; padding: 1px 7px; border-radius: 3px; font-size: 11px; font-weight: bold; }
  </style>
</head>
<body>
  <div class="box">
    <h1>🛠 DEV MODE — ログインユーザーを選択</h1>
    <div class="sub">⚠ このページはローカル開発専用です (DEV_MODE=true)</div>
    ${rows}
  </div>
</body>
</html>`);
}
