// D-132：分类页 /book/<名字>/（大列表 /book/<名字>/<页>/）打开时才生成（functions/_ssr/serve.ts），版面同 src/lib/ssr/list-render.ts
import { serveSsr, listRoute } from '../_ssr/serve';
import { renderList, type ListView } from '../../src/lib/ssr/list-render';
export const onRequest = serveSsr<ListView>({ kind: 'list', shell: '/book/__shell__/', route: listRoute('book'), render: renderList });
