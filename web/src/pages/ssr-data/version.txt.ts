// 这次构建的版本号（D-132）：线上 Function 拿它做边缘缓存的键和 ETag，部署新版自然换一批，不会拿到旧页
import type { APIRoute } from 'astro';
const v = Date.now().toString(36);
export const GET: APIRoute = () => new Response(v);
