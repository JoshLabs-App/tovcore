// D-132：全部歌曲 /songs/、/songs/<页>/、/songs/en/…打开时才生成（functions/_ssr/serve.ts），版面同 src/lib/ssr/list-render.ts
import { serveSsr, songsRoute } from '../_ssr/serve';
import { renderAll, type AllView } from '../../src/lib/ssr/list-render';
export const onRequest = serveSsr<AllView>({ kind: 'list', shell: '/songs/__shell__/', route: songsRoute, render: renderAll });
