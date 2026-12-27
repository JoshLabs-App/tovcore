import type { VerseView } from './list-render';

/** 经文页低 Token Markdown 直出（/v/<slug>.md 或 Accept: text/markdown） */
export function renderVerseMarkdown(v: VerseView): string {
  const canon = `https://tovcore.com${v.head.path.startsWith('/') ? v.head.path : `/${v.head.path}`}`;
  const fmtText = (rows: [string, string][]) => rows.map(([k, t]) => `${k} ${t}`).join(' ');
  const lines: string[] = [
    `# ${v.ref}${v.en && v.en !== v.ref ? ` (${v.en})` : ''}`,
    '',
    `- **Canonical URL**: ${canon}`,
    ...(v.book ? [`- **书卷 / Book**: ${v.book.zh}${v.book.en && v.book.en !== v.book.zh ? ` (${v.book.en})` : ''} (https://tovcore.com${v.book.url})`] : []),
    '',
    '## 经文 / Scripture',
    '',
    ...(v.zh.length ? [`- **和合本**: ${fmtText(v.zh)}`] : []),
    ...(v.enText.length ? [`- **World English Bible**: ${fmtText(v.enText)}`] : []),
    '',
    `## 引用这节经文的诗歌 (${v.songs.length})`,
    '',
    ...(v.songs.length
      ? v.songs.map((s) => {
          const artist = s.a ? ` — ${s.a}${s.ae && s.ae !== s.a ? ` (${s.ae})` : ''}` : '';
          const score = s.sc != null ? ` · ${s.sc.toFixed(1)}/10` : ' · 未评';
          const url = `https://tovcore.com/song/${encodeURIComponent(s.id)}/`;
          return `- **${s.t}**${artist}${score} · [HTML](${url}) · [Markdown](${url.replace(/\/$/, '.md')})`;
        })
      : ['暂无关联诗歌。']),
    '',
    '---',
    'Source: TovCore (https://tovcore.com) · Remote MCP: https://tovcore.com/api/mcp',
  ];
  return lines.join('\n');
}
