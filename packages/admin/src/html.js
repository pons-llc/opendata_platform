// HTMLレンダリングヘルパー (管理画面)

export function html(strings, ...values) {
  return strings.reduce((acc, str, i) => acc + str + (values[i] ?? ''), '');
}

/** エスケープ */
export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 管理画面共通レイアウト */
export function layout(title, content, user, opts = {}) {
  const { flash } = opts;
  const isAdmin = user?.role === 'admin';
  const navItems = [
    { href: '/', label: 'ダッシュボード', icon: '🏠' },
    { href: '/datasets', label: 'データセット', icon: '📦' },
    ...(isAdmin ? [
      { href: '/departments', label: '部署管理', icon: '🏢' },
      { href: '/categories', label: 'カテゴリー', icon: '🗂' },
      { href: '/users', label: 'ユーザー管理', icon: '👥' },
    ] : []),
  ];

  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} | オープンデータ管理</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --navy: #1a3a5c;
      --navy-dark: #112742;
      --navy-light: #2a5080;
      --accent: #2980b9;
      --accent-hover: #1a6898;
      --success: #27ae60;
      --error: #c0392b;
      --warning: #e67e22;
      --bg: #f4f6f9;
      --white: #fff;
      --border: #dde3ea;
      --text: #2c3e50;
      --text-light: #7f8c8d;
      --sidebar-w: 220px;
    }
    body { font-family: 'Hiragino Kaku Gothic ProN','Meiryo',sans-serif; background: var(--bg); color: var(--text); display: flex; min-height: 100vh; font-size: 14px; }

    /* サイドバー */
    .sidebar { width: var(--sidebar-w); background: var(--navy); color: #fff; display: flex; flex-direction: column; min-height: 100vh; flex-shrink: 0; }
    .sidebar-logo { padding: 20px 16px 16px; border-bottom: 1px solid var(--navy-light); }
    .sidebar-logo h1 { font-size: 13px; font-weight: bold; line-height: 1.4; }
    .sidebar-logo small { font-size: 11px; opacity: .7; }
    .sidebar-nav { flex: 1; padding: 12px 0; }
    .sidebar-nav a { display: flex; align-items: center; gap: 8px; padding: 10px 16px; color: rgba(255,255,255,.85); text-decoration: none; font-size: 13px; transition: background .15s; }
    .sidebar-nav a:hover, .sidebar-nav a.active { background: var(--navy-light); color: #fff; }
    .sidebar-user { padding: 12px 16px; border-top: 1px solid var(--navy-light); font-size: 12px; }
    .sidebar-user .dept { color: rgba(255,255,255,.6); margin-bottom: 4px; font-size: 11px; }
    .sidebar-user .email { color: rgba(255,255,255,.9); margin-bottom: 8px; word-break: break-all; }
    .sidebar-user .role-badge { display: inline-block; background: var(--accent); color: #fff; border-radius: 3px; padding: 1px 6px; font-size: 10px; margin-bottom: 8px; }
    .sidebar-user a { color: rgba(255,255,255,.7); text-decoration: none; font-size: 12px; }
    .sidebar-user a:hover { color: #fff; }

    /* メインコンテンツ */
    .main { flex: 1; display: flex; flex-direction: column; overflow: hidden; }
    .topbar { background: var(--white); border-bottom: 1px solid var(--border); padding: 12px 24px; display: flex; align-items: center; gap: 12px; }
    .topbar h2 { font-size: 16px; font-weight: bold; color: var(--navy); flex: 1; }
    .topbar .breadcrumb { font-size: 12px; color: var(--text-light); }
    .content { padding: 24px; flex: 1; overflow-y: auto; }

    /* フラッシュメッセージ */
    .flash { padding: 10px 14px; border-radius: 4px; margin-bottom: 16px; font-size: 13px; }
    .flash.success { background: #d5f5e3; color: #1e8449; border: 1px solid #a9dfbf; }
    .flash.error { background: #fceee9; color: #a93226; border: 1px solid #f1948a; }
    .flash.warning { background: #fef9e7; color: #9a7d0a; border: 1px solid #f9e79f; }

    /* カード */
    .card { background: var(--white); border: 1px solid var(--border); border-radius: 6px; padding: 20px; margin-bottom: 16px; }
    .card-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
    .card-title { font-size: 15px; font-weight: bold; color: var(--navy); }

    /* 統計カード */
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 12px; margin-bottom: 20px; }
    .stat-card { background: var(--white); border: 1px solid var(--border); border-radius: 6px; padding: 16px; }
    .stat-card .num { font-size: 28px; font-weight: bold; color: var(--navy); }
    .stat-card .label { font-size: 12px; color: var(--text-light); margin-top: 4px; }

    /* テーブル */
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    thead tr { background: #f0f4f8; }
    th { padding: 10px 12px; text-align: left; font-weight: bold; color: var(--text-light); font-size: 12px; border-bottom: 2px solid var(--border); white-space: nowrap; }
    td { padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: middle; }
    tr:hover td { background: #f8fafc; }

    /* バッジ */
    .badge { display: inline-block; padding: 2px 8px; border-radius: 3px; font-size: 11px; font-weight: bold; }
    .badge-published { background: #d5f5e3; color: #1e8449; }
    .badge-draft { background: #eaf0fb; color: #2471a3; }
    .badge-archived { background: #f0f0f0; color: #777; }
    .badge-admin { background: #fde8d8; color: #ca6f1e; }
    .badge-editor { background: #eaf0fb; color: #2471a3; }

    /* ボタン */
    .btn { display: inline-block; padding: 8px 16px; border-radius: 4px; font-size: 13px; cursor: pointer; border: none; text-decoration: none; transition: background .15s; }
    .btn-primary { background: var(--accent); color: #fff; }
    .btn-primary:hover { background: var(--accent-hover); }
    .btn-secondary { background: var(--white); color: var(--text); border: 1px solid var(--border); }
    .btn-secondary:hover { background: var(--bg); }
    .btn-success { background: var(--success); color: #fff; }
    .btn-danger { background: var(--error); color: #fff; }
    .btn-danger:hover { background: #a93226; }
    .btn-sm { padding: 4px 10px; font-size: 12px; }

    /* フォーム */
    .form-group { margin-bottom: 16px; }
    label { display: block; font-size: 13px; font-weight: bold; color: var(--text); margin-bottom: 5px; }
    label .required { color: var(--error); margin-left: 3px; }
    input[type=text], input[type=email], input[type=password], input[type=url], input[type=number],
    select, textarea {
      width: 100%; padding: 8px 10px; border: 1px solid var(--border); border-radius: 4px;
      font-size: 13px; color: var(--text); background: var(--white); font-family: inherit;
      transition: border-color .15s;
    }
    input:focus, select:focus, textarea:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 2px rgba(41,128,185,.15); }
    textarea { resize: vertical; min-height: 80px; }
    .form-hint { font-size: 11px; color: var(--text-light); margin-top: 4px; }
    .form-actions { display: flex; gap: 8px; margin-top: 20px; }
    .dept-tag { display: inline-block; background: #eaf0fb; color: #2471a3; border-radius: 3px; padding: 2px 8px; font-size: 12px; }
    .dept-modal { position: fixed; inset: 0; z-index: 500; display: flex; align-items: center; justify-content: center; }
    .dept-modal-bg { position: absolute; inset: 0; background: rgba(0,0,0,.4); }
    .dept-modal-box { position: relative; background: #fff; border-radius: 8px; width: 400px; max-height: 75vh; display: flex; flex-direction: column; box-shadow: 0 8px 32px rgba(0,0,0,.2); }
    .dept-modal-head { display: flex; justify-content: space-between; align-items: center; padding: 14px 18px; border-bottom: 1px solid var(--border); font-weight: bold; font-size: 14px; }
    .dept-modal-head button { background: none; border: none; cursor: pointer; font-size: 20px; color: var(--text-light); line-height: 1; }
    .dept-modal-search { padding: 10px 18px; border-bottom: 1px solid var(--border); }
    .dept-modal-list { overflow-y: auto; flex: 1; }
    .dept-modal-item { display: flex; align-items: center; gap: 10px; padding: 10px 18px; cursor: pointer; }
    .dept-modal-item:hover { background: #f0f4f8; }
    .dept-modal-item input[type=checkbox] { width: auto; margin: 0; cursor: pointer; }
    .dept-modal-item .slug { margin-left: auto; font-size: 11px; color: var(--text-light); }
    .dept-modal-foot { padding: 12px 18px; border-top: 1px solid var(--border); display: flex; justify-content: flex-end; }
    .field-error { font-size: 11px; color: var(--error); margin-top: 4px; }

    /* ページネーション */
    .pagination { display: flex; gap: 4px; margin-top: 16px; }
    .pagination a { padding: 5px 10px; border: 1px solid var(--border); border-radius: 3px; font-size: 13px; text-decoration: none; color: var(--text); }
    .pagination a.active { background: var(--accent); color: #fff; border-color: var(--accent); }
    .pagination a:hover:not(.active) { background: var(--bg); }

    /* ユーティリティ */
    .text-right { text-align: right; }
    .text-center { text-align: center; }
    .mt-8 { margin-top: 8px; }
    .mt-16 { margin-top: 16px; }
    .flex { display: flex; }
    .flex-between { display: flex; justify-content: space-between; align-items: center; }
    .gap-8 { gap: 8px; }
    .text-muted { color: var(--text-light); }
    .text-small { font-size: 12px; }
    .empty-state { text-align: center; padding: 48px 24px; color: var(--text-light); }
    .empty-state p { font-size: 15px; margin-bottom: 16px; }
  </style>
</head>
<body>
  <div class="sidebar">
    <div class="sidebar-logo">
      <h1>オープンデータ<br>管理システム</h1>
    </div>
    <nav class="sidebar-nav">
      ${navItems.map(item => `<a href="${item.href}" class="${opts.activePath === item.href ? 'active' : ''}">${item.icon} ${item.label}</a>`).join('')}
    </nav>
    <div class="sidebar-user">
      <div class="dept">${esc(user?.department_names?.join('・') || '部署未設定')}</div>
      <div class="email">${esc(user?.email || '')}</div>
      <div><span class="role-badge">${roleName(user?.role)}</span></div>
      <a href="/logout">ログアウト</a>
    </div>
  </div>
  <div class="main">
    <div class="topbar">
      <h2>${esc(title)}</h2>
    </div>
    <div class="content">
      ${flash ? `<div class="flash ${esc(flash.type)}">${esc(flash.msg)}</div>` : ''}
      ${content}
    </div>
  </div>
  <script>
  (function() {
    function dptOpen(uid) {
      var m = document.getElementById('dpt-' + uid);
      m.style.display = 'flex';
      var s = m.querySelector('.dept-modal-search input');
      if (s) { s.value = ''; dptFilter(uid, ''); }
    }
    function dptClose(uid) {
      document.getElementById('dpt-' + uid).style.display = 'none';
      dptSync(uid);
    }
    function dptFilter(uid, q) {
      q = (q || '').toLowerCase();
      document.querySelectorAll('#dpt-' + uid + ' .dept-modal-item').forEach(function(el) {
        el.style.display = (!q || el.dataset.name.toLowerCase().includes(q)) ? '' : 'none';
      });
    }
    function dptSync(uid) {
      var tags = document.getElementById('dpt-tags-' + uid);
      if (!tags) return;
      var checked = document.querySelectorAll('#dpt-' + uid + ' input[type=checkbox]:checked');
      while (tags.firstChild) tags.removeChild(tags.firstChild);
      if (checked.length) {
        checked.forEach(function(cb) {
          var s = document.createElement('span');
          s.className = 'dept-tag'; s.textContent = cb.dataset.name;
          tags.appendChild(s);
        });
      } else {
        var s = document.createElement('span');
        s.style.cssText = 'color:var(--text-light);font-size:13px';
        s.textContent = '未設定';
        tags.appendChild(s);
      }
    }
    window.dptOpen = dptOpen; window.dptClose = dptClose;
    window.dptFilter = dptFilter; window.dptSync = dptSync;
  })();
  </script>
</body>
</html>`;
}

function roleName(role) {
  return { admin: '管理者', editor: '編集者' }[role] || role || '不明';
}

/** ログインページ */
export function loginPage(error = '') {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ログイン | オープンデータ管理</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Hiragino Kaku Gothic ProN','Meiryo',sans-serif; background: #1a3a5c; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .login-box { background: #fff; border-radius: 8px; padding: 40px; width: 360px; box-shadow: 0 4px 24px rgba(0,0,0,.2); }
    h1 { font-size: 18px; font-weight: bold; color: #1a3a5c; text-align: center; margin-bottom: 8px; }
    p.subtitle { font-size: 13px; color: #7f8c8d; text-align: center; margin-bottom: 28px; }
    label { display: block; font-size: 13px; font-weight: bold; margin-bottom: 5px; color: #2c3e50; }
    input { width: 100%; padding: 10px; border: 1px solid #dde3ea; border-radius: 4px; font-size: 14px; margin-bottom: 14px; }
    input:focus { outline: none; border-color: #2980b9; box-shadow: 0 0 0 2px rgba(41,128,185,.15); }
    button { width: 100%; padding: 11px; background: #2980b9; color: #fff; border: none; border-radius: 4px; font-size: 15px; font-weight: bold; cursor: pointer; margin-top: 8px; }
    button:hover { background: #1a6898; }
    .error { background: #fceee9; color: #a93226; border: 1px solid #f1948a; border-radius: 4px; padding: 10px 12px; font-size: 13px; margin-bottom: 16px; }
  </style>
</head>
<body>
  <div class="login-box">
    <h1>オープンデータ管理システム</h1>
    <p class="subtitle">メールアドレスとパスワードでログイン</p>
    ${error ? `<div class="error">${esc(error)}</div>` : ''}
    <form method="POST" action="/login">
      <label for="email">メールアドレス</label>
      <input type="email" id="email" name="email" required autocomplete="email" placeholder="admin@city.example.lg.jp">
      <label for="password">パスワード</label>
      <input type="password" id="password" name="password" required autocomplete="current-password">
      <button type="submit">ログイン</button>
    </form>
  </div>
</body>
</html>`;
}

/** ステータスラベル */
export function statusLabel(status) {
  return { published: '公開中', draft: '下書き', archived: 'アーカイブ' }[status] || status;
}

/** 日時のフォーマット */
export function fmtDate(d) {
  if (!d) return '-';
  return String(d).replace('T', ' ').slice(0, 16);
}

/** ページネーションHTML */
export function paginate(total, page, perPage, baseUrl) {
  const pages = Math.ceil(total / perPage);
  if (pages <= 1) return '';
  const sep = baseUrl.includes('?') ? '&' : '?';
  const links = [];
  for (let i = 1; i <= pages; i++) {
    links.push(`<a href="${baseUrl}${sep}page=${i}" class="${i === page ? 'active' : ''}">${i}</a>`);
  }
  return `<div class="pagination">${links.join('')}</div>`;
}

/** JS文字列リテラル用エスケープ (インラインイベントハンドラ内の単引用符文字列向け) */
export function jsEsc(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

/** HTML response を返す */
export function htmlRes(body, status = 200, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html;charset=UTF-8',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      "Content-Security-Policy": "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; object-src 'none';",
      ...extraHeaders,
    },
  });
}

/** リダイレクト */
export function redirect(url, status = 302, extraHeaders = {}) {
  return new Response(null, {
    status,
    headers: { Location: url, ...extraHeaders },
  });
}
