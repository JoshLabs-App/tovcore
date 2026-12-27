/**
 * 投屏页 HTML（D-543 追加四·效果库，2026-12-27 JOSHUA 定）：
 * 北美大教会整面 LED 墙式大动态——大面积色块流动 / 大光束摆动 / 大几何形变 / 光轨穿行，
 * 8 种形态明显不同（星尘深空/光束扫射/水波荡漾/余烬上升/极光光带/霓虹抽象/几何多边形/彩绘玻璃光），
 * 切歌一眼感觉换了歌。快歌 Fast 大动态、慢歌 Slow、经文/结尾纯黑极简最安静。
 * 底线：中央歌词带压暗层保可读、白字软阴影、无 backdrop-filter（不用重 blur）、
 * canvas + DPR 上限 1.5、低性能降级（粒子/形状减半）、prefers-reduced-motion 静态代表画面。
 * 翻页文字淡入淡出约 400ms；换歌效果交叉淡化约 2 秒（形态+颜色一起换，可感知）。
 */
import { SLIDE_THEMES, themeOf } from './slide-themes.ts';
import type { PptxSlide } from './pptx.ts';

export interface ProjectorDeck {
  title: string;
  theme: string;
  slides: PptxSlide[];
}

export function projectorHtml(deck: ProjectorDeck): string {
  const data = JSON.stringify(deck.slides).replace(/</g, '\\u003c');
  const themes = JSON.stringify(SLIDE_THEMES);
  const title = deck.title.replace(/[<>&"]/g, '');
  const first = themeOf(deck.slides[0]?.theme || deck.theme);
  return `<!doctype html>
<html lang="zh-Hans"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · TovCore 投屏</title>
<style>
html,body{margin:0;height:100%;background:#${first.base};color:#${first.fg};
font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif;overflow:hidden}
#bg{position:fixed;inset:0;width:100%;height:100%}
#stage{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;
text-align:center;padding:4vh 5vw;box-sizing:border-box;cursor:pointer;user-select:none;
transition:opacity .4s ease}
#stage.fade{opacity:0}
#main{font-size:clamp(28px,6.2vmin,72px);line-height:1.5;font-weight:600;white-space:pre-line;
text-shadow:0 2px 18px rgba(0,0,0,.55),0 1px 4px rgba(0,0,0,.6)}
#main.title{font-size:clamp(36px,8vmin,96px);font-weight:700}
#sub{margin-top:3vh;font-size:clamp(16px,2.6vmin,30px);opacity:.65;text-shadow:0 1px 8px rgba(0,0,0,.5)}
#credit{position:fixed;left:0;right:0;bottom:46px;text-align:center;font-size:12px;opacity:.45;padding:0 5vw}
#bar{position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:space-between;align-items:center;
padding:10px 16px;font-size:14px;opacity:.55}
button{background:none;border:1px solid currentColor;color:inherit;border-radius:8px;padding:6px 14px;font-size:14px;cursor:pointer}
@media (prefers-reduced-motion: reduce){#stage{transition:none}}
</style></head><body>
<canvas id="bg"></canvas>
<div id="stage"><div id="main"></div><div id="sub"></div></div>
<div id="credit"></div>
<div id="bar"><span>TovCore 投影片 · 方向键/点击翻页</span><span id="count"></span>
<button id="fs" type="button">全屏</button></div>
<script>
var slides=${data},themes=${themes},i=0;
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
cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);if(reduced)draw(14000);}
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
  glow(W*(.22+amp*Math.sin(t*.00021*spd)),H*(.18+amp*.8*Math.cos(t*.00017*spd)),R*.72,rgba(th.glow,1),(.62+.3*b)*alpha*boost);
  glow(W*(.8-amp*Math.sin(t*.00019*spd+2)),H*(.3+amp*Math.sin(t*.00023*spd+1)),R*.66,rgba(th.glow2,1),(.5+.32*(1-b))*alpha*boost);
  glow(W*(.5+amp*1.3*Math.sin(t*.00013*spd+4)),H*1.05,R*.7,rgba(th.accent,1),(.34+.22*b)*alpha*boost);
  ctx.globalCompositeOperation='source-over';
}
function particles(t,th,alpha,mode){
  if(!th.particles)return;
  for(var k=0;k<dust.length;k++){var d=dust[k];
    var y=((d.y-t*d.v*th.speed)%1+1)%1;
    var x=d.x+.035*d.sw*Math.sin(t*.00035+d.ph);
    var tw=.5+.5*Math.sin(t*.0012+d.ph*3);
    if(mode==='ember'){ctx.fillStyle=tw>.6?'#FDBA4C':'#F97316';ctx.globalAlpha=Math.min(.95,(.35+.6*tw)*alpha*boost);}
    else if(mode==='star'){ctx.fillStyle='#fff';ctx.globalAlpha=Math.min(.95,(d.big?.25+.65*tw:.15+.55*tw)*alpha*boost);}
    else{ctx.fillStyle='#fff';ctx.globalAlpha=Math.min(.8,(d.big?.08+.14*tw:.18+.42*tw)*alpha*boost);}
    ctx.beginPath();ctx.arc(x*W,y*H,d.r*(mode==='ember'?1.25:1),0,6.283);ctx.fill();}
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
  var n=Math.max(3,Math.round(5*Q));
  for(var k=0;k<n;k++){var fx=.08+.84*(n===1?.5:k/(n-1));
    var ang=(fx-.5)*.95+.34*Math.sin(t*.00034+k*1.35);
    beam(W*fx,ang,rgba(k%2?th.glow2:th.accent,1),(.3+.16*Math.sin(t*.0005+k*2))*a*boost,W*(.15+.05*Math.sin(t*.0004+k)));}
  particles(t,th,a,'dust');
}
function drawWater(t,th,a){ // 水波荡漾：多层波纹带横向流动起伏 + 高光线
  bigBlobs(t,th,a*.7,.16,.7);
  var layers=Math.max(3,Math.round(6*Q));
  for(var L=0;L<layers;L++){
    var baseY=H*(.3+.13*L),amp=H*(.035+.012*L),sp=(L%2?-1:1)*(.00032+.00007*L);
    ctx.beginPath();ctx.moveTo(0,H);
    for(var x=0;x<=W;x+=Math.max(14,W/56)){
      var y=baseY+amp*Math.sin(x/W*6.28*(1.4+L*.35)+t*sp*6.28+L*1.7)+amp*.5*Math.sin(x/W*12.56-t*sp*4.4);
      ctx.lineTo(x,y);}
    ctx.lineTo(W,H);ctx.closePath();
    ctx.fillStyle=rgba(L%2?th.glow2:th.glow,(.16+.05*L)*a*boost);ctx.fill();
    ctx.strokeStyle=rgba(th.accent,(.34-.03*L)*a*boost);ctx.lineWidth=2;ctx.stroke();}
  particles(t,th,a,'dust');
}
function drawEmbers(t,th,a){ // 余烬上升：底部火光大呼吸 + 火星摇曳上升
  var b=.5+.5*Math.sin(t*.0009);
  ctx.globalCompositeOperation='lighter';
  glow(W*(.3+.12*Math.sin(t*.0003)),H*1.12,Math.max(W,H)*.8,rgba(th.glow2,1),(.6+.3*b)*a*boost);
  glow(W*(.74+.1*Math.cos(t*.00026)),H*1.16,Math.max(W,H)*.72,rgba(th.glow,1),(.66+.26*(1-b))*a*boost);
  glow(W/2,H*.96,Math.max(W,H)*.55,rgba(th.accent,1),(.3+.2*b)*a*boost);
  ctx.globalCompositeOperation='source-over';
  particles(t,th,a,'ember');
}
function drawAurora(t,th,a){ // 极光光带：光幕波浪垂落 + 光丝竖纹
  bigBlobs(t,th,a*.55,.18,.7);
  var bands=3;
  for(var B=0;B<bands;B++){
    var col=B===0?th.glow2:(B===1?th.accent:th.glow);
    ctx.beginPath();
    for(var x=0;x<=W;x+=Math.max(14,W/56)){
      var top=H*(.02+.07*B)+H*.06*Math.sin(x/W*6.28*1.6+t*.0003+B*2.1);
      if(x===0)ctx.moveTo(x,top);else ctx.lineTo(x,top);}
    for(var x2=W;x2>=0;x2-=Math.max(14,W/56)){
      var bot=H*(.34+.1*B)+H*.11*Math.sin(x2/W*6.28*1.3-t*.00024+B*1.4);
      ctx.lineTo(x2,bot);}
    ctx.closePath();
    var g=ctx.createLinearGradient(0,0,0,H*.62);
    g.addColorStop(0,rgba(col,.5*a*boost));g.addColorStop(1,rgba(col,0));
    ctx.globalCompositeOperation='lighter';ctx.fillStyle=g;ctx.fill();
    ctx.globalCompositeOperation='source-over';}
  var rays=Math.max(10,Math.round(26*Q)); // 光丝
  ctx.globalCompositeOperation='lighter';
  for(var r=0;r<rays;r++){var rx=W*(r/(rays-1))+.02*W*Math.sin(t*.0004+r);
    var rl=H*(.3+.16*Math.sin(t*.0005+r*1.7));
    ctx.strokeStyle=rgba(th.accent,(.1+.09*Math.sin(t*.0007+r*2.3))*a*boost);ctx.lineWidth=3;
    ctx.beginPath();ctx.moveTo(rx,0);ctx.lineTo(rx+W*.03*Math.sin(t*.0003+r),rl);ctx.stroke();}
  ctx.globalCompositeOperation='source-over';
  particles(t,th,a,'star');
}
function drawNeon(t,th,a){ // 霓虹抽象：电蓝品红大色块快流 + 斜光轨穿行
  bigBlobs(t,th,a,.34,2.1);
  var trails=Math.max(3,Math.round(7*Q));
  ctx.globalCompositeOperation='lighter';
  for(var k=0;k<trails;k++){
    var p=((t*.00011*(1+k*.23)+k*.37)%1.3)-.15;
    var sx=W*p,sy=H*(.12+.13*k)+H*.06*Math.sin(t*.0006+k*2);
    var len=W*.34,lg=ctx.createLinearGradient(sx-len,sy+H*.1,sx,sy);
    var col=k%3===0?th.accent:(k%3===1?th.glow2:th.glow);
    lg.addColorStop(0,rgba(col,0));lg.addColorStop(1,rgba(col,.75*a*boost));
    ctx.strokeStyle=lg;ctx.lineWidth=3.4;ctx.beginPath();ctx.moveTo(sx-len,sy+H*.1);ctx.lineTo(sx,sy);ctx.stroke();}
  ctx.globalCompositeOperation='source-over';
  particles(t,th,a,'dust');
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
    {x:.16,y:.24,r:.2,s:3,c:th.glow2,sp:.00024,ph:0},
    {x:.84,y:.2,r:.24,s:6,c:th.glow,sp:-.00019,ph:2},
    {x:.78,y:.82,r:.27,s:3,c:th.accent,sp:.00021,ph:4},
    {x:.14,y:.84,r:.22,s:4,c:th.glow,sp:-.00026,ph:1},
    {x:.5,y:.1,r:.15,s:6,c:th.glow2,sp:.0003,ph:3},
    {x:.52,y:.94,r:.18,s:4,c:th.glow2,sp:-.00022,ph:5},
    {x:.34,y:.55,r:.12,s:3,c:th.accent,sp:.00034,ph:2.6},
    {x:.68,y:.48,r:.11,s:6,c:th.glow,sp:-.00031,ph:.7}];
  var n=Math.max(4,Math.round(shapes.length*Q));
  for(var k=0;k<n;k++){var s=shapes[k];
    var cx=W*(s.x+.07*Math.sin(t*.00028+s.ph)),cy=H*(s.y+.08*Math.cos(t*.00024+s.ph*1.3));
    var r=Math.max(W,H)*s.r*(.82+.3*Math.sin(t*.00042+s.ph));
    poly(cx,cy,r,s.s,t*s.sp+s.ph);
    ctx.fillStyle=rgba(s.c,.2*a*boost);ctx.fill();
    ctx.strokeStyle=rgba(s.c,.72*a*boost);ctx.lineWidth=3;ctx.stroke();
    poly(cx,cy,r*.55,s.s,-t*s.sp*1.4+s.ph);
    ctx.strokeStyle=rgba(s.c,.4*a*boost);ctx.lineWidth=2;ctx.stroke();}
  particles(t,th,a,'dust');
}
function drawStainedGlass(t,th,a){ // 彩绘玻璃光：菱形窗格大面积明暗波浪流转
  var cols=[th.glow,th.glow2,th.accent,'B91C1C','0D9488','D97706','2563EB','9333EA'];
  var cw=W/7,ch=H/4.2;
  for(var gy=-1;gy<6;gy++)for(var gx=-1;gx<9;gx++){
    var cx=gx*cw+(gy%2?cw/2:0),cy=gy*ch;
    var wave=.5+.5*Math.sin(t*.00055-(gx+gy)*.85);
    var col=cols[Math.abs(gx*3+gy*5)%cols.length];
    ctx.beginPath();ctx.moveTo(cx,cy-ch*.62);ctx.lineTo(cx+cw*.56,cy);ctx.lineTo(cx,cy+ch*.62);ctx.lineTo(cx-cw*.56,cy);ctx.closePath();
    ctx.fillStyle=rgba(col,(.14+.5*wave)*a*boost);ctx.fill();
    ctx.strokeStyle='rgba(0,0,0,.55)';ctx.lineWidth=4;ctx.stroke();}
  glow(W*(.5+.3*Math.sin(t*.0002)),H*.16,Math.max(W,H)*.7,rgba(th.accent,1),.3*a*boost);
  particles(t,th,a,'dust');
}
function drawQuiet(t,th,a){ // 纯黑极简 / 纯白：最安静
  if(th.dark){glow(W/2,H*.06,Math.max(W,H)*.6,rgba(th.glow2,1),.5*a);particles(t,th,a,'star');}
  else bigBlobs(t,th,a*.5,.14,.6);
}
var DRAW={'stardust':drawStardust,'beams':drawBeams,'water':drawWater,'embers':drawEmbers,
'aurora':drawAurora,'neon':drawNeon,'geometric':drawGeometric,'stained-glass':drawStainedGlass,
'pure-black':drawQuiet,'light':drawQuiet};
function draw(t){
  if(!cur)return;
  var th=target||cur;
  ctx.fillStyle=lerpColor(cur.base,th.base,mix);ctx.fillRect(0,0,W,H);
  var tt=reduced?14000:t;
  // 换歌交叉淡化：旧形态淡出、新形态淡入（约 2 秒，形态+颜色一起换）
  if(prevFx&&mix<1)(DRAW[prevFx.id]||drawQuiet)(tt,prevFx,1-mix);
  (DRAW[th.id]||drawQuiet)(tt,th,mix<1?mix:1);
  // 中央歌词带压暗层：效果再大，歌词仍可读（北美底线）
  if(th.dark){var cg=ctx.createRadialGradient(W/2,H/2,0,W/2,H/2,Math.max(W,H)*.62);
    cg.addColorStop(0,'rgba(0,0,0,.42)');cg.addColorStop(.62,'rgba(0,0,0,.17)');cg.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=cg;ctx.fillRect(0,0,W,H);}
}
function frame(t){
  if(mix<1){mix=Math.min(1,mix+.008);if(mix>=1){cur=target;prevFx=null;}} // 约 2 秒渐变（60fps），换歌风格变化可感
  boost+=(boostTarget-boost)*.04;
  draw(t||0);
  if(!reduced&&!document.hidden)requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange',function(){if(!document.hidden&&!reduced)requestAnimationFrame(frame);});
window.addEventListener('resize',resize);
function setTheme(id){
  var th=themes[id]||themes['stardust'];
  if(!cur){cur=th;target=th;mix=1;seedDust(Math.round(th.particles*Q));resize();if(!reduced)requestAnimationFrame(frame);else draw(14000);return;}
  if(target&&target.id===th.id)return;
  prevFx=target;cur={base:cur.base};target=th;mix=0;
  seedDust(Math.round(th.particles*Q));
  document.body.style.background='#'+th.base;document.body.style.color='#'+th.fg;
  if(reduced){cur=th;prevFx=null;mix=1;draw(14000);}
}
// ── 翻页：文字淡入淡出，背景不动 ──
var fading=false;
function render(){
  var s=slides[i];
  boostTarget=s.kind==='title'?1.3:1;
  setTheme(s.theme||'stardust');
  if(s.kind==='title'){main.className='title';main.textContent=s.title||'';sub.textContent=s.subtitle||'';}
  else{main.className='';main.textContent=(s.lines||[]).join('\\n');sub.textContent=s.subtitle||'';}
  credit.textContent=s.footer||'';
  count.textContent=(i+1)+' / '+slides.length;
}
function show(){
  if(reduced){render();return;}
  if(fading)return;fading=true;
  stage.classList.add('fade');
  setTimeout(function(){render();stage.classList.remove('fade');fading=false;},200);
}
function next(){if(i<slides.length-1){i++;show();}}
function prev(){if(i>0){i--;show();}}
document.getElementById('stage').addEventListener('click',function(e){
  if(e.clientX<window.innerWidth*0.25)prev();else next();
});
document.addEventListener('keydown',function(e){
  if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown')next();
  else if(e.key==='ArrowLeft'||e.key==='PageUp')prev();
  else if(e.key==='Home'){i=0;show();}
  else if(e.key==='End'){i=slides.length-1;show();}
});
var tx=null;
document.addEventListener('touchstart',function(e){tx=e.touches[0].clientX;});
document.addEventListener('touchend',function(e){
  if(tx===null)return;var dx=e.changedTouches[0].clientX-tx;
  if(dx<-40)next();else if(dx>40)prev();tx=null;
});
document.getElementById('fs').addEventListener('click',function(e){
  e.stopPropagation();
  if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen();
});
render();
</script></body></html>`;
}
