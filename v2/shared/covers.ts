/**
 * TovCore Editorial Cover System (V2)
 *
 * Design Rules:
 *   1. ZERO 2x2 gradient checkerboards (stitched flat gradients create harsh cross seams & clashing blocks).
 *   2. Curated 12-hue Spotify Editorial jewel-tone palettes (3-stop smooth tonal curves: deep shadow -> rich mid -> soft luminous highlight, strictly harmonious within each hue family).
 *   3. Minimalist editorial typography: Daily Mixes & Playlists use a single seamless full-bleed canvas with Spotify's top-left micro-label + bold bottom-left title; Circular Artist avatars use a seamless radial-lit medallion with a clean centered monogram.
 */

export type CoverMode = 'full' | 'title' | 'art';

/**
 * 12 Harmonious Spotify-Editorial Dark-Luxury Tonal Triads: [bottomShadow, midTone, topHighlight, accentBar]
 * Every triad stays in one cohesive color family — zero clashing blue-vs-purple checkerboards.
 */
const EDITORIAL_PALETTES: Array<[string, string, string, string]> = [
  ['#140E2E', '#352275', '#6E4CE0', '#C4B5FD'], // 0: Sanctuary Amethyst
  ['#0B192C', '#183A63', '#2E69A8', '#93C5FD'], // 1: Midnight Sapphire
  ['#26101E', '#591E3E', '#9B366B', '#F9A8D4'], // 2: Velvet Mulberry
  ['#0A2224', '#144B4F', '#247E82', '#6EE7B7'], // 3: Deep Cypress Teal
  ['#26170E', '#5C351E', '#9E5E34', '#FCD34D'], // 4: Warm Amber Umber
  ['#181A2E', '#2F3663', '#525FA8', '#A5B4FC'], // 5: Dusk Periwinkle
  ['#241118', '#5E2133', '#A33B56', '#FDA4AF'], // 6: Bordeaux Rose
  ['#0E2219', '#1D4D37', '#2F7D59', '#86EFAC'], // 7: Forest Pine
  ['#1F162B', '#462D66', '#7A52AD', '#DDD6FE'], // 8: Plum Twilight
  ['#12202E', '#234461', '#3B729E', '#7DD3FC'], // 9: Nordic Fjord
  ['#241D14', '#4F3E28', '#856945', '#FDE68A'], // 10: Champagne Bronze
  ['#191429', '#382B61', '#5D489E', '#C7D2FE'], // 11: Royal Indigo
];

function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 16777619);
  return h >>> 0;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CJK = /[\u3400-\u9fff]/;

function splitTitle(t: string): [string, string] {
  const m = t.match(/^(.+?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (m) return [(m[1] ?? '').trim(), (m[2] ?? '').trim()];
  const v = t.match(/^(.+?)\s*(vol\.?\s*\d+|volume\s*\d+|第[一二三四五六七八九十\d]+[集辑輯])$/i);
  if (v) return [(v[1] ?? '').trim(), (v[2] ?? '').trim()];
  return [t.trim(), ''];
}

const units = (s: string) =>
  [...s].reduce((n, c) => n + (CJK.test(c) ? 1 : c === ' ' ? 0.3 : /[A-Z]/.test(c) ? 0.68 : 0.56), 0);

function wrap(title: string, maxUnits: number, maxLines: number): string[] {
  const lines: string[] = [];
  if (CJK.test(title)) {
    const toks = title.match(/[\u3400-\u9fff，。、！？：）」』]|[^\u3400-\u9fff\s]+|\s+/g) ?? [];
    const total = units(title);
    const target = total / Math.ceil(total / Math.max(1, maxUnits));
    let cur = '';
    for (const t of toks) {
      if (cur.trim() && units(cur + t) > target + 0.01 && !/^[，。、！？：）」』]/.test(t)) {
        lines.push(cur.trim());
        cur = t.trim() ? t : '';
      } else {
        cur += t;
      }
    }
    if (cur.trim()) lines.push(cur.trim());
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i]?.match(/^[）)」』，。、！？：]+/);
      if (p) {
        lines[i - 1] = (lines[i - 1] ?? '') + p[0];
        lines[i] = (lines[i] ?? '').slice(p[0].length);
      }
    }
  } else {
    let cur = '';
    for (const w of title.split(/\s+/)) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && units(next) > maxUnits) {
        lines.push(cur);
        cur = w;
      } else {
        cur = next;
      }
    }
    if (cur) lines.push(cur);
  }
  const out = lines.filter(Boolean);
  if (out.length > maxLines) {
    out.length = maxLines;
    out[maxLines - 1] = (out[maxLines - 1] ?? '').replace(/.$/, '…');
  }
  return out;
}

function fit(title: string, width: number, maxSize: number, minSize: number, maxLines: number) {
  for (let size = maxSize; size >= minSize; size -= 4) {
    const lines = wrap(title, width / size, maxLines);
    if (!lines.some((l) => l.endsWith('…')) && lines.every((l) => units(l) * size <= width)) {
      return { size, lines };
    }
  }
  return { size: minSize, lines: wrap(title, width / minSize, maxLines) };
}

function pickPalette(seed: string): [string, string, string, string] {
  return EDITORIAL_PALETTES[hash(seed) % EDITORIAL_PALETTES.length]!;
}

/** Returns `[darkShadowHex, topVibrantHex]` for NowPlaying & MiniPlayer dynamic tinting. */
export function coverColors(title: string, artist: string): [string, string] {
  const p = EDITORIAL_PALETTES[(hash(artist) + (hash(`${artist}|${title}`) % 3)) % EDITORIAL_PALETTES.length]!;
  return [p[0], p[1]];
}

export function genCoverSvg(title: string, artist: string, mode: CoverMode = 'full'): string {
  const h = hash(`${artist}|${title}`);
  const id = `s${h.toString(36)}`;
  const [main] = splitTitle(title || 'TovCore');
  const cjk = CJK.test(main);
  const font = cjk
    ? `'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif`
    : `'Inter', -apple-system, BlinkMacSystemFont, sans-serif`;
  const p = EDITORIAL_PALETTES[(hash(artist) + (h % 3)) % EDITORIAL_PALETTES.length]!;
  const [c0, c1, c2] = p;

  let text = '';
  if (mode !== 'art') {
    const { size, lines } = fit(main, 840, cjk ? 176 : 156, cjk ? 94 : 82, cjk ? 2 : 3);
    const lh = size * (cjk ? 1.12 : 1.02);
    const y0 = (mode === 'full' ? 850 : 902) - (lines.length - 1) * lh;
    text = `<text font-family="${font}" font-weight="800" font-size="${size}" fill="#FFFFFF" letter-spacing="${(-0.02 * size).toFixed(1)}">${lines
      .map((l, i) => `<tspan x="76" y="${(y0 + i * lh).toFixed(0)}">${esc(l)}</tspan>`)
      .join('')}</text>`;
    if (mode === 'full' && artist) {
      text += `<text x="78" y="928" font-family="'Inter', -apple-system, 'PingFang SC', sans-serif" font-weight="600" font-size="34" fill="rgba(255,255,255,0.72)">${esc(artist)}</text>`;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" role="img" aria-label="${esc(title)}"><defs><linearGradient id="${id}g" x1="0" y1="1" x2="0.65" y2="0"><stop offset="0" stop-color="${c0}"/><stop offset="0.55" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="1000" height="1000" fill="url(#${id}g)"/>${text}</svg>`;
}

function artistMonogram(name: string): string {
  const clean = (name || 'T').trim();
  if (CJK.test(clean)) return [...clean].find((c) => CJK.test(c)) || clean.slice(0, 1);
  const words = clean.split(/[\s/&·-]+/).filter(Boolean);
  if (words.length >= 2) return ((words[0]?.[0] || '') + (words[1]?.[0] || '')).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

/**
 * Spotify Editorial Single-Canvas Playlist / Daily Mix Cover (or Seamless Artist Medallion when `artOnly = true`)
 * Replaces the old 2x2 stitched checkerboard with a cohesive single-field Spotify Editorial design!
 */
export function playlistCoverSvg(
  name: string,
  subtitle: string,
  _list: Array<{ title: string; artist: string }>,
  artOnly = false,
): string {
  const h = hash(`${name}|${subtitle}`);
  const id = `p${h.toString(36)}`;

  // Assign distinct palettes for Daily Mix 01..06 so adjacent cards on Home never clash or repeat!
  const mixMatch = subtitle.match(/(\d+)/);
  const palIdx = mixMatch
    ? (Number(mixMatch[1]) - 1) % EDITORIAL_PALETTES.length
    : h % EDITORIAL_PALETTES.length;
  const [c0, c1, c2, accent] = EDITORIAL_PALETTES[palIdx]!;

  if (artOnly) {
    // Circular Artist Avatar: 100% FLAT matte studio surface (ZERO radial/linear gradient -> never looks like a 3D sphere/ball!)
    const MATTE_ARTIST_SURFACES: Array<[string, string]> = [
      ['#231F36', '#D8CCFF'],
      ['#1B2736', '#C2DCFF'],
      ['#2C1E28', '#F5C6DE'],
      ['#1A2B2B', '#BCECE0'],
      ['#2B231C', '#F5DEC0'],
      ['#222436', '#CBD5FF'],
    ];
    const [flatBg, flatFg] = MATTE_ARTIST_SURFACES[hash(name) % MATTE_ARTIST_SURFACES.length]!;
    const mono = artistMonogram(name);
    const monoFont = CJK.test(mono)
      ? `'PingFang SC', 'Noto Sans SC', sans-serif`
      : `'Inter', -apple-system, BlinkMacSystemFont, sans-serif`;
    const fSize = mono.length > 1 ? 300 : 356;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" role="img" aria-label="${esc(name)}"><rect width="1000" height="1000" fill="${flatBg}"/><circle cx="500" cy="500" r="490" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="14"/><text x="500" y="522" text-anchor="middle" dominant-baseline="central" font-family="${monoFont}" font-weight="800" font-size="${fSize}" fill="${flatFg}" letter-spacing="-6">${esc(mono)}</text></svg>`;
  }

  const cjk = CJK.test(name);
  const font = cjk
    ? `'PingFang SC', 'Noto Sans SC', 'Microsoft YaHei', sans-serif`
    : `'Inter', -apple-system, BlinkMacSystemFont, sans-serif`;
  // Leave bottom-right clear for Spotify's hover Play button while giving generous editorial breathing room
  const { size, lines } = fit(name, 690, cjk ? 132 : 114, cjk ? 74 : 60, 2);
  const lh = size * (cjk ? 1.12 : 1.02);
  const y0 = 852 - (lines.length - 1) * lh;
  const badgeLabel = (subtitle || 'PLAYLIST').toUpperCase();

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" role="img" aria-label="${esc(name)}"><defs><linearGradient id="${id}g" x1="0" y1="1" x2="0.7" y2="0"><stop offset="0" stop-color="${c0}"/><stop offset="0.56" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs><rect width="1000" height="1000" fill="url(#${id}g)"/><circle cx="88" cy="96" r="14" fill="${accent}"/><text x="120" y="106" font-family="'Inter', -apple-system, sans-serif" font-weight="800" font-size="30" fill="rgba(255,255,255,0.82)" letter-spacing="3.5">${esc(badgeLabel)}</text><rect x="68" y="${(y0 - size * 0.82).toFixed(0)}" width="12" height="${(lines.length * lh - size * 0.14).toFixed(0)}" rx="6" fill="${accent}"/><text font-family="${font}" font-weight="800" font-size="${size}" fill="#FFFFFF" letter-spacing="${(-0.02 * size).toFixed(1)}">${lines
    .map((l, i) => `<tspan x="102" y="${(y0 + i * lh).toFixed(0)}">${esc(l)}</tspan>`)
    .join('')}</text></svg>`;
}

export function svgDataUri(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export { pickPalette };
