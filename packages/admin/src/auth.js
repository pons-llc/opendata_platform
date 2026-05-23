// Supabase JWT (ES256 / HS256) の検証とセッション管理
// DEV_MODE=true の場合はdev用ログインバイパスが有効になる

const COOKIE_NAME = 'sb_session';
const COOKIE_OPTIONS = 'HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400';

// JWKS をワーカーのアイソレートライフタイム中にキャッシュする
let _jwksCache = null;
let _jwksCachedAt = 0;
const JWKS_CACHE_TTL_MS = 3_600_000; // 1時間

/** base64url -> ArrayBuffer */
function b64urlToBuffer(str) {
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + (4 - base64.length % 4) % 4, '=');
  const bin = atob(padded);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

/** JWTを検証し、payloadを返す (ES256 / HS256 自動判別) */
export async function verifyJWT(token, env) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid JWT format');

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(b64urlToBuffer(headerB64)));
  const alg = header.alg;

  let valid = false;

  if (alg === 'ES256') {
    // JWKS エンドポイントから公開鍵を取得して検証 (キャッシュあり)
    const now = Date.now();
    let jwks;
    if (_jwksCache && now - _jwksCachedAt < JWKS_CACHE_TTL_MS) {
      jwks = _jwksCache;
    } else {
      const jwksUrl = `${env.SUPABASE_URL}/auth/v1/.well-known/jwks.json`;
      const jwksRes = await fetch(jwksUrl);
      if (!jwksRes.ok) throw new Error(`Failed to fetch JWKS: ${jwksRes.status}`);
      jwks = await jwksRes.json();
      _jwksCache = jwks;
      _jwksCachedAt = now;
    }

    const jwk = header.kid
      ? jwks.keys.find(k => k.kid === header.kid)
      : jwks.keys.find(k => k.kty === 'EC' && k.crv === 'P-256');
    if (!jwk) throw new Error('No matching key in JWKS');

    const key = await crypto.subtle.importKey(
      'jwk', jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false, ['verify']
    );
    valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      b64urlToBuffer(signatureB64),
      new TextEncoder().encode(`${headerB64}.${payloadB64}`)
    );
  } else if (alg === 'HS256') {
    // DEV_MODE用: HMAC HS256
    const secret = env.SUPABASE_JWT_SECRET;
    if (!secret) throw new Error('SUPABASE_JWT_SECRET is not set');
    const key = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
    );
    valid = await crypto.subtle.verify(
      'HMAC', key,
      b64urlToBuffer(signatureB64),
      new TextEncoder().encode(`${headerB64}.${payloadB64}`)
    );
  } else {
    throw new Error(`Unsupported JWT algorithm: ${alg}`);
  }

  if (!valid) throw new Error('Invalid JWT signature');

  const payload = JSON.parse(new TextDecoder().decode(b64urlToBuffer(payloadB64)));
  if (payload.exp && payload.exp < Date.now() / 1000) throw new Error('JWT expired');

  // audience 検証
  const aud = payload.aud;
  const audValid = Array.isArray(aud) ? aud.includes('authenticated') : aud === 'authenticated';
  if (!audValid) throw new Error('Invalid JWT audience');

  // issuer 検証 (ES256 本番トークンのみ。HS256 DEVトークンは iss を持たない)
  if (alg === 'ES256') {
    const expectedIss = `${env.SUPABASE_URL}/auth/v1`;
    if (payload.iss !== expectedIss) throw new Error('Invalid JWT issuer');
  }

  return payload;
}

/** Cookieからセッションを取得し、D1のuser_profilesと合わせてユーザー情報を返す */
export async function getSession(request, env) {
  const cookie = request.headers.get('Cookie') || '';
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
  if (!match) return null;

  const token = decodeURIComponent(match[1]);
  try {
    const payload = await verifyJWT(token, env);
    const userId = payload.sub;
    console.log('[auth] JWT ok, userId:', userId);

    const profile = await env.DB.prepare(
      'SELECT id, email, display_name, role, is_active FROM user_profiles WHERE id = ? AND is_active = 1'
    ).bind(userId).first();

    console.log('[auth] profile:', profile ? 'found' : 'not found');
    if (!profile) return null;

    const deptRows = await env.DB.prepare(
      `SELECT ud.department_id, d.name
       FROM user_departments ud
       LEFT JOIN departments d ON d.id = ud.department_id
       WHERE ud.user_id = ?`
    ).bind(userId).all();
    const depts = deptRows.results || [];
    const department_ids = depts.map(r => r.department_id);
    const department_names = depts.map(r => r.name).filter(Boolean);

    return {
      ...profile,
      department_ids,
      department_names,
      department_name: department_names.join('・'),
      jwt_payload: payload,
    };
  } catch (err) {
    console.error('[auth] getSession error:', err?.message ?? err);
    return null;
  }
}

/** Supabase Auth APIにメール/パスワードで認証し、アクセストークンを返す */
export async function loginWithSupabase(email, password, supabaseUrl, supabaseAnonKey) {
  const res = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': supabaseAnonKey,
    },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error_description || 'ログインに失敗しました');
  }

  return res.json();
}

/** セッションCookieをセットするレスポンスヘッダー値を返す */
export function buildSetCookie(token) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; ${COOKIE_OPTIONS}`;
}

/** セッションCookieをクリアするヘッダー値を返す */
export function clearCookie() {
  return `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

/** DEV_MODE用: HS256 JWTを生成して返す (本番では使わない) */
export async function signDevJWT(userId, email, secret) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  const payload = btoa(JSON.stringify({
    sub: userId,
    email,
    aud: 'authenticated',
    role: 'authenticated',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 86400,
  })).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');

  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`));
  const sigB64 = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  return `${header}.${payload}.${sigB64}`;
}

