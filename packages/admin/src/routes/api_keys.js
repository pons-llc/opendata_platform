import { layout, htmlRes, redirect, esc, fmtDate } from '../html.js';

export async function handleApiKeys(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  const listMatch = path.match(/^\/datasets\/([^/]+)\/api-keys$/);
  if (listMatch) {
    if (method === 'GET') return listApiKeys(listMatch[1], url, env, user);
    if (method === 'POST') return createApiKey(listMatch[1], request, env, user);
  }

  const delMatch = path.match(/^\/datasets\/([^/]+)\/api-keys\/([^/]+)\/delete$/);
  if (delMatch && method === 'POST') return deleteApiKey(delMatch[1], delMatch[2], env, user);

  return new Response('Not Found', { status: 404 });
}

async function listApiKeys(datasetId, url, env, user) {
  const d = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(datasetId).first();
  if (!d) return new Response('Not Found', { status: 404 });
  if (user.role === 'editor' && !(user.department_ids || []).includes(d.department_id)) {
    return new Response('Forbidden', { status: 403 });
  }

  const flash = getFlash(url);
  // 発行直後のキー (一度だけ表示)
  const newKey = url.searchParams.get('new_key') || '';

  const keys = await env.DB.prepare(
    'SELECT * FROM dataset_api_keys WHERE dataset_id=? ORDER BY created_at DESC'
  ).bind(datasetId).all();

  const uploadUrl = `${url.origin}/api/upload/${datasetId}`;

  const content = `
    <div style="margin-bottom:12px">
      <a href="/datasets/${esc(datasetId)}/edit" class="btn btn-secondary btn-sm">← データセットに戻る</a>
    </div>
    ${newKey ? `
    <div class="alert alert-success" style="background:#eafaf1;border:1px solid #a9dfbf;border-radius:6px;padding:14px 16px;margin-bottom:16px">
      <strong>APIキーを発行しました。このキーは一度しか表示されません。必ずコピーしてください。</strong><br>
      <code style="display:inline-block;margin-top:8px;padding:8px 12px;background:#fff;border:1px solid #ccc;border-radius:4px;font-size:13px;user-select:all">${esc(newKey)}</code>
    </div>` : ''}
    <div class="card">
      <div class="card-header">
        <span class="card-title">「${esc(d.title)}」のAPIキー</span>
      </div>
      <div style="background:#f8fafc;border:1px solid #dde3ea;border-radius:6px;padding:12px 16px;margin-bottom:16px;font-size:13px">
        <strong>アップロードエンドポイント:</strong><br>
        <code style="user-select:all">${esc(uploadUrl)}</code>
        <div style="margin-top:6px;color:#7f8c8d">
          使用方法: <code>curl -X POST -H "Authorization: Bearer &lt;APIキー&gt;" -F "file=@data.csv" ${esc(uploadUrl)}</code>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>名前</th><th>キー (先頭)</th><th>最終使用日時</th><th>作成日時</th><th>操作</th></tr>
          </thead>
          <tbody>
            ${keys.results?.length
              ? keys.results.map(k => `
                <tr>
                  <td>${esc(k.name)}</td>
                  <td><code>${esc(k.key_prefix)}...</code></td>
                  <td class="text-small text-muted">${k.last_used_at ? fmtDate(k.last_used_at) : '未使用'}</td>
                  <td class="text-small text-muted">${fmtDate(k.created_at)}</td>
                  <td>
                    <form method="POST" action="/datasets/${esc(datasetId)}/api-keys/${esc(k.id)}/delete"
                          style="display:inline" onsubmit="return confirm('このAPIキーを削除しますか？削除すると即座に無効になります。')">
                      <button type="submit" class="btn btn-danger btn-sm">削除</button>
                    </form>
                  </td>
                </tr>`).join('')
              : '<tr><td colspan="5" class="text-center text-muted" style="padding:24px">APIキーがありません</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">新しいAPIキーを発行</span></div>
      <form method="POST" action="/datasets/${esc(datasetId)}/api-keys">
        <div class="form-group">
          <label>キー名 <span class="required">*</span></label>
          <input type="text" name="name" required placeholder="例: バッチ連携用, 〇〇システム" style="max-width:360px">
          <div class="form-hint">用途を識別するための名前です</div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">発行する</button>
        </div>
      </form>
    </div>`;

  return htmlRes(layout('APIキー管理', content, user, { activePath: '/datasets', flash }));
}

async function createApiKey(datasetId, request, env, user) {
  const d = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(datasetId).first();
  if (!d) return new Response('Not Found', { status: 404 });
  if (user.role === 'editor' && !(user.department_ids || []).includes(d.department_id)) {
    return new Response('Forbidden', { status: 403 });
  }

  const form = await request.formData();
  const name = (form.get('name') || '').trim();
  if (!name) {
    return redirect(`/datasets/${datasetId}/api-keys?error=${encodeURIComponent('キー名は必須です')}`);
  }

  const rawKey = `odk_${crypto.randomUUID().replace(/-/g, '')}`;
  const hash = await sha256(rawKey);
  const prefix = rawKey.slice(0, 12);
  const id = crypto.randomUUID().replace(/-/g, '');

  await env.DB.prepare(
    'INSERT INTO dataset_api_keys (id, dataset_id, name, key_hash, key_prefix) VALUES (?, ?, ?, ?, ?)'
  ).bind(id, datasetId, name, hash, prefix).run();

  return redirect(`/datasets/${datasetId}/api-keys?new_key=${encodeURIComponent(rawKey)}`);
}

async function deleteApiKey(datasetId, keyId, env, user) {
  const d = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(datasetId).first();
  if (!d) return new Response('Not Found', { status: 404 });
  if (user.role === 'editor' && !(user.department_ids || []).includes(d.department_id)) {
    return new Response('Forbidden', { status: 403 });
  }

  await env.DB.prepare('DELETE FROM dataset_api_keys WHERE id=? AND dataset_id=?')
    .bind(keyId, datasetId).run();

  return redirect(`/datasets/${datasetId}/api-keys?success=${encodeURIComponent('APIキーを削除しました')}`);
}

// ---- ヘルパー ----

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function getFlash(url) {
  const s = url.searchParams.get('success');
  const e = url.searchParams.get('error');
  if (s) return { type: 'success', msg: s };
  if (e) return { type: 'error', msg: e };
  return null;
}
