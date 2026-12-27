package com.tovcore.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * TovCore V2 — Native Official YouTube Micro-Kernel (`YouTubeKernel.kt`)
 *
 * Adapted from battle-tested V1 `YouTube.kt` (verified on Samsung Android 16 / WebView 153):
 *   - Opens `https://www.youtube-nocookie.com/embed/<vid>` directly in a visible >= 200x200dp
 *     Activity WebView with `Referer: https://tovcore.com/` (avoids Error 152/153 and cross-site
 *     iframe blanking on Samsung WebView).
 *   - Injects lightweight controller onto `#movie_player` for `play`, `pause`, `seek`, `load`,
 *     auto-disabling YouTube captions, and reporting real-time `positionSec`, `durationSec`,
 *     `ended`, and `error` back to `MainActivity`.
 */
class YouTubeKernel(
    private val activityContext: Context,
    private val onEvent: (String) -> Unit
) {
    companion object {
        private const val TAG = "TovYT"
        private const val DEFAULT_EMBED = "https://www.youtube-nocookie.com/embed/"
    }

    @Volatile private var embedBase: String = DEFAULT_EMBED
    @Volatile private var refererOrigin: String = "https://tovcore.com/"
    @Volatile private var extraQueryParams: Map<String, String> = emptyMap()
    @Volatile private var customControllerScript: String? = null

    fun updateConfig(
        embedHost: String?,
        referer: String?,
        playerVars: Map<String, String>?,
        controllerScript: String? = null
    ) {
        if (embedHost == "https://www.youtube.com" || embedHost == "https://www.youtube-nocookie.com") {
            embedBase = "$embedHost/embed/"
        }
        if (!referer.isNullOrBlank() && referer.startsWith("https://")) {
            refererOrigin = if (referer.endsWith("/")) referer else "$referer/"
        }
        if (playerVars != null) {
            extraQueryParams = playerVars
        }
        if (controllerScript != null) {
            val trimmed = controllerScript.trim()
            customControllerScript = if (trimmed.isNotEmpty() && trimmed.length <= 16_384) trimmed else null
        }
        ready = false
    }

    var playing: Boolean = false
        private set
    var positionMs: Long = 0L
        private set
    var durationMs: Long = 0L
        private set

    private var currentVid: String = ""
    private var wantPlay: Boolean = false
    private var ready: Boolean = false
    private val queuedJs = mutableListOf<String>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var seekTargetMs = -1L
    private var seekAtUptime = 0L

    private var webView: WebView? = null

    fun ensureView(): WebView {
        webView?.let { return it }
        return createWebView().also { webView = it }
    }

    fun release() {
        val w = webView ?: return
        webView = null
        ready = false
        playing = false
        (w.parent as? ViewGroup)?.removeView(w)
        w.destroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        queuedJs.clear()
        return WebView(activityContext).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            setBackgroundColor(Color.BLACK)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            setOnScrollChangeListener { v, x, y, _, _ ->
                if (x != 0 || y != 0) v.scrollTo(0, 0)
            }
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(v: WebView, url: String?) {
                    if (url == null || !url.startsWith(embedBase)) return
                    val overrideJs = customControllerScript
                    val scriptToInject = if (!overrideJs.isNullOrBlank()) {
                        "window.__tovYtWant=$wantPlay;\n$overrideJs"
                    } else {
                        buildControllerScript(wantPlay)
                    }
                    v.evaluateJavascript(scriptToInject, null)
                    ready = true
                    queuedJs.forEach { v.evaluateJavascript(it, null) }
                    queuedJs.clear()
                }

                override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                    val u = r.url?.toString().orEmpty()
                    if (u.startsWith(embedBase)) return false
                    runCatching {
                        v.context.startActivity(
                            Intent(Intent.ACTION_VIEW, Uri.parse(u)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        )
                    }
                    return true
                }
            }
            addJavascriptInterface(JsBridge(), "A")
            addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
                override fun onViewAttachedToWindow(v: View) {
                    if (wantPlay) {
                        mainHandler.postDelayed({
                            if (wantPlay && !playing) evalJs("play()")
                        }, 280L)
                    }
                }

                override fun onViewDetachedFromWindow(v: View) {}
            })
            if (currentVid.isNotEmpty()) {
                openEmbedPage(this)
            }
        }
    }

    private fun openEmbedPage(w: WebView) {
        ready = false
        val startSec = (positionMs / 1000L).coerceAtLeast(0L)
        val extra = if (extraQueryParams.isEmpty()) "" else {
            extraQueryParams.entries.joinToString("") { (k, v) ->
                "&${Uri.encode(k)}=${Uri.encode(v)}"
            }
        }
        val url = "${embedBase}${currentVid}?enablejsapi=1&playsinline=1&rel=0&cc_load_policy=0&autoplay=${if (wantPlay) 1 else 0}&start=$startSec$extra"
        Log.i(TAG, "openEmbedPage vid=$currentVid want=$wantPlay")
        w.loadUrl(url, mapOf("Referer" to refererOrigin))
    }

    fun load(videoId: String, play: Boolean, startMs: Long = 0L) {
        wantPlay = play
        if (videoId.isEmpty()) return
        if (videoId == currentVid && ready) {
            if (play) play() else pause()
            return
        }
        currentVid = videoId
        playing = false
        positionMs = startMs
        durationMs = 0L
        val w = webView ?: return
        if (ready) {
            evalJs("load('$videoId',$play,${startMs / 1000L})")
        } else {
            openEmbedPage(w)
        }
    }

    fun play() {
        wantPlay = true
        val w = webView ?: return
        if (currentVid.isNotEmpty() && !ready && w.url.isNullOrEmpty()) {
            openEmbedPage(w)
        } else {
            evalJs("play()")
        }
    }

    fun pause() {
        wantPlay = false
        playing = false
        evalJs("pause()")
    }

    fun seek(ms: Long) {
        positionMs = ms.coerceAtLeast(0L)
        seekTargetMs = positionMs
        seekAtUptime = SystemClock.uptimeMillis()
        evalJs("seek(${positionMs / 1000.0})")
    }

    fun stop() {
        wantPlay = false
        if (currentVid.isEmpty()) return
        currentVid = ""
        playing = false
        positionMs = 0L
        durationMs = 0L
        evalJs("stop()")
    }

    private fun evalJs(script: String) {
        val w = webView ?: return
        if (ready) {
            w.evaluateJavascript(script, null)
        } else {
            queuedJs.add(script)
        }
    }

    private inner class JsBridge {
        @JavascriptInterface
        fun state(vid: String, s: Int) {
            mainHandler.post {
                if (currentVid.isEmpty() || vid != currentVid) return@post
                if (s == 0 && positionMs < 1200L && (durationMs <= 0L || positionMs + 1500L < durationMs)) {
                    return@post
                }
                Log.i(TAG, "state=$s vid=$currentVid want=$wantPlay")
                playing = (s == 1)
                onEvent(if (s == 0) "ended" else "state:$s")
            }
        }

        @JavascriptInterface
        fun time(vid: String, curSec: Double, durSec: Double) {
            mainHandler.post {
                if (currentVid.isEmpty() || vid != currentVid) return@post
                val ms = (curSec * 1000.0).toLong().coerceAtLeast(0L)
                if (seekTargetMs >= 0 &&
                    SystemClock.uptimeMillis() - seekAtUptime < 1500L &&
                    kotlin.math.abs(ms - seekTargetMs) > 1500L
                ) {
                    if (durSec > 0) durationMs = (durSec * 1000.0).toLong()
                    return@post
                }
                seekTargetMs = -1L
                if (wantPlay && ms > positionMs && ms - positionMs < 3500L) {
                    playing = true
                }
                positionMs = ms
                if (durSec > 0) durationMs = (durSec * 1000.0).toLong()
                onEvent("time")
            }
        }

        @JavascriptInterface
        fun error(vid: String, code: Int) {
            mainHandler.post {
                if (currentVid.isEmpty() || vid != currentVid) return@post
                Log.w(TAG, "error=$code vid=$currentVid")
                playing = false
                onEvent("error:$code")
            }
        }
    }

    private fun buildControllerScript(want: Boolean): String = """
(function(){if(window.__tov)return;window.__tov=1;
try{var st=document.createElement('style');st.textContent='html,body{background:#000!important;overflow:hidden!important;margin:0!important}';document.head.appendChild(st);addEventListener('resize',function(){scrollTo(0,0)})}catch(e){}
var vol=100,mp=null,want=$want,pend=null,t=null,last=-9,cur=location.pathname.split('/').pop(),errd='',seen=0,cc='';
function activeVid(){try{var d=mp&&mp.getVideoData&&mp.getVideoData();return(d&&d.video_id)||''}catch(e){return''}}
function noCC(){try{mp.unloadModule('captions');mp.unloadModule('cc')}catch(e){}}
function ccOff(s){if(s==1&&cc!=cur){cc=cur;noCC();setTimeout(noCC,1500);setTimeout(noCC,4000)}}
function rep(){try{var v=activeVid();if(v&&v!=cur)return;var ct=mp.getCurrentTime()||0,dt=mp.getDuration()||0;A.time(cur,ct,dt);var s=mp.getPlayerState();ccOff(s);if(s==0&&(!v||v!=cur||ct<1))return;if(s!=last&&s>=0&&s!=3){last=s;A.state(cur,s)}}catch(e){}}
function tick(on){if(on&&!t)t=setInterval(rep,500);else if(!on&&t){clearInterval(t);t=null}}
window.tovState=function(s){var v=activeVid();if(v&&v!=cur)return;ccOff(s);if(s==0&&((mp&&mp.getCurrentTime&&mp.getCurrentTime())||0)<1)return;last=s;tick(s==1||s==3||(want&&s!=0&&s!=2));rep();A.state(cur,s)};
function E(c){var v=activeVid();if(v&&v!=cur)return;if(errd==cur)return;errd=cur;tick(false);A.error(cur,c)}
window.tovError=function(e){E(e&&e.data!=null?e.data:(+e||0))};
setInterval(function(){var x=document.querySelector('.ytp-error'),v=activeVid();
 seen=x&&x.getClientRects().length&&getComputedStyle(x).display!='none'&&(!v||v==cur)?seen+1:0;if(seen>=2)E(-2)},1000);
window.load=function(id,play,at){want=play;cur=id;last=-9;seen=0;errd='';if(!mp){pend=[id,play,at];return}
 if(play){mp.loadVideoById({videoId:id,startSeconds:at});tick(true)}else mp.cueVideoById({videoId:id,startSeconds:at})};
window.play=function(){want=true;if(mp){try{mp.unMute();mp.setVolume(vol)}catch(e){}mp.playVideo();tick(true)}};
window.pause=function(){want=false;tick(false);if(mp)mp.pauseVideo()};
window.seek=function(s){if(mp)mp.seekTo(s,true)};
window.stop=function(){want=false;pend=null;tick(false);if(mp)mp.stopVideo()};
var n=0;(function wait(){var m=document.getElementById('movie_player');
 if(m&&m.getPlayerState){mp=m;mp.addEventListener('onStateChange','tovState');mp.addEventListener('onError','tovError');try{mp.unMute();mp.setVolume(vol)}catch(e){}
  if(pend){var a=pend;pend=null;window.load(a[0],want,a[2])}else{var s=mp.getPlayerState();window.tovState(s);if(want&&s!=1)mp.playVideo()}
  rep();return}
 if(++n<150)setTimeout(wait,100)})();
})();
""".trimIndent()
}
