// 原创歌曲的录音 / 歌谱路径校验：数据库网关（db-gateway.ts）和 V2 提交（v2-sync.ts /originals/commit）共用同一份（M13）。

const MEDIA_NAME = /^[A-Za-z0-9_-]{1,64}\.(mp3|m4a|pdf|jpg|png|webp)$/;

/**
 * 原创歌曲的录音 / 歌谱路径只能指向本人上传目录 originals/<本人>/ 之内的文件（M13）。
 * 这些路径会被任何访客的浏览器拼成 https://dl.tovcore.com/<路径> 去加载，且歌谱页把它直接拼进 HTML；
 * 不限制的话，作者能让访客加载公开桶里的任意文件，也能塞进带引号的路径。
 * 返回错误信息；合法（或没带这两个字段）返回 null。
 */
export function checkOriginalPaths(values: Record<string, unknown>, userId: string): string | null {
  const prefix = `originals/${userId}/`;
  const okPath = (v: unknown) => typeof v === 'string' && v.startsWith(prefix) && MEDIA_NAME.test(v.slice(prefix.length));
  if ('audio_path' in values && values.audio_path !== null && values.audio_path !== undefined && !okPath(values.audio_path)) {
    return 'invalid_media_path:audio_path';
  }
  if ('score_paths' in values && values.score_paths !== null && values.score_paths !== undefined) {
    const sp = values.score_paths;
    if (!Array.isArray(sp) || sp.length > 20 || !sp.every(okPath)) return 'invalid_media_path:score_paths';
  }
  return null;
}
