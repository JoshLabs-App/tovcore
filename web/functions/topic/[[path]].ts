// D-132：分类页 /topic/<名字>/（大列表 /topic/<名字>/<页>/）打开时才生成（functions/_ssr/serve.ts），版面同 src/lib/ssr/list-render.ts
import { serveSsr, listRoute } from '../_ssr/serve';
import { renderList, type ListView } from '../../src/lib/ssr/list-render';
// 旧的 6 位短码主题页（D-210 补了英文名）：键 topic/<旧>/<页> → 301 /topic/<新>/<页>/
const page = (key: string) => key.split('/')[2];
export const onRequest = serveSsr<ListView>({
  kind: 'list', shell: '/topic/__shell__/', route: listRoute('topic'), render: renderList,
  aliases: () => '/topic-aliases.json', aliasKey: (key) => key.split('/')[1],
  redirectTo: (to, key) => `/topic/${encodeURIComponent(to)}/${page(key) === '1' ? '' : page(key) + '/'}`,
});
