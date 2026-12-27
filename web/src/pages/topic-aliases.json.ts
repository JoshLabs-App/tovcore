// 旧主题页网址段 → 现在的网址段（D-210，原来没英文名的 6 位短码）：/topic/<旧>/ 跳到 /topic/<新>/（functions/topic）
import { topicSlugAlias } from '../lib/songs';

export function GET() {
  return new Response(JSON.stringify(Object.fromEntries(topicSlugAlias)), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
