// 原创歌曲详情页里「库里取出的值要拼进 HTML」的两处，集中在这里统一转义（M13）。
// 歌谱路径是作者写的，不能原样拼进 innerHTML：带引号或尖括号的路径会变成可执行的属性 / 标签。
import { esc } from './lyrics.ts';

/** 歌谱列表：每份一个链接；PDF 只放链接，图片放缩略图。路径、标题一律转义。 */
export function scoreListHtml(
  paths: readonly string[],
  title: string,
  toUrl: (path: string) => string,
  /** 链接文字（调用方给的固定文案，可含 h() 生成的双语标签；不是库里取出的值，所以不转义） */
  label: (n: number) => string,
): string {
  return paths
    .map((p, i) => {
      const u = esc(toUrl(p));
      return /\.pdf$/.test(p)
        ? `<a class="btn" href="${u}" target="_blank" rel="noopener">${label(i + 1)}（PDF）</a>`
        : `<a href="${u}" target="_blank" rel="noopener"><img src="${u}" alt="${esc(title)} ${i + 1}" loading="lazy" decoding="async" /></a>`;
    })
    .join('');
}

/** 作者署名：有作者主页码就链接过去（码也转义，并做 encodeURIComponent），否则只有名字。 */
export function authorHtml(name: string, code: string | null | undefined): string {
  return code ? `<a href="/u/${esc(encodeURIComponent(code))}">${esc(name)}</a>` : esc(name);
}
