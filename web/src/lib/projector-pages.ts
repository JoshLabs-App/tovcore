// 免费投屏 / 小组选歌的 SEO 落地页（D-293）：一个主页 /projector/ + 三个专题页，各吃一组搜索词。
// 文案只写站上真有的功能；改功能时这里一起改。
type L = { zh: string; en: string };
export type Block = { h: L; p?: L; list?: L[] };
export type Faq = { q: L; a: L };
export type ProjectorPage = {
  slug: string; // '' = 主页
  title: L; desc: L; h1: L; lead: L;
  blocks: Block[]; faq: Faq[];
};

const STEPS: Block = {
  h: { zh: '四步：选歌 → 排歌单 → 投屏 → 手机遥控', en: 'Four steps: pick → order → present → remote' },
  list: [
    { zh: '选歌：搜歌名或按主题、经文找歌，点「＋」选进歌单。每首歌都有公开的神学性评鉴可以参考。', en: 'Pick songs: search by title, theme or Bible verse and tap “+” to add them to a playlist. Every song has a public theology review.' },
    { zh: '排歌单：在「我的歌单」里调顺序。不登录也能用，歌单存在这个浏览器里。', en: 'Order the set in My Playlists. No sign-in needed — the playlist is saved in this browser.' },
    { zh: '投屏：接投影或电视的电脑打开歌单，点「投屏」→「开始投屏」。每首先一屏歌名，再一段一屏，副歌用强调色。', en: 'Present: on the computer connected to the projector or TV, open the playlist and press Present → Start. Each song opens with its title, then one section per screen, with the chorus highlighted.' },
    { zh: '手机遥控：手机打开 tovcore.com/r，输入大屏上的数字遥控码（或扫二维码），就能看「现在 / 下一段」提词、翻页、黑屏、跳到下一首。', en: 'Remote: open tovcore.com/r on your phone and enter the code on the big screen (or scan the QR code) to see what’s on screen and what’s next, move, blank the screen, or jump to a song.' },
  ],
};

export const PAGES: ProjectorPage[] = [
  {
    slug: '',
    title: { zh: '免费教会敬拜投屏软件：选歌、歌词投影、手机遥控', en: 'Free Worship Lyrics Projection for Churches' },
    desc: { zh: '免费、免安装的教会敬拜歌词投屏：选歌排歌单，一键把歌词投到投影或电视，手机当遥控器翻页。适合主日敬拜、小组聚会、团契。', en: 'Free, no-install worship lyrics projection: build a set list, put the lyrics on a projector or TV in one click, and use your phone as the remote. For Sunday services, small groups and fellowships.' },
    h1: { zh: '免费的教会敬拜投屏软件，打开浏览器就能用', en: 'Free worship projection software — right in your browser' },
    lead: { zh: '不用装软件、不用每周做 PPT。把这周要唱的歌选进歌单，接投影的电脑点一下「投屏」，歌词就一段一屏地上了大屏；带敬拜的人用手机翻页，还能提前看到下一段。完全免费，不放广告。', en: 'No software to install and no weekly slide-making. Add this week’s songs to a playlist, press Present on the computer that drives the projector, and the lyrics go up one section at a time. The worship leader moves the slides from a phone and can see what’s next. Completely free, no ads.' },
    blocks: [
      STEPS,
      {
        h: { zh: '为教会用而做', en: 'Made for church use' },
        list: [
          { zh: '完全免费、不放广告，唱到是非商业的。', en: 'Free with no ads — TovCore is non-commercial.' },
          { zh: '免安装：电脑、智能电视的浏览器都能打开；手机端提供安卓 App，苹果手机用网页版添加到桌面即可当 App 用。', en: 'Nothing to install: works in any computer or smart-TV browser; Android app available, and on iPhone/iPad add the web app to your Home Screen.' },
          { zh: '没登录也能投屏；登录后歌单存进账号，换电脑也在，还能用手机遥控。', en: 'Present without signing in; sign in to keep playlists across devices and use your phone as a remote.' },
          { zh: '背景自动换：每首歌配一套深色流动背景，切歌时淡入淡出；也可以固定用自己选的背景和字体。', en: 'Automatic backgrounds: each song gets its own dark, slowly moving background with a cross-fade between songs — or pick your own background and font.' },
          { zh: '大屏也能用键盘：← → 或空格翻页，B 黑屏，+ − 调字号，F 全屏。', en: 'Keyboard on the big screen: ← → or Space to move, B to blank, + / − for text size, F for full screen.' },
          { zh: '歌词本：同一张歌单还能生成竖版歌词本，组员手机看、打印、复制都行。', en: 'Lyrics book: the same playlist becomes a printable lyrics book that everyone can read on their phone.' },
        ],
      },
      {
        h: { zh: '用在哪里', en: 'Where it fits' },
        p: { zh: '主日敬拜、小组 / 家庭聚会、团契、青年聚会、祷告会、退修会——有一台能上网的电脑或电视就能投。', en: 'Sunday services, small groups and home meetings, fellowships, youth nights, prayer meetings and retreats — anywhere with an internet-connected computer or TV.' },
      },
    ],
    faq: [
      { q: { zh: '真的免费吗？', en: 'Is it really free?' }, a: { zh: '是的。唱到是非商业网站，所有功能免费，不收费、不放广告。', en: 'Yes. TovCore is non-commercial; every feature is free, with no fees and no ads.' } },
      { q: { zh: '要安装软件或注册吗？', en: 'Do I need to install anything or sign up?' }, a: { zh: '不用安装，浏览器打开 tovcore.com 就行。不登录也能选歌、投屏；要换设备保存歌单、用手机遥控时再登录。', en: 'No install — just open tovcore.com. You can pick songs and present without signing in; sign in when you want playlists on every device or a phone remote.' } },
      { q: { zh: '要联网吗？', en: 'Does it need internet?' }, a: { zh: '要。打开歌单和读歌词都要联网，手机遥控也靠网络同步；手机和大屏不用连同一个 Wi-Fi。', en: 'Yes. Loading the playlist and lyrics needs internet, and the phone remote syncs over the internet. The phone and the screen don’t need to share Wi-Fi.' } },
      { q: { zh: '歌词从哪里来？缺歌词怎么办？', en: 'Where do the lyrics come from? What if one is missing?' }, a: { zh: '用的是大家在歌曲页发布的歌词。缺歌词的歌投屏时只显示歌名，你可以在歌曲页自己填写歌词，下次投屏就有了。', en: 'Lyrics are the ones people publish on each song page. A song without lyrics shows its title only; you can add the lyrics on the song page and they’ll appear next time.' } },
      { q: { zh: '能投英文歌吗？', en: 'Can I project English songs?' }, a: { zh: '可以。中文、英文诗歌都在同一个曲库里，混在一张歌单里也行。', en: 'Yes. Chinese and English songs are in the same library and can share one playlist.' } },
    ],
  },
  {
    slug: 'small-group',
    title: { zh: '小组敬拜怎么选歌：免费选歌、歌词本和投屏', en: 'Choosing Songs for Small Group Worship' },
    desc: { zh: '小组聚会唱什么歌？按主题和经文选歌、排好歌单分享给组员；没投影就用手机看歌词本，有电视就免费投屏。', en: 'What should your small group sing? Pick songs by theme and verse, share the set with your group, read along on phones, or project for free on a TV.' },
    h1: { zh: '小组敬拜选歌：选好、分享、一起唱', en: 'Small group worship: pick, share, sing together' },
    lead: { zh: '小组聚会人少、常常没有乐手，选歌和主日不一样。唱到帮你按主题和经文找歌，排好歌单发给组员；没有投影，大家手机打开歌词本一起唱；有电视，就直接投屏。', en: 'Small groups are small and often have no band, so choosing songs is different from Sunday. TovCore helps you find songs by theme and verse, share the set with your group, read along on phones — or put the lyrics on the TV.' },
    blocks: [
      {
        h: { zh: '小组选歌的几个建议', en: 'A few tips for small-group sets' },
        list: [
          { zh: '3–4 首就够：以大家熟悉的为主，新歌一次最多一首。', en: '3–4 songs is plenty: mostly familiar ones, at most one new song.' },
          { zh: '跟查经主题走：按经文找歌（「经文」页），或按主题分类找。', en: 'Follow your study: find songs by Bible verse (Verses) or by theme (Browse).' },
          { zh: '先看歌词：每首歌都有公开的神学性评鉴，选歌前看一眼唱的是什么。', en: 'Read the words first: every song has a public theology review.' },
          { zh: '照着选歌模板写：开场、回应主题、敬拜委身、差遣，一张表排好。', en: 'Use the set template: opening, responding to the theme, worship, sending.' },
        ],
      },
      {
        h: { zh: '排好歌单，发给组员', en: 'Share the set with your group' },
        p: { zh: '登录后歌单会自动公开，得到一个 tovcore.com/p/ 开头的短链接。发到群里，组员手机打开就是竖版歌词本，按歌分好，能打印、能复制。', en: 'Once you sign in, your playlist becomes public with a short tovcore.com/p/ link. Post it in your group chat; everyone gets a phone-friendly lyrics book, split by song, printable and copyable.' },
      },
      {
        h: { zh: '有电视就投屏', en: 'Got a TV? Project it' },
        p: { zh: '家里的电视或电脑打开同一张歌单点「投屏」，带领的人用手机翻页。不登录也能在这台电脑上投。', en: 'Open the playlist on the TV or computer and press Present; the leader moves the slides from a phone. You can present on that computer without signing in.' },
      },
      STEPS,
    ],
    faq: [
      { q: { zh: '小组没有乐手怎么办？', en: 'We have no musicians — what then?' }, a: { zh: '很多歌的歌曲页可以直接播放音乐，大家跟着唱；歌词本或投屏负责歌词。', en: 'Many song pages can play the music so everyone can sing along, while the lyrics book or the projection shows the words.' } },
      { q: { zh: '组员要注册吗？', en: 'Do group members need an account?' }, a: { zh: '不用。组员打开你发的链接就能看歌词本，不需要登录。', en: 'No. Members just open the link you share — no sign-in.' } },
      { q: { zh: '收费吗？', en: 'Does it cost anything?' }, a: { zh: '不收费，也没有广告。', en: 'No fees and no ads.' } },
    ],
  },
  {
    slug: 'phone-remote',
    title: { zh: '用手机当遥控器翻敬拜歌词：免费投屏遥控', en: 'Use Your Phone as a Worship Lyrics Remote' },
    desc: { zh: '敬拜时用手机翻歌词：输遥控码就连上大屏，看现在和下一段提词，翻页、黑屏、跳歌，免费、免安装。', en: 'Move worship lyrics from your phone: enter a code to connect to the big screen, see what’s now and next, move, blank and jump between songs. Free, nothing to install.' },
    h1: { zh: '手机当遥控器：带敬拜的人自己翻歌词', en: 'Your phone as the remote: lead and move the lyrics yourself' },
    lead: { zh: '用手机投屏镜像时，电视和手机是同一个画面，带敬拜的人看不到下一段。唱到的遥控页把「现在」和「下一段」分开显示，翻页、黑屏、跳到下一首都在手机上点。', en: 'With screen mirroring the TV and phone show the same thing, so the leader can’t see what’s coming. TovCore’s remote shows “now” and “next” separately, and lets you move, blank, or jump to the next song from your phone.' },
    blocks: [
      {
        h: { zh: '怎么连上', en: 'How to connect' },
        list: [
          { zh: '大屏（接投影 / 电视的电脑）打开歌单，点「投屏」→「开始投屏」，角落会显示数字遥控码和二维码。', en: 'On the big screen, open the playlist and press Present → Start. A numeric code and QR code appear.' },
          { zh: '手机打开 tovcore.com/r 输入遥控码，输满自动连上；或者用相机扫二维码。App 里「歌单」页也有「遥控器」入口。', en: 'On your phone open tovcore.com/r and type the code — it connects as soon as you enter 4 digits — or scan the QR code. The apps have a Remote button on the Playlists tab.' },
          { zh: '连上后：「下一段 ▶」「◀ 上一段」翻页；「黑屏」让大屏先变黑、再点恢复；点歌名直接跳到那首开头。', en: 'Then: Next ▶ / ◀ Back to move; Blank to black out the screen (tap again to restore); tap a song title to jump to it.' },
        ],
      },
      {
        h: { zh: '几点细节', en: 'Good to know' },
        list: [
          { zh: '手机和大屏不用连同一个 Wi-Fi，都能上网就行。', en: 'Phone and screen don’t need the same Wi-Fi — just internet.' },
          { zh: '遥控时手机屏幕保持常亮，不会中途锁屏。', en: 'Your phone stays awake while it’s the remote.' },
          { zh: '手机遥控要先登录（歌单公开后才有遥控码）；不登录时可以在电脑上用键盘或鼠标翻页。', en: 'The phone remote needs you to sign in (the playlist must be public to get a code); without signing in, use the keyboard or mouse on the computer.' },
        ],
      },
    ],
    faq: [
      { q: { zh: '要装遥控 App 吗？', en: 'Do I need a remote app?' }, a: { zh: '不用。任何手机浏览器打开 tovcore.com/r 就行；装了唱到 App 也可以从「歌单」页进。', en: 'No. Any phone browser works at tovcore.com/r; the TovCore app has it on the Playlists tab too.' } },
      { q: { zh: '连不上怎么办？', en: 'It won’t connect — what now?' }, a: { zh: '确认大屏开着投屏页、遥控码没输错；遥控码每次打开投屏页都会换，按大屏上现在显示的输。', en: 'Make sure the Present page is open on the big screen and the code is right; the code changes each time the page opens, so use the one shown now.' } },
      { q: { zh: '几个人能同时遥控吗？', en: 'Can more than one phone control it?' }, a: { zh: '可以，几台手机输同一个遥控码都能翻页，画面同步。', en: 'Yes — several phones can enter the same code and stay in sync.' } },
    ],
  },
  {
    slug: 'no-ppt',
    title: { zh: '敬拜歌词投影不用再做 PPT：歌单自动分屏投屏', en: 'Worship Lyrics Without Making Slides' },
    desc: { zh: '不用每周复制歌词做 PPT：选好歌单，歌词自动一段一屏、副歌高亮、字号一键调，直接投到投影或电视。免费。', en: 'Stop building lyric slides every week: pick a set and the lyrics are split one section per screen, chorus highlighted, text size adjustable, ready for the projector or TV. Free.' },
    h1: { zh: '敬拜歌词投影，不用再做 PPT', en: 'Project worship lyrics without making slides' },
    lead: { zh: '每周找歌词、复制粘贴、排版、调字号、对顺序……做一份敬拜 PPT 常常要一个多小时。在唱到选好歌单，歌词自动排好屏，点「投屏」就上大屏。', en: 'Finding lyrics, pasting, formatting, resizing, re-ordering — a weekly worship slide deck can take an hour or more. On TovCore, pick your set and the slides are laid out for you; press Present and you’re on screen.' },
    blocks: [
      {
        h: { zh: '自动帮你做好的', en: 'Done for you' },
        list: [
          { zh: '自动分屏：每首先一屏歌名，再一段一屏；超过 6 行的段平均切开，不会挤在一屏。', en: 'Automatic layout: a title screen per song, then one section per screen; long sections are split evenly.' },
          { zh: '副歌高亮：标了副歌的段整屏用强调色，一眼就看出来。', en: 'Chorus highlight: chorus sections use the accent colour.' },
          { zh: '字号一键调：投屏时按 + − 放大缩小，后排也看得清。', en: 'Text size on the fly: press + / − while presenting so the back row can read it.' },
          { zh: '背景自动换：每首一套深色流动背景，切歌淡入淡出；也能固定自己选的。', en: 'Automatic backgrounds per song with a cross-fade, or fix your own.' },
          { zh: '顺序随时改：在歌单里调顺序，投屏跟着变，不用重做。', en: 'Change the order any time in the playlist — nothing to rebuild.' },
        ],
      },
      STEPS,
    ],
    faq: [
      { q: { zh: '能导出 PPT 文件吗？', en: 'Can I export a PowerPoint file?' }, a: { zh: '可以。打开歌单的歌词本页，点「下载 PPT」，会生成 16:9 黑底白字的 .pptx：每首先一页歌名，再一段一页。没有歌词的歌只有歌名页。不想用 PPT 的话，网页投屏打开就能用，也可以用歌词本打印。', en: 'Yes. Open the playlist’s lyrics book and press Download PPT for a 16:9 black-and-white .pptx: a title slide per song, then one section per slide. Songs without lyrics only get a title slide. You can also skip PowerPoint and present from the browser, or print the lyrics book.' } },
      { q: { zh: '歌词写错了能改吗？', en: 'Can I fix a lyric mistake?' }, a: { zh: '可以，在歌曲页发布更正后的歌词，投屏会用大家支持最多的版本。', en: 'Yes — publish corrected lyrics on the song page; projection uses the most-supported version.' } },
      { q: { zh: '收费吗？', en: 'Does it cost anything?' }, a: { zh: '不收费，也没有广告。', en: 'No fees and no ads.' } },
    ],
  },
];

export const pagePath = (p: ProjectorPage) => (p.slug ? `/projector/${p.slug}/` : '/projector/');
