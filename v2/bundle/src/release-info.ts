/**
 * 给用户看的版本：V + 第几次发布 + 更新日期（规范 U-10，D-525）。
 * 两个常量由 compiler/build-bundle.mjs 用 esbuild define 注入；本机预览 / 测试未注入时视为本机开发。
 * 只放在设置里，不做底部常驻版本号。
 */
declare const __TOVCORE_RELEASE_NO__: number | undefined;
declare const __TOVCORE_BUILT_AT__: number | undefined;

const RELEASE_NO = typeof __TOVCORE_RELEASE_NO__ === 'number' ? __TOVCORE_RELEASE_NO__ : 0;
const BUILT_AT = typeof __TOVCORE_BUILT_AT__ === 'number' ? __TOVCORE_BUILT_AT__ : 0;

/** 如「V1001 · 2026-12-10」；本机开发返回 null，由调用方显示「本机开发」。 */
export function releaseLabel(): string | null {
  if (!BUILT_AT) return null;
  const d = new Date(BUILT_AT);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return RELEASE_NO > 0 ? `V${RELEASE_NO} · ${date}` : date;
}
