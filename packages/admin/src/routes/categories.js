import { layout, htmlRes, redirect, esc, fmtDate } from '../html.js';

export async function handleCategories(request, env, user) {
  if (user.role !== 'admin') return new Response('Forbidden', { status: 403 });

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === '/categories' && method === 'GET') return listCategories(url, env, user);
  if (path === '/categories/new' && method === 'POST') return createCategory(request, env, user);

  const editMatch = path.match(/^\/categories\/([^/]+)\/edit$/);
  if (editMatch) {
    if (method === 'GET') return editForm(editMatch[1], url, env, user);
    if (method === 'POST') return updateCategory(editMatch[1], request, env, user);
  }

  const deleteMatch = path.match(/^\/categories\/([^/]+)\/delete$/);
  if (deleteMatch && method === 'POST') return deleteCategory(deleteMatch[1], env, user);

  return new Response('Not Found', { status: 404 });
}

async function listCategories(url, env, user) {
  const flash = getFlash(url);
  const rows = await env.DB.prepare(
    `SELECT c.*, COUNT(d.id) AS dataset_count
     FROM categories c
     LEFT JOIN datasets d ON d.category_id = c.id
     GROUP BY c.id ORDER BY c.sort_order, c.name`
  ).all();

  const content = `
    <div class="card">
      <div class="card-header">
        <span class="card-title">カテゴリー一覧 (${rows.results?.length ?? 0}件)</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>順序</th><th>カテゴリー名</th><th>スラッグ</th><th>説明</th><th>データセット数</th><th>操作</th></tr>
          </thead>
          <tbody>
            ${rows.results?.length
              ? rows.results.map(c => `
                <tr>
                  <td class="text-muted">${c.sort_order}</td>
                  <td><strong>${esc(c.name)}</strong></td>
                  <td class="text-small text-muted">${esc(c.slug)}</td>
                  <td class="text-small text-muted">${esc(c.description || '-')}</td>
                  <td>${c.dataset_count ?? 0}</td>
                  <td><a href="/categories/${esc(c.id)}/edit" class="btn btn-secondary btn-sm">編集</a></td>
                </tr>`).join('')
              : '<tr><td colspan="6" class="text-center text-muted" style="padding:24px">カテゴリーがありません</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">カテゴリーを追加</span></div>
      <form method="POST" action="/categories/new">
        <div class="form-group">
          <label>カテゴリー名 <span class="required">*</span></label>
          <input type="text" name="name" required placeholder="例: 人口・世帯">
        </div>
        <div class="form-group">
          <label>スラッグ <span class="required">*</span></label>
          <input type="text" name="slug" required placeholder="例: population" pattern="[a-z0-9-]+" title="小文字英数字とハイフンのみ">
        </div>
        <div class="form-group">
          <label>説明</label>
          <textarea name="description" placeholder="このカテゴリーの説明"></textarea>
        </div>
        <div class="form-group">
          <label>表示順序</label>
          <input type="number" name="sort_order" value="0" min="0" style="width:100px">
          <div class="form-hint">小さい値ほど上に表示されます</div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">追加する</button>
        </div>
      </form>
    </div>`;

  return htmlRes(layout('カテゴリー管理', content, user, { activePath: '/categories', flash }));
}

async function createCategory(request, env, user) {
  const form = await request.formData();
  const name = (form.get('name') || '').trim();
  const slug = (form.get('slug') || '').trim().toLowerCase();
  const description = (form.get('description') || '').trim();
  const sort_order = parseInt(form.get('sort_order') || '0');

  if (!name || !slug) return redirect('/categories?error=' + encodeURIComponent('名前とスラッグは必須です'));
  if (!/^[a-z0-9-]+$/.test(slug)) return redirect('/categories?error=' + encodeURIComponent('スラッグは小文字英数字とハイフンのみ使用可'));

  try {
    const id = crypto.randomUUID().replace(/-/g, '');
    await env.DB.prepare(
      'INSERT INTO categories (id, name, slug, description, sort_order) VALUES (?, ?, ?, ?, ?)'
    ).bind(id, name, slug, description, sort_order).run();
    return redirect('/categories?success=' + encodeURIComponent(`カテゴリー「${name}」を追加しました`));
  } catch (e) {
    const msg = String(e).includes('UNIQUE') ? 'このスラッグは既に使用されています' : '作成に失敗しました';
    return redirect('/categories?error=' + encodeURIComponent(msg));
  }
}

async function editForm(id, url, env, user) {
  const flash = getFlash(url);
  const c = await env.DB.prepare('SELECT * FROM categories WHERE id=?').bind(id).first();
  if (!c) return new Response('Not Found', { status: 404 });

  const content = `
    <form method="POST" action="/categories/${esc(id)}/edit">
      <div class="card">
        <div class="card-header">
          <span class="card-title">カテゴリー編集: ${esc(c.name)}</span>
          <a href="/categories" class="btn btn-secondary btn-sm">← 一覧へ戻る</a>
        </div>
        <div class="form-group">
          <label>カテゴリー名 <span class="required">*</span></label>
          <input type="text" name="name" value="${esc(c.name)}" required>
        </div>
        <div class="form-group">
          <label>スラッグ <span class="required">*</span></label>
          <input type="text" name="slug" value="${esc(c.slug)}" required pattern="[a-z0-9-]+">
        </div>
        <div class="form-group">
          <label>説明</label>
          <textarea name="description">${esc(c.description || '')}</textarea>
        </div>
        <div class="form-group">
          <label>表示順序</label>
          <input type="number" name="sort_order" value="${c.sort_order}" min="0" style="width:100px">
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">保存する</button>
          <form method="POST" action="/categories/${esc(id)}/delete" style="margin:0" onsubmit="return confirm('このカテゴリーを削除しますか? 関連データセットのカテゴリーがクリアされます。')">
            <button type="submit" class="btn btn-danger">削除</button>
          </form>
        </div>
      </div>
    </form>`;

  return htmlRes(layout(`カテゴリー編集: ${c.name}`, content, user, { activePath: '/categories', flash }));
}

async function updateCategory(id, request, env, user) {
  const form = await request.formData();
  const name = (form.get('name') || '').trim();
  const slug = (form.get('slug') || '').trim().toLowerCase();
  const description = (form.get('description') || '').trim();
  const sort_order = parseInt(form.get('sort_order') || '0');

  if (!name || !slug) return redirect(`/categories/${id}/edit?error=` + encodeURIComponent('名前とスラッグは必須です'));
  if (!/^[a-z0-9-]+$/.test(slug)) return redirect(`/categories/${id}/edit?error=` + encodeURIComponent('スラッグは小文字英数字とハイフンのみ使用可'));

  try {
    await env.DB.prepare(
      "UPDATE categories SET name=?, slug=?, description=?, sort_order=?, updated_at=datetime('now') WHERE id=?"
    ).bind(name, slug, description, sort_order, id).run();
    return redirect(`/categories/${id}/edit?success=` + encodeURIComponent('カテゴリーを更新しました'));
  } catch (e) {
    const msg = String(e).includes('UNIQUE') ? 'このスラッグは既に使用されています' : '更新に失敗しました';
    return redirect(`/categories/${id}/edit?error=` + encodeURIComponent(msg));
  }
}

async function deleteCategory(id, env, user) {
  const c = await env.DB.prepare('SELECT * FROM categories WHERE id=?').bind(id).first();
  if (!c) return new Response('Not Found', { status: 404 });
  await env.DB.prepare('DELETE FROM categories WHERE id=?').bind(id).run();
  return redirect('/categories?success=' + encodeURIComponent(`カテゴリー「${c.name}」を削除しました`));
}

function getFlash(url) {
  const s = url.searchParams.get('success');
  const e = url.searchParams.get('error');
  if (s) return { type: 'success', msg: s };
  if (e) return { type: 'error', msg: e };
  return null;
}
