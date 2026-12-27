// 每小时把建站要的 D1 名单导出到私有 R2 的 d1/latest.json（D-531）。SQL 与本机 harvest/*.py 共用 harvest/sql/。
import adminEdits from '../../../harvest/sql/admin_edits.sql';
import revisions from '../../../harvest/sql/revisions.sql';
import songHidden from '../../../harvest/sql/song_hidden.sql';
import userYoutube from '../../../harvest/sql/user_youtube.sql';

const QUERIES: Record<string, string> = {
  admin_edits: adminEdits,
  revisions,
  song_hidden: songHidden,
  user_youtube: userYoutube,
};

interface Env {
  DB: D1Database;
  BUILD: R2Bucket;
}

async function exportSnapshot(env: Env): Promise<void> {
  const rows: Record<string, unknown[]> = {};
  // 任何一条查询失败就整份不写：构建端看到快照过期会中止，不会拿半份名单上线
  for (const [name, sql] of Object.entries(QUERIES)) rows[name] = (await env.DB.prepare(sql).all()).results;
  await env.BUILD.put('d1/latest.json', JSON.stringify({ generatedAt: new Date().toISOString(), rows }), {
    httpMetadata: { contentType: 'application/json' },
  });
}

export default {
  fetch: () => new Response('publisher only', { status: 404 }),
  scheduled: (_event: ScheduledController, env: Env) => exportSnapshot(env),
};
