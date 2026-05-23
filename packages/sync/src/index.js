// SyncワーカーD1 → R2 同期
// 15分ごとにCronで起動し、公開中(published)のデータセットをJSONとしてR2に書き出す
// 公開ポータルはこのJSONを読むだけなのでD1に直接アクセスしない

export default {
  async scheduled(event, env, ctx) {
    if (event.cron === '0 3 * * *') {
      // 日次: sync → cleanup の順で実行
      ctx.waitUntil((async () => {
        await runSync(env);
        await runCleanup(env);
      })());
    } else {
      // 15分ごと (本番): syncのみ
      ctx.waitUntil(runSync(env));
    }
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const secret = url.searchParams.get('secret');
    const authed = env.SYNC_SECRET && secret === env.SYNC_SECRET;

    if (url.pathname === '/trigger') {
      if (!authed) return new Response('Unauthorized', { status: 401 });
      const result = await runSync(env);
      return new Response(JSON.stringify(result, null, 2), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.pathname === '/cleanup') {
      if (!authed) return new Response('Unauthorized', { status: 401 });
      const result = await runCleanup(env);
      return new Response(JSON.stringify(result, null, 2), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true, message: 'Sync worker is running.' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  },
};

async function runSync(env) {
  const startedAt = new Date().toISOString();
  console.log(`[sync] Started at ${startedAt}`);

  try {
    // 1. 公開中のデータセット + リソースを一括取得
    const [datasetsResult, resourcesResult, departmentsResult, categoriesResult] = await Promise.all([
      env.DB.prepare(
        `SELECT d.*,
          dep.name AS department_name, dep.slug AS department_slug,
          cat.name AS category_name, cat.slug AS category_slug
         FROM datasets d
         LEFT JOIN departments dep ON dep.id = d.department_id
         LEFT JOIN categories cat ON cat.id = d.category_id
         WHERE d.status = 'published'
         ORDER BY d.published_at DESC`
      ).all(),
      env.DB.prepare(
        `SELECT r.* FROM dataset_resources r
         INNER JOIN datasets d ON d.id = r.dataset_id
         WHERE d.status = 'published'
         ORDER BY r.dataset_id, r.sort_order, r.created_at`
      ).all(),
      env.DB.prepare('SELECT * FROM departments ORDER BY name').all(),
      env.DB.prepare('SELECT * FROM categories ORDER BY sort_order, name').all(),
    ]);

    const datasets = datasetsResult.results || [];
    const allResources = resourcesResult.results || [];
    const departments = departmentsResult.results || [];
    const categories = categoriesResult.results || [];

    // リソースをdataset_idでインデックス化
    const resourcesByDataset = {};
    for (const r of allResources) {
      if (!resourcesByDataset[r.dataset_id]) resourcesByDataset[r.dataset_id] = [];
      resourcesByDataset[r.dataset_id].push(formatResource(r, env));
    }

    // データセットにリソースを付加してフォーマット
    const formattedDatasets = datasets.map(d => formatDataset(d, resourcesByDataset[d.id] || []));

    // 2. R2に書き出すJSONを構築してアップロード (並列)
    const writes = [];

    // datasets/index.json : 全データセット一覧
    writes.push(putJSON(env.R2, 'datasets/index.json', formattedDatasets));

    // datasets/{id}.json : 個別データセット
    for (const d of formattedDatasets) {
      writes.push(putJSON(env.R2, `datasets/${d.id}.json`, d));
    }

    // departments/index.json : 部署一覧 + データセット数
    const deptCountMap = {};
    for (const d of formattedDatasets) deptCountMap[d.department_slug] = (deptCountMap[d.department_slug] || 0) + 1;
    const deptList = departments.map(dep => ({
      id: dep.id,
      name: dep.name,
      slug: dep.slug,
      description: dep.description,
      count: deptCountMap[dep.slug] || 0,
    }));
    writes.push(putJSON(env.R2, 'departments/index.json', deptList));

    // departments/{slug}/datasets.json : 部署別データセット
    const byDept = {};
    for (const d of formattedDatasets) {
      const slug = d.department_slug;
      if (!byDept[slug]) byDept[slug] = [];
      byDept[slug].push(d);
    }
    for (const [slug, ds] of Object.entries(byDept)) {
      writes.push(putJSON(env.R2, `departments/${slug}/datasets.json`, ds));
    }

    // categories/index.json : カテゴリー一覧 + データセット数
    const catCountMap = {};
    for (const d of formattedDatasets) if (d.category_slug) catCountMap[d.category_slug] = (catCountMap[d.category_slug] || 0) + 1;
    const catList = categories.map(c => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description,
      sort_order: c.sort_order,
      count: catCountMap[c.slug] || 0,
    }));
    writes.push(putJSON(env.R2, 'categories/index.json', catList));

    // categories/{slug}/datasets.json : カテゴリー別データセット
    const byCat = {};
    for (const d of formattedDatasets) {
      if (!d.category_slug) continue;
      if (!byCat[d.category_slug]) byCat[d.category_slug] = [];
      byCat[d.category_slug].push(d);
    }
    for (const [slug, ds] of Object.entries(byCat)) {
      writes.push(putJSON(env.R2, `categories/${slug}/datasets.json`, ds));
    }

    // metadata.json : 同期メタデータ
    const metadata = {
      synced_at: new Date().toISOString(),
      total_published: formattedDatasets.length,
      total_departments: departments.length,
      total_categories: categories.length,
      generator: 'opendata-sync-worker',
    };
    writes.push(putJSON(env.R2, 'metadata.json', metadata));

    // 並列でR2に書き込み (最大50並列)
    for (let i = 0; i < writes.length; i += 50) {
      await Promise.all(writes.slice(i, i + 50));
    }

    const result = {
      ok: true,
      synced_at: new Date().toISOString(),
      datasets_synced: formattedDatasets.length,
      files_written: writes.length,
    };
    console.log('[sync] Completed:', result);
    return result;
  } catch (err) {
    console.error('[sync] Error:', err);
    throw err;
  }
}

// --------- フォーマット ---------
function formatDataset(d, resources) {
  return {
    id: d.id,
    title: d.title,
    description: d.description || null,
    notes: d.notes || null,
    department_id: d.department_id,
    department_name: d.department_name || null,
    department_slug: d.department_slug || null,
    category_id: d.category_id || null,
    category_name: d.category_name || null,
    category_slug: d.category_slug || null,
    license: d.license,
    tags: safeParseJSON(d.tags, []),
    status: d.status,
    published_at: d.published_at,
    updated_at: d.updated_at,
    resources,
  };
}

function formatResource(r, env) {
  const base = env.PUBLIC_DOMAIN ? `https://${env.PUBLIC_DOMAIN}` : '';
  const downloadUrl = r.url || (r.r2_key ? `${base}/${r.r2_key}` : null);
  return {
    id: r.id,
    name: r.name,
    description: r.description || null,
    format: r.format,
    url: r.url || null,
    r2_key: r.r2_key || null,
    download_url: downloadUrl,
    file_size: r.file_size || null,
    encoding: r.encoding || 'UTF-8',
    last_modified: r.last_modified || null,
  };
}

// --------- ヘルパー ---------
async function putJSON(r2, key, data) {
  const json = JSON.stringify(data);
  await r2.put(key, json, {
    httpMetadata: {
      contentType: 'application/json; charset=UTF-8',
    },
    customMetadata: {
      synced_at: new Date().toISOString(),
    },
  });
}

async function runCleanup(env) {
  console.log('[cleanup] Started');

  // D1に登録されている有効なR2キーを取得
  const rows = await env.DB.prepare(
    'SELECT r2_key FROM dataset_resources WHERE r2_key IS NOT NULL'
  ).all();
  const validKeys = new Set((rows.results || []).map(r => r.r2_key));

  // R2の resources/ 配下を全件リスト（ページネーション対応）
  let cursor;
  let deleted = 0;
  do {
    const listed = await env.R2.list({ prefix: 'resources/', cursor, limit: 1000 });
    for (const obj of listed.objects) {
      if (!validKeys.has(obj.key)) {
        await env.R2.delete(obj.key).catch(() => {});
        deleted++;
        console.log('[cleanup] Deleted orphan:', obj.key);
      }
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  const result = { ok: true, deleted, checked: validKeys.size };
  console.log('[cleanup] Completed:', result);
  return result;
}

function safeParseJSON(str, def) {
  try { return JSON.parse(str); } catch { return def; }
}
