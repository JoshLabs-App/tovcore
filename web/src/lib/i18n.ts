// 构建时的双语工具（D-43）。翻译数据在 data/i18n/：缺哪条就只显示中文。
import { BOOKS, parseChineseRef, bookCode } from './bible';

const json = import.meta.glob('../../../data/i18n/*.json', { eager: true, import: 'default' }) as Record<string, Record<string, string>>;
const pick = (name: string) => Object.entries(json).find(([k]) => k.endsWith('/' + name))?.[1] ?? {};
const TOPICS = pick('topics-en.json');
const ARTISTS = pick('artists-en.json');

export const topicEn = (zh: string) => TOPICS[zh] ?? '';
export const artistEn = (zh: string) => ARTISTS[zh] ?? (/[A-Za-z]/.test(zh) ? zh : '');

const BOOK_EN = [
  'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth', '1 Samuel', '2 Samuel',
  '1 Kings', '2 Kings', '1 Chronicles', '2 Chronicles', 'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalms', 'Proverbs',
  'Ecclesiastes', 'Song of Songs', 'Isaiah', 'Jeremiah', 'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos',
  'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah', 'Haggai', 'Zechariah', 'Malachi',
  'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', '1 Corinthians', '2 Corinthians', 'Galatians', 'Ephesians',
  'Philippians', 'Colossians', '1 Thessalonians', '2 Thessalonians', '1 Timothy', '2 Timothy', 'Titus', 'Philemon',
  'Hebrews', 'James', '1 Peter', '2 Peter', '1 John', '2 John', '3 John', 'Jude', 'Revelation',
];
const BOOK_EN_BY_CODE = new Map(BOOKS.map(([c], i) => [c, BOOK_EN[i]]));
export const bookEn = (code: string) => BOOK_EN_BY_CODE.get(bookCode(code)) ?? code;
/** 「路加福音 22:19-20」→「Luke 22:19-20」；认不出返回空 */
export function refEn(ref: string) {
  const code = parseChineseRef(ref);
  if (!code) return '';
  return `${bookEn(code)} ${ref.replace(/^\S+?\s*(?=\d)/, '')}`.replace(/，/g, ', ').trim();
}

/** 属性也要双语时（placeholder、aria-label、title）：先放中文，Base 里的脚本按开关换 */
export const ia = (attr: string, zh: string, en: string) => ({ [attr]: zh, 'data-i18n': attr, 'data-zh': zh, 'data-en': en });
