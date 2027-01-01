/**
 * 小组诗歌投屏播放控制（D-544）：歌词大字投屏（slide-projector 效果库背景/字号不变）
 * + 组长一台设备控制播放。YouTube 官方嵌入（IFrame API，只播不下载）、爱赞美音频直链
 * 浏览器直接播放（不转存）。翻页手动为主；「自动翻页」按播放进度比例粗对齐歌词屏，
 * 不是逐句同步——UI 明说。切源不重置歌词屏。
 */
import type { GroupDeckSong, PlaybackOptions } from './group-sources.ts';

export const GROUP_CONTROLS_CSS = `
#gbar{position:fixed;left:0;right:0;bottom:44px;display:flex;gap:8px;align-items:center;justify-content:center;
flex-wrap:wrap;padding:10px 14px;background:rgba(0,0,0,.55);backdrop-filter:none;z-index:5}
#gbar button{font-size:16px;padding:10px 16px;border-radius:10px;background:rgba(255,255,255,.12)}
#gbar button:disabled{opacity:.35}
#gplay{font-size:18px;font-weight:700;padding:10px 22px}
#gprog{flex:1;min-width:140px;max-width:520px;height:28px;accent-color:#f5c542}
#gtime,#gsong{font-size:14px;opacity:.85;white-space:nowrap}
#gauto{font-size:14px;display:flex;gap:6px;align-items:center;cursor:pointer}
#ytbox{position:fixed;right:14px;bottom:118px;width:min(34vw,360px);aspect-ratio:16/9;z-index:4;
border-radius:12px;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,.5);background:#000}
#ytbox iframe{width:100%;height:100%;border:0}
#ytbox[hidden]{display:none}
/* 看视频模式（D-544 追加）：视频主画面铺满，歌词下三分之一叠加，可切下叠加/关（竖屏整屏一页不分屏，2026-12-31 用户定，无侧栏） */
body.video-mode #ytbox{inset:0;right:0;bottom:0;width:100%;height:100%;aspect-ratio:auto;border-radius:0;z-index:1}
body.video-mode #bg{display:none}
body.video-mode #stage{z-index:3;justify-content:flex-end;padding:0 8vw 19vh;pointer-events:none}
body.video-mode #main{font-size:clamp(28px,6.2vmin,72px);background:rgba(0,0,0,.45);border-radius:16px;padding:12px 28px}
body.video-mode #main.title{font-size:clamp(34px,7.5vmin,88px)}
body.video-mode #sub{margin-top:1vh}
body.video-mode.lyr-off #stage,body.video-mode.lyr-off #credit{display:none}
body.home-mode.video-mode #bg{display:block} /* 首页经文页：极光背景可见，视频主画面等进诗歌后 */
body.video-mode #bar{z-index:4;color:#fff;text-shadow:0 1px 6px rgba(0,0,0,.8)}
#gbar button.on{background:rgba(245,197,66,.85);color:#111;font-weight:700}
`;

export function groupControlsHtml(): string {
  return `<div id="ytbox" hidden><div id="ytplayer"></div></div>
<audio id="gaudio" preload="metadata"></audio>
<div id="gbar" role="toolbar" aria-label="小组诗歌播放控制">
<button id="gprev" type="button">上一首</button>
<button id="gplay" type="button">▶ 播放</button>
<button id="gnext" type="button">下一首</button>
<input id="gprog" type="range" min="0" max="1000" value="0" aria-label="播放进度">
<span id="gtime">0:00 / 0:00</span>
<button id="gsrc" type="button">源：—</button>
<button id="grepeat" type="button">重复：关</button>
<button id="gshuffle" type="button">随机</button>
<button id="glyric" type="button">歌词：下</button>
<button id="glyrprev" type="button">上一屏</button>
<button id="glyrnext" type="button">下一屏</button>
<label id="gauto"><input id="gautock" type="checkbox">自动翻页（按进度粗对齐，非逐句同步）</label>
<span id="gsong"></span>
</div>`;
}

export function groupControlsJs(groupSongs: GroupDeckSong[], playback?: PlaybackOptions): string {
  const data = JSON.stringify(groupSongs).replace(/</g, '\\u003c');
  const pb = JSON.stringify(playback || { mode: 'lyrics', repeat: 'off', shuffle: false });
  return `
// ── 小组诗歌播放控制（D-544）──
var gsongs=${data},gPb=${pb},gRepeat=gPb.repeat||'off',gShuffle=!!gPb.shuffle,gLyric='lower',gRepeatLeft=0,gIdx=gsongs.length?0:-1,gMode=gsongs.length?(gsongs[0].source.youtubeId?'youtube':(gsongs[0].source.audioUrl?'audio':null)):null,gPlaying=false,gLoaded=false,ytPlayer=null,ytReady=false,ytPending=null,gSeekTo=0;
var gEl=function(id){return document.getElementById(id);};
var gAudio=gEl('gaudio'),gBar=gEl('gbar');
document.body.classList.remove('lyr-side'); // 旧 deck 若带侧栏状态，打开自动落回下叠加
gBar.addEventListener('click',function(e){e.stopPropagation();});
gEl('ytbox').addEventListener('click',function(e){e.stopPropagation();});
function gFmt(s){s=Math.max(0,Math.floor(s||0));return Math.floor(s/60)+':'+('0'+(s%60)).slice(-2);}
function gSongOfSlide(n){for(var k=0;k<gsongs.length;k++){var g=gsongs[k];
  if(n>=g.firstSlide&&n<g.firstSlide+g.slideCount)return k;}return -1;}
function gHasYt(g){return !!(g&&g.source&&g.source.youtubeId);}
function gHasAudio(g){return !!(g&&g.source&&g.source.audioUrl);}
function gDefaultMode(g){return gHasYt(g)?'youtube':(gHasAudio(g)?'audio':null);}
function gCurTime(){try{if(gMode==='youtube'&&ytPlayer&&ytPlayer.getCurrentTime)return ytPlayer.getCurrentTime()||0;
  if(gMode==='audio')return gAudio.currentTime||0;}catch(e){}return 0;}
function gDur(){try{if(gMode==='youtube'&&ytPlayer&&ytPlayer.getDuration)return ytPlayer.getDuration()||0;
  if(gMode==='audio')return gAudio.duration||0;}catch(e){}return 0;}
function gUpdateBar(){
  var g=gsongs[gIdx];
  gEl('gplay').textContent=gPlaying?'⏸ 暂停':'▶ 播放';
  gEl('gprev').disabled=gIdx<=0;gEl('gnext').disabled=gIdx>=gsongs.length-1;
  var src=gMode==='youtube'?'YouTube 视频':(gMode==='audio'?'爱赞美音频':'无可用源');
  var both=g&&gHasYt(g)&&gHasAudio(g);
  gEl('gsrc').textContent='源：'+src+(both?'（点切换）':'');
  gEl('gsrc').disabled=!both;
  gEl('gsong').textContent=g?((gIdx+1)+'/'+gsongs.length+' '+g.title+(g.source.warning&&!gMode?' · '+g.source.warning:'')):'';
  gEl('ytbox').hidden=gMode!=='youtube';
  gEl('grepeat').textContent='重复：'+(gRepeat==='one'?'单曲':gRepeat==='all'?'整单':'关');
  gEl('grepeat').className=gRepeat==='off'?'':'on';
  gEl('gshuffle').className=gShuffle?'on':'';
  gEl('glyric').textContent='歌词：'+(gLyric==='lower'?'下':'关');
  var d=gDur(),t=gCurTime();
  gEl('gtime').textContent=gFmt(t)+' / '+gFmt(d);
  if(d>0&&document.activeElement!==gEl('gprog'))gEl('gprog').value=Math.round(t/d*1000);
}
function gFit(){ // 视频模式：舞台底部留白按控制条实际高度，避免竖屏多行控制条盖住标题/歌词
  if(!document.body.classList.contains('video-mode'))return;
  var st=document.getElementById('stage');if(!st)return;
  st.style.paddingBottom=(gBar.offsetHeight+58)+'px';
  if(typeof fitMain==='function')fitMain(); // 留白变了重算字号，防歌词被顶出画面
}
window.addEventListener('resize',gFit);
function gStopAll(){try{if(ytPlayer&&ytPlayer.pauseVideo)ytPlayer.pauseVideo();}catch(e){}
  try{gAudio.pause();}catch(e){}gPlaying=false;}
function gLoadSource(autoplay,seekSec){
  var g=gsongs[gIdx];if(!g)return;gLoaded=true;
  gSeekTo=seekSec||0;
  if(gMode==='youtube'&&gHasYt(g)){
    gAudio.pause();
    if(ytReady&&ytPlayer){ytPlayer.loadVideoById({videoId:g.source.youtubeId,startSeconds:gSeekTo});
      if(!autoplay)setTimeout(function(){try{ytPlayer.pauseVideo();}catch(e){}},600);}
    else ytPending={id:g.source.youtubeId,autoplay:autoplay,seek:gSeekTo};
    gPlaying=!!autoplay;
  }else if(gMode==='audio'&&gHasAudio(g)){
    try{if(ytPlayer&&ytPlayer.pauseVideo)ytPlayer.pauseVideo();}catch(e){}
    // 爱赞美直链是 octet-stream，Chrome ORB 会拦跨源播放（实测 ERR_BLOCKED_BY_ORB）；
    // 走站内既有音频代理（D-542，audio/mpeg+CORS），失败再回退直链。仍是爱赞美音源，只播放不转存。
    var playUrl=g.source.audioUrl.replace(/^https:\\/\\/play\\.(?:izanm\\.org|j53\\.net)\\/song\\/p\\/(\\d+)\\.mp3$/,'https://tovcore.com/api/audio/$1.mp3');
    if(gAudio.src!==playUrl){gAudio.dataset.fallback=g.source.audioUrl;gAudio.src=playUrl;}
    var start=function(){try{gAudio.currentTime=gSeekTo;}catch(e){}
      if(autoplay)gAudio.play().catch(function(){});};
    if(gAudio.readyState>=1)start();else gAudio.addEventListener('loadedmetadata',start,{once:true});
    gPlaying=!!autoplay;
  }else{gPlaying=false;}
  gUpdateBar();
}
function gGoSong(k,autoplay){
  if(k<0||k>=gsongs.length)return;
  gRepeatLeft=0;gIdx=k;gMode=gDefaultMode(gsongs[k]);
  i=gsongs[k].firstSlide;render();
  gLoadSource(autoplay,0);
}
function gToggle(){
  var g=gsongs[gIdx];
  if(!g||!gMode){if(gsongs.length)gGoSong(Math.max(0,gIdx),true);return;}
  if(gPlaying){gStopAll();}
  else if(gMode==='youtube'){if(!gLoaded)gLoadSource(true,0);else if(ytReady&&ytPlayer)ytPlayer.playVideo();else gLoadSource(true,gCurTime());gPlaying=true;}
  else{if(!gLoaded)gLoadSource(true,0);else gAudio.play().catch(function(){});gPlaying=true;}
  gUpdateBar();
}
gEl('gplay').addEventListener('click',gToggle);
gEl('gprev').addEventListener('click',function(){gGoSong(gIdx-1,gPlaying);});
gEl('gnext').addEventListener('click',function(){gGoSong(gIdx+1,gPlaying);});
gEl('glyrprev').addEventListener('click',function(){prev();});
gEl('glyrnext').addEventListener('click',function(){next();});
gEl('gsrc').addEventListener('click',function(){
  var g=gsongs[gIdx];if(!g||!gHasYt(g)||!gHasAudio(g))return;
  var t=gCurTime(),was=gPlaying; // 切源保留歌词屏与进度
  gMode=gMode==='youtube'?'audio':'youtube';
  gLoadSource(was,t);
});
gEl('gprog').addEventListener('input',function(){
  var d=gDur();if(d<=0)return;var t=d*Number(this.value)/1000;
  if(gMode==='youtube'&&ytPlayer&&ytPlayer.seekTo)ytPlayer.seekTo(t,true);
  else if(gMode==='audio')gAudio.currentTime=t;
  gUpdateBar();
});
function gOnProgress(){
  gUpdateBar();
  if(!gPlaying||!gEl('gautock').checked)return;
  var g=gsongs[gIdx],d=gDur();if(!g||d<=0||g.slideCount<=1)return;
  var lyricCount=g.slideCount-1;
  var target=g.firstSlide+1+Math.min(lyricCount-1,Math.floor(gCurTime()/d*lyricCount));
  if(target!==i&&target>g.firstSlide){i=target;render();}
}
function gOnEnded(){ // 重复：每首 repeat 次数/loop > 单曲循环 > 下一首（随机）> 整单循环
  var g=gsongs[gIdx];
  if(g&&g.repeat==='loop'||gRepeat==='one'){gLoadSource(true,0);return;}
  if(g&&typeof g.repeat==='number'&&gRepeatLeft<g.repeat){gRepeatLeft++;gLoadSource(true,0);return;}
  gRepeatLeft=0;
  if(gShuffle&&gsongs.length>1){var k=gIdx;while(k===gIdx)k=Math.floor(Math.random()*gsongs.length);gGoSong(k,true);return;}
  if(gIdx<gsongs.length-1)gGoSong(gIdx+1,true);
  else if(gRepeat==='all')gGoSong(0,true);
  else{gPlaying=false;gUpdateBar();}
}
gEl('grepeat').addEventListener('click',function(){
  gRepeat=gRepeat==='off'?'all':gRepeat==='all'?'one':'off';gUpdateBar();});
gEl('gshuffle').addEventListener('click',function(){gShuffle=!gShuffle;gUpdateBar();});
gEl('glyric').addEventListener('click',function(){
  gLyric=gLyric==='lower'?'off':'lower';
  document.body.classList.remove('lyr-side');
  document.body.classList.toggle('lyr-off',gLyric==='off');
  gUpdateBar();});
gAudio.addEventListener('error',function(){
  var fb=gAudio.dataset.fallback;
  if(fb&&gAudio.src!==fb){gAudio.src=fb;if(gPlaying)gAudio.play().catch(function(){});}
});
gAudio.addEventListener('timeupdate',gOnProgress);
gAudio.addEventListener('ended',gOnEnded);
gAudio.addEventListener('play',function(){gPlaying=true;gUpdateBar();});
gAudio.addEventListener('pause',function(){if(gMode==='audio'){gPlaying=false;gUpdateBar();}});
setInterval(function(){if(gMode==='youtube')gOnProgress();},500);
window.onYouTubeIframeAPIReady=function(){
  ytPlayer=new YT.Player('ytplayer',{width:'100%',height:'100%',
    playerVars:{rel:0,playsinline:1},
    events:{onReady:function(){ytReady=true;
      if(ytPending){var p=ytPending;ytPending=null;
        ytPlayer.loadVideoById({videoId:p.id,startSeconds:p.seek||0});
        if(!p.autoplay)setTimeout(function(){try{ytPlayer.pauseVideo();}catch(e){}},600);}},
      onStateChange:function(e){
        if(e.data===YT.PlayerState.ENDED){gOnEnded();}
        else if(e.data===YT.PlayerState.PLAYING){gPlaying=true;gUpdateBar();}
        else if(e.data===YT.PlayerState.PAUSED&&gMode==='youtube'){gPlaying=false;gUpdateBar();}
      }}});
};
(function(){var s=document.createElement('script');s.src='https://www.youtube.com/iframe_api';document.head.appendChild(s);})();
// 手动翻页跨歌时同步当前歌（不打断正在播的源，除非翻到别的歌且未在播）
var gRender0=render;
render=function(){gRender0();var k=gSongOfSlide(i);
  if(k>=0&&k!==gIdx){var was=gPlaying;gIdx=k;gMode=gDefaultMode(gsongs[k]);
    if(!was)gLoaded=false;}
  gUpdateBar();gFit();};
gFit();
document.addEventListener('keydown',function(e){
  if(document.body.classList.contains('home-mode'))return; // 首页模式不播，等进诗歌
  if(e.key==='p'||e.key==='P')gToggle();
});
`;
}
