// iOS 壳「回前台无缝续播」（JOSHUA 2026-12-15）：
// iOS 壳按 D-517 永远不声明 UIBackgroundModes（合规红线，任何迭代严禁回潮），切后台 App 被系统
// 挂起、播放必停——这是苹果的硬行为，改不了，也不许用静音音频保活之类的 hack 去绕。
// 能做好体验的是：切走时如果在放，回前台后自动把当前这首从原位置接上（进度由 YouTube 播放器
// 自己保留，原生壳 `player.control: play` 走 `__ytPlay` 续播）。
// 只在 iOS 原生壳生效：安卓切后台本来就不停播（有前台服务），Safari 网页版跟系统走，都不掺和；
// 切走前本来就没在放（用户手动暂停 / 放完 / 出错）也不补播，尊重用户上一次的操作。
import type { NativePlaybackState } from '../../../shared/protocol.ts';
import type { HostBridgeClient } from '../bridge.ts';

/** 最小文档接口，node 单测里注入假 document 用 */
export interface VisibilityDoc {
  visibilityState: string;
  addEventListener(type: string, fn: () => void): void;
  removeEventListener(type: string, fn: () => void): void;
}

export interface ForegroundResumeDeps {
  bridge: Pick<HostBridgeClient, 'onPlayerState' | 'invoke' | 'isNativeShell'>;
  getPlatform: () => 'web' | 'macos' | 'ios' | 'android';
  /** 回前台后等壳 / WebView 从挂起中恢复的延时（默认 350ms） */
  resumeDelayMs?: number;
}

/**
 * 挂载前台续播监听，返回解绑函数。
 * 原理：持续记录最近一次播放状态（切后台时 JS 被挂起，挂起前的最后状态就是「切走时在不在放」）；
 * 回前台后稍等壳恢复，先问 `player.state` 确认确实没在放才补一次 play（幂等：已在放时 playVideo 无副作用）。
 */
export function mountForegroundResume(deps: ForegroundResumeDeps, doc?: VisibilityDoc): () => void {
  const { bridge, getPlatform, resumeDelayMs = 350 } = deps;
  const target: VisibilityDoc | undefined = doc ?? (typeof document !== 'undefined' ? document : undefined);
  let lastPlaying = false;
  const offState = bridge.onPlayerState((st) => {
    lastPlaying = st.playing && st.sourceKind !== 'none';
  });
  // 假 document（node 测试桩）可能只有 visibilityState 没有 addEventListener：缺监听能力就只记录状态，不报错
  if (!target || typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') {
    offState();
    return () => {};
  }
  let pending = false;
  const onVis = () => {
    if (target.visibilityState !== 'visible') return;
    if (getPlatform() !== 'ios' || !bridge.isNativeShell || !lastPlaying || pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      if (!lastPlaying) return;
      void Promise.resolve(bridge.invoke('player.state', {}))
        .then((snap) => {
          const st = snap as NativePlaybackState | undefined;
          // 确认没在放、也没出错（出错由跳歌逻辑管，这里不抢）才补播
          if (!st || st.playing || st.sourceKind === 'none' || st.error) return;
          return bridge.invoke('player.control', { cmd: 'play' });
        })
        .catch(() => {});
    }, resumeDelayMs);
  };
  target.addEventListener('visibilitychange', onVis);
  return () => {
    target.removeEventListener('visibilitychange', onVis);
    offState();
  };
}
