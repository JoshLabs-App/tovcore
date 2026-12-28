/**
 * 聚会前页（D-545，2026-12-27 JOSHUA 定）：第一页一直放着，会众来了先看经文金句轮换，
 * 另有安静预备 / 关手机 / 欢迎页可选，默认开金句+安静+关手机，可逐页关。
 * 金句来源：AskBible 软件首页（askbible.me/web → xd.askbible.me/web）金句池 home-golden-v2，
 * 经公开接口 https://askbible.me/api/verse-stream 取数（2026-12-27 JOSHUA 澄清后补齐）；
 * 下方 GOLDEN_VERSES 只是接口取不到时的本地回退，不再是主源。
 */
export type PrePageId = 'verses' | 'quiet' | 'phone' | 'welcome';
export interface PrePagesConfig { verses: boolean; quiet: boolean; phone: boolean; welcome: boolean; order: PrePageId[] }
export const PRE_PAGE_ORDER: PrePageId[] = ['verses', 'quiet', 'phone', 'welcome'];
export const DEFAULT_PRE_PAGES: PrePagesConfig = { verses: true, quiet: true, phone: true, welcome: false, order: [...PRE_PAGE_ORDER] };

export function parsePrePages(args: Record<string, unknown>): PrePagesConfig {
  const raw = args.prePages ?? args.pre_pages;
  if (raw === undefined || raw === null) return { ...DEFAULT_PRE_PAGES, order: [...PRE_PAGE_ORDER] };
  if (raw === false || raw === 'off' || raw === 'none') return { verses: false, quiet: false, phone: false, welcome: false, order: [...PRE_PAGE_ORDER] };
  if (raw === true || raw === 'default') return { ...DEFAULT_PRE_PAGES, order: [...PRE_PAGE_ORDER] };
  const cfg: PrePagesConfig = { verses: false, quiet: false, phone: false, welcome: false, order: [] };
  const add = (id: unknown) => {
    const k = String(id || '').trim().toLowerCase() as PrePageId;
    if (PRE_PAGE_ORDER.includes(k) && !cfg.order.includes(k)) { cfg[k] = true; cfg.order.push(k); }
  };
  if (Array.isArray(raw)) raw.forEach(add);
  else if (typeof raw === 'string') raw.split(/[,\s]+/).forEach(add);
  else if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    for (const k of PRE_PAGE_ORDER) if (o[k] !== false && (o[k] === true || (o[k] === undefined && DEFAULT_PRE_PAGES[k]))) add(k);
    if (Array.isArray(o.order)) { const ord: PrePageId[] = []; for (const x of o.order) { const k = String(x).toLowerCase() as PrePageId; if (cfg[k] && !ord.includes(k)) ord.push(k); } for (const k of cfg.order) if (!ord.includes(k)) ord.push(k); cfg.order = ord; }
  }
  if (!cfg.order.length) cfg.order = [...PRE_PAGE_ORDER];
  return cfg;
}
export const prePagesEnabled = (c?: PrePagesConfig | null) => !!c && c.order.some((k) => c[k]);

/** 本地回退金句（和合本精选；主源是 AskBible 金句流接口，出处必标） */
export const GOLDEN_VERSES: Array<{ text: string; ref: string }> = [
  { text: '神爱世人，甚至将他的独生子赐给他们，叫一切信他的，不至灭亡，反得永生。', ref: '约翰福音 3:16' },
  { text: '耶和华是我的牧者，我必不至缺乏。', ref: '诗篇 23:1' },
  { text: '你们要先求他的国和他的义，这些东西都要加给你们了。', ref: '马太福音 6:33' },
  { text: '我靠着那加给我力量的，凡事都能做。', ref: '腓立比书 4:13' },
  { text: '应当一无挂虑，只要凡事借着祷告、祈求，和感谢，将你们所要的告诉神。', ref: '腓立比书 4:6' },
  { text: '神所赐出人意外的平安，必在基督耶稣里保守你们的心怀意念。', ref: '腓立比书 4:7' },
  { text: '我们晓得万事都互相效力，叫爱神的人得益处。', ref: '罗马书 8:28' },
  { text: '你要专心仰赖耶和华，不可倚靠自己的聪明，在你一切所行的事上都要认定他，他必指引你的路。', ref: '箴言 3:5-6' },
  { text: '耶和华啊，你的话安定在天，直到永远。', ref: '诗篇 119:89' },
  { text: '你的话是我脚前的灯，是我路上的光。', ref: '诗篇 119:105' },
  { text: '凡劳苦担重担的人可以到我这里来，我就使你们得安息。', ref: '马太福音 11:28' },
  { text: '我留下平安给你们；我将我的平安赐给你们。你们心里不要忧愁，也不要胆怯。', ref: '约翰福音 14:27' },
  { text: '你们亲近神，神就必亲近你们。', ref: '雅各书 4:8' },
  { text: '神是我们的避难所，是我们的力量，是我们在患难中随时的帮助。', ref: '诗篇 46:1' },
  { text: '你们要休息，要知道我是神！', ref: '诗篇 46:10' },
  { text: '耶和华有怜悯，有恩典，不轻易发怒，且有丰盛的慈爱。', ref: '诗篇 103:8' },
  { text: '我的心哪，你要称颂耶和华！凡在我里面的，也要称颂他的圣名！', ref: '诗篇 103:1' },
  { text: '因为他说有，就有，命立，就立。', ref: '诗篇 33:9' },
  { text: '以耶和华为神的，那国是有福的！他所拣选为自己产业的，那民是有福的！', ref: '诗篇 33:12' },
  { text: '耶稣说：「复活在我，生命也在我。信我的人虽然死了，也必复活。」', ref: '约翰福音 11:25' },
  { text: '我就是道路、真理、生命；若不借着我，没有人能到父那里去。', ref: '约翰福音 14:6' },
  { text: '圣灵所结的果子，就是仁爱、喜乐、和平、忍耐、恩慈、良善、信实、温柔、节制。', ref: '加拉太书 5:22-23' },
  { text: '你们要靠主常常喜乐。我再说，你们要喜乐。', ref: '腓立比书 4:4' },
  { text: '凡事都有定期，天下万务都有定时。', ref: '传道书 3:1' },
  { text: '耶和华啊，求你将你的道指教我，我要照你的真理而行。', ref: '诗篇 86:11' },
  { text: '求你使我清晨得听你慈爱之言，因我倚靠你。', ref: '诗篇 143:8' },
  { text: '我的恩典够你用的，因为我的能力是在人的软弱上显得完全。', ref: '哥林多后书 12:9' },
  { text: '我们爱，因为神先爱我们。', ref: '约翰一书 4:19' },
  { text: '神就是爱；住在爱里面的，就是住在神里面，神也住在他里面。', ref: '约翰一书 4:16' },
  { text: '你们是世上的光。城造在山上是不能隐藏的。', ref: '马太福音 5:14' },
];

/**
 * 首页模式（D-545 追加三，2026-12-27 JOSHUA「这个首页经文页是不是还没有做好，
 * 现在的聚会提醒页与诗歌页是混在一起的」）：聚会前不再是诗歌屏序里的页，
 * 而是独立首页——金句卡居中轮换，安静/关手机/欢迎作首页底部提醒条轮换，
 * 按键/点击才进诗歌页序，诗歌里可一键回首页。
 */
export interface HomeReminder { id: PrePageId; title: string; lines: string[] }
export function homeReminders(cfg: PrePagesConfig, deckTitle: string): HomeReminder[] {
  const out: HomeReminder[] = [];
  for (const id of cfg.order) {
    if (!cfg[id] || id === 'verses') continue;
    if (id === 'quiet') out.push({ id, title: '安静预备', lines: ['请安静你的心', '预备敬拜'] });
    else if (id === 'phone') out.push({ id, title: '请将手机静音', lines: ['敬拜期间', '请将手机调至静音或关机'] });
    else out.push({ id, title: '欢迎你', lines: [deckTitle || '欢迎来到我们中间'] });
  }
  return out;
}

/** 旧 deck（追加三前）聚会前页混在屏序：读取时剥离，缺配置则由旧页推导首页开关。 */
export function separateHome<T extends { prePage?: string }>(slides: T[], cfg?: PrePagesConfig): { slides: T[]; prePages?: PrePagesConfig } {
  const legacy = slides.filter((x) => x.prePage);
  if (!legacy.length) return { slides, prePages: cfg };
  const ids = legacy.map((x) => x.prePage as string);
  return { slides: slides.filter((x) => !x.prePage),
    prePages: cfg ?? { verses: ids.includes('verses'), quiet: ids.includes('quiet'), phone: ids.includes('phone'), welcome: ids.includes('welcome'), order: [...PRE_PAGE_ORDER] } };
}
