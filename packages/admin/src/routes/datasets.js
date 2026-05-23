import { layout, htmlRes, redirect, esc, fmtDate, paginate } from '../html.js';

const PER_PAGE = 20;

export async function handleDatasets(request, env, user) {
  const url = new URL(request.url);
  const path = url.pathname;       // /datasets, /datasets/new, /datasets/:id/edit, /datasets/:id/delete, /datasets/:id/resources
  const method = request.method;

  // ルーティング
  if (path === '/datasets' && method === 'GET') return listDatasets(url, env, user);
  if (path === '/datasets/new' && method === 'GET') return newDatasetForm(url, env, user);
  if (path === '/datasets/new' && method === 'POST') return createDataset(request, env, user);

  const editMatch = path.match(/^\/datasets\/([^/]+)\/edit$/);
  if (editMatch) {
    if (method === 'GET') return editDatasetForm(editMatch[1], url, env, user);
    if (method === 'POST') return updateDataset(editMatch[1], request, env, user);
  }

  const deleteMatch = path.match(/^\/datasets\/([^/]+)\/delete$/);
  if (deleteMatch && method === 'POST') return deleteDataset(deleteMatch[1], request, env, user);

  const resMatch = path.match(/^\/datasets\/([^/]+)\/resources$/);
  if (resMatch) {
    if (method === 'GET') return listResources(resMatch[1], url, env, user);
    if (method === 'POST') return createResource(resMatch[1], request, env, user);
  }

  const resDelMatch = path.match(/^\/datasets\/([^/]+)\/resources\/([^/]+)\/delete$/);
  if (resDelMatch && method === 'POST') return deleteResource(resDelMatch[1], resDelMatch[2], env, user);

  return new Response('Not Found', { status: 404 });
}

// --------- 一覧 ---------
async function listDatasets(url, env, user) {
  const flash = getFlash(url);
  const page = parseInt(url.searchParams.get('page') || '1');
  const status = url.searchParams.get('status') || '';
  const deptId = url.searchParams.get('dept') || '';
  const q = url.searchParams.get('q') || '';

  let where = 'WHERE 1=1';
  const binds = [];
  if (status) { where += ' AND d.status=?'; binds.push(status); }
  if (q) { where += ' AND d.title LIKE ?'; binds.push(`%${q}%`); }

  // 権限: admin は全部署、editor/approver は所属部署のみ
  if (user.role === 'admin') {
    if (deptId) { where += ' AND d.department_id=?'; binds.push(deptId); }
  } else {
    const ids = user.department_ids || [];
    if (ids.length === 0) {
      where += ' AND 0=1';
    } else {
      where += ` AND d.department_id IN (${ids.map(() => '?').join(',')})`;
      binds.push(...ids);
    }
  }

  const offset = (page - 1) * PER_PAGE;
  const [total, rows, departments] = await Promise.all([
    env.DB.prepare(`SELECT COUNT(*) as c FROM datasets d ${where}`).bind(...binds).first(),
    env.DB.prepare(
      `SELECT d.*, dep.name AS department_name, cat.name AS category_name
       FROM datasets d
       LEFT JOIN departments dep ON dep.id = d.department_id
       LEFT JOIN categories cat ON cat.id = d.category_id
       ${where}
       ORDER BY d.updated_at DESC LIMIT ? OFFSET ?`
    ).bind(...binds, PER_PAGE, offset).all(),
    user.role === 'admin'
      ? env.DB.prepare('SELECT id, name FROM departments ORDER BY name').all()
      : Promise.resolve({ results: [] }),
  ]);

  const baseUrl = `/datasets?q=${encodeURIComponent(q)}&status=${status}${user.role === 'admin' ? `&dept=${deptId || ''}` : ''}`;
  const content = `
    <div class="card">
      <div class="card-header">
        <span class="card-title">データセット一覧 (${total?.c ?? 0}件)</span>
        <a href="/datasets/new" class="btn btn-primary btn-sm">＋ 新規作成</a>
      </div>
      <form method="GET" action="/datasets" class="flex gap-8 mb-16" style="margin-bottom:12px;flex-wrap:wrap;">
        <input type="text" name="q" value="${esc(q)}" placeholder="タイトルで検索..." style="flex:1;min-width:160px;max-width:260px">
        <select name="status" style="width:120px">
          <option value="">全ステータス</option>
          ${['published','draft','archived'].map(s =>
            `<option value="${s}" ${status===s?'selected':''}>${statusLabel(s)}</option>`
          ).join('')}
        </select>
        ${user.role === 'admin' ? `
        <select name="dept" style="width:160px">
          <option value="">全部署</option>
          ${departments.results?.map(d =>
            `<option value="${esc(d.id)}" ${deptId===d.id?'selected':''}>${esc(d.name)}</option>`
          ).join('')}
        </select>` : ''}
        <button type="submit" class="btn btn-secondary">検索</button>
        <a href="/datasets" class="btn btn-secondary">リセット</a>
      </form>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>タイトル</th>
              <th>部署</th>
              <th>カテゴリー</th>
              <th>ステータス</th>
              <th>更新日時</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            ${rows.results?.length
              ? rows.results.map(d => `
                <tr>
                  <td>
                    <a href="/datasets/${esc(d.id)}/edit">${esc(d.title)}</a>
                  </td>
                  <td class="text-small text-muted">${esc(d.department_name || '-')}</td>
                  <td class="text-small text-muted">${esc(d.category_name || '-')}</td>
                  <td><span class="badge badge-${esc(d.status)}">${statusLabel(d.status)}</span></td>
                  <td class="text-small text-muted">${fmtDate(d.updated_at)}</td>
                  <td>
                    ${canEdit(user, d) ? `<a href="/datasets/${esc(d.id)}/edit" class="btn btn-secondary btn-sm">編集</a>` : ''}
                    ${canEdit(user, d) ? `<a href="/datasets/${esc(d.id)}/resources" class="btn btn-secondary btn-sm">リソース</a>` : ''}
                  </td>
                </tr>`).join('')
              : '<tr><td colspan="6" class="text-center text-muted" style="padding:32px">データセットがありません</td></tr>'
            }
          </tbody>
        </table>
      </div>
      ${paginate(total?.c ?? 0, page, PER_PAGE, baseUrl)}
    </div>`;

  return htmlRes(layout('データセット一覧', content, user, { activePath: '/datasets', flash }));
}

// --------- 新規作成フォーム ---------
async function newDatasetForm(url, env, user) {
  const { departments, categories } = await getFormOptions(env);
  const content = datasetForm({ departments, categories, user, action: '/datasets/new', d: null, errors: {} });
  return htmlRes(layout('データセット 新規作成', content, user, { activePath: '/datasets' }));
}

// --------- 作成 ---------
async function createDataset(request, env, user) {
  const form = await request.formData();
  const data = parseDatasetForm(form, user);
  const errors = validateDataset(data, user);

  if (Object.keys(errors).length) {
    const { departments, categories } = await getFormOptions(env);
    return htmlRes(layout('データセット 新規作成',
      datasetForm({ departments, categories, user, action: '/datasets/new', d: data, errors }),
      user, { activePath: '/datasets' }));
  }

  const id = crypto.randomUUID().replace(/-/g, '');
  await env.DB.prepare(
    `INSERT INTO datasets (id, title, description, notes, department_id, category_id, license, tags, status, created_by, updated_by, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    id, data.title, data.description, data.notes,
    data.department_id, data.category_id || null,
    data.license, JSON.stringify(data.tags),
    data.status, user.id, user.id,
    data.status === 'published' ? new Date().toISOString() : null
  ).run();

  return redirect(`/datasets/${id}/edit?success=${encodeURIComponent('データセットを作成しました')}`);
}

// --------- 編集フォーム ---------
async function editDatasetForm(id, url, env, user) {
  const flash = getFlash(url);
  const d = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(id).first();
  if (!d) return new Response('Not Found', { status: 404 });

  if (user.role === 'editor' && !(user.department_ids || []).includes(d.department_id)) {
    return new Response('Forbidden', { status: 403 });
  }

  const { departments, categories } = await getFormOptions(env);
  d.tags = safeParseJSON(d.tags, []);
  const content = datasetForm({ departments, categories, user, action: `/datasets/${id}/edit`, d, errors: {}, env });
  return htmlRes(layout(`${d.title} - 編集`, content, user, { activePath: '/datasets', flash }));
}

// --------- 更新 ---------
async function updateDataset(id, request, env, user) {
  const existing = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(id).first();
  if (!existing) return new Response('Not Found', { status: 404 });
  if (user.role === 'editor' && !(user.department_ids || []).includes(existing.department_id)) return new Response('Forbidden', { status: 403 });

  const form = await request.formData();
  const data = parseDatasetForm(form, user);
  const errors = validateDataset(data, user);

  if (Object.keys(errors).length) {
    const { departments, categories } = await getFormOptions(env);
    return htmlRes(layout(`編集 - ${esc(existing.title)}`,
      datasetForm({ departments, categories, user, action: `/datasets/${id}/edit`, d: data, errors }),
      user, { activePath: '/datasets' }));
  }

  const wasPublished = existing.status === 'published';
  const nowPublished = data.status === 'published';
  const publishedAt = nowPublished && !wasPublished
    ? new Date().toISOString()
    : (nowPublished ? existing.published_at : null);

  await env.DB.prepare(
    `UPDATE datasets SET
       title=?, description=?, notes=?, department_id=?, category_id=?,
       license=?, tags=?, status=?, updated_by=?, published_at=?,
       updated_at=datetime('now')
     WHERE id=?`
  ).bind(
    data.title, data.description, data.notes,
    data.department_id, data.category_id || null,
    data.license, JSON.stringify(data.tags),
    data.status, user.id, publishedAt, id
  ).run();

  return redirect(`/datasets/${id}/edit?success=${encodeURIComponent('データセットを更新しました')}`);
}

// --------- 削除 ---------
async function deleteDataset(id, request, env, user) {
  const existing = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(id).first();
  if (!existing) return new Response('Not Found', { status: 404 });
  if (user.role === 'editor' && !(user.department_ids || []).includes(existing.department_id)) return new Response('Forbidden', { status: 403 });

  await env.DB.prepare('DELETE FROM datasets WHERE id=?').bind(id).run();
  return redirect(`/datasets?success=${encodeURIComponent(`「${existing.title}」を削除しました`)}`);
}

// --------- リソース管理 ---------
async function listResources(datasetId, url, env, user) {
  const flash = getFlash(url);
  const d = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(datasetId).first();
  if (!d) return new Response('Not Found', { status: 404 });
  if (user.role === 'editor' && !(user.department_ids || []).includes(d.department_id)) return new Response('Forbidden', { status: 403 });

  const resources = await env.DB.prepare(
    'SELECT * FROM dataset_resources WHERE dataset_id=? ORDER BY sort_order, created_at'
  ).bind(datasetId).all();

  const FORMATS = ['CSV', 'JSON', 'XML', 'XLSX', 'PDF', 'GeoJSON', 'Shapefile', 'その他'];

  const content = `
    <div style="margin-bottom:12px">
      <a href="/datasets/${esc(datasetId)}/edit" class="btn btn-secondary btn-sm">← データセットに戻る</a>
    </div>
    <div class="card">
      <div class="card-header">
        <span class="card-title">「${esc(d.title)}」のリソース</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>名前</th><th>フォーマット</th><th>URL / R2キー</th><th>ファイルサイズ</th><th>操作</th></tr>
          </thead>
          <tbody>
            ${resources.results?.length
              ? resources.results.map(r => `
                <tr>
                  <td>${esc(r.name)}</td>
                  <td><span class="badge badge-draft">${esc(r.format)}</span></td>
                  <td class="text-small text-muted" style="max-width:200px;overflow:hidden;text-overflow:ellipsis">
                    ${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url)}</a>` : (r.r2_key ? `📁 ${esc(r.r2_key)}` : '-')}
                  </td>
                  <td class="text-small text-muted">${r.file_size ? fmtBytes(r.file_size) : '-'}</td>
                  <td>
                    <form method="POST" action="/datasets/${esc(datasetId)}/resources/${esc(r.id)}/delete" style="display:inline" onsubmit="return confirm('削除しますか?')">
                      <button type="submit" class="btn btn-danger btn-sm">削除</button>
                    </form>
                  </td>
                </tr>`).join('')
              : '<tr><td colspan="5" class="text-center text-muted" style="padding:24px">リソースがありません</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><span class="card-title">リソースを追加</span></div>
      <form method="POST" action="/datasets/${esc(datasetId)}/resources" enctype="multipart/form-data" id="res-form">
        <div class="form-group">
          <label>リソース名 <span class="required">*</span></label>
          <input type="text" name="name" id="res-name" required placeholder="例: 人口統計2024年度(CSV)">
        </div>
        <div class="form-group">
          <label>説明</label>
          <textarea name="description" placeholder="このリソースの説明"></textarea>
        </div>
        <div class="form-group">
          <label>ソース種別</label>
          <div style="display:flex;gap:20px;margin-top:4px">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
              <input type="radio" name="source_type" value="file" checked> 添付ファイル
            </label>
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
              <input type="radio" name="source_type" value="url"> 外部URL
            </label>
          </div>
        </div>
        <div id="sec-file">
          <div class="form-group">
            <input type="file" name="file" id="res-file" accept=".csv,.tsv,.json,.xml,.xlsx,.pdf,.geojson,.zip,.shapefile" style="display:none">
            <button type="button" class="btn btn-secondary" onclick="document.getElementById('res-file').click()">ファイルを選択</button>
            <span id="res-filename" class="text-muted text-small" style="margin-left:8px">未選択</span>
            <div class="form-hint">最大50MBまで</div>
          </div>
        </div>
        <div id="sec-url" style="display:none">
          <div class="form-group">
            <label>外部URL</label>
            <input type="url" name="url" placeholder="https://...">
          </div>
        </div>
        <div class="form-group">
          <label>フォーマット <span class="required">*</span></label>
          <select name="format" id="res-format" required>
            <option value="">選択...</option>
            ${FORMATS.map(f => `<option value="${f}">${f}</option>`).join('')}
          </select>
        </div>
        <div class="form-group" id="enc-group">
          <label>文字コード</label>
          <select name="encoding" id="res-encoding">
            ${['UTF-8','Shift_JIS','EUC-JP'].map(e => `<option value="${e}">${e}</option>`).join('')}
          </select>
          <div class="form-hint" id="enc-hint" style="display:none"></div>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary">追加する</button>
        </div>
      </form>
    </div>
    <script>
    (function(){
      var radios = document.querySelectorAll('input[name="source_type"]');
      var secFile = document.getElementById('sec-file');
      var secUrl  = document.getElementById('sec-url');
      var fileInput  = document.getElementById('res-file');
      var formatSel  = document.getElementById('res-format');
      var encSel     = document.getElementById('res-encoding');
      var encHint    = document.getElementById('enc-hint');
      var fileLabel  = document.getElementById('res-filename');
      var nameInput  = document.getElementById('res-name');
      var encGroup   = document.getElementById('enc-group');
      var extFmt = {csv:'CSV',tsv:'TSV',json:'JSON',geojson:'GeoJSON',xml:'XML',xlsx:'XLSX',xls:'XLSX',pdf:'PDF',zip:'ZIP',shp:'Shapefile'};
      var binaryExts = ['xlsx','xls','pdf','zip','shp'];
      function toggle(){
        var isFile = document.querySelector('input[name="source_type"]:checked').value === 'file';
        secFile.style.display = isFile ? '' : 'none';
        secUrl.style.display  = isFile ? 'none' : '';
        encGroup.style.display = isFile ? 'none' : '';
      }
      radios.forEach(function(r){ r.addEventListener('change', toggle); });
      toggle();
      async function detect(file){
        var ext = file.name.split('.').pop().toLowerCase();
        if(binaryExts.includes(ext)) return 'UTF-8';
        var buf = await file.slice(0, 8192).arrayBuffer();
        var b = new Uint8Array(buf);
        if(b[0]===0xEF && b[1]===0xBB && b[2]===0xBF) return 'UTF-8';
        try{ new TextDecoder('utf-8',{fatal:true}).decode(buf); return 'UTF-8'; }catch(e){}
        try{ new TextDecoder('euc-jp',{fatal:true}).decode(buf); return 'EUC-JP'; }catch(e){}
        return 'Shift_JIS';
      }
      fileInput.addEventListener('change', async function(){
        var file = this.files[0];
        if(!file) return;
        fileLabel.textContent = file.name;
        var ext = file.name.split('.').pop().toLowerCase();
        var fmt = extFmt[ext] || '';
        if(fmt) formatSel.value = fmt;
        if(!nameInput.value) nameInput.value = file.name.replace(/\.[^.]+$/, '');
        if(binaryExts.includes(ext)){
          encGroup.style.display = 'none';
        } else {
          encGroup.style.display = '';
          encSel.disabled = true;
          encHint.style.display = '';
          encHint.textContent = '検出中...';
          var enc = await detect(file);
          encSel.value = enc;
          encSel.disabled = false;
          encHint.textContent = '自動検出: ' + enc;
        }
      });
    })();
    </script>`;

  return htmlRes(layout('リソース管理', content, user, { activePath: '/datasets', flash }));
}

const EXT_FORMAT = {csv:'CSV',tsv:'TSV',json:'JSON',geojson:'GeoJSON',xml:'XML',xlsx:'XLSX',xls:'XLSX',pdf:'PDF',zip:'ZIP',shp:'Shapefile'};
const BINARY_EXTS = new Set(['xlsx','xls','pdf','zip','shp']);
const ALLOWED_EXTS = new Set(Object.keys(EXT_FORMAT));
const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

async function detectEncoding(file) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (BINARY_EXTS.has(ext)) return null;
  const buf = await file.slice(0, 8192).arrayBuffer();
  const b = new Uint8Array(buf);
  if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return 'UTF-8';
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return 'UTF-8'; } catch {}
  try { new TextDecoder('euc-jp', { fatal: true }).decode(buf); return 'EUC-JP'; } catch {}
  return 'Shift_JIS';
}

async function createResource(datasetId, request, env, user) {
  const d = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(datasetId).first();
  if (!d) return new Response('Not Found', { status: 404 });
  if (user.role === 'editor' && !(user.department_ids || []).includes(d.department_id)) return new Response('Forbidden', { status: 403 });

  const form = await request.formData();
  const name = (form.get('name') || '').trim();
  const description = (form.get('description') || '').trim();
  const format = (form.get('format') || '').trim();
  const sourceType = form.get('source_type') || 'file';
  const url = sourceType === 'url' ? (form.get('url') || '').trim() : '';
  const file = form.get('file');

  if (!name || !format) {
    return redirect(`/datasets/${datasetId}/resources?error=${encodeURIComponent('名前とフォーマットは必須です')}`);
  }

  let r2Key = null;
  let fileSize = null;
  let encoding = 'UTF-8';

  if (sourceType === 'file' && file && file.size > 0) {
    if (file.size > MAX_FILE_SIZE) {
      return redirect(`/datasets/${datasetId}/resources?error=${encodeURIComponent('ファイルサイズは50MB以下にしてください')}`);
    }
    const fileExt = (file.name.split('.').pop() || '').toLowerCase();
    if (!ALLOWED_EXTS.has(fileExt)) {
      return redirect(`/datasets/${datasetId}/resources?error=${encodeURIComponent('許可されていないファイル形式です')}`);
    }
    encoding = await detectEncoding(file);
    const ext = fileExt;
    r2Key = `resources/${datasetId}/${crypto.randomUUID().replace(/-/g, '')}.${ext}`;
    await env.R2.put(r2Key, file.stream(), {
      httpMetadata: { contentType: file.type || 'application/octet-stream' },
      customMetadata: { originalName: file.name, datasetId },
    });
    fileSize = file.size;
  } else if (sourceType === 'url') {
    encoding = form.get('encoding') || 'UTF-8';
  }

  const id = crypto.randomUUID().replace(/-/g, '');
  await env.DB.prepare(
    `INSERT INTO dataset_resources (id, dataset_id, name, description, format, url, r2_key, file_size, encoding)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, datasetId, name, description, format, url || null, r2Key, fileSize, encoding).run();

  // データセットの更新日時を更新
  await env.DB.prepare("UPDATE datasets SET updated_at=datetime('now'), updated_by=? WHERE id=?")
    .bind(user.id, datasetId).run();

  return redirect(`/datasets/${datasetId}/resources?success=${encodeURIComponent('リソースを追加しました')}`);
}

async function deleteResource(datasetId, resourceId, env, user) {
  const r = await env.DB.prepare('SELECT * FROM dataset_resources WHERE id=? AND dataset_id=?')
    .bind(resourceId, datasetId).first();
  if (!r) return new Response('Not Found', { status: 404 });

  if (r.r2_key) {
    await env.R2.delete(r.r2_key).catch(() => {});
  }

  await env.DB.prepare('DELETE FROM dataset_resources WHERE id=?').bind(resourceId).run();
  return redirect(`/datasets/${datasetId}/resources?success=${encodeURIComponent('リソースを削除しました')}`);
}

// --------- ヘルパー ---------
async function getFormOptions(env) {
  const [departments, categories] = await Promise.all([
    env.DB.prepare('SELECT id, name FROM departments ORDER BY name').all(),
    env.DB.prepare('SELECT id, name FROM categories ORDER BY sort_order').all(),
  ]);
  return { departments: departments.results || [], categories: categories.results || [] };
}

function parseDatasetForm(form, user) {
  return {
    title: (form.get('title') || '').trim(),
    description: (form.get('description') || '').trim(),
    notes: (form.get('notes') || '').trim(),
    department_id: (form.get('department_id') || '').trim() || (user.department_ids?.[0] ?? ''),
    category_id: (form.get('category_id') || '').trim(),
    license: (form.get('license') || 'CC BY 4.0').trim(),
    tags: (form.get('tags') || '').split(',').map(t => t.trim()).filter(Boolean),
    status: form.get('status') || 'draft',
  };
}

function validateDataset(data, user) {
  const errors = {};
  if (!data.title) errors.title = 'タイトルは必須です';
  if (!data.department_id) {
    errors.department_id = '部署は必須です';
  } else if (user.role !== 'admin' && !(user.department_ids || []).includes(data.department_id)) {
    errors.department_id = '選択した部署に所属していません';
  }
  if (!['draft', 'published', 'archived'].includes(data.status)) errors.status = '無効なステータスです';
  return errors;
}

function datasetForm({ departments, categories, user, action, d, errors, env }) {
  const LICENSES = ['CC BY 4.0', 'CC BY-SA 4.0', 'CC BY-ND 4.0', 'CC0 1.0', '政府標準利用規約(第2.0版)', 'その他'];
  const val = (k, def = '') => esc(d?.[k] ?? def);
  const err = (k) => errors[k] ? `<div class="field-error">${esc(errors[k])}</div>` : '';

  return `
    <form method="POST" action="${esc(action)}">
      <div class="card">
        <div class="card-header">
          <span class="card-title">基本情報</span>
          <div style="display:flex;gap:6px">
            ${d?.id && d?.status === 'published' && env?.PUBLIC_DOMAIN
              ? `<a href="https://${esc(env.PUBLIC_DOMAIN)}/datasets/${esc(d.id)}.json" target="_blank" rel="noopener" class="btn btn-secondary btn-sm">公開JSONを確認 ↗</a>`
              : ''}
            <a href="/datasets" class="btn btn-secondary btn-sm">← 一覧へ戻る</a>
          </div>
        </div>
        <div class="form-group">
          <label>タイトル <span class="required">*</span></label>
          <input type="text" name="title" value="${val('title')}" required placeholder="例: ○○市人口統計データ2024年度">
          ${err('title')}
        </div>
        <div class="form-group">
          <label>説明</label>
          <textarea name="description" placeholder="このデータセットの概要説明">${val('description')}</textarea>
        </div>
        <div class="form-group">
          <label>備考・注記</label>
          <textarea name="notes" placeholder="データの注記、免責事項など">${val('notes')}</textarea>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><span class="card-title">分類・公開設定</span></div>
        ${(() => {
          const deptOptions = user.role === 'admin'
            ? departments
            : departments.filter(dep => (user.department_ids || []).includes(dep.id));
          const showSelect = user.role === 'admin' || deptOptions.length > 1;
          if (showSelect) return `
        <div class="form-group">
          <label>部署 <span class="required">*</span></label>
          <select name="department_id" required>
            <option value="">-- 選択してください --</option>
            ${deptOptions.map(dep =>
              `<option value="${esc(dep.id)}" ${d?.department_id === dep.id ? 'selected' : ''}>${esc(dep.name)}</option>`
            ).join('')}
          </select>
          ${err('department_id')}
        </div>`;
          return `<input type="hidden" name="department_id" value="${esc(deptOptions[0]?.id || d?.department_id || '')}">`;
        })()}
        <div class="form-group">
          <label>カテゴリー</label>
          <select name="category_id">
            <option value="">-- 選択してください --</option>
            ${categories.map(cat =>
              `<option value="${esc(cat.id)}" ${d?.category_id === cat.id ? 'selected' : ''}>${esc(cat.name)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>ライセンス</label>
          <select name="license">
            ${LICENSES.map(l => `<option value="${l}" ${d?.license === l ? 'selected' : ''}>${esc(l)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>タグ</label>
          <input type="text" name="tags" value="${esc(Array.isArray(d?.tags) ? d.tags.join(', ') : '')}" placeholder="タグ1, タグ2, タグ3 (カンマ区切り)">
          <div class="form-hint">カンマ区切りで複数のタグを設定できます</div>
        </div>
        <div class="form-group">
          <label>ステータス</label>
          <select name="status">
            <option value="draft" ${(d?.status || 'draft') === 'draft' ? 'selected' : ''}>下書き</option>
            <option value="published" ${d?.status === 'published' ? 'selected' : ''}>公開中</option>
            <option value="archived" ${d?.status === 'archived' ? 'selected' : ''}>アーカイブ</option>
          </select>
          <div class="form-hint">「公開中」にするとSyncワーカーによりR2に同期され、公開ポータルで閲覧可能になります</div>
        </div>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">保存する</button>
        ${d?.id ? `<a href="/datasets/${esc(d.id)}/resources" class="btn btn-secondary">📎 リソース管理</a>` : ''}
        ${d?.id ? `<a href="/datasets/${esc(d.id)}/api-keys" class="btn btn-secondary">🔑 APIキー</a>` : ''}
        ${d?.id ? `
        <form method="POST" action="${esc(action.replace('/edit', '/delete'))}" style="margin:0" onsubmit="return confirm('このデータセットを削除しますか? この操作は元に戻せません。')">
          <button type="submit" class="btn btn-danger">削除</button>
        </form>` : ''}
      </div>
    </form>`;
}

function canEdit(user, dataset) {
  return user.role === 'admin' || (user.department_ids || []).includes(dataset.department_id);
}

function statusLabel(s) {
  return { published: '公開中', draft: '下書き', archived: 'アーカイブ' }[s] || s;
}

function getFlash(url) {
  const s = url.searchParams.get('success');
  const e = url.searchParams.get('error');
  if (s) return { type: 'success', msg: s };
  if (e) return { type: 'error', msg: e };
  return null;
}

function safeParseJSON(str, def) {
  try { return JSON.parse(str); } catch { return def; }
}

function fmtBytes(b) {
  if (b < 1024) return `${b}B`;
  if (b < 1048576) return `${(b/1024).toFixed(1)}KB`;
  return `${(b/1048576).toFixed(1)}MB`;
}
