// 原生 App 用：神学评鉴全文（D-69），只收评鉴过的歌。字段说明见 docs/APP-API.md。
import { songs } from '../../lib/songs';
import { gzipSync } from 'node:zlib';

export function GET() {
  const out: Record<string, unknown> = {};
  // version 2 = 标准 v2.0 结构（D-98）。score 是 10 分制；theology 照旧给星（score ÷ 2），旧版 App 读它不会画错
  for (const s of songs) if (s.evaluation && s.evaluation.rubricVersion !== 'lite-3') out[s.id] = { ...s.evaluation, score: s.evaluation.theology, theology: s.evaluation.theology / 2 };
  // 完整 JSON 已超过 Pages 单文件 25 MiB；存 gzip，由 Function 在原来的 .json 网址流式解压。
  return new Response(gzipSync(Buffer.from(JSON.stringify({ version: 2, generated_at: new Date().toISOString(), evaluations: out })), { level: 9 }), {
    headers: { 'Content-Type': 'application/octet-stream' },
  });
}
