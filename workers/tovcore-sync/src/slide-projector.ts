/**
 * 投屏页 HTML（D-543 追加四·效果库，2026-12-27 JOSHUA 定）：
 * 北美大教会整面 LED 墙式大动态——大面积色块流动 / 大光束摆动 / 大几何形变 / 光轨穿行，
 * 形态明显不同（极光家族 E05/E20–E24、笔触家族 E18/E25–E29，E15 几何隧道太晃已撤；全库元素放大数量减少，主体占屏 40–80%），
 * 切歌一眼感觉换了歌。快歌 Fast 大动态、慢歌 Slow、经文/结尾纯黑极简最安静。
 * 底线：中央歌词带压暗层保可读、白字软阴影、无 backdrop-filter（不用重 blur）、
 * canvas + DPR 上限 1.5、低性能降级（粒子/形状减半）、prefers-reduced-motion 静态代表画面。
 * 翻页文字淡入淡出约 400ms；换歌效果交叉淡化约 3 秒（形态+颜色一起换，可感知）。
 * 速度（2026-12-27 JOSHUA「太快太闪的要放慢」）：绘制时间按档缩放，快 0.45 / 中 0.62 /
 * 慢 0.82，亮度脉冲幅度压低——背景是氛围不是表演，快歌也不闪不跳。
 */
import { SLIDE_THEMES, themeOf } from './slide-themes.ts';
import { GROUP_CONTROLS_CSS, groupControlsHtml, groupControlsJs } from './group-projector.ts';
import type { GroupDeckSong, PlaybackOptions } from './group-sources.ts';
import type { PptxSlide } from './pptx.ts';
import { GOLDEN_VERSES, homeReminders, prePagesEnabled, type PrePagesConfig } from './pre-pages.ts';

export interface ProjectorDeck {
  title: string;
  theme: string;
  slides: Array<PptxSlide & { prePage?: string }>; // 旧 deck 可能混有聚会前页，渲染时剥离成首页
  groupSongs?: GroupDeckSong[];
  playback?: PlaybackOptions;
  prePages?: PrePagesConfig;
}

export function projectorHtml(deck: ProjectorDeck): string {
  // 首页与诗歌分离（D-545 追加三）：诗歌屏序只含标题/经文/歌词，聚会前是独立首页模式
  const songSlides = deck.slides.filter((x) => !x.prePage);
  const homeOn = prePagesEnabled(deck.prePages);
  const homeCfg = {
    enabled: homeOn,
    verses: !!(deck.prePages && deck.prePages.verses),
    reminders: deck.prePages ? homeReminders(deck.prePages, deck.title) : [],
    title: deck.title,
  };
  const data = JSON.stringify(songSlides).replace(/</g, '\\u003c');
  const themes = JSON.stringify(SLIDE_THEMES);
  const title = deck.title.replace(/[<>&"]/g, '');
  const first = themeOf(homeOn ? 'aurora' : songSlides[0]?.theme || deck.theme);
  const group = deck.groupSongs?.length ? deck.groupSongs : null;
  return `<!doctype html>
<html lang="zh-Hans"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · TovCore 投屏</title>
<style>
html,body{margin:0;height:100%;background:#${first.base};color:#${first.fg};
font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif;overflow:hidden}
#bg{position:fixed;inset:0;width:100%;height:100%}
#stage{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;
text-align:center;padding:11vh 12.5vw;box-sizing:border-box;cursor:pointer;user-select:none;
transition:opacity .4s ease}
#stage.fade{opacity:0}
#main{font-size:clamp(36px,10.2vmin,135px);line-height:1.5;font-weight:600;white-space:pre-line;
text-shadow:0 2px 18px rgba(0,0,0,.55),0 1px 4px rgba(0,0,0,.6)}
#main.title{font-size:clamp(48px,11.5vmin,155px);font-weight:700}
#sub{margin-top:3vh;font-size:clamp(18px,3.2vmin,40px);opacity:.65;text-shadow:0 1px 8px rgba(0,0,0,.5)}
#card{display:contents}
#stage.scroll{justify-content:flex-start;overflow-y:auto}
/* 首页经文页（D-545 追加三，JOSHUA「聚会提醒页与诗歌页是混在一起的」）：独立首页模式，
   不是诗歌屏序的一页。金句居中卡片收束不占满屏（卡片约屏宽 62%、高约 50%，文字区 55% 宽，
   背景极光大面积可见）；安静/关手机/欢迎与经文分开整屏轮换；按键/点击才进诗歌 */
#home{position:fixed;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;
padding:9vh 19vw 13vh;box-sizing:border-box;text-align:center;cursor:pointer;user-select:none;z-index:3;
transition:opacity .4s ease}
body.home-mode #home{display:flex}
body.home-mode #stage,body.home-mode #credit,body.home-mode #gbar,body.home-mode #ytbox{display:none!important}
#home.fade{opacity:0}
/* 版式定版（JOSHUA「不要写聚会前其它的备注语，也不要底色框，就是安静的一个经文不断的展示的状态」）：
   无备注文字、无卡片底色无边框，经文直接安静地在背景上轮换 */
#home-card{display:flex;flex-direction:column;align-items:center;justify-content:center;
width:62vw;max-height:52vh;box-sizing:border-box;text-align:center}
#home-verse{line-height:1.65;font-weight:600;white-space:pre-line;
text-shadow:0 2px 18px rgba(0,0,0,.55),0 1px 4px rgba(0,0,0,.6)}
#home-ref{margin-top:2.6vh;font-size:clamp(15px,2.4vmin,30px);opacity:.75}
#home-remind{display:none}
/* 无按钮无提示（JOSHUA 定：不需要按钮，这类不需要出现）：方向键/空格/点击画面进诗歌，
   控制条平时隐藏、鼠标移到底部才出现，回首页同理；画面纯净只有经文 */
body #bar{opacity:0;transition:opacity .3s ease}
body #bar:hover,body #bar.awake{opacity:.85}
/* 退出全屏键（JOSHUA 2026-12-27 iPhone 找不到退出）：全屏/伪全屏时触摸画面浮现，数秒淡出 */
#fs-exit{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));right:calc(10px + env(safe-area-inset-right,0px));z-index:9;
min-height:44px;padding:8px 16px;border-radius:999px;background:rgba(0,0,0,.55);color:#fff;font-weight:600;
opacity:0;pointer-events:none;transition:opacity .3s ease}
#fs-exit.on{opacity:1;pointer-events:auto}
#credit{position:fixed;left:0;right:0;bottom:46px;text-align:center;font-size:12px;opacity:.45;padding:0 5vw}
#bar{position:fixed;left:0;right:0;bottom:0;display:flex;flex-wrap:nowrap;justify-content:space-between;align-items:center;gap:12px;
padding:10px 16px;font-size:14px;opacity:.55}
#bar .hint{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
#count{white-space:nowrap;flex:0 0 auto}
#bar .btns{display:flex;flex-wrap:nowrap;gap:8px;flex:0 0 auto}
#bar .btns button{white-space:nowrap}
@media (max-width:480px){#bar{padding:8px 10px;gap:8px;font-size:13px}#bar .hint{display:none}#bar .btns button{padding:5px 10px;font-size:13px}}
button{background:none;border:1px solid currentColor;color:inherit;border-radius:8px;padding:6px 14px;font-size:14px;cursor:pointer}
@media (prefers-reduced-motion: reduce){#stage{transition:none}}${group ? GROUP_CONTROLS_CSS : ''}
</style></head><body${deck.playback?.mode === 'video' && group ? ' class="video-mode"' : ''}>
<canvas id="bg"></canvas>
<div id="stage"${group ? ' style="padding-bottom:16vh"' : ''}><div id="card"><div id="main"></div><div id="sub"></div></div></div>
<div id="home"><div id="home-card"><div id="home-verse"></div><div id="home-ref"></div></div>
<div id="home-remind"></div></div>
<div id="credit"></div>
<div id="bar"><span class="hint">${group ? 'TovCore 小组诗歌 · 歌词投屏+播放控制（P 播放/暂停）' : 'TovCore 投影片 · 方向键/点击翻页'}</span><span id="count"></span>
<span class="btns"><button id="homebtn" type="button" hidden>回首页</button> <button id="fs" type="button">全屏</button></span></div>
<button id="fs-exit" type="button" hidden>✕ 退出全屏</button>
${group ? groupControlsHtml() : ''}
<script>
var slides=${data},themes=${themes},i=0;
// ── 竖屏一首一页（2026-12-31 JOSHUA「竖屏通常就是手机看，整屏来看更好，不需要分屏，一首歌通常一页就好，像这个是一屏，也不要闪的」）──
// 竖屏窄屏（手机看）自动把同一首合并成一页：歌名+副标题在顶、全篇歌词段间空行，翻页按首走；
// 背景只画一帧静态图不闪。横屏/桌面/TV 保持一段一屏 + 动态效果；小组视频版 deck 不合并。
var hasGroup=${group ? 'true' : 'false'};
var groups=[],gi=0,portraitMode=false;
function buildGroups(){groups=[];var cur=null;
  for(var k=0;k<slides.length;k++){var s=slides[k];
    if(s.kind==='title'||!cur){cur={start:k,title:s.kind==='title'?(s.title||''):'',subtitle:s.kind==='title'?(s.subtitle||''):'',theme:s.theme,footer:s.footer||'',stanzas:[]};groups.push(cur);}
    if(s.kind!=='title'){var ls=(s.lines&&s.lines.length)?s.lines:(s.title?[s.title]:[]);if(ls.length)cur.stanzas.push(ls);if(!cur.footer&&s.footer)cur.footer=s.footer;}
  }
}
function isPortraitNarrow(){return !hasGroup&&window.innerHeight>window.innerWidth&&window.innerWidth<=640;}
function pageLines(g){var out=[];if(g.title)out.push(g.title);
  for(var a=0;a<g.stanzas.length;a++){if(out.length)out.push('');for(var b=0;b<g.stanzas[a].length;b++)out.push(g.stanzas[a][b]);}
  return out;}
function syncMode(){var p=isPortraitNarrow();
  if(p===portraitMode)return;
  if(p){gi=0;for(var k=0;k<groups.length;k++){if(i>=groups[k].start)gi=k;}portraitMode=true;render();}
  else{portraitMode=false;if(groups[gi])i=groups[gi].start;render();if(!animOff())requestAnimationFrame(frame);}
}
buildGroups();portraitMode=isPortraitNarrow();
function animOff(){return reduced||portraitMode;}
var main=document.getElementById('main'),sub=document.getElementById('sub'),count=document.getElementById('count'),credit=document.getElementById('credit'),stage=document.getElementById('stage');
// ── 效果库大动态：形态分发绘制，中央压暗保歌词可读 ──
var cv=document.getElementById('bg'),ctx=cv.getContext('2d');
var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
var lowPower=(navigator.hardwareConcurrency&&navigator.hardwareConcurrency<=2)||(navigator.deviceMemory&&navigator.deviceMemory<=2);
var Q=lowPower?.55:1; // 低性能降级：粒子/形状数量系数
var W=0,H=0,dust=[],cur=null,target=null,prevFx=null,mix=1,boost=1,boostTarget=1;
function hexRgb(h){return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];}
function rgba(h,a){var c=hexRgb(h);return 'rgba('+c[0]+','+c[1]+','+c[2]+','+a+')';}
function lerpColor(a,b,t){var x=hexRgb(a),y=hexRgb(b);return 'rgb('+x.map(function(v,k){return Math.round(v+(y[k]-v)*t);}).join(',')+')';}
function resize(){var dpr=Math.min(window.devicePixelRatio||1,1.5);W=window.innerWidth;H=window.innerHeight;
cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);if(animOff())draw(14000);}
function seedDust(n){dust=[];for(var k=0;k<n;k++){var big=Math.random()<.18;
dust.push({x:Math.random(),y:Math.random(),r:big?2.6+Math.random()*3.4:.7+Math.random()*2.2,
v:.00001+Math.random()*.00003,ph:Math.random()*6.28,big:big,sw:.5+Math.random()});}}
function glow(x,y,r,color,alpha){var g=ctx.createRadialGradient(x,y,0,x,y,r);
g.addColorStop(0,color);g.addColorStop(1,'rgba(0,0,0,0)');ctx.globalAlpha=Math.max(0,Math.min(1,alpha));ctx.fillStyle=g;
ctx.fillRect(x-r,y-r,r*2,r*2);ctx.globalAlpha=1;}
// 大面积色块流动：三团巨型光晕大范围 Lissajous 移动（北美 LED 墙式）
function bigBlobs(t,th,alpha,amp,spd){
  var R=Math.max(W,H),b=.5+.5*Math.sin(t*.0004*spd);
  ctx.globalCompositeOperation='lighter';
  glow(W*(.22+amp*Math.sin(t*.00021*spd)),H*(.18+amp*.8*Math.cos(t*.00017*spd)),R*.98,rgba(th.glow,1),(.7+.14*b)*alpha*boost);
  glow(W*(.8-amp*Math.sin(t*.00019*spd+2)),H*(.3+amp*Math.sin(t*.00023*spd+1)),R*.92,rgba(th.glow2,1),(.58+.15*(1-b))*alpha*boost);
  glow(W*(.5+amp*1.3*Math.sin(t*.00013*spd+4)),H*1.05,R*.95,rgba(th.accent,1),(.4+.1*b)*alpha*boost);
  ctx.globalCompositeOperation='source-over';
}
function particles(t,th,alpha,mode){
  if(!th.particles)return;
  for(var k=0;k<dust.length;k++){var d=dust[k];
    var y=((d.y-t*d.v*th.speed)%1+1)%1;
    var x=d.x+.035*d.sw*Math.sin(t*.00035+d.ph);
    var tw=.5+.5*Math.sin(t*.00045+d.ph*3);
    if(mode==='ember'){ctx.fillStyle=tw>.6?'#FDBA4C':'#F97316';ctx.globalAlpha=Math.min(.95,(.55+.35*tw)*alpha*boost);}
    else if(mode==='star'){ctx.fillStyle='#fff';ctx.globalAlpha=Math.min(.95,(d.big?.5+.35*tw:.4+.3*tw)*alpha*boost);}
    else{ctx.fillStyle='#fff';ctx.globalAlpha=Math.min(.8,(d.big?.08+.14*tw:.18+.42*tw)*alpha*boost);}
    ctx.beginPath();ctx.arc(x*W,y*H,d.r*(mode==='ember'?2.6:1),0,6.283);ctx.fill();}
  ctx.globalAlpha=1;
}
function drawStardust(t,th,a){ // 星尘深空：星云色块 + 斜星云带 + 星尘闪烁 + 流星光轨
  bigBlobs(t,th,a,.2,.8);
  ctx.save();ctx.translate(W/2,H/2);ctx.rotate(-.42);
  var g=ctx.createLinearGradient(-W*.7,0,W*.7,0);
  g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(.5,rgba(th.accent,.34*a*boost));g.addColorStop(1,'rgba(0,0,0,0)');
  ctx.globalCompositeOperation='lighter';ctx.fillStyle=g;
  ctx.fillRect(-W*.7,-H*(.1+.05*Math.sin(t*.0002)),W*1.4,H*.24);ctx.restore();
  ctx.globalCompositeOperation='source-over';
  particles(t,th,a,'star');
  var cyc=(t%9000)/9000; // 每 9 秒一道流星光轨斜穿
  if(cyc<.16&&!reduced){var p=cyc/.16,sx=W*(.15+.7*p),sy=H*(.08+.34*p);
    var lg=ctx.createLinearGradient(sx-W*.16,sy-H*.08,sx,sy);
    lg.addColorStop(0,'rgba(255,255,255,0)');lg.addColorStop(1,'rgba(255,255,255,'+(.85*a)+')');
    ctx.strokeStyle=lg;ctx.lineWidth=2.6;ctx.beginPath();ctx.moveTo(sx-W*.16,sy-H*.08);ctx.lineTo(sx,sy);ctx.stroke();}
}
function beam(x,ang,color,alpha,bw){
  ctx.save();ctx.translate(x,-H*.12);ctx.rotate(ang);
  var g=ctx.createLinearGradient(-bw/2,0,bw/2,0);
  g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(.5,color);g.addColorStop(1,'rgba(0,0,0,0)');
  ctx.globalAlpha=Math.max(0,Math.min(1,alpha));ctx.globalCompositeOperation='lighter';ctx.fillStyle=g;
  ctx.fillRect(-bw/2,0,bw,H*1.45);ctx.restore();ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
}
function drawBeams(t,th,a){ // 光束扫射：五道宽光束大角度摆动 + 底部晨光大色块
  glow(W/2,H*1.08,Math.max(W,H)*.85,rgba(th.glow2,1),.55*a*boost);
  var n=Math.max(3,Math.round(4*Q));
  for(var k=0;k<n;k++){var fx=.1+.8*(n===1?.5:k/(n-1));
    var ang=(fx-.5)*.95+.34*Math.sin(t*.00034+k*1.35);
    beam(W*fx,ang,rgba(k%2?th.glow2:th.accent,1),(.36+.07*Math.sin(t*.00022+k*2))*a*boost,W*(.24+.06*Math.sin(t*.0004+k)));}
}
function drawWater(t,th,a){ // 水波荡漾：多层波纹带横向流动起伏 + 高光线
  bigBlobs(t,th,a*.7,.16,.7);
  var layers=Math.max(3,Math.round(4*Q));
  for(var L=0;L<layers;L++){
    var baseY=H*(.24+.19*L),amp=H*(.06+.02*L),sp=(L%2?-1:1)*(.00032+.00007*L);
    ctx.beginPath();ctx.moveTo(0,H);
    for(var x=0;x<=W;x+=Math.max(14,W/56)){
      var y=baseY+amp*Math.sin(x/W*6.28*(1.4+L*.35)+t*sp*6.28+L*1.7)+amp*.5*Math.sin(x/W*12.56-t*sp*4.4);
      ctx.lineTo(x,y);}
    ctx.lineTo(W,H);ctx.closePath();
    ctx.fillStyle=rgba(L%2?th.glow2:th.glow,(.16+.05*L)*a*boost);ctx.fill();
    ctx.strokeStyle=rgba(th.accent,(.34-.03*L)*a*boost);ctx.lineWidth=5;ctx.stroke();}
}
function drawEmbers(t,th,a){ // 余烬上升：底部火光大呼吸 + 火星摇曳上升
  var b=.5+.5*Math.sin(t*.00038);
  ctx.globalCompositeOperation='lighter';
  glow(W*(.3+.12*Math.sin(t*.0003)),H*1.12,Math.max(W,H)*.8,rgba(th.glow2,1),(.68+.14*b)*a*boost);
  glow(W*(.74+.1*Math.cos(t*.00026)),H*1.16,Math.max(W,H)*.72,rgba(th.glow,1),(.72+.12*(1-b))*a*boost);
  glow(W/2,H*.96,Math.max(W,H)*.55,rgba(th.accent,1),(.36+.09*b)*a*boost);
  ctx.globalCompositeOperation='source-over';
  particles(t,th,a,'ember');
}
function drawAurora(t,th,a){ // 极光家族（E05/E20–E24）：两幅超大光幕波浪垂落，占屏大半
  bigBlobs(t,th,a*.55,.2,.7);
  var depth=th.id==='aurora-falls'?1.45:(th.id==='aurora-dawn'?.82:1.08);
  var bands=2;
  for(var B=0;B<bands;B++){
    var col=B===0?th.glow2:(B===1?th.accent:th.glow);
    ctx.beginPath();
    for(var x=0;x<=W;x+=Math.max(14,W/56)){
      var top=H*(-.04+.13*B)+H*.09*Math.sin(x/W*6.28*1.25+t*.0003+B*2.1);
      if(x===0)ctx.moveTo(x,top);else ctx.lineTo(x,top);}
    for(var x2=W;x2>=0;x2-=Math.max(14,W/56)){
      var bot=H*(.52*depth+.16*B)+H*.15*Math.sin(x2/W*6.28*1.05-t*.00024+B*1.4);
      ctx.lineTo(x2,bot);}
    ctx.closePath();
    var g=ctx.createLinearGradient(0,0,0,H*.85);
    g.addColorStop(0,rgba(col,.5*a*boost));g.addColorStop(1,rgba(col,0));
    ctx.globalCompositeOperation='lighter';ctx.fillStyle=g;ctx.fill();
    ctx.globalCompositeOperation='source-over';}
  
}
function drawNeon(t,th,a){ // 霓虹抽象：电蓝品红大色块快流 + 斜光轨穿行
  bigBlobs(t,th,a,.34,2.1);
  var trails=3;
  ctx.globalCompositeOperation='lighter';
  for(var k=0;k<trails;k++){
    var p=((t*.00011*(1+k*.23)+k*.37)%1.3)-.15;
    var sx=W*p,sy=H*(.12+.13*k)+H*.06*Math.sin(t*.0006+k*2);
    var len=W*.48,lg=ctx.createLinearGradient(sx-len,sy+H*.1,sx,sy);
    var col=k%3===0?th.accent:(k%3===1?th.glow2:th.glow);
    lg.addColorStop(0,rgba(col,0));lg.addColorStop(1,rgba(col,.6*a*boost));
    ctx.strokeStyle=lg;ctx.lineWidth=30;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(sx-len,sy+H*.1);ctx.lineTo(sx,sy);ctx.stroke();}
  ctx.globalCompositeOperation='source-over';
}
function poly(cx,cy,r,sides,rot){
  ctx.beginPath();
  for(var k=0;k<sides;k++){var ang=rot+k/sides*6.283;
    var x=cx+r*Math.cos(ang),y=cy+r*Math.sin(ang);
    if(k===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}
  ctx.closePath();
}
function drawGeometric(t,th,a){ // 几何多边形：大形旋转漂移缩放，金蓝交错
  bigBlobs(t,th,a*.6,.22,1.2);
  var shapes=[
    {x:.14,y:.22,r:.34,s:3,c:th.glow2,sp:.00024,ph:0},
    {x:.86,y:.18,r:.38,s:6,c:th.glow,sp:-.00019,ph:2},
    {x:.8,y:.86,r:.42,s:3,c:th.accent,sp:.00021,ph:4},
    {x:.12,y:.88,r:.36,s:4,c:th.glow,sp:-.00026,ph:1},
    {x:.52,y:.06,r:.26,s:6,c:th.glow2,sp:.0003,ph:3}];
  var n=Math.max(3,Math.round(shapes.length*Q));
  for(var k=0;k<n;k++){var s=shapes[k];
    var cx=W*(s.x+.07*Math.sin(t*.00028+s.ph)),cy=H*(s.y+.08*Math.cos(t*.00024+s.ph*1.3));
    var r=Math.max(W,H)*s.r*(.9+.14*Math.sin(t*.0002+s.ph));
    poly(cx,cy,r,s.s,t*s.sp+s.ph);
    ctx.fillStyle=rgba(s.c,.2*a*boost);ctx.fill();
    ctx.strokeStyle=rgba(s.c,.72*a*boost);ctx.lineWidth=7;ctx.stroke();}
}
function drawStainedGlass(t,th,a){ // 彩绘玻璃光：菱形窗格大面积明暗波浪流转
  var cols=[th.glow,th.glow2,th.accent,'B91C1C','0D9488','D97706','2563EB','9333EA'];
  var cw=W/3.6,ch=H/2.4;
  for(var gy=-1;gy<4;gy++)for(var gx=-1;gx<6;gx++){
    var cx=gx*cw+(gy%2?cw/2:0),cy=gy*ch;
    var wave=.5+.5*Math.sin(t*.00055-(gx+gy)*.85);
    var col=cols[Math.abs(gx*3+gy*5)%cols.length];
    ctx.beginPath();ctx.moveTo(cx,cy-ch*.62);ctx.lineTo(cx+cw*.56,cy);ctx.lineTo(cx,cy+ch*.62);ctx.lineTo(cx-cw*.56,cy);ctx.closePath();
    ctx.fillStyle=rgba(col,(.3+.26*wave)*a*boost);ctx.fill();
    ctx.strokeStyle='rgba(0,0,0,.55)';ctx.lineWidth=8;ctx.stroke();}
  glow(W*(.5+.3*Math.sin(t*.0002)),H*.16,Math.max(W,H)*.7,rgba(th.accent,1),.3*a*boost);
}
function drawBokeh(t,th,a){ // 大光斑：超大柔焦光圆缓慢漂移呼吸（大圆，不是小点）
  var cols=[th.glow,th.glow2,th.accent,th.glow2,th.glow,th.accent,th.glow];
  var n=Math.max(3,Math.round(5*Q));
  ctx.globalCompositeOperation='lighter';
  for(var k=0;k<n;k++){
    var ph=k*2.39,cx=W*(.5+.42*Math.sin(t*.00011+ph)),cy=H*(.5+.4*Math.cos(t*.00009+ph*1.31));
    var r=Math.max(W,H)*(.27+.08*Math.sin(t*.0003+ph))*(1+.12*Math.sin(t*.00045+ph*2));
    var g=ctx.createRadialGradient(cx,cy,0,cx,cy,r);
    g.addColorStop(0,rgba(cols[k],.5*a*boost));g.addColorStop(.62,rgba(cols[k],.26*a*boost));g.addColorStop(1,rgba(cols[k],0));
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(cx,cy,r,0,6.283);ctx.fill();
    ctx.strokeStyle=rgba(cols[k],.34*a*boost);ctx.lineWidth=Math.max(3,r*.045);
    ctx.beginPath();ctx.arc(cx,cy,r*.82,0,6.283);ctx.stroke();}
  ctx.globalCompositeOperation='source-over';
}
function blobPath(cx,cy,r,t,ph){ // 大团翻涌的有机轮廓（墨云/云团共用）
  ctx.beginPath();
  for(var k=0;k<=24;k++){var ang=k/24*6.283;
    var rr=r*(1+.24*Math.sin(ang*3+t*.00022+ph)+.14*Math.sin(ang*5-t*.00017+ph*2));
    var x=cx+rr*Math.cos(ang)*1.45,y=cy+rr*Math.sin(ang)*.72;
    if(k===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}
  ctx.closePath();
}
function drawInkFlow(t,th,a){ // 墨流：深靛青墨云大团翻涌扩散
  bigBlobs(t,th,a*.5,.16,.55);
  var cols=[th.glow,th.glow2,th.glow,th.accent,th.glow2];
  var n=Math.max(3,Math.round(4*Q));
  for(var k=0;k<n;k++){var ph=k*1.97;
    var cx=W*(.5+.36*Math.sin(t*.0001+ph)),cy=H*(.5+.34*Math.cos(t*.00013+ph*1.4));
    var r=Math.max(W,H)*(.44+.07*Math.sin(t*.0002+ph));
    blobPath(cx,cy,r,t,ph);
    var g=ctx.createRadialGradient(cx,cy,0,cx,cy,r*1.5);
    g.addColorStop(0,rgba(cols[k],.62*a*boost));g.addColorStop(1,rgba(cols[k],0));
    ctx.fillStyle=g;ctx.fill();}
}
function drawWaterfall(t,th,a){ // 瀑布光：大光幕自上倾泻下落 + 底部光雾
  var bands=Math.max(3,Math.round(4*Q));
  ctx.globalCompositeOperation='lighter';
  for(var k=0;k<bands;k++){
    var bx=W*(k+.5)/bands+W*.03*Math.sin(t*.0004+k*2),bw=W*(.26+.04*Math.sin(t*.0003+k));
    var g=ctx.createLinearGradient(bx-bw/2,0,bx+bw/2,0);
    var col=k%2?th.glow2:th.glow;
    g.addColorStop(0,rgba(col,0));g.addColorStop(.5,rgba(col,.42*a*boost));g.addColorStop(1,rgba(col,0));
    ctx.fillStyle=g;ctx.fillRect(bx-bw/2,0,bw,H);
    var fall=((t*.00022*(1+k*.14)+k*.29)%1.25)-.12; // 亮段沿光幕下落
    var fy=H*fall,fh=H*.34;
    var fg=ctx.createLinearGradient(0,fy-fh/2,0,fy+fh/2);
    fg.addColorStop(0,rgba(th.accent,0));fg.addColorStop(.5,rgba(th.accent,.55*a*boost));fg.addColorStop(1,rgba(th.accent,0));
    ctx.fillStyle=fg;ctx.fillRect(bx-bw*.34,fy-fh/2,bw*.68,fh);}
  glow(W/2,H*1.1,Math.max(W,H)*.85,rgba(th.glow2,1),.5*a*boost);
  ctx.globalCompositeOperation='source-over';
}
function drawCrossLight(t,th,a){ // 十字光：大十字光晕居中 + 放射光，克制庄严（圣餐/受难日）
  var cx=W/2,cy=H*.46,b=.5+.5*Math.sin(t*.00035);
  ctx.globalCompositeOperation='lighter';
  glow(cx,cy,Math.max(W,H)*.72,rgba(th.glow2,1),(.4+.07*b)*a*boost);
  for(var k=0;k<12;k++){var ang=k/12*6.283+t*.00002; // 缓慢转动的放射光
    ctx.save();ctx.translate(cx,cy);ctx.rotate(ang);
    var rg=ctx.createLinearGradient(0,0,Math.max(W,H)*.62,0);
    rg.addColorStop(0,rgba(th.accent,.2*a*boost));rg.addColorStop(1,rgba(th.accent,0));
    ctx.fillStyle=rg;ctx.beginPath();ctx.moveTo(0,0);
    ctx.lineTo(Math.max(W,H)*.62,-H*.045);ctx.lineTo(Math.max(W,H)*.62,H*.045);ctx.closePath();ctx.fill();ctx.restore();}
  var vw=H*.045,vh=H*.92,hw=W*.34,hh=H*.045,hy=cy-H*.13; // 十字本体：横竖同粗、横杆在中心上方，比例合十字
  var vg=ctx.createLinearGradient(cx-vw,0,cx+vw,0);
  vg.addColorStop(0,rgba(th.accent,0));vg.addColorStop(.5,rgba(th.accent,.78*a*boost));vg.addColorStop(1,rgba(th.accent,0));
  ctx.fillStyle=vg;ctx.fillRect(cx-vw,cy-vh/2,vw*2,vh);
  var hg=ctx.createLinearGradient(0,hy-hh,0,hy+hh);
  hg.addColorStop(0,rgba(th.accent,0));hg.addColorStop(.5,rgba(th.accent,.72*a*boost));hg.addColorStop(1,rgba(th.accent,0));
  ctx.fillStyle=hg;ctx.fillRect(cx-hw/2,hy-hh,hw,hh*2);
  ctx.globalCompositeOperation='source-over';
}
function drawCandle(t,th,a){ // 烛光：底部一团暖晕摇曳呼吸（祷告/守夜）
  var flick=.94+.05*Math.sin(t*.0009)+.03*Math.sin(t*.0021+1.3);
  var cx=W*(.5+.012*Math.sin(t*.0011)),fy=H*.94;
  ctx.globalCompositeOperation='lighter';
  glow(cx,fy,Math.max(W,H)*.78,rgba(th.glow,1),.62*a*boost*flick);
  glow(cx,fy-H*.06,Math.max(W,H)*.44,rgba(th.glow2,1),.66*a*boost*flick);
  glow(cx,fy-H*.1,Math.max(W,H)*.2,rgba(th.accent,1),.8*a*boost*flick);
  var fh=H*.3*flick,fw=W*.045; // 大烛焰：泪滴形摇曳
  var fg=ctx.createLinearGradient(0,fy,0,fy-fh);
  fg.addColorStop(0,rgba(th.glow2,.9*a));fg.addColorStop(.55,rgba(th.accent,.85*a));fg.addColorStop(1,rgba(th.accent,0));
  ctx.fillStyle=fg;ctx.beginPath();
  ctx.moveTo(cx-fw,fy);
  ctx.quadraticCurveTo(cx-fw*1.15,fy-fh*.55,cx+W*.01*Math.sin(t*.0008),fy-fh);
  ctx.quadraticCurveTo(cx+fw*1.15,fy-fh*.55,cx+fw,fy);
  ctx.closePath();ctx.fill();
  ctx.globalCompositeOperation='source-over';
}
function drawDawnClouds(t,th,a){ // 云海晨光：大云层横移 + 地平线晨光
  var sky=ctx.createLinearGradient(0,0,0,H);
  sky.addColorStop(0,rgba(th.glow,.66*a));sky.addColorStop(.62,rgba(th.glow2,.4*a));sky.addColorStop(1,rgba(th.accent,.55*a));
  ctx.fillStyle=sky;ctx.fillRect(0,0,W,H);
  glow(W*(.5+.16*Math.sin(t*.00008)),H*1.02,Math.max(W,H)*.8,rgba(th.accent,1),.72*a*boost);
  var layers=Math.max(2,Math.round(3*Q));
  for(var L=0;L<layers;L++){
    var speed=(L+1)*.000012,off=((t*speed+L*.37)%1.6)-.3;
    var cy=H*(.2+.24*L),r=Math.max(W,H)*(.44+.07*L);
    for(var k=0;k<3;k++){
      var cx=W*((off+k*.52)%1.6-.3);
      blobPath(cx,cy,r,t*.6,L*2+k);
      ctx.fillStyle=rgba(L%2?th.glow:th.glow2,(.34+.08*L)*a*boost);ctx.fill();}}
}
function drawPrism(t,th,a){ // 棱镜光：白光入射左面→内部光路→右面出射点七色扇出，全程接上无断口
  bigBlobs(t,th,a*.45,.2,1.1);
  var px=W*.34,py=H*.52,pr=Math.min(W,H)*.34;
  var sway=.04*Math.sin(t*.00018);
  var ex=px-pr*.52,ey=py-pr*.1; // 入射点：左面上（apex→左下顶点 60% 处）
  var ox=px+pr*.476,oy=py-pr*.175; // 出射点：右面上（apex→右下顶点 55% 处）
  ctx.globalCompositeOperation='lighter';
  // 入射白光大带：左缘直达入射点，与内部光路同轴相接
  var bg=ctx.createLinearGradient(0,ey,ex,ey);
  bg.addColorStop(0,rgba(th.accent,0));bg.addColorStop(.55,rgba(th.accent,.55*a*boost));bg.addColorStop(1,rgba(th.accent,.9*a*boost));
  ctx.strokeStyle=bg;ctx.lineWidth=H*.075;ctx.lineCap='butt';
  ctx.beginPath();ctx.moveTo(-W*.02,ey);ctx.lineTo(ex,ey);ctx.stroke();
  // 内部光路：入射点→出射点，暖白大带（棱镜内连续不断）
  var ig=ctx.createLinearGradient(ex,ey,ox,oy);
  ig.addColorStop(0,rgba(th.accent,.85*a*boost));ig.addColorStop(1,rgba(th.accent,.8*a*boost));
  ctx.strokeStyle=ig;ctx.lineWidth=H*.06;
  ctx.beginPath();ctx.moveTo(ex,ey);ctx.lineTo(ox,oy);ctx.stroke();
  // 七色光谱：红橙黄绿青蓝紫，从出射点同一点扇出，紫光偏折最大在最下
  var hues=[0,30,55,125,190,240,275];
  for(var k=0;k<hues.length;k++){
    var ang=-.04+k*.095+sway,half=.05;
    var g=ctx.createLinearGradient(ox,oy,ox+Math.cos(ang)*W*.78,oy+Math.sin(ang)*W*.78);
    g.addColorStop(0,'hsl'+'a('+hues[k]+',95%,62%,'+(.66*a*boost)+')');
    g.addColorStop(1,'hsl'+'a('+hues[k]+',95%,62%,0)');
    ctx.fillStyle=g;ctx.beginPath();ctx.moveTo(ox,oy);
    ctx.lineTo(ox+Math.cos(ang-half)*W*.78,oy+Math.sin(ang-half)*W*.78);
    ctx.lineTo(ox+Math.cos(ang+half)*W*.78,oy+Math.sin(ang+half)*W*.78);
    ctx.closePath();ctx.fill();}
  ctx.globalCompositeOperation='source-over';
  // 棱镜本体压在光路接点上：半透明玻璃 + 亮边，接缝被玻璃面盖住
  poly(px,py,pr,3,-Math.PI/2);
  ctx.fillStyle=rgba(th.glow,.2*a*boost);ctx.fill();
  ctx.strokeStyle=rgba(th.accent,.9*a*boost);ctx.lineWidth=4;ctx.stroke();
}
function drawGoldenWave(t,th,a){ // 金波：金色大波浪带起伏横流
  glow(W/2,H*1.12,Math.max(W,H)*.85,rgba(th.glow2,1),.5*a*boost);
  var layers=Math.max(3,Math.round(4*Q)),cols=[th.glow,th.glow2,th.accent,th.glow2];
  for(var L=0;L<layers;L++){
    var baseY=H*(.18+.21*L),amp=H*(.08+.02*L),sp=(L%2?-1:1)*(.00042+.00008*L);
    ctx.beginPath();ctx.moveTo(0,H);
    for(var x=0;x<=W;x+=Math.max(14,W/56)){
      var y=baseY+amp*Math.sin(x/W*6.28*(1.1+L*.3)+t*sp*6.28+L*1.9);
      ctx.lineTo(x,y);}
    ctx.lineTo(W,H);ctx.closePath();
    var g=ctx.createLinearGradient(0,baseY-amp,0,H);
    g.addColorStop(0,rgba(cols[L],(.5-.05*L)*a*boost));g.addColorStop(1,rgba(cols[L],.08*a));
    ctx.fillStyle=g;ctx.fill();
    ctx.strokeStyle=rgba(th.accent,(.55-.07*L)*a*boost);ctx.lineWidth=6;ctx.stroke();}
}
function drawPainted(t,th,a){ // 笔触家族（E18/E25–E29）：四道超大笔触横抹整页，色系随效果
  var cols=th.id==='ink-wash'?[th.glow,th.accent,th.glow2,th.glow]
    :th.id==='watercolor'?[th.glow,th.glow2,th.accent,th.glow2]
    :[th.glow,th.glow2,th.accent,th.glow2];
  var n=Math.max(3,Math.round(4*Q));
  ctx.lineCap='round';
  for(var k=0;k<n;k++){
    var ph=k*1.73,y0=H*(.1+.26*k)+H*.05*Math.sin(t*.0003+ph);
    var sway=W*.1*Math.sin(t*.00026+ph*1.4);
    ctx.strokeStyle=rgba(cols[k%cols.length],.4*a*boost);
    ctx.lineWidth=H*((th.id==='impasto'?.26:.21)+.03*Math.sin(t*.0004+ph));
    ctx.beginPath();ctx.moveTo(-W*.08,y0);
    ctx.bezierCurveTo(W*.3+sway,y0-H*.22*Math.sin(ph+t*.0002),W*.68-sway,y0+H*.2*Math.cos(ph-t*.00018),W*1.08,y0-H*.06*Math.sin(ph*2+t*.00024));
    ctx.stroke();}
}
function drawQuiet(t,th,a){ // 纯黑极简 / 纯白：最安静
  if(th.dark){glow(W/2,H*.06,Math.max(W,H)*.6,rgba(th.glow2,1),.5*a);}
  else bigBlobs(t,th,a*.5,.14,.6);
}
var DRAW={'stardust':drawStardust,'beams':drawBeams,'water':drawWater,'embers':drawEmbers,
'aurora':drawAurora,'neon':drawNeon,'geometric':drawGeometric,'stained-glass':drawStainedGlass,
'bokeh':drawBokeh,'ink-flow':drawInkFlow,'waterfall':drawWaterfall,'cross-light':drawCrossLight,
'candle':drawCandle,'dawn-clouds':drawDawnClouds,'prism':drawPrism,
'golden-wave':drawGoldenWave,'painted':drawPainted,
'aurora-emerald':drawAurora,'aurora-violet':drawAurora,'aurora-dawn':drawAurora,'aurora-deepsea':drawAurora,'aurora-falls':drawAurora,
'watercolor':drawPainted,'impasto':drawPainted,'ink-wash':drawPainted,'sunset-painted':drawPainted,'ocean-painted':drawPainted,
'pure-black':drawQuiet,'light':drawQuiet};
function paceFactor(th){return th.pace==='fast'?.45:(th.pace==='medium'?.62:.82);} // 全库放慢：快档约一半、中档放慢一档、慢档微慢
function draw(t){
  if(!cur)return;
  var th=target||cur;
  ctx.fillStyle=lerpColor(cur.base,th.base,mix);ctx.fillRect(0,0,W,H);
  var tt=reduced?14000:t;
  // 换歌交叉淡化：旧形态淡出、新形态淡入（约 2 秒，形态+颜色一起换）
  if(prevFx&&mix<1)(DRAW[prevFx.id]||drawQuiet)(tt*paceFactor(prevFx),prevFx,1-mix);
  (DRAW[th.id]||drawQuiet)(tt*paceFactor(th),th,mix<1?mix:1);
  // 中央歌词带压暗层：效果再大，歌词仍可读（北美底线）
  if(th.dark){var cg=ctx.createRadialGradient(W/2,H/2,0,W/2,H/2,Math.max(W,H)*.62);
    cg.addColorStop(0,'rgba(0,0,0,.42)');cg.addColorStop(.62,'rgba(0,0,0,.17)');cg.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=cg;ctx.fillRect(0,0,W,H);}
}
function frame(t){
  if(mix<1){mix=Math.min(1,mix+.0055);if(mix>=1){cur=target;prevFx=null;}} // 约 3 秒渐变（60fps），换歌风格变化可感但不闪
  boost+=(boostTarget-boost)*.025;
  draw(t||0);
  if(!animOff()&&!document.hidden)requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange',function(){if(!document.hidden&&!animOff())requestAnimationFrame(frame);});
window.addEventListener('resize',resize);
function setTheme(id){
  var th=themes[id]||themes['stardust'];
  if(!cur){cur=th;target=th;mix=1;seedDust(Math.round(th.particles*Q));resize();if(!animOff())requestAnimationFrame(frame);else draw(14000);return;}
  if(target&&target.id===th.id)return;
  prevFx=target;cur={base:cur.base};target=th;mix=0;
  seedDust(Math.round(th.particles*Q));
  document.body.style.background='#'+th.base;document.body.style.color='#'+th.fg;
  if(animOff()){cur=th;prevFx=null;mix=1;draw(14000);}
}
// ── 投影字号（2026-12-27 JOSHUA「全屏幕这样，中间的文字是投影的，太小了」
//    +「好像还是太小，但是也要防长句撑爆屏幕」+「太长，就自动断行或者缩小它？」）──
// 两者结合：短句大字；长句先在标点/语义处自动断行（canvas measureText 逐行实测宽度），
// 断行后仍超宽/超高再逐级缩小，字号下限 26px，保证不撑爆不裁切。
// 追加十四（JOSHUA「上面的文字大小，有点大了，现在的比例是中间80%吗」「黄金比例是75吗」）：
// 文字区收中间 75% 宽（左右各留 12.5%）、高约 78% 屏高，字号略收一档
// （≤2 行/标题 11.5vmin 约 124px@1080p、3–4 行 10.2vmin 约 110px、5–6 行 8.5vmin、>6 行 7.4vmin）。
var measureCtx=document.createElement('canvas').getContext('2d');
function textW(str,fs){measureCtx.font='600 '+fs+'px '+getComputedStyle(main).fontFamily;
  return measureCtx.measureText(str).width;}
function breakAt(str){
  var mid=str.length/2,best=-1,bestScore=1e9;
  for(var k=2;k<str.length-1;k++){
    var c=str.charAt(k-1),pen=null;
    if('，。；：、,.!?！？;:)）」』'.indexOf(c)>=0)pen=0;
    else if(c===' ')pen=1;
    else if('的了是在和与之'.indexOf(c)>=0)pen=3;
    if(pen===null)continue;
    var score=Math.abs(k-mid)*2+pen*4;
    if(score<bestScore){bestScore=score;best=k;}
  }
  return best;
}
function wrapLine(str,fs,maxW,out){
  if(textW(str,fs)<=maxW||str.length<=4){out.push(str);return;}
  var k=breakAt(str);
  if(k<0){k=Math.max(2,Math.floor(str.length/2));
    while(k>2&&textW(str.slice(0,k),fs)>maxW)k--;}
  wrapLine(str.slice(0,k).replace(/\\s+$/,''),fs,maxW,out);
  wrapLine(str.slice(k).replace(/^\\s+/,''),fs,maxW,out);
}
function fitMain(){
  stage.classList.remove('scroll');
  if(portraitMode&&groups[gi]){ // 竖屏一首一页：断行优先、逐级缩字，下限 16px（手机自看，非投影）
    var pl=pageLines(groups[gi]);
    main.style.lineHeight='1.42';stage.style.paddingTop='5vh';stage.style.paddingBottom='5vh';
    var fs2=Math.min(7.4*(Math.min(window.innerWidth,window.innerHeight)/100),100),wrapped2=pl,maxW2=window.innerWidth*.88;
    for(var it2=0;it2<10;it2++){
      wrapped2=[];
      for(var k2=0;k2<pl.length;k2++){if(pl[k2]===''){wrapped2.push('');continue;}wrapLine(pl[k2],fs2,maxW2,wrapped2);}
      var widest2=0;
      for(var r2=0;r2<wrapped2.length;r2++)widest2=Math.max(widest2,textW(wrapped2[r2],fs2));
      var byH2=window.innerHeight*.86/Math.max(1,wrapped2.length*1.42);
      var byW2=fs2*maxW2/Math.max(1,widest2);
      var next2=Math.min(fs2,byH2,byW2);
      if(next2>=fs2-.5||fs2<=16)break;
      fs2=Math.max(16,next2);
    }
    main.textContent=wrapped2.join('\\n');
    main.style.fontSize=Math.round(fs2)+'px';
    // 缩到下限仍放不下的超长歌：歌词区页内滚动，不裁歌词
    if(fs2<=16.5&&wrapped2.length*fs2*1.42>window.innerHeight*.88)stage.classList.add('scroll');
    return;
  }
  main.style.lineHeight='';stage.style.paddingTop='';stage.style.paddingBottom='';
  var s=slides[i];if(!s)return;
  var vmin=Math.min(window.innerWidth,window.innerHeight)/100;
  var lines=(s.kind==='title'||(s.prePage&&s.title))?[s.title||'']:(s.lines||[]); // 聚会前页标题不被 fitMain 用 lines 覆盖
  var n=Math.max(1,lines.length),base,cap;
  if(s.kind==='title'){base=11.5*vmin;cap=155;}
  else if(n<=2){base=11.5*vmin;cap=155;}
  else if(n<=4){base=10.2*vmin;cap=135;}
  else if(n<=6){base=8.5*vmin;cap=115;}
  else{base=7.4*vmin;cap=100;}
  var fs=Math.min(base,cap),wrapped=lines,maxW=window.innerWidth*.75;
  for(var it=0;it<8;it++){
    wrapped=[];
    for(var k=0;k<lines.length;k++)wrapLine(lines[k],fs,maxW,wrapped);
    var widest=0;
    for(var r=0;r<wrapped.length;r++)widest=Math.max(widest,textW(wrapped[r],fs));
    var byH=window.innerHeight*.78/(wrapped.length*1.5);
    if(document.body.classList.contains('video-mode')){ // 视频模式要给底部控制条让位：可用高度扣掉舞台底部留白，防横屏矮屏歌词顶出画面
      var pb=parseFloat(getComputedStyle(stage).paddingBottom)||0;
      byH=Math.min(byH,(window.innerHeight-pb)*.96/(wrapped.length*1.5));
    }
    var byW=fs*maxW/Math.max(1,widest);
    var next=Math.min(fs,byH,byW);
    if(next>=fs-.5||fs<=26)break;
    fs=Math.max(26,next);
  }
  main.textContent=wrapped.join('\\n');
  main.style.fontSize=Math.round(fs)+'px';
}
window.addEventListener('resize',fitMain);
window.addEventListener('resize',syncMode);
// ── 翻页：文字淡入淡出，背景不动 ──
var fading=false;
function render(){
  if(portraitMode&&groups[gi]){
    var g=groups[gi];
    boostTarget=1;
    setTheme(g.theme||'stardust');
    main.className='';main.textContent=pageLines(g).join('\\n');sub.textContent=g.subtitle||'';
    updateHomeBtn();
    fitMain();
    credit.textContent=g.footer||'';
    count.textContent=(gi+1)+' / '+groups.length;
    return;
  }
  var s=slides[i];
  boostTarget=s.kind==='title'?1.3:1;
  setTheme(s.theme||'stardust');
  if(s.kind==='title'){main.className='title';main.textContent=s.title||'';sub.textContent=s.subtitle||'';}
  else{main.className='';main.textContent=(s.lines||[]).join('\\n');sub.textContent=s.subtitle||'';}
  updateHomeBtn();
  fitMain();
  credit.textContent=s.footer||'';
  count.textContent=(i+1)+' / '+slides.length;
}
function show(){
  if(animOff()){render();return;}
  if(fading)return;fading=true;
  stage.classList.add('fade');
  setTimeout(function(){render();stage.classList.remove('fade');fading=false;},200);
}
function next(){if(homeMode){startWorship();return;}if(portraitMode){if(gi<groups.length-1){gi++;show();}return;}if(i<slides.length-1){i++;show();}}
function prev(){if(homeMode)return;if(portraitMode){if(gi>0){gi--;show();}else if(homeCfg.enabled)goHome();return;}if(i>0){i--;show();}else if(homeCfg.enabled)goHome();}
document.getElementById('stage').addEventListener('click',function(e){
  if(e.clientX<window.innerWidth*0.25)prev();else next();
});
document.addEventListener('keydown',function(e){
  if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown')next();
  else if(e.key==='ArrowLeft'||e.key==='PageUp')prev();
  else if(e.key==='Home'){if(homeCfg.enabled&&!homeMode)goHome();else{i=0;gi=0;show();}}
  else if(e.key==='Enter'&&homeMode)startWorship();
  else if(e.key==='End'){i=slides.length-1;gi=Math.max(0,groups.length-1);show();}
});
var tx=null;
document.addEventListener('touchstart',function(e){tx=e.touches[0].clientX;});
document.addEventListener('touchend',function(e){
  if(tx===null)return;var dx=e.changedTouches[0].clientX-tx;
  if(dx<-40)next();else if(dx>40)prev();tx=null;
});
// 全屏进出（iPhone Safari 不支持元素全屏：用伪全屏状态，同样有退出键；控制条触摸浮现，不只靠 hover）
var fsBtn=document.getElementById('fs'),fsExit=document.getElementById('fs-exit'),barEl=document.getElementById('bar'),pseudoFs=false,fsWakeTimer=null;
function fsOn(){return !!document.fullscreenElement||pseudoFs;}
function fsPaint(){fsBtn.textContent=fsOn()?'退出全屏':'全屏';fsExit.hidden=!fsOn();}
function fsWake(){barEl.classList.add('awake');if(fsOn())fsExit.classList.add('on');
  clearTimeout(fsWakeTimer);fsWakeTimer=setTimeout(function(){barEl.classList.remove('awake');fsExit.classList.remove('on');},3500);}
function fsToggle(){
  if(document.fullscreenElement){document.exitFullscreen&&document.exitFullscreen();}
  else if(pseudoFs){pseudoFs=false;}
  else if(document.documentElement.requestFullscreen){var p=document.documentElement.requestFullscreen();if(p&&p.catch)p.catch(function(){pseudoFs=true;fsPaint();fsWake();});}
  else pseudoFs=true;
  fsPaint();fsWake();
}
fsBtn.addEventListener('click',function(e){e.stopPropagation();fsToggle();});
fsExit.addEventListener('click',function(e){e.stopPropagation();if(fsOn())fsToggle();});
document.addEventListener('fullscreenchange',function(){fsPaint();fsWake();});
document.addEventListener('touchstart',fsWake,{passive:true});
document.addEventListener('mousemove',function(e){if(e.clientY>window.innerHeight-90)fsWake();});
${group ? groupControlsJs(group, deck.playback) : ''}
// ── 首页经文页（D-545 追加三）：独立首页模式，与诗歌屏序分离 ──
// 打开先首页：经文与提醒分开整屏轮换（JOSHUA「手机静音，这些在经文切换时，也展示一下，分开展示」）：
// 经文约 25 秒 → 手机静音单独一屏约 8 秒 → 经文 → 安静预备单独一屏…不自动进歌；
// 任意点击/空格/右键/Enter 进诗歌第一屏；诗歌页回首页按钮/第一屏再上一页/Home 键回首页。
var homeCfg=${JSON.stringify(homeCfg).replace(/</g, '\\u003c')};
var homeMode=!!homeCfg.enabled;
var verses=${JSON.stringify(GOLDEN_VERSES).replace(/</g, '\\u003c')},verseIdx=Math.floor(Date.now()/864e5)%verses.length,remindIdx=0,homePhase='verse',homeTimer=null;
var homeEl=document.getElementById('home'),homeVerse=document.getElementById('home-verse'),
homeRef=document.getElementById('home-ref'),homeRemind=document.getElementById('home-remind'),
homeBtn=document.getElementById('homebtn');
// 金句主源：AskBible 软件首页金句池接口（home-golden-v2）；取不到就用本地回退继续轮换
if(homeCfg.enabled&&homeCfg.verses){
  fetch('https://askbible.me/api/verse-stream?count=30&mode=random').then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(d&&d.ok&&d.verses&&d.verses.length){verses=d.verses.map(function(v){return{text:v.text,ref:v.ref};});verseIdx=0;if(homeMode)renderHome();}
  }).catch(function(){});
}
function fitHome(lines,baseVmin,capPx){
  var vmin=Math.min(window.innerWidth,window.innerHeight)/100;
  var fs=Math.min(baseVmin*vmin,capPx),wrapped=lines,maxW=window.innerWidth*.55;
  for(var it=0;it<8;it++){
    wrapped=[];
    for(var k=0;k<lines.length;k++)wrapLine(lines[k],fs,maxW,wrapped);
    var widest=0;
    for(var r=0;r<wrapped.length;r++)widest=Math.max(widest,textW(wrapped[r],fs));
    var byH=window.innerHeight*.38/(wrapped.length*1.65);
    var byW=fs*maxW/Math.max(1,widest);
    var next=Math.min(fs,byH,byW);
    if(next>=fs-.5||fs<=26)break;
    fs=Math.max(26,next);
  }
  homeVerse.textContent=wrapped.join('\\n');
  homeVerse.style.fontSize=Math.round(fs)+'px';
}
function homeRems(){var r=(homeCfg.reminders||[]).slice();r.sort(function(a,b){var o={phone:0,quiet:1,welcome:2};return (o[a.id]??3)-(o[b.id]??3);});return r;}
function renderHome(){
  var rems=homeRems();
  if(homeCfg.verses&&homePhase==='verse'){
    var v=verses[verseIdx%verses.length];
    homeRef.textContent='— '+v.ref;
    fitHome(v.text.split('\\n'),6.4,88);
  }else if(rems.length){ // 提醒单独整屏安静展示，无备注语无底色框无按钮
    var r2=rems[remindIdx%rems.length];
    homeRef.textContent=r2.lines.join(' · ');
    fitHome([r2.title],7.2,92);
  }else if(homeCfg.verses){
    var v2=verses[verseIdx%verses.length];
    homeRef.textContent='— '+v2.ref;
    fitHome(v2.text.split('\\n'),6.4,88);
  }
  homeRemind.textContent='';
  count.textContent='';
  updateHomeBtn();
}
function updateHomeBtn(){ if(homeBtn)homeBtn.hidden=!homeCfg.enabled||homeMode; }
function startWorship(){
  if(!homeMode)return;
  homeMode=false;clearTimeout(homeTimer);document.body.classList.remove('home-mode');
  i=0;gi=0;render();
}
function goHome(){
  if(!homeCfg.enabled||homeMode)return;
  homeMode=true;document.body.classList.add('home-mode');
  setTheme('aurora');renderHome();scheduleHome();
}
homeEl.addEventListener('click',function(){startWorship();});
if(homeBtn)homeBtn.addEventListener('click',function(e){e.stopPropagation();goHome();});
function scheduleHome(){
  clearTimeout(homeTimer);
  if(!homeMode)return;
  var rems=homeRems(),delay=(homeCfg.verses&&homePhase==='verse')?25000:8000;
  if(!homeCfg.verses&&rems.length<2)return;
  if(homeCfg.verses&&!rems.length&&verses.length<2)return;
  homeTimer=setTimeout(advanceHome,delay);
}
function advanceHome(){
  if(!homeMode)return;
  var rems=homeRems();
  if(homeCfg.verses&&rems.length){
    if(homePhase==='verse')homePhase='remind';
    else{homePhase='verse';verseIdx=(verseIdx+1)%verses.length;remindIdx=(remindIdx+1)%rems.length;}
  }else if(homeCfg.verses){verseIdx=(verseIdx+1)%verses.length;}
  else if(rems.length){remindIdx=(remindIdx+1)%rems.length;}
  homeEl.classList.add('fade');
  setTimeout(function(){renderHome();homeEl.classList.remove('fade');scheduleHome();},400);
}
window.addEventListener('resize',function(){if(homeMode)renderHome();});
if(homeMode){document.body.classList.add('home-mode');setTheme('aurora');renderHome();scheduleHome();}
else render();
</script></body></html>`;
}
