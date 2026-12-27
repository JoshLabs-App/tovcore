/**
 * 小组同屏出错时给人看的话（App 和网页共用）。服务端 / 客户端返回的是 network_error、rate_limited 这类代码，
 * 以前原样显示给组长，看不懂也不知道下一步该做什么。这里统一翻成「出了什么事 + 怎么办」。
 */
const MAP: Record<string, [string, string]> = {
  network_error: ['网络不通，没能建好同屏房间。连上网后关掉这个窗口，再点一次「分享给小组」。', 'No connection, so the sync room could not be created. Get online, close this window and try Share again.'],
  rate_limited: ['操作太频繁了，请等一分钟再试。', 'Too many attempts — please wait a minute and try again.'],
  payload_too_large: ['歌单太大，建不了同屏房间。先把歌单分成两份，每份少一些歌再试。', 'This playlist is too large for a sync room. Split it into smaller ones and try again.'],
  invalid_songs: ['歌单里有歌无法同屏。把自传的私密音频或失效的歌去掉再试。', 'Some songs cannot be shared. Remove private uploads or broken entries and try again.'],
  live_hub_unavailable: ['同屏服务暂时用不了，请过几分钟再试。', 'The sync service is unavailable right now — try again in a few minutes.'],
  code_exhausted: ['同屏服务现在太忙，请稍后再试。', 'The sync service is busy — please try again shortly.'],
  session_expired: ['这个同屏已经结束，请重新点「分享给小组」。', 'This sync session has ended. Tap Share again to start a new one.'],
  not_found: ['没找到这个同屏房间，请重新点「分享给小组」。', 'That sync room was not found. Tap Share again to start a new one.'],
  invalid_host_token: ['同屏凭证失效了，请重新点「分享给小组」。', 'The host token is no longer valid. Tap Share again.'],
  missing_host_token: ['同屏凭证失效了，请重新点「分享给小组」。', 'The host token is no longer valid. Tap Share again.'],
  invalid_session_response: ['同屏服务返回了异常内容，请稍后再试。', 'The sync service returned an unexpected reply. Try again later.'],
};

export function groupSyncErrorText(code: string, lang: 'zh' | 'en'): string {
  const hit = MAP[String(code || '').trim()];
  if (hit) return hit[lang === 'en' ? 1 : 0];
  if (/^http_5\d\d$/.test(code)) return lang === 'en' ? 'The sync service had a problem — try again in a few minutes.' : '同屏服务出了点问题，请过几分钟再试。';
  return lang === 'en' ? 'Could not create the sync room. Please try again.' : '没能建好同屏房间，请稍后再试。';
}
