// D-132：/v/<经文>/ 打开时才生成（functions/_ssr/serve.ts），版面同本机的 src/lib/ssr/list-render.ts
import { serveSsr, oneSegment } from '../_ssr/serve';
import { renderVerse, renderVerseMarkdown, type VerseView } from '../../src/lib/ssr/list-render';
export const onRequest = serveSsr<VerseView>({ kind: 'v', shell: '/v/__shell__/', route: oneSegment('v'), render: renderVerse, renderMarkdown: renderVerseMarkdown });
