import { layout, htmlRes, redirect, esc, fmtDate } from '../html.js';

export async function handleDepartments(request, env, user) {
  if (user.role !== 'admin') return new Response('Forbidden', { status: 403 });

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === '/departments' && method === 'GET') return listDepartments(url, env, user);
  if (path === '/departments/new' && method === 'POST') return createDepartment(request, env, user);

  const editMatch = path.match(/^\/departments\/([^/]+)\/edit$/);
  if (editMatch) {
    if (method === 'GET') return editForm(editMatch[1], url, env, user);
    if (method === 'POST') return updateDepartment(editMatch[1], request, env, user);
  }

  const deleteMatch = path.match(/^\/departments\/([^/]+)\/delete$/);
  if (deleteMatch && method === 'POST') return deleteDepartment(deleteMatch[1], env, user);

  return new Response('Not Found', { status: 404 });
}

async function listDepartments(url, env, user) {
  const flash = getFlash(url);
  const rows = await env.DB.prepare(
    `SELECT d.*, COUNT(ds.id) AS dataset_count
     FROM departments d
     LEFT JOIN datasets ds ON ds.department_id = d.id
     GROUP BY d.id ORDER BY d.name`
  ).all();

  const content = `
    <div class="card">
      <div class="card-header">
        <span class="card-title">部署一覧 (${rows.results?.length ?? 0}件)</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>部署名</th><th>スラッグ</th><th>説明</th><th>データセット数</th><th>作成日</th><th>操作</th></tr>
          </thead>
          <tbody>
            ${rows.results?.length
              ? rows.results.map(d => `
                <tr>
                  <td><strong>${esc(d.name)}</strong></td>
                  <td class="text-small text-muted">${esc(d.slug)}</td>
                  <td class="text-small text-muted">${esc(d.description || '-')}</td>
                  <td>${d.dataset_count ?? 0}</td>
                  <td class="text-small text-muted">${fmtDate(d.created_at)}</td>
                  <td>
                    <a href="/departments/${esc(d.id)}/edit" class="btn btn-secondary btn-sm">編集</a>
                  </td>
                </tr>`).join('')
              : '<tr><td colspan="6" class="text-center text-muted" style="padding:24px">部署がありません</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">部署を追加</span></div>
      <form method="POST" action="/departments/new">
        <div class="form-group">
          <label>部署名 <span class="required">*</span></label>
          <input type="text" name="name" required placeholder="例: 総務部">
        </div>
        <div class="form-group">
          <label>スラッグ <span class="required">*</span></label>
          <input type="text" name="slug" required placeholder="例: soumu" pattern="[a-z0-9-]+" title="小文字英数字とハイフンのみ">
          <div class="form-hint">URL用の識別子。小文字英数字とハイフンのみ使用可</div>
        </div>
        <div class="form-group">
          <label>説明</label>
          <textarea name="description" placeholder="この部署の説明 (任意)"></textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">追加する</button>
        </div>
      </form>
    </div>`;

  return htmlRes(layout('部署管理', content, user, { activePath: '/departments', flash }));
}

async function createDepartment(request, env, user) {
  const form = await request.formData();
  const name = (form.get('name') || '').trim();
  const slug = (form.get('slug') || '').trim().toLowerCase();
  const description = (form.get('description') || '').trim();

  if (!name || !slug) return redirect('/departments?error=' + encodeURIComponent('名前とスラッグは必須です'));
  if (!/^[a-z0-9-]+$/.test(slug)) return redirect('/departments?error=' + encodeURIComponent('スラッグは小文字英数字とハイフンのみ使用可'));

  try {
    const id = crypto.randomUUID().replace(/-/g, '');
    await env.DB.prepare(
      'INSERT INTO departments (id, name, slug, description) VALUES (?, ?, ?, ?)'
    ).bind(id, name, slug, description).run();
    return redirect('/departments?success=' + encodeURIComponent(`部署「${name}」を追加しました`));
  } catch (e) {
    const msg = String(e).includes('UNIQUE') ? 'このスラッグは既に使用されています' : '作成に失敗しました';
    return redirect('/departments?error=' + encodeURIComponent(msg));
  }
}

async function editForm(id, url, env, user) {
  const flash = getFlash(url);
  const d = await env.DB.prepare('SELECT * FROM departments WHERE id=?').bind(id).first();
  if (!d) return new Response('Not Found', { status: 404 });

  const content = `
    <form method="POST" action="/departments/${esc(id)}/edit">
      <div class="card">
        <div class="card-header">
          <span class="card-title">部署を編集: ${esc(d.name)}</span>
          <a href="/departments" class="btn btn-secondary btn-sm">← 一覧へ戻る</a>
        </div>
        <div class="form-group">
          <label>部署名 <span class="required">*</span></label>
          <input type="text" name="name" value="${esc(d.name)}" required>
        </div>
        <div class="form-group">
          <label>スラッグ <span class="required">*</span></label>
          <input type="text" name="slug" value="${esc(d.slug)}" required pattern="[a-z0-9-]+">
        </div>
        <div class="form-group">
          <label>説明</label>
          <textarea name="description">${esc(d.description || '')}</textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">保存する</button>
          <form method="POST" action="/departments/${esc(id)}/delete" style="margin:0" onsubmit="return confirm('この部署を削除しますか? 所属ユーザーの部署設定がクリアされます。')">
            <button type="submit" class="btn btn-danger">削除</button>
          </form>
        </div>
      </div>
    </form>`;

  return htmlRes(layout(`部署編集: ${d.name}`, content, user, { activePath: '/departments', flash }));
}

async function updateDepartment(id, request, env, user) {
  const form = await request.formData();
  const name = (form.get('name') || '').trim();
  const slug = (form.get('slug') || '').trim().toLowerCase();
  const description = (form.get('description') || '').trim();

  if (!name || !slug) return redirect(`/departments/${id}/edit?error=` + encodeURIComponent('名前とスラッグは必須です'));
  if (!/^[a-z0-9-]+$/.test(slug)) return redirect(`/departments/${id}/edit?error=` + encodeURIComponent('スラッグは小文字英数字とハイフンのみ使用可'));

  try {
    await env.DB.prepare(
      "UPDATE departments SET name=?, slug=?, description=?, updated_at=datetime('now') WHERE id=?"
    ).bind(name, slug, description, id).run();
    return redirect(`/departments/${id}/edit?success=` + encodeURIComponent('部署を更新しました'));
  } catch (e) {
    const msg = String(e).includes('UNIQUE') ? 'このスラッグは既に使用されています' : '更新に失敗しました';
    return redirect(`/departments/${id}/edit?error=` + encodeURIComponent(msg));
  }
}

async function deleteDepartment(id, env, user) {
  const d = await env.DB.prepare('SELECT * FROM departments WHERE id=?').bind(id).first();
  if (!d) return new Response('Not Found', { status: 404 });

  const count = await env.DB.prepare("SELECT COUNT(*) as c FROM datasets WHERE department_id=?").bind(id).first();
  if (count?.c > 0) {
    return redirect('/departments?error=' + encodeURIComponent(`この部署には${count.c}件のデータセットがあるため削除できません。先にデータセットを別の部署に移動してください。`));
  }

  await env.DB.prepare('DELETE FROM departments WHERE id=?').bind(id).run();
  return redirect('/departments?success=' + encodeURIComponent(`部署「${d.name}」を削除しました`));
}

function getFlash(url) {
  const s = url.searchParams.get('success');
  const e = url.searchParams.get('error');
  if (s) return { type: 'success', msg: s };
  if (e) return { type: 'error', msg: e };
  return null;
}
