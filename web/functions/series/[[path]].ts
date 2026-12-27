// D-420：系列页 /series/<id>/ 打开时才生成（functions/_ssr/serve.ts），版面同 src/lib/ssr/list-render.ts
import { serveSsr, listRoute } from '../_ssr/serve';
import { renderList, type ListView } from '../../src/lib/ssr/list-render';
export const onRequest = serveSsr<ListView>({ kind: 'list', shell: '/series/__shell__/', route: listRoute('series'), render: renderList });
