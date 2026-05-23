import { layout, htmlRes, fmtDate, esc } from '../html.js';

export async function handleDashboard(request, env, user) {
  const url = new URL(request.url);
  const flash = getFlash(url);

  // 統計情報を並列取得
  const [totalDatasets, publishedDatasets, draftDatasets, totalDepts, recentDatasets] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) as c FROM datasets').first(),
    env.DB.prepare("SELECT COUNT(*) as c FROM datasets WHERE status='published'").first(),
    env.DB.prepare("SELECT COUNT(*) as c FROM datasets WHERE status='draft'").first(),
    env.DB.prepare('SELECT COUNT(*) as c FROM departments').first(),
    env.DB.prepare(
      `SELECT d.id, d.title, d.status, d.updated_at, dep.name AS department_name
       FROM datasets d LEFT JOIN departments dep ON dep.id = d.department_id
       ORDER BY d.updated_at DESC LIMIT 10`
    ).all(),
  ]);

  const content = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="num">${totalDatasets?.c ?? 0}</div>
        <div class="label">データセット総数</div>
      </div>
      <div class="stat-card">
        <div class="num" style="color:#27ae60">${publishedDatasets?.c ?? 0}</div>
        <div class="label">公開中</div>
      </div>
      <div class="stat-card">
        <div class="num" style="color:#2980b9">${draftDatasets?.c ?? 0}</div>
        <div class="label">下書き</div>
      </div>
      <div class="stat-card">
        <div class="num">${totalDepts?.c ?? 0}</div>
        <div class="label">部署数</div>
      </div>
    </div>
    <div class="card">
      <div class="card-header">
        <span class="card-title">最近更新されたデータセット</span>
        <a href="/datasets/new" class="btn btn-primary btn-sm">＋ 新規作成</a>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>タイトル</th>
              <th>部署</th>
              <th>ステータス</th>
              <th>更新日時</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${recentDatasets.results?.length
              ? recentDatasets.results.map(d => `
                <tr>
                  <td><a href="/datasets/${esc(d.id)}/edit">${esc(d.title)}</a></td>
                  <td class="text-small text-muted">${esc(d.department_name || '-')}</td>
                  <td><span class="badge badge-${esc(d.status)}">${statusLabel(d.status)}</span></td>
                  <td class="text-small text-muted">${fmtDate(d.updated_at)}</td>
                  <td>${canEdit(user, d) ? `<a href="/datasets/${esc(d.id)}/edit" class="btn btn-secondary btn-sm">編集</a>` : ''}</td>
                </tr>`).join('')
              : '<tr><td colspan="5" class="empty-state">データセットがありません</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>`;

  return htmlRes(layout('ダッシュボード', content, user, { activePath: '/', flash }));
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
