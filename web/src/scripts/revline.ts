// 管理员页里的一条修订：哪首歌（专辑 / 音乐人）· 字段，旧 → 新（同安卓 EditSong.kt RevisionLine）
import { FIELD_NAME, text, type RevValue } from '../lib/revisions';
import { h, lang } from './i18n';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function revLine(r: { target_kind: string; target: string; field: string; value: RevValue; prev?: RevValue; voided_at?: string | null }, title: (id: string) => string | undefined) {
  const name = r.target_kind === 'song' ? `<a href="/song/${esc(r.target)}">${esc(title(r.target) ?? r.target)}</a>`
    : r.target_kind === 'album' ? `《${esc(r.target.split('\u0001')[1] ?? r.target)}》` : esc(r.target);
  const f = FIELD_NAME[r.field] ?? [r.field, r.field];
  const v = (x: RevValue | undefined) => (x === null || x === undefined ? h('（原始资料）', '(original)') : esc(text(x) ?? ''));
  return `<b>${name} · ${lang() === 'en' ? f[1] : f[0]}</b><br><span${r.voided_at ? ' class="ad-void"' : ''}>${v(r.prev)} → ${v(r.value)}</span>`;
}
