// 屏蔽用户（O-133 ③，同安卓 data/Blocks.kt + ui/Blocking.kt；Cloudflare D1）：
// 被屏蔽的人发的异议、资料更正、帖子由服务器滤掉；动态、公开歌单、个人页在这里按个人页短码本地滤。对方不会知道。
import { getClient, getUser, onAuthChange } from './auth';
import { t } from './i18n';
import { toast } from './store';

export interface BlockedUser { handle: string; code: string; name: string }

let list: BlockedUser[] = [];
let loaded: Promise<void> | null = null;
const set = (next: BlockedUser[]) => { list = next; window.dispatchEvent(new CustomEvent('tovcore:blocks')); };

export const blocked = () => list;
export const isBlockedUser = (code?: string | null) => !!code && list.some((b) => b.code === code);

/** 列表要按屏蔽名单滤时先等一下（只取一次） */
export const ensureBlocks = () => (getUser() ? (loaded ??= loadBlocks()) : Promise.resolve());

export async function loadBlocks() {
  if (!getUser()) { loaded = null; if (list.length) set([]); return; }
  try {
    const { data, error } = await (await getClient()).rpc('tovcore_my_blocks');
    if (error) throw error;
    set((data ?? []).map((r: any) => ({ handle: r.handle, code: r.code ?? '', name: r.name || t('弟兄姊妹', 'A fellow believer') })));
  } catch (e) { console.warn('[blocks] 读取失败', e); }
}
onAuthChange(() => { loaded = loadBlocks(); });

function needLogin() {
  if (getUser()) return false;
  toast(t('先登录，才能屏蔽', 'Sign in to block'));
  document.getElementById('auth-btn')?.click();
  return true;
}

async function call(fn: string, args: Record<string, unknown>) {
  try {
    const { error } = await (await getClient()).rpc(fn, args);
    if (error) throw error;
    await loadBlocks();
    return true;
  } catch { toast(t('出错了，稍后再试', 'Something went wrong, try again later')); return false; }
}

/** 屏蔽前确认（同安卓 BlockDialog）；确认了返回 true */
export function confirmBlock(name: string) {
  return confirm(t(`屏蔽 ${name}？\n\n之后看不到这个人发的异议、帖子、公开歌单和动态，对方不会知道。可以在「我的」→「屏蔽的用户」里取消。`,
    `Block ${name}?\n\nYou won’t see their objections, posts, public playlists or activity, and they aren’t told. Undo in Me → Blocked users.`));
}

/** kind：user 按个人页短码（个人页、公开歌单、动态、帖子）/ objection、correction 按那条的作者（作者不一定有短码） */
export async function blockUser(kind: 'user' | 'objection' | 'correction', key: string | number, name: string) {
  if (needLogin() || !confirmBlock(name || t('这个人', 'this person'))) return false;
  const ok = kind === 'user' ? await call('tovcore_block_user', { p_code: String(key) })
    : await call(kind === 'objection' ? 'tovcore_block_objection_author' : 'tovcore_block_correction_author', { p_id: Number(key) });
  if (ok) toast(t('已屏蔽', 'Blocked'));
  return ok;
}

export async function unblock(b: BlockedUser) {
  const ok = await call('tovcore_unblock', { p_handle: b.handle });
  if (ok) toast(t('已取消屏蔽', 'Unblocked'));
  return ok;
}

/** 个人页 / 歌单作者旁的「屏蔽 ↔ 取消屏蔽」键（按短码），返回按钮 HTML；点击交给 bindBlockToggles */
export const blockToggle = (code: string, name: string) => {
  const on = isBlockedUser(code);
  return `<button type="button" class="linkbtn${on ? '' : ' muted'}" data-block-code="${code}" data-block-name="${name.replace(/[&<>"]/g, '')}">${on ? t('取消屏蔽', 'Unblock') : t('屏蔽', 'Block')}</button>`;
};
export function bindBlockToggles(root: HTMLElement, signal: AbortSignal, onChanged: () => void) {
  root.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-block-code]');
    if (!b) return;
    e.preventDefault();
    const code = b.dataset.blockCode!, x = list.find((y) => y.code === code);
    b.disabled = true;
    const ok = x ? await unblock(x) : await blockUser('user', code, b.dataset.blockName || '');
    b.disabled = false;
    if (ok) onChanged();
  }, { signal });
}
