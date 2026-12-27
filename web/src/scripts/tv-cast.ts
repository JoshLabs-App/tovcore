// 小组歌单「电视播放」投放弹窗：通过数字遥控码或同账号自动发现把当前歌单（含外部 yt:/u:/o- 曲目）
// 直接送到电视端播放，并提供轻量迷你遥控条与 /remote 完整遥控器入口。
import { openRelayChannel, type RelayChannel } from '../lib/relayChannel';
import { cleanExtMap, isYtExtId, ytExtVid, isCustomTrackId, isUrlExtId, isUploadedMediaUrl, type ExtTrackMap } from '../lib/ext-tracks';
import { isTvPin } from '../lib/tv-pin';
import { getUser } from './auth';
import { t } from './i18n';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
import { findCode } from './remotepair';
import { plName, toast } from './store';
import type { Plan } from './plan';

export interface TvCastTarget {
  name: string;
  songs: string[];
  plan?: Plan;
  startIndex?: number;
}

const PIN_KEY = 'tovcore:rmpin';
const CSS = `
#tv-cast-dlg{border:1px solid var(--border);border-radius:16px;padding:0;max-width:460px;width:calc(100vw - 24px);background:var(--background);color:var(--text-primary);box-shadow:0 20px 56px rgba(0,0,0,.28)}
#tv-cast-dlg::backdrop{background:rgba(11,16,32,.62);backdrop-filter:blur(3px)}
.tvc-box{padding:18px 20px 20px;display:flex;flex-direction:column;gap:14px}
.tvc-hd{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.tvc-hd h3{margin:0;font-size:1.12rem;line-height:1.35}
.tvc-sub{margin:3px 0 0;font-size:.86rem;color:var(--text-secondary)}
.tvc-close{border:1px solid var(--border);background:var(--surface);color:var(--text-primary);border-radius:999px;width:32px;height:32px;cursor:pointer;font-size:1rem;line-height:1;flex:none}
.tvc-sec{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.tvc-sec-t{margin:0;font-size:.84rem;font-weight:600;color:var(--text-secondary)}
.tvc-devs{display:flex;flex-wrap:wrap;gap:8px}
.tvc-pin-form{display:flex;gap:8px;align-items:center}
.tvc-pin-in{flex:1;min-width:0;font-size:1.25rem;letter-spacing:.28em;text-align:center;font-weight:700;padding:8px 12px;border:1px solid var(--border);border-radius:10px;background:var(--background);color:var(--text-primary)}
.tvc-st{margin:0;font-size:.88rem;line-height:1.45;color:var(--text-secondary)}
.tvc-st.err{color:#dc2626}@media (prefers-color-scheme:dark){:root:not([data-theme='light']) .tvc-st.err{color:#f87171}}:root[data-theme='dark'] .tvc-st.err{color:#f87171}
.tvc-st.ok{color:var(--link)}
.tvc-now{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:12px;border:1px solid var(--link);background:var(--surface-soft)}
.tvc-now-t{margin:0;font-weight:700;font-size:1rem}
.tvc-now-a{margin:0;font-size:.85rem;color:var(--text-secondary)}
.tvc-ctl{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tvc-ctl .btn[aria-pressed="true"]{background:var(--button-primary);color:#fff;border-color:var(--button-primary)}
.tvc-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:.82rem;color:var(--text-secondary)}
.tvc-hint{margin:0;font-size:.82rem;color:var(--text-secondary);line-height:1.5}
.tvc-apple{background:var(--tag-theology-bg);border:1px solid var(--border);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.tvc-apple-t{margin:0;font-size:.88rem;font-weight:700;color:var(--tag-theology-text)}
.tvc-apple-d{margin:0;font-size:.81rem;line-height:1.45;color:var(--text-secondary)}
.tvc-apple-acts{display:flex;flex-wrap:wrap;gap:8px}
`;

let dlg: HTMLDialogElement | null = null;
let mineCh: RelayChannel | null = null;
let castCh: RelayChannel | null = null;
let activePin = '';
let activeTarget: TvCastTarget | null = null;
let casting = false;

function cleanupChannels() {
  if (mineCh) {
    void mineCh.unsubscribe();
    mineCh = null;
  }
  if (castCh) {
    void castCh.unsubscribe();
    castCh = null;
  }
  activePin = '';
  casting = false;
}

function buildPayload(target: TvCastTarget): string {
  const ids = target.songs.filter(Boolean);
  const idSet = new Set(ids);
  const vids: Record<string, string> = {};
  if (target.plan?.videos) {
    for (const [k, v] of Object.entries(target.plan.videos)) {
      if (idSet.has(k) && v) vids[k] = v;
    }
  }
  for (const id of ids) {
    if (isYtExtId(id) && !vids[id]) vids[id] = ytExtVid(id);
  }
  const rawExt: ExtTrackMap = {};
  if (target.plan?.ext) {
    for (const [k, v] of Object.entries(target.plan.ext)) {
      if (idSet.has(k) && v) rawExt[k] = v;
    }
  }
  const ext = cleanExtMap(rawExt);
  return JSON.stringify({
    ids,
    i: Math.max(0, Math.min(target.startIndex ?? 0, Math.max(0, ids.length - 1))),
    ...(Object.keys(vids).length ? { vids } : {}),
    ...(ext ? { ext } : {}),
  });
}

function savedPin(): string {
  try {
    const p = localStorage.getItem(PIN_KEY) ?? '';
    return isTvPin(p) ? p : '';
  } catch {
    return '';
  }
}

function rememberPin(pin: string) {
  try {
    localStorage.setItem(PIN_KEY, pin);
  } catch {}
}

function ensureDialog(): HTMLDialogElement {
  if (dlg && document.body.contains(dlg)) return dlg;
  if (!document.getElementById('tv-cast-style')) {
    const st = document.createElement('style');
    st.id = 'tv-cast-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  dlg = document.createElement('dialog');
  dlg.id = 'tv-cast-dlg';
  dlg.setAttribute('aria-labelledby', 'tvc-title');
  dlg.innerHTML = `
    <div class="tvc-box">
      <div class="tvc-hd">
        <div>
          <h3 id="tvc-title"></h3>
          <p class="tvc-sub" id="tvc-sub"></p>
        </div>
        <button type="button" class="tvc-close" id="tvc-close" aria-label="Close">✕</button>
      </div>
      <div class="tvc-apple">
        <p class="tvc-apple-t" id="tvc-apple-t"></p>
        <p class="tvc-apple-d" id="tvc-apple-d"></p>
        <div class="tvc-apple-acts">
          <button type="button" class="btn btn--primary" id="tvc-stage"></button>
          <button type="button" class="btn" id="tvc-airplay"></button>
        </div>
      </div>
      <div class="tvc-sec" id="tvc-auto-sec" hidden>
        <p class="tvc-sec-t" id="tvc-auto-t"></p>
        <div class="tvc-devs" id="tvc-devs"></div>
      </div>
      <div class="tvc-sec">
        <p class="tvc-sec-t" id="tvc-pin-t"></p>
        <form class="tvc-pin-form" id="tvc-form">
          <input id="tvc-pin" class="tvc-pin-in" inputmode="numeric" maxlength="6" pattern="[0-9]{4}|[0-9]{6}" placeholder="000000" autocomplete="off" />
          <button type="submit" class="btn btn--primary" id="tvc-send"></button>
        </form>
        <p class="tvc-st" id="tvc-st" aria-live="polite"></p>
      </div>
      <div class="tvc-now" id="tvc-now" hidden>
        <p class="tvc-now-t" id="tvc-now-t"></p>
        <p class="tvc-now-a" id="tvc-now-a"></p>
        <div class="tvc-ctl">
          <button type="button" class="btn" data-tvc-cmd="prev" id="tvc-prev"></button>
          <button type="button" class="btn btn--primary" data-tvc-cmd="toggle" id="tvc-toggle"></button>
          <button type="button" class="btn" data-tvc-cmd="next" id="tvc-next"></button>
          <button type="button" class="btn" data-tvc-cmd="cc" id="tvc-cc"></button>
          <button type="button" class="btn" data-tvc-cmd="lyrics" id="tvc-lyr" hidden></button>
        </div>
        <div class="tvc-foot">
          <span id="tvc-gate-tip"></span>
          <a id="tvc-remote-link" href="/remote"></a>
        </div>
      </div>
      <p class="tvc-hint" id="tvc-hint"></p>
    </div>
  `;
  document.body.appendChild(dlg);

  const closeBtn = dlg.querySelector<HTMLButtonElement>('#tvc-close')!;
  closeBtn.addEventListener('click', () => dlg?.close());
  dlg.addEventListener('close', () => cleanupChannels());
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg?.close();
  });

  const stageBtn = dlg.querySelector<HTMLButtonElement>('#tvc-stage')!;
  stageBtn.addEventListener('click', async () => {
    const tgt = activeTarget;
    if (!tgt || !tgt.songs.length) return;
    stageBtn.disabled = true;
    try {
      const [P, TV] = await Promise.all([import('./player'), import('./tv')]);
      const rawExt = cleanExtMap(tgt.plan?.ext ?? {}) ?? {};
      const vids: Record<string, string> = { ...(tgt.plan?.videos ?? {}) };
      for (const id of tgt.songs) {
        if (isYtExtId(id) && !vids[id]) vids[id] = ytExtVid(id);
      }
      const tracks = await P.tracksFromIds(tgt.songs, vids, rawExt);
      const want = tgt.songs[tgt.startIndex ?? 0];
      const at = Math.max(0, tracks.findIndex((x) => x.id === want));
      if (tracks.length) {
        P.playNow(tracks, at, { from: 'tv-stage' });
      }
      dlg?.close();
      TV.enterTvStage(tgt.plan?.text ?? '');
    } finally {
      stageBtn.disabled = false;
    }
  });

  const airplayBtn = dlg.querySelector<HTMLButtonElement>('#tvc-airplay')!;
  airplayBtn.addEventListener('click', async () => {
    const tgt = activeTarget;
    const P = await import('./player');
    if (tgt && tgt.songs.length && !P.current()) {
      const rawExt = cleanExtMap(tgt.plan?.ext ?? {}) ?? {};
      const vids: Record<string, string> = { ...(tgt.plan?.videos ?? {}) };
      for (const id of tgt.songs) {
        if (isYtExtId(id) && !vids[id]) vids[id] = ytExtVid(id);
      }
      const tracks = await P.tracksFromIds(tgt.songs, vids, rawExt);
      if (tracks.length) P.playNow(tracks, Math.max(0, tgt.startIndex ?? 0), { from: 'airplay' });
    }
    if (P.promptAirPlay()) {
      setStatus(t('已调起 AirPlay 选择器，请选择你的 Apple TV 苹果盒子', 'AirPlay picker opened — choose your Apple TV'), 'ok');
    } else {
      setStatus(
        t('苹果盒子连接方法：打开 iPhone / iPad / Mac 控制中心 → 点「屏幕镜像」连 Apple TV，再点上方「进入大屏歌词+经文模式」即可整屏播放。', 'On iPhone / iPad / Mac, open Control Center → tap Screen Mirroring to connect Apple TV, then tap “Enter Big-Screen Lyrics & Scripture” above.'),
        'ok',
      );
    }
  });

  const pinInput = dlg.querySelector<HTMLInputElement>('#tvc-pin')!;
  const form = dlg.querySelector<HTMLFormElement>('#tvc-form')!;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const pin = pinInput.value.trim();
    if (!isTvPin(pin)) {
      setStatus(t('请输入电视屏幕上显示的数字遥控码', 'Enter the numeric code shown on the TV screen'), 'err');
      pinInput.focus();
      return;
    }
    void sendToPin(pin, true);
  });

  dlg.querySelectorAll<HTMLButtonElement>('[data-tvc-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = btn.dataset.tvcCmd!;
      if (!castCh) return;
      void castCh.send({ type: 'broadcast', event: 'cmd', payload: { a } });
    });
  });

  return dlg;
}

function setStatus(msg: string, kind: '' | 'err' | 'ok' = '') {
  if (!dlg) return;
  const el = dlg.querySelector<HTMLElement>('#tvc-st')!;
  el.textContent = msg;
  el.className = `tvc-st${kind ? ` ${kind}` : ''}`;
}

function paintTvState(s: any) {
  if (!dlg) return;
  const nowBox = dlg.querySelector<HTMLElement>('#tvc-now')!;
  nowBox.hidden = false;
  dlg.querySelector<HTMLElement>('#tvc-now-t')!.textContent =
    (typeof s?.t === 'string' && s.t) ? s.t : t('正在加载歌单…', 'Loading playlist…');
  dlg.querySelector<HTMLElement>('#tvc-now-a')!.textContent =
    (typeof s?.a === 'string' ? s.a : '') + (s?.name ? ` · ${s.name}` : '');
  const toggleBtn = dlg.querySelector<HTMLButtonElement>('#tvc-toggle')!;
  toggleBtn.textContent = s?.p ? t('暂停', 'Pause') : t('播放', 'Play');
  const ccBtn = dlg.querySelector<HTMLButtonElement>('#tvc-cc')!;
  ccBtn.setAttribute('aria-pressed', String(!!s?.cc));
  const lyrBtn = dlg.querySelector<HTMLButtonElement>('#tvc-lyr')!;
  lyrBtn.hidden = typeof s?.lyr !== 'boolean';
  lyrBtn.setAttribute('aria-pressed', String(!!s?.lyr));
  const link = dlg.querySelector<HTMLAnchorElement>('#tvc-remote-link')!;
  link.href = `/remote?r=${encodeURIComponent(activePin)}`;
  link.textContent = t('打开完整遥控器 →', 'Open full remote →');
}

async function sendToPin(pin: string, verifyFirst: boolean) {
  if (!dlg || !activeTarget || casting) return;
  if (!activeTarget.songs.length) {
    setStatus(t('这张歌单还没有可播放的歌曲', 'This playlist has no songs yet'), 'err');
    return;
  }
  casting = true;
  const sendBtn = dlg.querySelector<HTMLButtonElement>('#tvc-send')!;
  sendBtn.disabled = true;
  setStatus(t(`正在连接电视 ${pin}…`, `Connecting to TV ${pin}…`));

  try {
    if (verifyFirst) {
      const code = await findCode(null, pin, 4500);
      if (!dlg.open) return;
      if (!code) {
        setStatus(
          t('没找到这台电视：请确认电视浏览器已打开 tovcore.com 并核对屏幕上的数字遥控码（重新打开电视页后码会变成 6 位新码）', 'TV not found: open tovcore.com on the TV browser and check the numeric code on screen (a reloaded TV page shows a new 6-digit code)'),
          'err',
        );
        return;
      }
      if (code !== 'radio') {
        setStatus(
          t('这个码正处于静默「歌词投屏」页。要播音视频请让电视打开 tovcore.com 首页进入电视播放模式，或前往「手机遥控」翻页。', 'This code is on a silent lyrics projection page. Open tovcore.com on the TV for audio/video playback.'),
          'err',
        );
        return;
      }
    }

    if (castCh) {
      void castCh.unsubscribe();
      castCh = null;
    }
    activePin = pin;
    rememberPin(pin);
    const payload = buildPayload(activeTarget);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('timeout'));
        }
      }, 6000);
      const ch = openRelayChannel(`tvr:${pin}`);
      castCh = ch;
      ch.on('broadcast', { event: 'state' }, ({ payload: st }) => {
        paintTvState(st);
      }).subscribe((status) => {
        if (ch !== castCh) return;
        if (status === 'SUBSCRIBED' && !settled) {
          settled = true;
          clearTimeout(timer);
          void ch.send({ type: 'broadcast', event: 'cmd', payload: { a: 'play', v: payload } });
          setTimeout(() => {
            if (castCh === ch) void ch.send({ type: 'broadcast', event: 'cmd', payload: { a: 'hello' } });
          }, 500);
          resolve();
        } else if ((status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') && !settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(status));
        }
      });
    });

    if (!dlg.open) return;
    const pinInput = dlg.querySelector<HTMLInputElement>('#tvc-pin')!;
    pinInput.value = pin;
    setStatus(
      t(`已发送到电视（遥控码 ${pin}）！如果电视未自动出声，请按一下电视遥控器 OK 键。`, `Sent to TV (${pin})! If playback doesn’t start automatically, press OK on the TV remote.`),
      'ok',
    );
    paintTvState({ t: t('已发送歌单，等待电视回报…', 'Playlist sent, waiting for TV…'), a: plName(activeTarget.name), p: false });
    toast(t('已发送到电视播放', 'Sent to TV'));
  } catch {
    if (dlg?.open) {
      setStatus(t('发送失败或连接超时，请确认电视在线后再试', 'Could not reach the TV. Check that it is online and try again.'), 'err');
    }
  } finally {
    casting = false;
    if (dlg) dlg.querySelector<HTMLButtonElement>('#tvc-send')!.disabled = false;
  }
}

function startDiscovery() {
  if (!dlg) return;
  const uid = getUser()?.id ?? '';
  const sec = dlg.querySelector<HTMLElement>('#tvc-auto-sec')!;
  const box = dlg.querySelector<HTMLElement>('#tvc-devs')!;
  box.innerHTML = '';
  sec.hidden = true;
  if (!uid) return;

  const found = new Map<string, string>();
  const ch = openRelayChannel(`tvu:${uid}`);
  mineCh = ch;
  ch.on('broadcast', { event: 'here' }, ({ payload }) => {
    const p = typeof payload?.pin === 'string' ? payload.pin : '';
    const name = typeof payload?.name === 'string' && payload.name ? payload.name : 'TV';
    if (!isTvPin(p) || found.has(p) || !dlg?.open) return;
    found.set(p, name);
    sec.hidden = false;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn--primary';
    btn.innerHTML = esc(t(`发送到 ${name}（${p}）`, `Send to ${name} (${p})`));
    btn.addEventListener('click', () => {
      if (dlg) dlg.querySelector<HTMLInputElement>('#tvc-pin')!.value = p;
      void sendToPin(p, false);
    });
    box.appendChild(btn);
  }).subscribe((status) => {
    if (status === 'SUBSCRIBED' && mineCh === ch) {
      void ch.send({ type: 'broadcast', event: 'who', payload: {} });
    }
  });
}

/** 打开「电视播放」投放弹窗，将歌单直接发送到小组电视大屏播放 */
export function openTvCast(target: TvCastTarget) {
  if (!target.songs.length) {
    toast(t('这张歌单里还没有歌', 'This playlist has no songs yet'));
    return;
  }
  cleanupChannels();
  activeTarget = target;
  const d = ensureDialog();

  d.querySelector<HTMLElement>('#tvc-title')!.textContent = t('发送到电视播放', 'Play on TV');
  d.querySelector<HTMLElement>('#tvc-sub')!.textContent = t(
    `${plName(target.name)} · 共 ${target.songs.length} 首`,
    `${plName(target.name)} · ${target.songs.length} songs`,
  );
  d.querySelector<HTMLElement>('#tvc-apple-t')!.textContent = t('苹果盒子 / 镜像大屏', 'Apple TV / Screen Mirroring');
  d.querySelector<HTMLElement>('#tvc-apple-d')!.textContent = t(
    '整屏大字歌词与经文，iPhone / iPad / Mac 屏幕镜像即可上电视。',
    'Full-screen lyrics & Scripture — mirror from iPhone, iPad, or Mac.',
  );
  d.querySelector<HTMLButtonElement>('#tvc-stage')!.textContent = t('进入大屏模式', 'Big-Screen Stage');
  d.querySelector<HTMLButtonElement>('#tvc-airplay')!.textContent = 'AirPlay';
  d.querySelector<HTMLElement>('#tvc-auto-t')!.textContent = t('同账号在线电视（点一下直投）', 'Signed-in TVs');
  d.querySelector<HTMLElement>('#tvc-pin-t')!.textContent = t('智能电视网页版（tovcore.com/tv）数字码', 'Smart TV (tovcore.com/tv) code');
  d.querySelector<HTMLButtonElement>('#tvc-send')!.textContent = t('投放', 'Cast');
  d.querySelector<HTMLButtonElement>('#tvc-prev')!.textContent = t('上一首', 'Prev');
  d.querySelector<HTMLButtonElement>('#tvc-toggle')!.textContent = t('播放', 'Play');
  d.querySelector<HTMLButtonElement>('#tvc-next')!.textContent = t('下一首', 'Next');
  d.querySelector<HTMLButtonElement>('#tvc-cc')!.textContent = t('字幕', 'CC');
  d.querySelector<HTMLButtonElement>('#tvc-lyr')!.textContent = t('歌词', 'Lyrics');
  d.querySelector<HTMLElement>('#tvc-gate-tip')!.textContent = t('无声时按电视 OK 键', 'Press TV OK if muted');
  d.querySelector<HTMLElement>('#tvc-hint')!.textContent = '';

  const pinInput = d.querySelector<HTMLInputElement>('#tvc-pin')!;
  pinInput.value = savedPin();
  d.querySelector<HTMLElement>('#tvc-now')!.hidden = true;
  setStatus('');

  if (!d.open) d.showModal();
  startDiscovery();
  pinInput.focus();
  pinInput.select();
}

/** 将当前正在播放队列（含外部 YouTube / 自传音频 / 歌单指定视频）一键发送到电视播放 */
export function openTvCastForQueue(
  tracks: Array<{ id: string; t: string; a?: string; u?: string; v?: string; lyr?: string }>,
  startIndex = 0,
  nameHint?: string,
) {
  if (!tracks.length) {
    toast(t('当前没有正在播放的歌曲', 'Nothing is playing right now'));
    return;
  }
  const videos: Record<string, string> = {};
  const extRaw: ExtTrackMap = {};
  for (const tr of tracks) {
    if (isCustomTrackId(tr.id)) {
      const k = isYtExtId(tr.id)
        ? 'yt'
        : isUrlExtId(tr.id)
          ? (isUploadedMediaUrl(tr.u) ? 'upload' : 'audio')
          : 'orig';
      extRaw[tr.id] = {
        t: tr.t,
        a: tr.a || undefined,
        u: tr.u || undefined,
        v: tr.v || (isYtExtId(tr.id) ? ytExtVid(tr.id) : undefined),
        lyr: tr.lyr || undefined,
        k,
      };
    } else if (tr.v) {
      videos[tr.id] = tr.v;
    }
  }
  const ext = cleanExtMap(extRaw) ?? {};
  const hasVideos = Object.keys(videos).length > 0;
  const hasExt = Object.keys(ext).length > 0;
  openTvCast({
    name: nameHint || t('正在播放队列', 'Current queue'),
    songs: tracks.map((x) => x.id),
    startIndex: Math.max(0, Math.min(tracks.length - 1, startIndex | 0)),
    plan: hasVideos || hasExt ? { theme: '', text: '', slots: {}, videos: hasVideos ? videos : undefined, ext: hasExt ? ext : undefined } : undefined,
  });
}
