// 经文书卷代码（爱赞美用的英文缩写）→ 中文名，按圣经顺序。
export const BOOKS: [code: string, name: string, testament: '旧约' | '新约'][] = [
  ['gen', '创世记', '旧约'], ['exo', '出埃及记', '旧约'], ['lev', '利未记', '旧约'], ['num', '民数记', '旧约'],
  ['deu', '申命记', '旧约'], ['jos', '约书亚记', '旧约'], ['jdg', '士师记', '旧约'], ['rut', '路得记', '旧约'],
  ['1sa', '撒母耳记上', '旧约'], ['2sa', '撒母耳记下', '旧约'], ['1ki', '列王纪上', '旧约'], ['2ki', '列王纪下', '旧约'],
  ['1ch', '历代志上', '旧约'], ['2ch', '历代志下', '旧约'], ['ezr', '以斯拉记', '旧约'], ['neh', '尼希米记', '旧约'],
  ['est', '以斯帖记', '旧约'], ['job', '约伯记', '旧约'], ['psa', '诗篇', '旧约'], ['pro', '箴言', '旧约'],
  ['ecc', '传道书', '旧约'], ['sng', '雅歌', '旧约'], ['isa', '以赛亚书', '旧约'], ['jer', '耶利米书', '旧约'],
  ['lam', '耶利米哀歌', '旧约'], ['ezk', '以西结书', '旧约'], ['dan', '但以理书', '旧约'], ['hos', '何西阿书', '旧约'],
  ['joe', '约珥书', '旧约'], ['amo', '阿摩司书', '旧约'], ['oba', '俄巴底亚书', '旧约'], ['jon', '约拿书', '旧约'],
  ['mic', '弥迦书', '旧约'], ['nah', '那鸿书', '旧约'], ['hab', '哈巴谷书', '旧约'], ['zep', '西番雅书', '旧约'],
  ['hag', '哈该书', '旧约'], ['zec', '撒迦利亚书', '旧约'], ['mal', '玛拉基书', '旧约'],
  ['mat', '马太福音', '新约'], ['mrk', '马可福音', '新约'], ['luk', '路加福音', '新约'], ['jhn', '约翰福音', '新约'],
  ['act', '使徒行传', '新约'], ['rom', '罗马书', '新约'], ['1co', '哥林多前书', '新约'], ['2co', '哥林多后书', '新约'],
  ['gal', '加拉太书', '新约'], ['eph', '以弗所书', '新约'], ['php', '腓立比书', '新约'], ['col', '歌罗西书', '新约'],
  ['1th', '帖撒罗尼迦前书', '新约'], ['2th', '帖撒罗尼迦后书', '新约'], ['1ti', '提摩太前书', '新约'],
  ['2ti', '提摩太后书', '新约'], ['tit', '提多书', '新约'], ['phm', '腓利门书', '新约'], ['heb', '希伯来书', '新约'],
  ['jas', '雅各书', '新约'], ['1pe', '彼得前书', '新约'], ['2pe', '彼得后书', '新约'], ['1jn', '约翰一书', '新约'],
  ['2jn', '约翰二书', '新约'], ['3jn', '约翰三书', '新约'], ['jud', '犹大书', '新约'], ['rev', '启示录', '新约'],
];

const ALIAS: Record<string, string> = { jol: 'joe', nam: 'nah', mar: 'mrk', joh: 'jhn', eze: 'ezk', son: 'sng' };
const NAME = new Map(BOOKS.map(([c, n]) => [c, n]));
const ORDER = new Map(BOOKS.map(([c], i) => [c, i]));

export const bookCode = (code: string) => ALIAS[code] ?? code;
export const bookName = (code: string) => NAME.get(bookCode(code)) ?? code;
export const bookOrder = (code: string) => ORDER.get(bookCode(code)) ?? 999;

// 中文书名 → 代码（AI 评鉴里的经文写的是「以赛亚书 6:3」）
const BY_NAME = new Map(BOOKS.map(([c, n]) => [n, c]));
export function parseChineseRef(ref: string): string | null {
  const m = ref.match(/^(\S+?)\s*\d/);
  return m ? BY_NAME.get(m[1]) ?? null : null;
}
