// D-132：分类页 /artist/<名字>/（大列表 /artist/<名字>/<页>/）打开时才生成（functions/_ssr/serve.ts），版面同 src/lib/ssr/list-render.ts
import { serveSsr, listRoute } from '../_ssr/serve';
import { renderList, type ListView } from '../../src/lib/ssr/list-render';
// 合并掉的旧音乐人页（D-157，同一音乐人不同写法）：键 artist/<旧>/<页> → 301 /artist/<新>/<页>/
// 键里 artist/ 之后的部分 → 网址尾巴：<页> 或 <档>/<页>（D-229），第 1 页省掉
const tail = (key: string) => { const p = key.split('/').slice(2); if (p[p.length - 1] === '1') p.pop(); return p.length ? p.join('/') + '/' : ''; };
export const onRequest = serveSsr<ListView>({
  kind: 'list', shell: '/artist/__shell__/', route: listRoute('artist'), render: renderList,
  aliases: () => '/artist-aliases.json', aliasKey: (key) => key.split('/')[1],
  redirectTo: (to, key) => `/artist/${encodeURIComponent(to)}/${tail(key)}`,
});
