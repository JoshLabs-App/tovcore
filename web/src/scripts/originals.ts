// 原创诗歌（D-86）：作者 / 版权方上传，授权「教会敬拜免费使用」（worship-free-1），声明后马上公开。
// 库：tovcore_originals + 函数 tovcore_originals_list / tovcore_original / tovcore_report_original（迁移 20261007150000）。
// 文件：/api/originals-file（web/functions/api/originals-file.ts）验登录后写 R2 tovcore-media 的 originals/<用户id>/。
import { accountPurgedSince, accountWriteOwner, getClient, withAccountWriteLock, withOwnerWrite, type AccountWriteOwner } from './auth';
import { t } from './i18n';
import type { Track } from './player';

export const MEDIA = 'https://dl.tovcore.com/';
export const mediaUrl = (path: string) => MEDIA + path;
export const originalUrl = (code: string) => `${location.origin}/o/${code}`;
export const isCode = (s: string) => /^[a-z0-9]{6}$/.test(s);
export const REPORT_FOLD = 5; // 举报够 5 次折叠（同歌词 D-47）

export interface OriginalRow {
  code: string; title: string; credits: string; author_name: string; lang: string;
  audio_path: string | null; scores: number; created_at: string; reports: number;
}
export interface Original {
  code: string; title: string; credits: string; author_name: string; author_code: string | null; lang: string;
  lyrics: string; chords: string | null; note: string | null; audio_path: string | null; score_paths: string[];
  license: string; status: string; created_at: string; updated_at: string; reports: number; mine: boolean; reported: boolean;
}
export interface OriginalInput {
  title: string; credits: string; lang: string; lyrics: string; chords: string | null; note: string | null;
  audio_path: string | null; score_paths: string[]; declared: true;
}

export async function listOriginals(before?: string): Promise<OriginalRow[]> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('tovcore_originals_list', { lim: 50, ...(before ? { before } : {}) });
  if (error) throw error;
  return data ?? [];
}

export async function getOriginal(code: string): Promise<Original | null> {
  const sb = await getClient();
  const { data, error } = await sb.rpc('tovcore_original', { p_code: code });
  if (error) throw error;
  return data?.[0] ?? null;
}

/** 自己上传的（含被下架的） */
export async function myOriginals(uid: string): Promise<{ code: string; title: string; status: string; created_at: string }[]> {
  const sb = await getClient();
  const { data: { session }, error: authError } = await sb.auth.getSession();
  if (authError) throw authError;
  if (!session || session.user.id !== uid) throw new Error(t('请重新登录并核对作品。', 'Sign in again to verify your uploads.'));
  const { data, error } = await sb.from('tovcore_originals').select('code,title,status,created_at').order('created_at', { ascending: false })
    .setHeader('Authorization', `Bearer ${session.access_token}`);
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error(t('未能读取你的作品。', 'Could not load your uploads.'));
  return data;
}

export class UnconfirmedOriginalSave extends Error {
  constructor(editing: boolean) {
    super(editing
      ? t('保存结果尚未确认。请联网打开这首作品，核对内容和附件后再编辑。', 'Save not confirmed. Open this song when online and check its contents and attachments before editing again.')
      : t('发布结果尚未确认。请联网查看「我上传的」，确认这首歌尚未发布后再新建。', 'Publication not confirmed. Check My uploads when online. Only create this song again if it is missing.'));
  }
}

/** 新建（code 为空）或修改；返回服务端确认的短码。 */
export async function saveOriginal(v: OriginalInput, code?: string, owner = accountWriteOwner(), replacedPaths: readonly string[] = []): Promise<string> {
  let mayHaveSaved = false, confirmedCode: string | undefined;
  return withOwnerWrite(owner, async (sb, token) => {
    const row = code ? sb.from('tovcore_originals').update(v).eq('code', code) : sb.from('tovcore_originals').insert(v);
    const query = row.select('code,audio_path,score_paths').single().setHeader('Authorization', `Bearer ${token}`);
    mayHaveSaved = true;
    const { data, error, status } = await query;
    if (error) {
      // Only explicit SQL or pre-query JWT rejections authorize undoing this submission's uploads.
      if (status >= 400 && status < 500 && status !== 408 && /^(?:(?:22|23|42)[0-9A-Z]{3}|P0001|PGRST30[123])$/.test(error.code)) mayHaveSaved = false;
      throw error;
    }
    if (!(status >= 200 && status < 300) || !data || typeof data.code !== 'string' || !isCode(data.code) || (code && data.code !== code)
        || !(data.audio_path === null || typeof data.audio_path === 'string') || !Array.isArray(data.score_paths)
        || !data.score_paths.every((p: unknown) => typeof p === 'string')) throw new UnconfirmedOriginalSave(!!code);
    confirmedCode = data.code;
    if (code && replacedPaths.length) {
      const kept = new Set([v.audio_path, ...v.score_paths, data.audio_path, ...data.score_paths]);
      await Promise.all([...new Set(replacedPaths)].filter(p => p.startsWith('originals/' + owner.uid + '/') && !kept.has(p))
        .map(p => removeFile(p, token).catch(() => {})));
    }
    return data.code;
  }).catch(error => {
    if (confirmedCode) return confirmedCode;
    if (mayHaveSaved && !(error instanceof UnconfirmedOriginalSave)) throw new UnconfirmedOriginalSave(!!code);
    throw error;
  });
}

/** 删整首（库里那行），文件另外清 */
export async function deleteOriginal(o: Pick<Original, 'code' | 'audio_path' | 'score_paths'>, owner = accountWriteOwner()) {
  return withOwnerWrite(owner, async (sb, token) => {
    const { error } = await sb.from('tovcore_originals').delete().eq('code', o.code).setHeader('Authorization', `Bearer ${token}`);
    if (error) throw error;
    // Finish this deletion with its initiating token under the existing account lock.
    await Promise.all([o.audio_path, ...o.score_paths].filter(Boolean).map(p => removeFile(p!, token).catch(() => {})));
  });
}

export async function reportOriginal(code: string, on: boolean, reason?: string, owner = accountWriteOwner()) {
  return withOwnerWrite(owner, async (sb, token) => {
    const { error } = await sb.rpc('tovcore_report_original', { p_code: code, p_on: on, p_reason: reason || null })
      .setHeader('Authorization', `Bearer ${token}`);
    if (error) throw error;
  });
}

export const AUDIO_MAX = 20 * 1024 * 1024;
export const SCORE_MAX = 10 * 1024 * 1024;

/** 传一个文件，返回 R2 路径。浏览器给的类型不准时按扩展名补（有的系统 m4a 报空类型） */
export async function uploadFile(kind: 'audio' | 'score', file: File, owner = accountWriteOwner()): Promise<string> {
  return (await uploadOriginalFile(kind, file, owner)).path;
}
export async function uploadOriginalFile(kind: 'audio' | 'score', file: File, owner: AccountWriteOwner) {
  return withOwnerWrite(owner, async (_sb, token) => {
    const path = await sendFile(kind, file, token);
    if (!path.startsWith('originals/' + owner.uid + '/')) throw new Error(t('文件路径不属于当前上传', 'Unexpected uploaded file path'));
    // This in-memory receipt can only undo the exact upload that produced it.
    // Switching accounts must never substitute the next user's token for cleanup.
    return { path, discard: () => withAccountWriteLock(owner.uid, async () => {
      if (!accountPurgedSince(owner)) await removeFile(path, token);
    }) };
  });
}
/** 用户自备音频上传（写入 R2 user-audio/<uid>/，与公开原创 originals/ 隔离，删歌/撤回/销号均可回收） */
/** 勾选公开收录至「最新收录」的自传音频（写入 R2 community-audio/<uid>/，与私用 user-audio/ 物理隔离，绝不被客户端歌单引用计数误删） */
export async function uploadCommunityAudioFile(file: File, owner: AccountWriteOwner) {
  return withOwnerWrite(owner, async (_sb, token) => {
    const path = await sendFile('community-audio', file, token);
    if (!path.startsWith('community-audio/' + owner.uid + '/')) throw new Error(t('文件路径不属于当前上传', 'Unexpected uploaded file path'));
    return { path };
  });
}
export async function uploadUserAudioFile(file: File, owner: AccountWriteOwner) {
  return withOwnerWrite(owner, async (_sb, token) => {
    const path = await sendFile('user-audio', file, token);
    if (!path.startsWith('user-audio/' + owner.uid + '/')) throw new Error(t('文件路径不属于当前上传', 'Unexpected uploaded file path'));
    return { path, discard: () => withAccountWriteLock(owner.uid, async () => {
      if (!accountPurgedSince(owner)) await removeFile(path, token);
    }) };
  });
}
async function sendFile(kind: 'audio' | 'score' | 'user-audio' | 'community-audio', file: File, token: string): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const byExt: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  const type = byExt[ext] || file.type;
  const r = await fetch(`/api/originals-file?kind=${kind}`, {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type }, body: file,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const why: Record<number, [string, string]> = {
      401: ['登录过期，请重新登录', 'Your sign-in expired. Please sign in again'],
      413: ['文件太大', 'File is too large'],
      415: ['文件格式不支持', 'Unsupported file type'],
      429: ['今天上传的文件太多了（每天最多 50 个），明天再试', 'Too many uploads today (50 per day). Please try again tomorrow'],
      507: ['你的文件空间已满（2G），先删掉一些旧的录音或歌谱', 'Your file space is full (2 GB). Please delete some old recordings or scores'],
    };
    const w = why[r.status];
    throw new Error(w ? t(...w) : t(`上传失败（${r.status}）`, `Upload failed (${r.status})`));
  }
  return (j as { path: string }).path;
}

async function removeFile(path: string, token: string) {
  const r = await fetch(`/api/originals-file?path=${encodeURIComponent(path)}`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(t('文件删除失败，请稍后再试', 'Could not delete the file. Please try again.'));
}
export async function deleteFile(path: string, owner: AccountWriteOwner = accountWriteOwner()) {
  return withOwnerWrite(owner, (_sb, token) => removeFile(path, token));
}

/** 进全站播放器的那一条（D-63）：编号用 o-<短码>，直接带音频地址 */
export const originalTrack = (o: { code: string; title: string; credits: string; audio_path: string | null }): Track | null =>
  o.audio_path ? { id: `o-${o.code}`, t: o.title, a: o.credits, u: mediaUrl(o.audio_path) } : null;
