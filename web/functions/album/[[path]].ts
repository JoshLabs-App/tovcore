// D-420：专辑页 /album/<短码>/ 打开时才生成（functions/_ssr/serve.ts），版面同 src/lib/ssr/list-render.ts
import { serveSsr, listRoute } from '../_ssr/serve';
import { renderList, type ListView } from '../../src/lib/ssr/list-render';
export const onRequest = serveSsr<ListView>({ kind: 'list', shell: '/album/__shell__/', route: listRoute('album'), render: renderList });
