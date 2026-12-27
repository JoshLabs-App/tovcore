/**
 * 搜索框里认「经文」和「主题」：输入「约翰福音3:16」「John 3 16」「约3:16」「诗23」「恩典」时，
 * 除了按歌名找，还给出「按这卷经文 / 这个主题找诗歌」的入口（歌名里没这几个字时也能找到歌）。
 * 纯函数，不碰界面；曲库里只有「哪卷书」没有章节，所以章节只用来认出这是一处经文，不细分。
 */
export interface SearchRefDicts {
  books: ReadonlyArray<{ code: string; zh: string; en: string }>;
  themes: ReadonlyArray<{ code: string; zh: string; en: string }>;
}
export interface SearchRefHit {
  kind: 'book' | 'theme';
  idx: number;
  zh: string;
  en: string;
}

/** 和合本常见简称 → 书卷代码（与曲库 dicts.books[].code 一致） */
const ZH_ABBR: Record<string, string> = {
  创: 'gen', 出: 'exo', 利: 'lev', 民: 'num', 申: 'deu', 书: 'jos', 士: 'jdg', 得: 'rut',
  撒上: '1sa', 撒下: '2sa', 王上: '1ki', 王下: '2ki', 代上: '1ch', 代下: '2ch', 拉: 'ezr', 尼: 'neh', 斯: 'est',
  伯: 'job', 诗: 'psa', 箴: 'pro', 传: 'ecc', 歌: 'sng', 赛: 'isa', 耶: 'jer', 哀: 'lam', 结: 'ezk', 但: 'dan',
  何: 'hos', 珥: 'joe', 摩: 'amo', 俄: 'oba', 拿: 'jon', 弥: 'mic', 鸿: 'nah', 哈: 'hab', 番: 'zep', 该: 'hag', 亚: 'zec', 玛: 'mal',
  太: 'mat', 可: 'mrk', 路: 'luk', 约: 'jhn', 徒: 'act', 罗: 'rom', 林前: '1co', 林后: '2co', 加: 'gal', 弗: 'eph', 腓: 'php',
  西: 'col', 帖前: '1th', 帖后: '2th', 提前: '1ti', 提后: '2ti', 多: 'tit', 门: 'phm', 来: 'heb', 雅: 'jas',
  彼前: '1pe', 彼后: '2pe', 约一: '1jn', 约二: '2jn', 约三: '3jn', 犹: 'jud', 启: 'rev',
  // 常见别写
  诗篇: 'psa', 约翰: 'jhn', 马太: 'mat', 马可: 'mrk', 路加: 'luk', 以赛亚: 'isa', 耶利米: 'jer',
};

const FULLWIDTH_DIGITS = /[０-９]/g;
// 末尾的「章:节」写法：3 / 3:16 / 3章16节 / 3.16 / 3 16 / 3:16-18 / 23篇
const REF_TAIL = /[0-9]+(?:[:：.章篇\s][0-9\-–~～,，节\s]*)?$/;

function norm(s: string): string {
  return s.replace(FULLWIDTH_DIGITS, (d) => String(d.charCodeAt(0) - 0xff10)).toLowerCase().replace(/\s+/g, '');
}

export function matchSearchRefs(query: string, dicts: SearchRefDicts | null | undefined): SearchRefHit[] {
  if (!dicts) return [];
  const raw = norm(query);
  if (raw.length < 2 && !/^[一-龥][0-9]/.test(raw)) return [];
  const m = REF_TAIL.exec(raw);
  const hasNum = Boolean(m);
  const head = m ? raw.slice(0, m.index) : raw;
  if (!head) return [];
  const hits: SearchRefHit[] = [];

  // 经文：全名 / 英文名 / 简称（简称只在后面带了章节数字时认，免得「得」「来」这类单字乱匹配）
  const abbr = ZH_ABBR[head];
  const abbrOk = abbr && (hasNum || head.length >= 2);
  dicts.books.forEach((b, idx) => {
    const en = norm(b.en);
    if (head === b.zh || head === en || (abbrOk && b.code === abbr)) hits.push({ kind: 'book', idx, zh: b.zh, en: b.en });
  });
  // 带数字时只认经文，不去匹配主题（「诗23」不该冒出主题）
  if (hasNum) return hits.slice(0, 1);

  if (head.length >= 2) {
    dicts.themes.forEach((th, idx) => {
      if (th.zh.includes(head) || norm(th.en) === head) hits.push({ kind: 'theme', idx, zh: th.zh, en: th.en });
    });
  }
  return hits.slice(0, 4);
}

const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 搜不到时的提示（不能留一片空白）：说清搜的是什么、下一步能做什么 */
export function searchEmptyHtml(query: string, hasRefs: boolean, en: boolean): string {
  const q = escHtml(query.trim());
  const title = q
    ? en ? `No song title matches "${q}"` : `歌名里没有找到「${q}」`
    : en ? 'No songs under this filter' : '这个筛选下没有歌';
  const hint = hasRefs
    ? en ? 'No song is titled this. Tap the Scripture / theme button above to see songs on it.' : '没有歌名叫这个。点上面的「按经文 / 按主题找」，看唱这段内容的诗歌。'
    : en
      ? 'Try different or fewer words, browse by theme / Scripture below, or paste a YouTube link.'
      : '可以换个说法、少输几个字，也可以按下面的主题 / 经文浏览，或粘贴 YouTube 链接直接添加。';
  return `<div class="search-empty" role="status" style="color:var(--text-secondary);line-height:1.7;">
    <p style="font-weight:700;color:var(--text-primary);margin:0 0 4px;">${title}</p>
    <p style="margin:0;font-size:13.5px;">${hint}</p>
  </div>`;
}
