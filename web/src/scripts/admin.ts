// 我是不是管理员（同安卓 Account.loadAdmin）：tovcore_is_admin()；服务器每个管理员 RPC 还会再查一遍，这里只决定显不显示入口
import { getClient, getUser, onAuthChange } from './auth';

let cached: Promise<boolean> | null = null;
onAuthChange(() => { cached = null; });
export function isAdmin(): Promise<boolean> {
  if (!getUser()) return Promise.resolve(false);
  return (cached ??= getClient().then((c) => c.rpc('tovcore_is_admin')).then(({ data }) => data === true, () => false));
}
