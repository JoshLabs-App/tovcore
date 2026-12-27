// 维基式修改（D-303）构建时的数据：data/revisions.json（harvest/revisions.py 部署前从库里拉，不进 git）。
// 单独一个小文件：songs.ts、tempo.ts、style.ts 都要读，互相不引免得循环。没有这个文件（本机没拉过）= 没有修订。
import fs from 'node:fs';
import path from 'node:path';
import { songRevisions, type Revision, type RevValue } from './revisions';

const file = path.resolve(process.cwd(), '../data/revisions.json');
/** 有没有拉过修订：没有时 songs.ts 退回读旧的 data/admin-edits.json */
export const HAS_REVISIONS = fs.existsSync(file);
export const REVISIONS: Revision[] = HAS_REVISIONS ? JSON.parse(fs.readFileSync(file, 'utf8')).revisions ?? [] : [];
export const SONG_REVS = songRevisions(REVISIONS);
/** 这首歌这个字段被直接改成了什么（没改过 = undefined）；快慢 / 主题 / 场景 / 风格以它为准，不再看自动值和投票（D-310） */
export const songRev = (id: string, field: string): Exclude<RevValue, null> | undefined => SONG_REVS.get(id)?.get(field);
