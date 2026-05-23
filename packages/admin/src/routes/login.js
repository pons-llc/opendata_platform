import { loginWithSupabase, buildSetCookie, clearCookie } from '../auth.js';
import { loginPage, redirect, htmlRes } from '../html.js';

export async function handleLogin(request, env) {
  if (request.method === 'GET') {
    const url = new URL(request.url);
    const error = url.searchParams.get('error') || '';
    return htmlRes(loginPage(error));
  }

  if (request.method === 'POST') {
    const form = await request.formData();
    const email = (form.get('email') || '').trim();
    const password = form.get('password') || '';

    try {
      const data = await loginWithSupabase(email, password, env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
      const accessToken = data.access_token;

      // JWTのsub claimからuserIdを取得 (getSessionと同じ値を使う)
      const jwtPayload = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      const userId = jwtPayload.sub;
      if (userId) {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO user_profiles (id, email, role)
           VALUES (?, ?, 'editor')`
        ).bind(userId, email).run();
      }

      return redirect('/', 302, { 'Set-Cookie': buildSetCookie(accessToken) });
    } catch (err) {
      return redirect(`/login?error=${encodeURIComponent(err.message || 'ログインに失敗しました')}`, 302);
    }
  }

  return new Response('Method Not Allowed', { status: 405 });
}

export function handleLogout(request, env) {
  return redirect('/login', 302, { 'Set-Cookie': clearCookie() });
}
