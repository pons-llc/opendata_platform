// 公開ポータルワーカー
// D1には一切アクセスせず、SyncワーカーがR2に書き出したJSONファイルのみを使う

const CACHE_TTL = 900; // 15分

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const SITE_NAME = env.SITE_NAME || 'オープンデータポータル';
    const API_BASE = env.PUBLIC_DOMAIN ? `https://${env.PUBLIC_DOMAIN}` : '/api';

    // CORSプリフライト
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders() });
    }

    // ---- APIルート (R2 JSON を直接配信) ----
    if (path.startsWith('/api/')) {
      return serveJSON(path.slice(5), env, request);
    }

    // ---- HTMLポータル ----
    if (path === '/' || path === '') return serveTopPage(url, env, SITE_NAME, API_BASE);
    if (path === '/datasets') return serveDatasetsPage(url, env, SITE_NAME, API_BASE);
    if (path.match(/^\/datasets\/[^/]+$/)) return serveDatasetDetail(path.split('/').pop(), url, env, SITE_NAME, API_BASE);

    return new Response('Not Found', { status: 404 });
  },
};

// --------- R2 JSON配信 ---------
async function serveJSON(r2Path, env, request) {
  // r2Path: "datasets.json", "datasets/abc123.json", etc.
  const key = r2Path.endsWith('.json') ? r2Path : `${r2Path}.json`;

  const obj = await env.R2.get(key);
  if (!obj) {
    return new Response(JSON.stringify({ error: 'Not found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json', ...corsHeaders() },
    });
  }

  return new Response(obj.body, {
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'Cache-Control': `public, max-age=${CACHE_TTL}`,
      'Last-Modified': obj.uploaded?.toUTCString() || '',
      ...corsHeaders(),
    },
  });
}

// --------- トップページ ---------
async function serveTopPage(url, env, siteName, apiBase) {
  const [metaObj, depsObj, catsObj] = await Promise.all([
    env.R2.get('metadata.json'),
    env.R2.get('departments/index.json'),
    env.R2.get('categories/index.json'),
  ]);

  const meta = metaObj ? await metaObj.json() : {};
  const departments = depsObj ? (await depsObj.json()) : [];
  const categories = catsObj ? (await catsObj.json()) : [];

  const content = `
    <section class="hero">
      <div class="hero-inner">
        <h1>${esc(siteName)}</h1>
        <p class="hero-sub">市の保有するデータを公開しています。ご自由にご利用ください。</p>
        <div class="hero-stats">
          <div class="stat"><strong>${meta.total_published ?? '-'}</strong>件のデータセット</div>
          <div class="stat"><strong>${meta.total_departments ?? '-'}</strong>部署</div>
          <div class="stat">最終更新: ${meta.synced_at ? fmtDate(meta.synced_at) : '-'}</div>
        </div>
        <a href="/datasets" class="btn-hero">データセットを見る</a>
      </div>
    </section>
    <section class="container">
      <h2 class="section-title">カテゴリーから探す</h2>
      <div class="category-grid">
        ${categories.map(c => `
          <a href="/datasets?cat=${esc(c.slug)}" class="category-card">
            <span class="cat-name">${esc(c.name)}</span>
            <span class="cat-count">${c.count ?? 0}件</span>
          </a>`).join('') || '<p class="text-muted">カテゴリーがありません</p>'}
      </div>
      <h2 class="section-title" style="margin-top:40px">部署から探す</h2>
      <div class="dept-grid">
        ${departments.map(d => `
          <a href="/datasets?dept=${esc(d.slug)}" class="dept-card">
            <span class="dept-name">${esc(d.name)}</span>
            <span class="dept-count">${d.count ?? 0}件</span>
          </a>`).join('') || '<p class="text-muted">部署データがありません</p>'}
      </div>
    </section>`;

  return htmlRes(publicLayout('トップページ', content, siteName, apiBase));
}

// --------- データセット一覧 ---------
async function serveDatasetsPage(url, env, siteName, apiBase) {
  const cat = url.searchParams.get('cat') || '';
  const dept = url.searchParams.get('dept') || '';
  const q = url.searchParams.get('q') || '';
  const page = parseInt(url.searchParams.get('page') || '1');
  const PER_PAGE = 20;

  // R2からデータを取得
  const r2Key = cat ? `categories/${cat}/datasets.json`
               : dept ? `departments/${dept}/datasets.json`
               : 'datasets/index.json';

  const obj = await env.R2.get(r2Key);
  let datasets = obj ? await obj.json() : [];

  // タイトル検索 (クライアントサイドフィルタ - R2 JSONはフラットなので)
  if (q) {
    const qLower = q.toLowerCase();
    datasets = datasets.filter(d =>
      d.title?.toLowerCase().includes(qLower) ||
      d.description?.toLowerCase().includes(qLower) ||
      d.tags?.some(t => t.toLowerCase().includes(qLower))
    );
  }

  const total = datasets.length;
  const paged = datasets.slice((page - 1) * PER_PAGE, page * PER_PAGE);
  const pages = Math.ceil(total / PER_PAGE);

  const [catsObj, depsObj] = await Promise.all([
    env.R2.get('categories/index.json'),
    env.R2.get('departments/index.json'),
  ]);
  const categories = catsObj ? await catsObj.json() : [];
  const departments = depsObj ? await depsObj.json() : [];

  const buildPageUrl = (p) => {
    const u2 = new URL(url);
    u2.searchParams.set('page', p);
    return u2.pathname + u2.search;
  };

  const content = `
    <div class="container">
      <div class="datasets-layout">
        <aside class="sidebar-filter">
          <h3>絞り込み</h3>
          <form method="GET" action="/datasets">
            <div class="filter-group">
              <label>キーワード</label>
              <input type="text" name="q" value="${esc(q)}" placeholder="タイトル・タグ...">
            </div>
            <div class="filter-group">
              <label>カテゴリー</label>
              <select name="cat" onchange="this.form.submit()">
                <option value="">すべて</option>
                ${categories.map(c => `<option value="${esc(c.slug)}" ${cat===c.slug?'selected':''}>${esc(c.name)} (${c.count??0})</option>`).join('')}
              </select>
            </div>
            <div class="filter-group">
              <label>部署</label>
              <select name="dept" onchange="this.form.submit()">
                <option value="">すべて</option>
                ${departments.map(d => `<option value="${esc(d.slug)}" ${dept===d.slug?'selected':''}>${esc(d.name)} (${d.count??0})</option>`).join('')}
              </select>
            </div>
            <button type="submit" class="filter-btn">検索する</button>
            <a href="/datasets" class="filter-reset">リセット</a>
          </form>
        </aside>
        <main class="dataset-list">
          <div class="list-header">
            <h2>データセット一覧</h2>
            <span class="total-count">${total}件</span>
          </div>
          ${paged.length
            ? paged.map(d => `
              <article class="dataset-card">
                <div class="dataset-card-header">
                  <a href="/datasets/${esc(d.id)}" class="dataset-title">${esc(d.title)}</a>
                  <span class="dataset-dept">${esc(d.department_name || '')}</span>
                </div>
                <p class="dataset-desc">${esc(truncate(d.description || '', 120))}</p>
                <div class="dataset-meta">
                  ${d.category_name ? `<span class="tag tag-cat">${esc(d.category_name)}</span>` : ''}
                  ${(d.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}
                  <span class="meta-item">📄 ${(d.resources || []).length}リソース</span>
                  <span class="meta-item">🔓 ${esc(d.license || '')}</span>
                  <span class="meta-item">更新: ${fmtDate(d.updated_at)}</span>
                </div>
              </article>`).join('')
            : '<div class="empty-state"><p>該当するデータセットが見つかりません</p></div>'}
          ${pages > 1 ? `<div class="pagination">${Array.from({length:pages},(_,i)=>`<a href="${buildPageUrl(i+1)}" class="${i+1===page?'active':''}">${i+1}</a>`).join('')}</div>` : ''}
        </main>
      </div>
    </div>`;

  return htmlRes(publicLayout('データセット一覧', content, siteName, apiBase));
}

// --------- データセット詳細 ---------
async function serveDatasetDetail(id, url, env, siteName, apiBase) {
  const obj = await env.R2.get(`datasets/${id}.json`);
  if (!obj) return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });

  const d = await obj.json();

  const content = `
    <div class="container">
      <nav class="breadcrumb">
        <a href="/">ホーム</a> &rsaquo;
        <a href="/datasets">データセット</a> &rsaquo;
        ${esc(d.title)}
      </nav>
      <article class="dataset-detail">
        <header>
          <div class="detail-dept">${esc(d.department_name || '')}</div>
          <h1>${esc(d.title)}</h1>
          <div class="detail-meta">
            ${d.category_name ? `<span class="tag tag-cat">${esc(d.category_name)}</span>` : ''}
            ${(d.tags||[]).map(t=>`<span class="tag">${esc(t)}</span>`).join('')}
          </div>
        </header>
        ${d.description ? `<section class="detail-section"><h2>概要</h2><p>${esc(d.description)}</p></section>` : ''}
        ${d.notes ? `<section class="detail-section"><h2>備考・注記</h2><p>${esc(d.notes)}</p></section>` : ''}
        <section class="detail-section">
          <h2>データ情報</h2>
          <table class="info-table">
            <tr><th>ライセンス</th><td>${esc(d.license || '-')}</td></tr>
            <tr><th>部署</th><td>${esc(d.department_name || '-')}</td></tr>
            <tr><th>カテゴリー</th><td>${esc(d.category_name || '-')}</td></tr>
            <tr><th>公開日</th><td>${fmtDate(d.published_at)}</td></tr>
            <tr><th>最終更新</th><td>${fmtDate(d.updated_at)}</td></tr>
          </table>
        </section>
        <section class="detail-section">
          <h2>リソース (${(d.resources||[]).length}件)</h2>
          ${(d.resources||[]).length
            ? `<div class="resource-list">
               ${d.resources.map(r => `
                 <div class="resource-item">
                   <div class="resource-header">
                     <span class="resource-name">${esc(r.name)}</span>
                     <span class="resource-format">${esc(r.format)}</span>
                   </div>
                   ${r.description ? `<p class="resource-desc">${esc(r.description)}</p>` : ''}
                   <div class="resource-footer">
                     ${r.file_size ? `<span class="text-muted">${fmtBytes(r.file_size)}</span>` : ''}
                     ${r.encoding ? `<span class="text-muted">文字コード: ${esc(r.encoding)}</span>` : ''}
                     ${r.download_url
                       ? `<a href="${esc(r.download_url)}" class="download-btn" download>⬇ ダウンロード</a>`
                       : r.url ? `<a href="${esc(r.url)}" class="download-btn" target="_blank" rel="noopener">🔗 リンクを開く</a>` : ''}
                   </div>
                 </div>`).join('')}
               </div>`
            : '<p class="text-muted">リソースが登録されていません</p>'}
        </section>
        <div class="api-section">
          <h3>APIアクセス</h3>
          <code class="api-url">${apiBase}/datasets/${esc(d.id)}.json</code>
          <p class="text-muted text-small">このデータセットのメタデータをJSONで取得できます</p>
        </div>
      </article>
    </div>`;

  return htmlRes(publicLayout(d.title, content, siteName, apiBase));
}

// --------- 公開HTMLレイアウト ---------
function publicLayout(title, content, siteName, apiBase) {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} | ${esc(siteName)}</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root { --navy:#1a3a5c; --accent:#2980b9; --bg:#f4f6f9; --white:#fff; --border:#dde3ea; --text:#2c3e50; --text-light:#7f8c8d; }
    body { font-family:'Hiragino Kaku Gothic ProN','Meiryo',sans-serif; background:var(--bg); color:var(--text); line-height:1.6; font-size:15px; }
    a { color:var(--accent); text-decoration:none; }
    a:hover { text-decoration:underline; }

    /* ヘッダー */
    header { background:var(--navy); color:#fff; padding:0 24px; }
    .header-inner { max-width:1100px; margin:0 auto; display:flex; align-items:center; height:56px; gap:20px; }
    .header-logo { font-size:17px; font-weight:bold; color:#fff; text-decoration:none; }
    .header-nav { display:flex; gap:4px; margin-left:auto; }
    .header-nav a { color:rgba(255,255,255,.8); padding:6px 12px; border-radius:4px; font-size:13px; }
    .header-nav a:hover { background:rgba(255,255,255,.1); color:#fff; text-decoration:none; }
    footer { background:var(--navy); color:rgba(255,255,255,.6); text-align:center; padding:20px; font-size:13px; margin-top:48px; }

    /* ヒーロー */
    .hero { background:linear-gradient(135deg, var(--navy) 0%, #2a5080 100%); color:#fff; padding:64px 24px; }
    .hero-inner { max-width:1100px; margin:0 auto; text-align:center; }
    .hero h1 { font-size:32px; margin-bottom:12px; }
    .hero-sub { font-size:16px; opacity:.85; margin-bottom:24px; }
    .hero-stats { display:flex; justify-content:center; gap:32px; margin-bottom:28px; font-size:14px; opacity:.9; }
    .hero-stats .stat strong { font-size:22px; }
    .btn-hero { display:inline-block; background:#fff; color:var(--navy); padding:12px 32px; border-radius:4px; font-weight:bold; font-size:15px; }
    .btn-hero:hover { background:#f0f4f8; text-decoration:none; }

    /* コンテナ */
    .container { max-width:1100px; margin:0 auto; padding:32px 24px; }
    .section-title { font-size:20px; font-weight:bold; color:var(--navy); margin-bottom:16px; padding-bottom:8px; border-bottom:2px solid var(--border); }

    /* カテゴリーグリッド */
    .category-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:12px; }
    .category-card { background:var(--white); border:1px solid var(--border); border-radius:6px; padding:16px; display:flex; justify-content:space-between; align-items:center; }
    .category-card:hover { border-color:var(--accent); text-decoration:none; }
    .cat-name { font-size:14px; font-weight:bold; color:var(--text); }
    .cat-count { font-size:12px; color:var(--text-light); }
    .dept-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:10px; }
    .dept-card { background:var(--white); border:1px solid var(--border); border-radius:4px; padding:12px 16px; display:flex; justify-content:space-between; align-items:center; }
    .dept-card:hover { border-color:var(--accent); text-decoration:none; }
    .dept-name { font-size:14px; color:var(--text); }
    .dept-count { font-size:12px; color:var(--text-light); }

    /* データセット一覧レイアウト */
    .datasets-layout { display:grid; grid-template-columns:220px 1fr; gap:24px; align-items:start; }
    .sidebar-filter { background:var(--white); border:1px solid var(--border); border-radius:6px; padding:16px; position:sticky; top:16px; }
    .sidebar-filter h3 { font-size:14px; font-weight:bold; margin-bottom:12px; }
    .filter-group { margin-bottom:12px; }
    .filter-group label { display:block; font-size:12px; font-weight:bold; margin-bottom:4px; color:var(--text-light); }
    .filter-group input, .filter-group select { width:100%; padding:7px 8px; border:1px solid var(--border); border-radius:4px; font-size:13px; }
    .filter-btn { width:100%; padding:8px; background:var(--accent); color:#fff; border:none; border-radius:4px; cursor:pointer; margin-top:4px; }
    .filter-reset { display:block; text-align:center; font-size:12px; color:var(--text-light); margin-top:6px; }
    .list-header { display:flex; align-items:baseline; justify-content:space-between; margin-bottom:16px; }
    .list-header h2 { font-size:18px; font-weight:bold; color:var(--navy); }
    .total-count { font-size:13px; color:var(--text-light); }

    /* データセットカード */
    .dataset-card { background:var(--white); border:1px solid var(--border); border-radius:6px; padding:16px; margin-bottom:10px; }
    .dataset-card:hover { border-color:var(--accent); }
    .dataset-card-header { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; margin-bottom:6px; }
    .dataset-title { font-size:16px; font-weight:bold; color:var(--navy); }
    .dataset-dept { font-size:12px; color:var(--text-light); white-space:nowrap; }
    .dataset-desc { font-size:13px; color:var(--text-light); margin-bottom:10px; }
    .dataset-meta { display:flex; flex-wrap:wrap; gap:6px; font-size:12px; align-items:center; }
    .meta-item { color:var(--text-light); }

    /* タグ */
    .tag { display:inline-block; padding:2px 8px; border-radius:12px; font-size:12px; background:#eaf0fb; color:#2471a3; }
    .tag-cat { background:#fde8d8; color:#ca6f1e; }

    /* データセット詳細 */
    .breadcrumb { font-size:13px; color:var(--text-light); margin-bottom:16px; }
    .breadcrumb a { color:var(--text-light); }
    .dataset-detail header { margin-bottom:24px; }
    .detail-dept { font-size:13px; color:var(--text-light); margin-bottom:4px; }
    .dataset-detail h1 { font-size:24px; font-weight:bold; color:var(--navy); margin-bottom:10px; }
    .detail-meta { display:flex; flex-wrap:wrap; gap:6px; }
    .detail-section { margin-bottom:24px; }
    .detail-section h2 { font-size:16px; font-weight:bold; color:var(--navy); margin-bottom:10px; padding-bottom:6px; border-bottom:1px solid var(--border); }
    .detail-section p { font-size:14px; color:var(--text); white-space:pre-wrap; }
    .info-table { width:100%; border-collapse:collapse; font-size:14px; }
    .info-table th, .info-table td { padding:8px 12px; border:1px solid var(--border); text-align:left; }
    .info-table th { background:#f4f6f9; width:140px; font-weight:bold; color:var(--text-light); }
    .resource-list { display:flex; flex-direction:column; gap:10px; }
    .resource-item { background:#f8fafc; border:1px solid var(--border); border-radius:4px; padding:12px; }
    .resource-header { display:flex; align-items:center; gap:10px; margin-bottom:4px; }
    .resource-name { font-weight:bold; font-size:14px; }
    .resource-format { font-size:12px; background:#eaf0fb; color:#2471a3; padding:2px 8px; border-radius:3px; }
    .resource-desc { font-size:13px; color:var(--text-light); margin-bottom:6px; }
    .resource-footer { display:flex; align-items:center; gap:12px; }
    .download-btn { display:inline-block; padding:6px 14px; background:var(--accent); color:#fff; border-radius:4px; font-size:13px; }
    .download-btn:hover { background:#1a6898; text-decoration:none; }
    .api-section { background:#f0f4f8; border:1px solid var(--border); border-radius:4px; padding:14px; margin-top:24px; }
    .api-section h3 { font-size:13px; font-weight:bold; margin-bottom:6px; }
    .api-url { display:block; font-family:monospace; font-size:13px; color:var(--text); margin-bottom:4px; }

    /* ページネーション */
    .pagination { display:flex; gap:4px; margin-top:16px; }
    .pagination a { padding:5px 10px; border:1px solid var(--border); border-radius:3px; font-size:13px; color:var(--text); }
    .pagination a.active { background:var(--accent); color:#fff; border-color:var(--accent); }

    /* ユーティリティ */
    .text-muted { color:var(--text-light); }
    .text-small { font-size:12px; }
    .empty-state { text-align:center; padding:48px; color:var(--text-light); }

    @media (max-width:700px) {
      .datasets-layout { grid-template-columns:1fr; }
      .sidebar-filter { position:static; }
      .hero h1 { font-size:22px; }
      .hero-stats { flex-direction:column; gap:8px; }
    }
  </style>
</head>
<body>
  <header>
    <div class="header-inner">
      <a href="/" class="header-logo">${esc(siteName)}</a>
      <nav class="header-nav">
        <a href="/">ホーム</a>
        <a href="/datasets">データセット</a>
        <a href="${apiBase}/datasets/index.json">API</a>
      </nav>
    </div>
  </header>
  ${content}
  <footer>
    <p>${esc(siteName)} &nbsp;|&nbsp; <a href="${apiBase}/datasets/index.json" style="color:inherit">データAPI</a></p>
    <p style="margin-top:4px;font-size:11px">Powered by Cloudflare Workers + R2</p>
  </footer>
</body>
</html>`;
}

// --------- ユーティリティ ---------
function esc(str) {
  return String(str ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function fmtDate(d) {
  if (!d) return '-';
  return String(d).replace('T',' ').slice(0,16);
}
function fmtBytes(b) {
  if (b < 1024) return `${b}B`;
  if (b < 1048576) return `${(b/1024).toFixed(1)}KB`;
  return `${(b/1048576).toFixed(1)}MB`;
}
function truncate(str, n) {
  return str.length > n ? str.slice(0, n) + '…' : str;
}
function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}
function htmlRes(body) {
  return new Response(body, {
    headers: {
      'Content-Type': 'text/html;charset=UTF-8',
      'Cache-Control': `public, max-age=${CACHE_TTL}`,
      'X-Frame-Options': 'SAMEORIGIN',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      "Content-Security-Policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; object-src 'none';",
    },
  });
}
