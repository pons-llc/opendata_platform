// POST /api/upload/:dataset_id
// Authorization: Bearer odk_xxxx
// multipart/form-data: file (required), name, description, format, encoding

const EXT_FORMAT = { csv:'CSV', tsv:'TSV', json:'JSON', geojson:'GeoJSON', xml:'XML', xlsx:'XLSX', xls:'XLSX', pdf:'PDF', zip:'ZIP', shp:'Shapefile' };
const BINARY_EXTS = new Set(['xlsx', 'xls', 'pdf', 'zip', 'shp']);
const ALLOWED_EXTS = new Set(Object.keys(EXT_FORMAT));
const MAX_FILE_SIZE = 50 * 1024 * 1024;

export async function handleUpload(request, env) {
  if (request.method !== 'POST') {
    return jsonError('Method Not Allowed', 405);
  }

  // Bearer認証
  const auth = request.headers.get('Authorization') || '';
  const rawKey = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!rawKey) return jsonError('Authorization header required', 401);

  const hash = await sha256(rawKey);
  const keyRecord = await env.DB.prepare(
    'SELECT * FROM dataset_api_keys WHERE key_hash=?'
  ).bind(hash).first();

  if (!keyRecord) return jsonError('Invalid API key', 401);

  // URLのdataset_idとキーのdataset_idが一致するか確認
  const url = new URL(request.url);
  const datasetId = url.pathname.match(/^\/api\/upload\/([^/]+)$/)?.[1];
  if (!datasetId) return jsonError('Not Found', 404);
  if (keyRecord.dataset_id !== datasetId) return jsonError('API key not authorized for this dataset', 403);

  // データセット存在確認
  const dataset = await env.DB.prepare('SELECT * FROM datasets WHERE id=?').bind(datasetId).first();
  if (!dataset) return jsonError('Dataset not found', 404);

  // フォームデータ取得
  let form;
  try {
    form = await request.formData();
  } catch {
    return jsonError('Invalid multipart/form-data', 400);
  }

  const file = form.get('file');
  if (!file || !(file instanceof File) || file.size === 0) {
    return jsonError('file field is required', 400);
  }

  if (file.size > MAX_FILE_SIZE) {
    return jsonError('File too large (max 50MB)', 400);
  }

  const fileExt = (file.name.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_EXTS.has(fileExt)) {
    return jsonError(`File extension not allowed: .${fileExt}`, 400);
  }

  const format = (form.get('format') || '').trim() || EXT_FORMAT[fileExt] || 'その他';
  const name = (form.get('name') || '').trim() || file.name.replace(/\.[^.]+$/, '');
  const description = (form.get('description') || '').trim();
  const encoding = BINARY_EXTS.has(fileExt)
    ? null
    : ((form.get('encoding') || '').trim() || await detectEncoding(file));

  // R2アップロード
  const r2Key = `resources/${datasetId}/${crypto.randomUUID().replace(/-/g, '')}.${fileExt}`;
  await env.R2.put(r2Key, file.stream(), {
    httpMetadata: { contentType: file.type || 'application/octet-stream' },
    customMetadata: { originalName: file.name, datasetId },
  });

  // dataset_resources に追加
  const resourceId = crypto.randomUUID().replace(/-/g, '');
  await env.DB.prepare(
    `INSERT INTO dataset_resources (id, dataset_id, name, description, format, r2_key, file_size, encoding)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(resourceId, datasetId, name, description, format, r2Key, file.size, encoding).run();

  // データセットの更新日時を更新
  await env.DB.prepare("UPDATE datasets SET updated_at=datetime('now') WHERE id=?")
    .bind(datasetId).run();

  // last_used_at を更新
  await env.DB.prepare("UPDATE dataset_api_keys SET last_used_at=datetime('now') WHERE id=?")
    .bind(keyRecord.id).run();

  return new Response(JSON.stringify({
    ok: true,
    resource: {
      id: resourceId,
      dataset_id: datasetId,
      name,
      format,
      r2_key: r2Key,
      file_size: file.size,
      encoding,
    },
  }), {
    status: 201,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function detectEncoding(file) {
  const buf = await file.slice(0, 8192).arrayBuffer();
  const b = new Uint8Array(buf);
  if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return 'UTF-8';
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return 'UTF-8'; } catch {}
  try { new TextDecoder('euc-jp', { fatal: true }).decode(buf); return 'EUC-JP'; } catch {}
  return 'Shift_JIS';
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function jsonError(message, status) {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
