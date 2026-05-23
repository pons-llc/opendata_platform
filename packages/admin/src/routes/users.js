import { layout, htmlRes, redirect, esc, jsEsc, fmtDate } from '../html.js';

export async function handleUsers(request, env, user) {
  if (user.role !== 'admin') return new Response('Forbidden', { status: 403 });

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === '/users' && method === 'GET') return listUsers(url, env, user);
  if (path === '/users/new' && method === 'POST') return createUser(request, env, user);

  const editMatch = path.match(/^\/users\/([^/]+)\/edit$/);
  if (editMatch) {
    if (method === 'GET') return editForm(editMatch[1], url, env, user);
    if (method === 'POST') return updateUser(editMatch[1], request, env, user);
  }

  const toggleMatch = path.match(/^\/users\/([^/]+)\/toggle$/);
  if (toggleMatch && method === 'POST') return toggleUser(toggleMatch[1], env, user);

  return new Response('Not Found', { status: 404 });
}

async function listUsers(url, env, user) {
  const flash = getFlash(url);
  const rows = await env.DB.prepare(
    `SELECT u.id, u.email, u.display_name, u.role, u.is_active, u.created_at,
            GROUP_CONCAT(d.name, '・') AS department_names
     FROM user_profiles u
     LEFT JOIN user_departments ud ON ud.user_id = u.id
     LEFT JOIN departments d ON d.id = ud.department_id
     GROUP BY u.id
     ORDER BY u.created_at DESC`
  ).all();

  const content = `
    <div class="card">
      <div class="card-header">
        <span class="card-title">ユーザー一覧 (${rows.results?.length ?? 0}人)</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>メールアドレス</th><th>表示名</th><th>所属部署</th><th>ロール</th><th>状態</th><th>登録日</th><th>操作</th></tr>
          </thead>
          <tbody>
            ${rows.results?.length
              ? rows.results.map(u => `
                <tr style="${!u.is_active ? 'opacity:.5' : ''}">
                  <td>${esc(u.email)}</td>
                  <td class="text-small">${esc(u.display_name || '-')}</td>
                  <td class="text-small text-muted">${esc(u.department_names || '未設定')}</td>
                  <td><span class="badge badge-${esc(u.role)}">${roleName(u.role)}</span></td>
                  <td><span class="badge ${u.is_active ? 'badge-published' : 'badge-archived'}">${u.is_active ? '有効' : '無効'}</span></td>
                  <td class="text-small text-muted">${fmtDate(u.created_at)}</td>
                  <td style="display:flex;gap:4px">
                    <a href="/users/${esc(u.id)}/edit" class="btn btn-secondary btn-sm">編集</a>
                    ${u.id !== user.id ? `
                    <form method="POST" action="/users/${esc(u.id)}/toggle" style="margin:0">
                      <button type="submit" class="btn btn-sm ${u.is_active ? 'btn-danger' : 'btn-success'}">${u.is_active ? '無効化' : '有効化'}</button>
                    </form>` : ''}
                  </td>
                </tr>`).join('')
              : '<tr><td colspan="7" class="text-center text-muted" style="padding:24px">ユーザーがいません</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">ユーザーを手動登録</span></div>
      <p class="text-small text-muted" style="margin-bottom:12px">
        ※ 通常はSupabase Authの招待機能でユーザーを招待してください。<br>
        ここではすでにSupabase Authに存在するユーザーの権限・部署を事前設定できます。
      </p>
      ${await newUserForm(env)}
    </div>`;

  return htmlRes(layout('ユーザー管理', content, user, { activePath: '/users', flash }));
}

async function newUserForm(env) {
  const departments = await env.DB.prepare('SELECT id, name, slug FROM departments ORDER BY slug ASC').all();
  return `
    <form method="POST" action="/users/new">
      <div class="form-group">
        <label>メールアドレス <span class="required">*</span></label>
        <input type="email" name="email" required placeholder="user@city.example.lg.jp">
      </div>
      <div class="form-group">
        <label>表示名</label>
        <input type="text" name="display_name" placeholder="例: 田中 太郎">
      </div>
      <div class="form-group">
        <label>所属部署 (複数選択可)</label>
        ${deptPicker(departments.results || [], [], 'np')}
      </div>
      <div class="form-group">
        <label>ロール <span class="required">*</span></label>
        <select name="role">
          <option value="editor">編集者 (所属部署のデータセットを編集可)</option>
          <option value="admin">管理者 (全権限)</option>
        </select>
      </div>
      <div class="form-group">
        <label>Supabase Auth ユーザーID (UUID)</label>
        <input type="text" name="id" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" pattern="[0-9a-f-]{36}">
        <div class="form-hint">Supabase ダッシュボードで確認できるAuth UUIDを入力。空の場合は仮IDで登録されます（後でSupabase連携が必要）。</div>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">登録する</button>
      </div>
    </form>`;
}

async function createUser(request, env, user) {
  const form = await request.formData();
  const email = (form.get('email') || '').trim().toLowerCase();
  const display_name = (form.get('display_name') || '').trim();
  const department_ids = form.getAll('department_ids').filter(Boolean);
  const role = form.get('role') || 'editor';
  const id = (form.get('id') || crypto.randomUUID()).trim();

  if (!email) return redirect('/users?error=' + encodeURIComponent('メールアドレスは必須です'));
  if (!['admin', 'editor'].includes(role)) return redirect('/users?error=' + encodeURIComponent('無効なロール'));

  try {
    await env.DB.prepare(
      'INSERT INTO user_profiles (id, email, display_name, role) VALUES (?, ?, ?, ?)'
    ).bind(id, email, display_name, role).run();

    for (const deptId of department_ids) {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (?, ?)'
      ).bind(id, deptId).run();
    }

    return redirect('/users?success=' + encodeURIComponent(`ユーザー「${email}」を登録しました`));
  } catch (e) {
    const msg = String(e).includes('UNIQUE') ? 'このメールアドレスは既に登録されています' : '登録に失敗しました';
    return redirect('/users?error=' + encodeURIComponent(msg));
  }
}

async function editForm(id, url, env, user) {
  const flash = getFlash(url);
  const u = await env.DB.prepare('SELECT * FROM user_profiles WHERE id=?').bind(id).first();
  if (!u) return new Response('Not Found', { status: 404 });

  const [departments, userDepts] = await Promise.all([
    env.DB.prepare('SELECT id, name, slug FROM departments ORDER BY slug ASC').all(),
    env.DB.prepare('SELECT department_id FROM user_departments WHERE user_id=?').bind(id).all(),
  ]);
  const userDeptIds = userDepts.results?.map(r => r.department_id) || [];

  const content = `
    <form method="POST" action="/users/${esc(id)}/edit">
      <div class="card">
        <div class="card-header">
          <span class="card-title">ユーザー編集: ${esc(u.email)}</span>
          <a href="/users" class="btn btn-secondary btn-sm">← 一覧へ戻る</a>
        </div>
        <div class="form-group">
          <label>メールアドレス</label>
          <input type="text" value="${esc(u.email)}" disabled style="background:#f4f6f9;color:#7f8c8d">
          <div class="form-hint">メールアドレスはSupabase Authで管理されます</div>
        </div>
        <div class="form-group">
          <label>表示名</label>
          <input type="text" name="display_name" value="${esc(u.display_name || '')}">
        </div>
        <div class="form-group">
          <label>所属部署 (複数選択可)</label>
          ${deptPicker(departments.results || [], userDeptIds, `ep-${id}`)}
        </div>
        <div class="form-group">
          <label>ロール</label>
          <select name="role" ${id === user.id ? 'disabled' : ''}>
            <option value="editor" ${u.role === 'editor' ? 'selected' : ''}>編集者</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>管理者</option>
          </select>
          ${id === user.id ? '<div class="form-hint">自分自身のロールは変更できません</div>' : ''}
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">保存する</button>
          <a href="/users" class="btn btn-secondary">キャンセル</a>
        </div>
      </div>
    </form>`;

  return htmlRes(layout(`ユーザー編集: ${u.email}`, content, user, { activePath: '/users', flash }));
}

async function updateUser(id, request, env, user) {
  const form = await request.formData();
  const display_name = (form.get('display_name') || '').trim();
  const department_ids = form.getAll('department_ids').filter(Boolean);
  const role = id !== user.id ? (form.get('role') || 'editor') : undefined;

  const sets = [`display_name=?`, `updated_at=datetime('now')`];
  const binds = [display_name];
  if (role) { sets.push('role=?'); binds.push(role); }
  binds.push(id);

  await env.DB.prepare(`UPDATE user_profiles SET ${sets.join(', ')} WHERE id=?`).bind(...binds).run();

  // 部署の付け替え
  await env.DB.prepare('DELETE FROM user_departments WHERE user_id=?').bind(id).run();
  for (const deptId of department_ids) {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO user_departments (user_id, department_id) VALUES (?, ?)'
    ).bind(id, deptId).run();
  }

  return redirect(`/users/${id}/edit?success=` + encodeURIComponent('ユーザー情報を更新しました'));
}

async function toggleUser(id, env, user) {
  if (id === user.id) return redirect('/users?error=' + encodeURIComponent('自分自身を無効化することはできません'));
  const u = await env.DB.prepare('SELECT * FROM user_profiles WHERE id=?').bind(id).first();
  if (!u) return new Response('Not Found', { status: 404 });

  await env.DB.prepare("UPDATE user_profiles SET is_active=?, updated_at=datetime('now') WHERE id=?")
    .bind(u.is_active ? 0 : 1, id).run();
  const msg = u.is_active ? `「${u.email}」を無効化しました` : `「${u.email}」を有効化しました`;
  return redirect('/users?success=' + encodeURIComponent(msg));
}

function deptPicker(allDepts, selectedIds, uid) {
  const sel = allDepts.filter(d => selectedIds.includes(d.id));
  const initialTags = sel.length
    ? sel.map(d => `<span class="dept-tag">${esc(d.name)}</span>`).join('')
    : `<span style="color:var(--text-light);font-size:13px">未設定</span>`;

  const items = allDepts.map(d => `
    <label class="dept-modal-item" data-name="${esc(d.name)}">
      <input type="checkbox" name="department_ids" value="${esc(d.id)}"
             data-name="${esc(d.name)}" ${selectedIds.includes(d.id) ? 'checked' : ''}>
      <span>${esc(d.name)}</span>
      <span class="slug">${esc(d.slug)}</span>
    </label>`).join('');

  const uidH = esc(uid);
  const uidJ = jsEsc(uid);
  return `
    <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px" id="dpt-tags-${uidH}">${initialTags}</div>
    <button type="button" class="btn btn-secondary btn-sm" onclick="dptOpen('${uidJ}')">部署を選択...</button>
    <div id="dpt-${uidH}" class="dept-modal" style="display:none">
      <div class="dept-modal-bg" onclick="dptClose('${uidJ}')"></div>
      <div class="dept-modal-box">
        <div class="dept-modal-head">
          <span>所属部署を選択</span>
          <button type="button" onclick="dptClose('${uidJ}')">×</button>
        </div>
        <div class="dept-modal-search">
          <input type="text" placeholder="部署名で絞り込み..." autocomplete="off"
                 oninput="dptFilter('${uidJ}',this.value)">
        </div>
        <div class="dept-modal-list">${items}</div>
        <div class="dept-modal-foot">
          <button type="button" class="btn btn-primary" onclick="dptClose('${uidJ}')">確認</button>
        </div>
      </div>
    </div>`;
}

function roleName(r) {
  return { admin: '管理者', editor: '編集者' }[r] || r;
}

function getFlash(url) {
  const s = url.searchParams.get('success');
  const e = url.searchParams.get('error');
  if (s) return { type: 'success', msg: s };
  if (e) return { type: 'error', msg: e };
  return null;
}
