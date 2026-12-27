import { navigate } from 'astro:transitions/client';
import { onPage } from './page';
import { accountWriteOwner, getUser, withOwnerWrite, type AccountWriteOwner } from './auth';
import { t } from './i18n';
import { uploadOriginalFile } from './originals';
import { postError, postUrl } from './posts';
import { toast } from './store';

// Decode and re-encode to strip metadata and bound upload size; never upload the original file.
async function jpeg(file: Blob): Promise<File> {
  if (file.size > 20 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error(t('请选择 20MB 以内的 PNG、JPEG 或 WebP 截图', 'Choose a PNG, JPEG or WebP under 20 MB'));
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error(t('截图处理失败', 'Could not process screenshot'))), 'image/jpeg', .88));
    return new File([blob], 'screenshot.jpg', { type: 'image/jpeg' });
  } finally { bitmap.close(); }
}

onPage('[data-page="feedback"]', (page, signal) => {
  const form = page.querySelector('form')!, text = page.querySelector<HTMLTextAreaElement>('#fb-text')!;
  const input = page.querySelector<HTMLInputElement>('#fb-files')!, previews = page.querySelector<HTMLElement>('#fb-previews')!;
  const err = page.querySelector<HTMLElement>('#fb-error')!, status = page.querySelector<HTMLElement>('#fb-status')!;
  const send = page.querySelector<HTMLButtonElement>('#fb-send')!, capture = page.querySelector<HTMLButtonElement>('#fb-capture')!;
  const items: { file: File; url: string; uploaded?: Awaited<ReturnType<typeof uploadOriginalFile>> }[] = [];
  let submissionOwner: AccountWriteOwner | undefined;
  let busy = false, processing = false, submitted = false, uncertain = false;
  const requestId = crypto.randomUUID();
  const error = (message: string) => { err.textContent = message; err.hidden = false; };
  const draw = () => {
    previews.replaceChildren();
    items.forEach((item, index) => {
      const figure = document.createElement('figure'), image = document.createElement('img'), remove = document.createElement('button');
      image.src = item.url; image.alt = t(`截图 ${index + 1}`, `Screenshot ${index + 1}`);
      remove.type = 'button'; remove.className = 'btn btn--ghost sm'; remove.textContent = t('移除', 'Remove'); remove.disabled = busy || uncertain;
      remove.onclick = () => { URL.revokeObjectURL(item.url); items.splice(index, 1); if (item.uploaded) void item.uploaded.discard().catch(() => {}); draw(); };
      figure.append(image, remove); previews.append(figure);
    });
  };
  async function add(files: Blob[]) {
    if (busy || processing || uncertain) return;
    processing = true; send.disabled = true; err.hidden = true;
    try {
      if (items.length + files.length > 3) throw new Error(t('最多添加 3 张截图', 'Add up to 3 screenshots'));
      for (const file of files) {
        const converted = await jpeg(file);
        if (signal.aborted) return;
        items.push({ file: converted, url: URL.createObjectURL(converted) });
      }
    } catch (e) { error(e instanceof Error ? e.message : t('无法读取截图', 'Could not read screenshot')); }
    finally { processing = false; send.disabled = false; input.value = ''; draw(); }
  }
  input.addEventListener('change', () => void add(Array.from(input.files ?? [])), { signal });
  page.addEventListener('paste', (event) => {
    const e = event as ClipboardEvent;
    const images = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'));
    if (images.length) { e.preventDefault(); void add(images); }
  }, { signal });
  capture.hidden = !navigator.mediaDevices?.getDisplayMedia;
  capture.addEventListener('click', async () => {
    if (busy || processing || uncertain) return;
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement('video'); video.muted = true; video.srcObject = stream; await video.play();
      const canvas = document.createElement('canvas'); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext('2d')!.drawImage(video, 0, 0);
      const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/png'));
      if (blob && !signal.aborted) await add([blob]);
    } catch (e) { if ((e as DOMException).name !== 'NotAllowedError') error(t('截屏不可用，请添加或粘贴截图', 'Capture unavailable; add or paste a screenshot')); }
    finally { stream?.getTracks().forEach(track => track.stop()); }
  }, { signal });
  form.addEventListener('submit', async e => {
    e.preventDefault(); if (busy || processing || submitted) return;
    if (!getUser()) { document.getElementById('auth-btn')?.click(); return; }
    busy = true; send.disabled = true; text.readOnly = true; input.disabled = true; capture.disabled = true; err.hidden = true; draw();
    try {
      const owner = accountWriteOwner();
      if (submissionOwner && (submissionOwner.uid !== owner.uid || submissionOwner.fence !== owner.fence))
        throw new Error(t('登录账号已改变，请用原账号重试', 'Your signed-in account changed. Retry with the original account.'));
      submissionOwner = owner;
      for (let i = 0; i < items.length; i++) {
        status.textContent = t(`正在上传截图 ${i + 1}/${items.length}…`, `Uploading screenshot ${i + 1}/${items.length}…`);
        if (!items[i].uploaded) items[i].uploaded = await uploadOriginalFile('score', items[i].file, owner);
      }
      status.textContent = t('正在提交反馈…', 'Submitting feedback…');
      const { data, error: rpcError } = await withOwnerWrite(owner, async (sb, token) => {
        uncertain = true;
        return sb.rpc('tovcore_feedback_submit', {
          p_body: text.value.trim(), p_screenshots: items.map(i => i.uploaded!.path), p_request_id: requestId,
        }).setHeader('Authorization', `Bearer ${token}`);
      });
      if (rpcError) {
        // Database rejections are definite; transport failures keep the same immutable request for retry.
        if (rpcError.code && !rpcError.code.startsWith('PGRST')) uncertain = false;
        throw rpcError;
      }
      if (!data || !Number.isSafeInteger(data.id) || data.id <= 0 || data.points !== 1 || !Number.isSafeInteger(data.total) || data.total < 1) throw new Error('invalid response');
      submitted = true; status.textContent = t('反馈已提交，贡献分 +1', 'Feedback submitted, +1 contribution point');
      if (!signal.aborted) {
        await navigate(postUrl(data.id));
        toast(t(`贡献分 +1 · 累计 ${data.total} 分`, `+1 contribution point · ${data.total} total`));
      }
    } catch (e) {
      // Once an RPC may have committed, retain its exact attachments and request ID.
      // Before then, release this attempt's uploads even if another user has signed in.
      if (!uncertain) {
        await Promise.all(items.map(async item => {
          if (item.uploaded) { const receipt = item.uploaded; item.uploaded = undefined; await receipt.discard().catch(() => {}); }
        }));
        submissionOwner = undefined;
      }
      status.textContent = '';
      error(uncertain ? t('尚未确认提交结果。请点重试，不会重复发帖。', 'Submission not confirmed. Retry safely without creating another post.')
        : e instanceof Error ? e.message : postError(e));
    } finally {
      busy = false; send.disabled = submitted; send.textContent = uncertain ? t('重试提交', 'Retry submission') : t('提交到社区', 'Submit to community');
      text.readOnly = uncertain; input.disabled = uncertain; capture.disabled = uncertain; draw();
    }
  }, { signal });
  window.addEventListener('beforeunload', e => { if (!submitted && (text.value || items.length)) { e.preventDefault(); } }, { signal });
  document.addEventListener('astro:before-preparation', e => {
    if (!submitted && (busy || uncertain || text.value || items.length) && !confirm(t('离开会丢失这份反馈草稿，确定离开？', 'Leave and discard this feedback draft?'))) e.preventDefault();
  }, { signal });
  signal.addEventListener('abort', () => { items.forEach(i => URL.revokeObjectURL(i.url)); });
});
