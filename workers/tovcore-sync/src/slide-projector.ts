/**
 * 投屏页 HTML（D-543 追加四·效果库，2026-12-27 JOSHUA 定）：
 * 北美大教会整面 LED 墙式大动态——大面积色块流动 / 大光束摆动 / 大几何形变 / 光轨穿行，
 * 18 种形态明显不同（第一批 8 种 + 第二批大光斑/墨流/瀑布光/十字光/烛光/云海晨光/几何隧道/棱镜光/金波/彩绘笔触，参考 CMG/Motion Worship 模板分类原创程序生成），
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
  var n=Math.max(3,Math.round(5*Q));
  for(var k=0;k<n;k++){var fx=.08+.84*(n===1?.5:k/(n-1));
    var ang=(fx-.5)*.95+.34*Math.sin(t*.00034+k*1.35);
    beam(W*fx,ang,rgba(k%2?th.glow2:th.accent,1),(.3+.16*Math.sin(t*.0005+k*2))*a*boost,W*(.15+.05*Math.sin(t*.0004+k)));}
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
  
}
function drawNeon(t,th,a){ // 霓虹抽象：电蓝品红大色块快流 + 斜光轨穿行
  bigBlobs(t,th,a,.34,2.1);
  var trails=3;
  ctx.globalCompositeOperation='lighter';
  for(var k=0;k<trails;k++){
    var p=((t*.00011*(1+k*.23)+k*.37)%1.3)-.15;
    var sx=W*p,sy=H*(.12+.13*k)+H*.06*Math.sin(t*.0006+k*2);
    var len=W*.34,lg=ctx.createLinearGradient(sx-len,sy+H*.1,sx,sy);
    var col=k%3===0?th.accent:(k%3===1?th.glow2:th.glow);
    lg.addColorStop(0,rgba(col,0));lg.addColorStop(1,rgba(col,.75*a*boost));
    ctx.strokeStyle=lg;ctx.lineWidth=16;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(sx-len,sy+H*.1);ctx.lineTo(sx,sy);ctx.stroke();}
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
}
function drawBokeh(t,th,a){ // 大光斑：超大柔焦光圆缓慢漂移呼吸（大圆，不是小点）
  var cols=[th.glow,th.glow2,th.accent,th.glow2,th.glow,th.accent,th.glow];
  var n=Math.max(4,Math.round(7*Q));
  ctx.globalCompositeOperation='lighter';
  for(var k=0;k<n;k++){
    var ph=k*2.39,cx=W*(.5+.42*Math.sin(t*.00011+ph)),cy=H*(.5+.4*Math.cos(t*.00009+ph*1.31));
    var r=Math.max(W,H)*(.17+.07*Math.sin(t*.0003+ph))*(1+.12*Math.sin(t*.00045+ph*2));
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
  var n=Math.max(3,Math.round(5*Q));
  for(var k=0;k<n;k++){var ph=k*1.97;
    var cx=W*(.5+.36*Math.sin(t*.0001+ph)),cy=H*(.5+.34*Math.cos(t*.00013+ph*1.4));
    var r=Math.max(W,H)*(.3+.06*Math.sin(t*.0002+ph));
    blobPath(cx,cy,r,t,ph);
    var g=ctx.createRadialGradient(cx,cy,0,cx,cy,r*1.5);
    g.addColorStop(0,rgba(cols[k],.62*a*boost));g.addColorStop(1,rgba(cols[k],0));
    ctx.fillStyle=g;ctx.fill();}
}
function drawWaterfall(t,th,a){ // 瀑布光：大光幕自上倾泻下落 + 底部光雾
  var bands=Math.max(3,Math.round(5*Q));
  ctx.globalCompositeOperation='lighter';
  for(var k=0;k<bands;k++){
    var bx=W*(k+.5)/bands+W*.03*Math.sin(t*.0004+k*2),bw=W*(.17+.03*Math.sin(t*.0003+k));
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
  glow(cx,cy,Math.max(W,H)*.72,rgba(th.glow2,1),(.34+.14*b)*a*boost);
  for(var k=0;k<12;k++){var ang=k/12*6.283+t*.00002; // 缓慢转动的放射光
    ctx.save();ctx.translate(cx,cy);ctx.rotate(ang);
    var rg=ctx.createLinearGradient(0,0,Math.max(W,H)*.62,0);
    rg.addColorStop(0,rgba(th.accent,.2*a*boost));rg.addColorStop(1,rgba(th.accent,0));
    ctx.fillStyle=rg;ctx.beginPath();ctx.moveTo(0,0);
    ctx.lineTo(Math.max(W,H)*.62,-H*.045);ctx.lineTo(Math.max(W,H)*.62,H*.045);ctx.closePath();ctx.fill();ctx.restore();}
  var vw=W*.085,vh=H*.92,hw=W*.46,hh=H*.13; // 十字本体：柔边大光柱
  var vg=ctx.createLinearGradient(cx-vw,0,cx+vw,0);
  vg.addColorStop(0,rgba(th.accent,0));vg.addColorStop(.5,rgba(th.accent,.78*a*boost));vg.addColorStop(1,rgba(th.accent,0));
  ctx.fillStyle=vg;ctx.fillRect(cx-vw,cy-vh/2,vw*2,vh);
  var hg=ctx.createLinearGradient(0,cy-hh,0,cy+hh);
  hg.addColorStop(0,rgba(th.accent,0));hg.addColorStop(.5,rgba(th.accent,.72*a*boost));hg.addColorStop(1,rgba(th.accent,0));
  ctx.fillStyle=hg;ctx.fillRect(cx-hw/2,cy-hh,hw,hh*2);
  ctx.globalCompositeOperation='source-over';
}
function drawCandle(t,th,a){ // 烛光：底部一团暖晕摇曳呼吸（祷告/守夜）
  var flick=.82+.18*Math.sin(t*.0031)+.1*Math.sin(t*.0077+1.3)+.06*Math.sin(t*.013);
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
  ctx.quadraticCurveTo(cx-fw*1.15,fy-fh*.55,cx+W*.014*Math.sin(t*.0022),fy-fh);
  ctx.quadraticCurveTo(cx+fw*1.15,fy-fh*.55,cx+fw,fy);
  ctx.closePath();ctx.fill();
  ctx.globalCompositeOperation='source-over';
}
function drawDawnClouds(t,th,a){ // 云海晨光：大云层横移 + 地平线晨光
  var sky=ctx.createLinearGradient(0,0,0,H);
  sky.addColorStop(0,rgba(th.glow,.66*a));sky.addColorStop(.62,rgba(th.glow2,.4*a));sky.addColorStop(1,rgba(th.accent,.55*a));
  ctx.fillStyle=sky;ctx.fillRect(0,0,W,H);
  glow(W*(.5+.16*Math.sin(t*.00008)),H*1.02,Math.max(W,H)*.8,rgba(th.accent,1),.72*a*boost);
  var layers=Math.max(3,Math.round(4*Q));
  for(var L=0;L<layers;L++){
    var speed=(L+1)*.000012,off=((t*speed+L*.37)%1.6)-.3;
    var cy=H*(.24+.17*L),r=Math.max(W,H)*(.3+.05*L);
    for(var k=0;k<3;k++){
      var cx=W*((off+k*.52)%1.6-.3);
      blobPath(cx,cy,r,t*.6,L*2+k);
      ctx.fillStyle=rgba(L%2?th.glow:th.glow2,(.34+.08*L)*a*boost);ctx.fill();}}
}
function drawTunnel(t,th,a){ // 几何隧道：大框层层推进穿行（快歌开场）
  var cx=W/2,cy=H/2,cols=[th.glow,th.glow2,th.accent];
  ctx.globalCompositeOperation='lighter';
  glow(cx,cy,Math.max(W,H)*.4,rgba(th.glow2,1),.4*a*boost);
  var n=Math.max(5,Math.round(8*Q));
  for(var k=n-1;k>=0;k--){
    var p=((k/n)+(t*.00016)%(1/n)*n)%1; // 0=远处小框 1=扑面大框
    var s=Math.pow(p,1.7),hw=W*(.04+.72*s),hh=H*(.05+.78*s);
    var col=cols[k%3];
    ctx.strokeStyle=rgba(col,(.16+.74*p)*a*boost);
    ctx.lineWidth=2+13*p;
    ctx.strokeRect(cx-hw,cy-hh,hw*2,hh*2);}
  ctx.strokeStyle=rgba(th.accent,.34*a*boost);ctx.lineWidth=3;
  ctx.beginPath();
  ctx.moveTo(0,0);ctx.lineTo(cx,cy);ctx.moveTo(W,0);ctx.lineTo(cx,cy);
  ctx.moveTo(0,H);ctx.lineTo(cx,cy);ctx.moveTo(W,H);ctx.lineTo(cx,cy);ctx.stroke();
  ctx.globalCompositeOperation='source-over';
}
function drawPrism(t,th,a){ // 棱镜光：大三角棱镜 + 彩虹大光带扫过
  bigBlobs(t,th,a*.45,.2,1.1);
  var px=W*.34,py=H*.52,pr=Math.min(W,H)*.34;
  var sweep=.16*Math.sin(t*.00042);
  ctx.globalCompositeOperation='lighter';
  var hues=[0,36,58,140,205,275]; // 彩虹六带（大光带，非细线）
  for(var k=0;k<hues.length;k++){
    var ang=-.34+k*.135+sweep;
    ctx.save();ctx.translate(px+pr*.4,py);ctx.rotate(ang);
    var g=ctx.createLinearGradient(0,0,W*.72,0);
    g.addColorStop(0,'hsla('+hues[k]+',95%,62%,'+(.62*a*boost)+')');
    g.addColorStop(1,'hsla('+hues[k]+',95%,62%,0)');
    ctx.fillStyle=g;ctx.beginPath();ctx.moveTo(0,0);
    ctx.lineTo(W*.72,-H*.055);ctx.lineTo(W*.72,H*.055);ctx.closePath();ctx.fill();ctx.restore();}
  var bg=ctx.createLinearGradient(0,py,W*.3,py); // 入射白光大带
  bg.addColorStop(0,rgba(th.accent,0));bg.addColorStop(1,rgba(th.accent,.8*a*boost));
  ctx.fillStyle=bg;ctx.fillRect(0,py-H*.035,px,H*.07);
  ctx.globalCompositeOperation='source-over';
  poly(px,py,pr,3,-Math.PI/2+.05*Math.sin(t*.0003));
  ctx.fillStyle=rgba(th.glow,.34*a*boost);ctx.fill();
  ctx.strokeStyle=rgba(th.accent,.9*a*boost);ctx.lineWidth=4;ctx.stroke();
  poly(px,py,pr*.62,3,-Math.PI/2-.04*Math.sin(t*.0003));
  ctx.strokeStyle=rgba(th.glow2,.55*a*boost);ctx.lineWidth=3;ctx.stroke();
}
function drawGoldenWave(t,th,a){ // 金波：金色大波浪带起伏横流
  glow(W/2,H*1.12,Math.max(W,H)*.85,rgba(th.glow2,1),.5*a*boost);
  var layers=Math.max(3,Math.round(5*Q)),cols=[th.glow,th.glow2,th.accent,th.glow2,th.glow];
  for(var L=0;L<layers;L++){
    var baseY=H*(.26+.16*L),amp=H*(.05+.014*L),sp=(L%2?-1:1)*(.00042+.00008*L);
    ctx.beginPath();ctx.moveTo(0,H);
    for(var x=0;x<=W;x+=Math.max(14,W/56)){
      var y=baseY+amp*Math.sin(x/W*6.28*(1.1+L*.3)+t*sp*6.28+L*1.9);
      ctx.lineTo(x,y);}
    ctx.lineTo(W,H);ctx.closePath();
    var g=ctx.createLinearGradient(0,baseY-amp,0,H);
    g.addColorStop(0,rgba(cols[L],(.5-.05*L)*a*boost));g.addColorStop(1,rgba(cols[L],.08*a));
    ctx.fillStyle=g;ctx.fill();
    ctx.strokeStyle=rgba(th.accent,(.55-.07*L)*a*boost);ctx.lineWidth=3.5;ctx.stroke();}
}
function drawPainted(t,th,a){ // 彩绘笔触：大笔触色块涂抹流动
  var cols=[th.glow,th.glow2,th.accent,'F59E0B','EC4899','22C55E'];
  var n=Math.max(4,Math.round(6*Q));
  ctx.lineCap='round';
  for(var k=0;k<n;k++){
    var ph=k*1.73,y0=H*(.14+.15*k)+H*.05*Math.sin(t*.0003+ph);
    var sway=W*.1*Math.sin(t*.00026+ph*1.4);
    ctx.strokeStyle=rgba(cols[k%cols.length],.4*a*boost);
    ctx.lineWidth=H*(.13+.03*Math.sin(t*.0004+ph));
    ctx.beginPath();ctx.moveTo(-W*.08,y0);
    ctx.bezierCurveTo(W*.3+sway,y0-H*.22*Math.sin(ph+t*.0002),W*.68-sway,y0+H*.2*Math.cos(ph-t*.00018),W*1.08,y0-H*.06*Math.sin(ph*2+t*.00024));
    ctx.stroke();
    ctx.strokeStyle=rgba(cols[k%cols.length],.22*a*boost);
    ctx.lineWidth=H*.045;
    ctx.beginPath();ctx.moveTo(-W*.08,y0+H*.09);
    ctx.bezierCurveTo(W*.32-sway,y0-H*.1,W*.66+sway,y0+H*.12,W*1.08,y0+H*.03);
    ctx.stroke();}
}
function drawQuiet(t,th,a){ // 纯黑极简 / 纯白：最安静
  if(th.dark){glow(W/2,H*.06,Math.max(W,H)*.6,rgba(th.glow2,1),.5*a);}
  else bigBlobs(t,th,a*.5,.14,.6);
}
var DRAW={'stardust':drawStardust,'beams':drawBeams,'water':drawWater,'embers':drawEmbers,
'aurora':drawAurora,'neon':drawNeon,'geometric':drawGeometric,'stained-glass':drawStainedGlass,
'bokeh':drawBokeh,'ink-flow':drawInkFlow,'waterfall':drawWaterfall,'cross-light':drawCrossLight,
'candle':drawCandle,'dawn-clouds':drawDawnClouds,'tunnel':drawTunnel,'prism':drawPrism,
'golden-wave':drawGoldenWave,'painted':drawPainted,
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
