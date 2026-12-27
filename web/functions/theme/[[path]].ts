// D-132：主题页 /theme/<code>/（D-242） 打开时才生成（functions/_ssr/serve.ts），版面同 src/lib/ssr/list-render.ts
import { serveSsr, listRoute } from '../_ssr/serve';
import { renderList, type ListView } from '../../src/lib/ssr/list-render';
export const onRequest = serveSsr<ListView>({ kind: 'list', shell: '/theme/__shell__/', route: listRoute('theme'), render: renderList });
