// 合并掉的旧音乐人页网址段 → 现在的网址段（D-157）：/artist/<旧>/ 跳到 /artist/<新>/（functions/artist）
import { artistSlugAlias } from '../lib/songs';

export function GET() {
  return new Response(JSON.stringify(Object.fromEntries(artistSlugAlias)), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}
