// 回收不再被任何本机歌单引用的用户自传 R2 音频（user-audio/<uid>/...），防止草稿移除、撤回或删单造成永久孤儿文件
import { getUser } from './auth';
import { deleteFile } from './originals';
import { playlists, type Playlist } from './store';
import { extractUploadedMediaPath, isPrivateUploadedExtEntry } from '../lib/ext-tracks';

/** 提取某张歌单中所有私传音频的 URL（只看 u:<id> 私传项，绝不碰公开原创 o-<code>） */
export function uploadedAudioUrlsInPlaylist(p?: Playlist | null): string[] {
  const ext = p?.plan?.ext;
  if (!ext) return [];
  const out: string[] = [];
  for (const [id, entry] of Object.entries(ext)) {
    if (isPrivateUploadedExtEntry(id, entry) && entry?.u) out.push(entry.u);
  }
  return out;
}

/** 若这些自传音频 URL 已不再被当前任何本机歌单引用，则在已登录状态下异步清理对应的 R2 文件 */
export function cleanupUnusedUploadedAudio(
  candidateUrls: readonly (string | undefined | null)[],
  discards?: ReadonlyMap<string, () => Promise<void>>,
): void {
  const unique = [...new Set(candidateUrls.filter((u): u is string => !!u))];
  if (!unique.length) return;
  const stillUsed = new Set<string>();
  for (const p of playlists()) {
    for (const u of uploadedAudioUrlsInPlaylist(p)) stillUsed.add(u);
  }
  const user = getUser();
  for (const url of unique) {
    if (stillUsed.has(url)) continue;
    const discard = discards?.get(url);
    if (discard) {
      void discard().catch(() => {});
      continue;
    }
    if (!user) continue;
    const path = extractUploadedMediaPath(url);
    if (!path) continue;
    if (path.startsWith(`user-audio/${user.id}/`) || path.startsWith(`originals/${user.id}/`)) {
      void deleteFile(path).catch(() => {});
    }
  }
}
