/**
 * TovCore — Remote MCP Client Config, Personal AI Tokens, Proposal Inbox & WebMCP Agent Bridge
 *
 * Strictly zero hardcoded colors: relies exclusively on existing semantic tokens & `.theology-card` / `.btn-pill` classes.
 */
import { PRODUCTION_API_BASE } from './cloud-sync.ts';

export interface McpProposalItem {
  proposalId: string;
  kind?: 'worship_setlist' | 'playlist_patch' | 'live_queue' | string;
  title: string;
  songIds: string[];
  notes?: string;
  source?: string;
  status?: 'pending' | 'confirmed' | 'rejected';
  createdAt?: number;
  fromUrl?: boolean;
}

export interface McpTokenSummary {
  tokenId: string;
  label: string;
  prefix: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
}

export const OPEN_MCP_ENDPOINT = `${PRODUCTION_API_BASE}/api/mcp`;

export function buildMcpClientConfigJson(accessToken?: string): string {
  const entry: Record<string, unknown> = {
    url: OPEN_MCP_ENDPOINT,
  };
  if (accessToken) {
    entry.headers = {
      Authorization: `Bearer ${accessToken}`,
    };
  }
  return JSON.stringify(
    {
      mcpServers: {
        tovcore: entry,
      },
    },
    null,
    2,
  );
}

export function parseImportSetlistFromUrl(search: string): McpProposalItem | null {
  try {
    const params = new URLSearchParams(search);
    if (params.get('import_setlist') !== '1') return null;
    const isLive = params.get('live_queue') === '1';
    const patchId = (params.get('patch_playlist') || '').trim();
    const title = (params.get('title') || '').trim().slice(0, 80) || (isLive ? '外部 MCP 现场队列' : '外部 MCP 敬拜歌单');
    const songIds = (params.get('songs') || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30);
    if (songIds.length === 0) return null;
    return {
      proposalId: `url_import_${Date.now().toString(36)}`,
      kind: isLive ? 'live_queue' : patchId ? 'playlist_patch' : 'worship_setlist',
      title,
      songIds,
      notes: isLive
        ? '通过外部 MCP 链接导入，确认后载入播放/同屏队列并保存歌单'
        : patchId
          ? `通过外部 MCP 提议更新歌单 (${patchId})，确认后生效`
          : '通过外部 MCP 链接导入，确认后保存为你的歌单',
      source: 'remote-mcp-link',
      status: 'pending',
      createdAt: Date.now(),
      fromUrl: true,
    };
  } catch {
    return null;
  }
}

export async function fetchMcpInboxProposals(accessToken: string): Promise<McpProposalItem[]> {
  if (!accessToken) return [];
  try {
    const res = await fetch(`${PRODUCTION_API_BASE}/api/mcp/inbox`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { ok?: boolean; items?: McpProposalItem[] };
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

export async function decideMcpProposal(
  accessToken: string,
  proposalId: string,
  decision: 'confirm' | 'reject',
): Promise<{ ok: boolean; kind?: string; title?: string; songIds?: string[] }> {
  if (!accessToken) return { ok: false };
  try {
    const res = await fetch(`${PRODUCTION_API_BASE}/api/mcp/inbox/${encodeURIComponent(proposalId)}/${decision}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return { ok: false };
    return (await res.json()) as { ok: boolean; kind?: string; title?: string; songIds?: string[] };
  } catch {
    return { ok: false };
  }
}

export async function fetchMcpTokens(accessToken: string): Promise<McpTokenSummary[]> {
  if (!accessToken) return [];
  try {
    const res = await fetch(`${PRODUCTION_API_BASE}/api/mcp/tokens`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { ok?: boolean; tokens?: McpTokenSummary[] };
    return Array.isArray(data.tokens) ? data.tokens : [];
  } catch {
    return [];
  }
}

export async function createMcpToken(
  accessToken: string,
  label = 'Claude / Cursor',
): Promise<{ ok: boolean; token?: string; tokenId?: string; prefix?: string }> {
  if (!accessToken) return { ok: false };
  try {
    const res = await fetch(`${PRODUCTION_API_BASE}/api/mcp/tokens`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    });
    if (!res.ok) return { ok: false };
    return (await res.json()) as { ok: boolean; token?: string; tokenId?: string; prefix?: string };
  } catch {
    return { ok: false };
  }
}

export async function revokeMcpToken(accessToken: string, tokenId: string): Promise<boolean> {
  if (!accessToken || !tokenId) return false;
  try {
    const res = await fetch(`${PRODUCTION_API_BASE}/api/mcp/tokens/${encodeURIComponent(tokenId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface TovCoreAgentBridgeHandlers {
  searchSongs: (query: string, limit?: number) => Array<{ id: string; title: string; artist: string; score: number | null }>;
  playSong: (songId: string) => Promise<boolean>;
  listPlaylists: () => Promise<Array<{ id: string; name: string; songIds: string[] }>>;
  stageSetlistProposal: (title: string, songIds: string[], kind?: 'worship_setlist' | 'live_queue') => void;
  openRoute: (route: 'home' | 'search' | 'library' | 'account') => void;
}

/**
 * Expose semantic WebMCP / Browser Agent hooks (`window.__tovcoreAgent` and `navigator.modelContext` when available)
 * so browser-based AI agents can invoke TovCore actions deterministically without fragile DOM scraping.
 */
export function installTovCoreAgentBridge(handlers: TovCoreAgentBridgeHandlers): void {
  if (typeof window === 'undefined') return;
  const api = {
    version: '2.2.0',
    mcpEndpoint: OPEN_MCP_ENDPOINT,
    llmsTxt: 'https://tovcore.com/llms.txt',
    ...handlers,
  };
  (window as unknown as { __tovcoreAgent?: typeof api }).__tovcoreAgent = api;

  const nav = navigator as unknown as {
    modelContext?: {
      registerTool?: (def: {
        name: string;
        description: string;
        inputSchema: Record<string, unknown>;
        execute: (args: Record<string, unknown>) => Promise<unknown> | unknown;
      }) => void;
    };
  };
  if (nav.modelContext?.registerTool) {
    try {
      nav.modelContext.registerTool({
        name: 'tovcore_search_songs',
        description: 'Search local TovCore worship catalog by keyword',
        inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] },
        execute: (a) => handlers.searchSongs(String(a.query || ''), Number(a.limit || 10)),
      });
      nav.modelContext.registerTool({
        name: 'tovcore_play_song',
        description: 'Start playing a worship song by ID in TovCore',
        inputSchema: { type: 'object', properties: { songId: { type: 'string' } }, required: ['songId'] },
        execute: (a) => handlers.playSong(String(a.songId || '')),
      });
      nav.modelContext.registerTool({
        name: 'tovcore_stage_setlist_proposal',
        description: 'Stage a setlist or live queue confirmation card for the user inside TovCore',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            songIds: { type: 'array', items: { type: 'string' } },
            kind: { type: 'string', enum: ['worship_setlist', 'live_queue'] },
          },
          required: ['title', 'songIds'],
        },
        execute: (a) => {
          const ids = Array.isArray(a.songIds) ? a.songIds.map((x) => String(x)) : [];
          handlers.stageSetlistProposal(String(a.title || 'AI 歌单'), ids, a.kind === 'live_queue' ? 'live_queue' : 'worship_setlist');
          return { staged: true, requiresOwnerConfirmation: true };
        },
      });
    } catch {
      // Ignore draft WebMCP registration errors on partial browser implementations
    }
  }
}

function escHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMcpAccountCard(opts: {
  lang: 'zh' | 'en';
  signedIn: boolean;
  proposals: McpProposalItem[];
  loading: boolean;
  tokens?: McpTokenSummary[];
  latestToken?: string | null;
}): string {
  const en = opts.lang === 'en';
  const kindBadge = (kind?: string) => {
    if (kind === 'live_queue') return en ? 'Live Queue' : '现场投屏队列';
    if (kind === 'playlist_patch') return en ? 'Playlist Update' : '歌单修改';
    return en ? 'New Setlist' : '新歌单';
  };
  const proposalsHtml =
    opts.proposals.length > 0
      ? `<div style="display:flex;flex-direction:column;gap:8px;margin-top:6px;">
          ${opts.proposals
            .map(
              (p) => `
            <div style="padding:10px 12px;border-radius:10px;background:var(--surface-soft);border:1px solid var(--border);display:flex;flex-direction:column;gap:6px;">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong style="font-size:14px;">${escHtml(p.title)}</strong>
                <div style="display:flex;gap:6px;align-items:center;">
                  <span class="badge-theology">${kindBadge(p.kind)}</span>
                  <span class="badge-theology">${p.songIds.length} ${en ? 'songs' : '首'}</span>
                </div>
              </div>
              ${p.notes ? `<div style="font-size:12px;color:var(--text-secondary);">${escHtml(p.notes)}</div>` : ''}
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="btn-pill primary" data-act="mcp-confirm-proposal" data-id="${escHtml(p.proposalId)}">
                  ✓ ${p.kind === 'live_queue' ? (en ? 'Confirm & Load Queue' : '1 秒确认并载入队列') : en ? 'Confirm & Save Playlist' : '1 秒确认存为歌单'}
                </button>
                <button class="btn-pill" data-act="mcp-reject-proposal" data-id="${escHtml(p.proposalId)}">
                  ${en ? 'Dismiss' : '忽略'}
                </button>
              </div>
            </div>`,
            )
            .join('')}
        </div>`
      : opts.signedIn
        ? `<div style="font-size:12px;color:var(--text-secondary);">${en ? 'No pending proposals from external AI clients.' : '暂无外部 AI 推送的待确认提案。'}</div>`
        : '';

  const tokens = opts.tokens || [];
  const tokenHtml = opts.signedIn
    ? `<div style="display:flex;flex-direction:column;gap:8px;padding-top:8px;border-top:1px solid var(--border);">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <strong style="font-size:13px;">${en ? 'Personal AI Token (tvc_...)' : '个人 AI 连接密钥（可随时吊销）'}</strong>
          <button class="btn-pill" data-act="mcp-create-token">${en ? '+ Generate Token' : '+ 生成新密钥'}</button>
        </div>
        ${
          opts.latestToken
            ? `<div style="padding:8px 10px;border-radius:8px;background:var(--surface-soft);border:1px solid var(--border);display:flex;flex-direction:column;gap:6px;">
                <div style="font-size:12px;color:var(--text-secondary);">${en ? 'Shown once — copy your authenticated MCP config now:' : '明文仅显示一次，请立即复制授权配置：'}</div>
                <code style="font-size:11px;word-break:break-all;">${escHtml(opts.latestToken)}</code>
                <div>
                  <button class="btn-pill primary" data-act="mcp-copy-authed-config">${en ? 'Copy Authed MCP JSON' : '复制含密钥的 MCP JSON'}</button>
                </div>
              </div>`
            : ''
        }
        ${
          tokens.length > 0
            ? `<div style="display:flex;flex-direction:column;gap:6px;">
                ${tokens
                  .map(
                    (t) => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;padding:6px 10px;border-radius:8px;background:var(--surface-soft);border:1px solid var(--border);">
                      <span><strong>${escHtml(t.label)}</strong> · <code>${escHtml(t.prefix)}</code></span>
                      <button class="btn-pill" data-act="mcp-revoke-token" data-id="${escHtml(t.tokenId)}">${en ? 'Revoke' : '吊销'}</button>
                    </div>`,
                  )
                  .join('')}
              </div>`
            : `<div style="font-size:12px;color:var(--text-secondary);">${en ? 'Generate a personal token so Claude/Cursor can read your playlists and push proposals.' : '生成密钥后，外部 AI 可读取你的近期歌单避重排歌，并将新歌单推送到此收件箱。'}</div>`
        }
      </div>`
    : '';

  return `
    <details class="theology-card" ${opts.proposals.length > 0 ? 'open' : ''}>
      <summary style="display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer;list-style:none;">
        <strong style="font-size:16px;">${en ? 'TovCore · Remote MCP v2.2' : '唱到 · 开放 MCP 接入'}</strong>
        <span class="badge-theology">13 Tools · Prompts</span>
      </summary>
      <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px;">
        <p style="font-size:13px;color:var(--text-secondary);">
          ${
            en
              ? 'Connect Claude, Cursor, or ChatGPT to TovCore for sermon-to-songs planning, batch setlist theology audit, non-repeating church planning, personal devotion, and 1-tap inbox confirmation.'
              : '让外部 Claude / Cursor / ChatGPT 接入唱到（TovCore）：支持讲道经文一键配歌、敬拜团歌单神学体检、读歌单避重排歌、灵修伴读与缺口自进化（写入需本人 1 秒确认，绝不越权）。'
          }
        </p>
        <div style="font-size:12px;color:var(--theology-text);word-break:break-all;padding:8px 10px;border-radius:8px;background:var(--surface-soft);border:1px solid var(--border);">
          ${escHtml(OPEN_MCP_ENDPOINT)}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn-pill primary" data-act="mcp-copy-config">
            ${en ? 'Copy MCP JSON' : '复制只读 MCP JSON'}
          </button>
          ${
            opts.signedIn
              ? `<button class="btn-pill" data-act="mcp-refresh-inbox" ${opts.loading ? 'disabled' : ''}>
                  ${opts.loading ? (en ? 'Checking…' : '刷新中…') : en ? 'Refresh Proposals' : '刷新提案收件箱'}
                </button>`
              : ''
          }
          <a class="btn-pill" href="https://tovcore.com/mcp/" target="_blank" rel="noopener" style="text-decoration:none;display:inline-flex;align-items:center;">
            ${en ? '5 Scenarios & Docs ↗' : '五大场景与文档 ↗'}
          </a>
        </div>
        ${proposalsHtml}
        ${tokenHtml}
      </div>
    </details>
  `;
}
