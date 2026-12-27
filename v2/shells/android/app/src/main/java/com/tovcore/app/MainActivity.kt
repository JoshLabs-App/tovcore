package com.tovcore.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.drawable.Icon
import android.net.Uri
import android.util.Base64
import android.util.Rational
import androidx.core.content.FileProvider
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewOutlineProvider
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.GZIPInputStream
import java.util.zip.Inflater

/**
 * TovCore V2 — Android Native Media Micro-Kernel (`com.tovcore.app.MainActivity`)
 *
 * Dual-Engine Native Playback + Edge-to-Edge Safe Insets + Manual/Auto UpdateChecker:
 *   1. `ExoPlayer` (Media3) with `AudioAttributes(USAGE_MEDIA)` + cross-protocol redirects +
 *      `play.izanm.org` -> `play.j53.net` automatic fallback for MP3 worship tracks.
 *   2. `YouTubeKernel` (>= 200x200dp visible docked card with `Referer: https://tovcore.com/`)
 *      for official YouTube-only & dual-source worship tracks (e.g. Stream of Praise, Clay Music,
 *      CityAlight, Getty). Pauses cleanly on background/screen-off per YouTube policy.
 *   3. Android 15/16 Edge-to-Edge `WindowInsetsCompat` safe padding + Light/Dark status bar sync.
 */
class MainActivity : Activity() {
    companion object {
        private const val TAG = "TovPlayer"
        private const val ACTION_PIP_PREV = "com.tovcore.app.PIP_PREV"
        private const val ACTION_PIP_TOGGLE = "com.tovcore.app.PIP_TOGGLE"
        private const val ACTION_PIP_NEXT = "com.tovcore.app.PIP_NEXT"
        private const val PACK_PATH = "/corpus/tovcore-offline.pack"
        private const val PACK_DIR_PATH = "/corpus/pack-dir.bin"
        private const val LYRICS_PATH_PREFIX = "/lyrics/v1/"
        private const val CORPUS_DELTA_PATH = "/corpus/catalog-delta.json"
        private const val REQ_FILE_CHOOSER = 9001
        private const val PREFS_HOST_CFG = "tov_host_cfg"
    }

    @Volatile
    private var dataMirrorOrigins: List<String> = listOf(
        "https://dl.tovcore.com",
        "https://tovcore.com",
        "https://sg.askbible.me"
    )
    private var pendingDeepLink: String? = null
    private var hasHandledInitialHostInfo: Boolean = false
    private var isLightTheme: Boolean = false
    private var themeBgHex: String = "#121212"
    private var themeNavBgHex: String = "#000000"
    private var pendingFilePathCallback: ValueCallback<Array<Uri>>? = null

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var ytCard: FrameLayout
    private lateinit var ytKernel: YouTubeKernel
    private lateinit var exoPlayer: ExoPlayer
    private lateinit var packStore: PackStore
    private val mainHandler = Handler(Looper.getMainLooper())

    private var currentSongId = ""
    private var currentTitle = ""
    private var currentArtist = ""
    private var currentSourceKind = "none"
    private var currentYoutubeId = ""
    private var currentAudioUrl = ""
    private var ytWantPlay = false
    private var playerSheetOpen = false
    private var interceptBackInJs = false
    private var fallbackAudioUrl: String? = null
    private var allowAudioFallback = false
    private var allowVideoFallback = false
    private var usingCachedFile = false
    private var lastError: String? = null
    private var prewarmedAudioUrl = ""
    private var stallSongId = ""
    private var lastRenderGoneAtMs = 0L
    private var consecutiveRenderGone = 0
    private var isActivityResumed = false
    private var pendingReloadOnResume = false

    private fun reloadAppUrlNoCache() {
        if (!::webView.isInitialized) return
        hasHandledInitialHostInfo = false
        webView.clearCache(false)
        webView.loadUrl("https://appassets.tovcore.local/${packStore.currentEntryPath}")
    }

    private val bootWatchdogRunnable = Runnable {
        if (isActivityResumed && packStore.needsBootHealthCheck()) {
            val rolled = packStore.rollbackUnhealthyActiveBundle("watchdog_timeout", force = false)
            if (rolled && ::webView.isInitialized) {
                reloadAppUrlNoCache()
                armBootWatchdogIfNeeded()
            }
        }
    }

    private val mp3StallRunnable = Runnable {
        if (
            currentSourceKind == "mp3" &&
            !usingCachedFile &&
            currentSongId.isNotEmpty() &&
            currentSongId == stallSongId &&
            exoPlayer.playWhenReady &&
            exoPlayer.playbackState == Player.STATE_BUFFERING &&
            exoPlayer.currentPosition <= 50L &&
            !fallbackAudioUrl.isNullOrEmpty()
        ) {
            Log.w(TAG, "MP3 first-packet stall >3.5s on primary mirror for song=$currentSongId; switching to fallback")
            handleMp3Failure("音源切换中")
        }
    }

    private fun buildExoItem(uri: String): MediaItem =
        MediaItem.Builder()
            .setMediaId(currentSongId)
            .setUri(uri)
            .setMediaMetadata(
                MediaMetadata.Builder()
                    .setTitle(currentTitle)
                    .setArtist(currentArtist)
                    .setAlbumTitle("TovCore")
                    .build()
            )
            .build()

    private fun handleMp3Failure(reason: String) {
        val fb = fallbackAudioUrl
        if (!fb.isNullOrEmpty()) {
            fallbackAudioUrl = null
            exoPlayer.setMediaItem(buildExoItem(fb))
            exoPlayer.prepare()
            exoPlayer.play()
            return
        }
        if (allowVideoFallback && currentYoutubeId.isNotEmpty()) {
            allowVideoFallback = false
            exoPlayer.stop()
            currentSourceKind = "youtube"
            ytWantPlay = true
            lastError = null
            syncYtCardVisibility()
            ytKernel.load(currentYoutubeId, play = true, startMs = 0L)
            pushPlayerState()
            return
        }
        lastError = reason
        pushPlayerState()
    }

    private val exoListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (currentSourceKind != "mp3") return
            if (exoPlayer.currentMediaItem?.mediaId != currentSongId) return
            pushPlayerState()
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (currentSourceKind != "mp3") return
            if (exoPlayer.currentMediaItem?.mediaId != currentSongId) return
            if (playbackState == Player.STATE_ENDED) {
                mainHandler.removeCallbacks(mp3StallRunnable)
                pushPlayerState(ended = true)
            } else if (playbackState == Player.STATE_READY) {
                mainHandler.removeCallbacks(mp3StallRunnable)
                pushPlayerState()
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            if (currentSourceKind != "mp3") return
            if (exoPlayer.currentMediaItem?.mediaId != currentSongId) return
            Log.w(TAG, "ExoPlayer error song=$currentSongId msg=${error.message}")
            handleMp3Failure("音源不可用")
        }
    }

    @Volatile private var packOffsets: IntArray? = null
    @Volatile private var packLengths: IntArray? = null
    @Volatile private var cachedVersesObj: JSONObject? = null

    private val progressRunnable = object : Runnable {
        override fun run() {
            if (
                currentSourceKind == "mp3" &&
                exoPlayer.isPlaying &&
                exoPlayer.currentMediaItem?.mediaId == currentSongId
            ) {
                // Guard against <3s empty placeholder MP3s on izanm ("area_limited" / missing audio)
                val dur = exoPlayer.duration
                if (dur in 1L..2999L) {
                    exoPlayer.stop()
                    handleMp3Failure("音源不可用")
                } else {
                    pushPlayerState()
                }
            }
            mainHandler.postDelayed(this, 500L)
        }
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        packStore = PackStore(this)
        restoreHostConfigFromPrefs()
        intent?.dataString?.takeIf {
            it.startsWith("http://") || it.startsWith("https://") || it.startsWith("tovcore://")
        }?.let {
            pendingDeepLink = it
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val pipFilter = IntentFilter().apply {
                addAction(ACTION_PIP_PREV)
                addAction(ACTION_PIP_TOGGLE)
                addAction(ACTION_PIP_NEXT)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(pipActionReceiver, pipFilter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                registerReceiver(pipActionReceiver, pipFilter)
            }
        }

        // Start foreground MediaSessionService for lock-screen, notification & Bluetooth controls!
        exoPlayer = PlaybackHub.ensurePlayer(this).apply {
            removeListener(exoListener)
            addListener(exoListener)
        }
        runCatching { startService(Intent(this, PlaybackService::class.java)) }

        PlaybackHub.onTransport = { act ->
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "window.__tovOnNativeTransport && window.__tovOnNativeTransport('$act');",
                    null
                )
            }
        }

        ytKernel = YouTubeKernel(this) { evt ->
            if (currentSourceKind != "youtube") return@YouTubeKernel
            when {
                evt == "ended" -> {
                    ytWantPlay = false
                    syncYtCardVisibility()
                    pushPlayerState(ended = true)
                }
                evt.startsWith("error:") -> {
                    ytWantPlay = false
                    ytKernel.stop()
                    syncYtCardVisibility()
                    if (allowAudioFallback && currentAudioUrl.isNotEmpty()) {
                        allowAudioFallback = false
                        currentSourceKind = "mp3"
                        lastError = null
                        exoPlayer.setMediaItem(buildExoItem(currentAudioUrl))
                        exoPlayer.prepare()
                        exoPlayer.play()
                        pushPlayerState()
                    } else {
                        lastError = "视频暂不可用"
                        pushPlayerState()
                    }
                }
                evt == "state:2" -> {
                    ytWantPlay = false
                    updatePipParams()
                    pushPlayerState()
                }
                evt == "state:1" -> {
                    ytWantPlay = true
                    lastError = null
                    syncYtCardVisibility()
                    pushPlayerState()
                }
                evt == "time" -> {
                    pushPlayerState()
                }
            }
        }

        webView = createMainWebView()

        // Docked >= 200x200dp rounded official YouTube slot aligned pixel-for-pixel with NowPlaying cover
        ytCard = FrameLayout(this).apply {
            visibility = View.GONE
            clipChildren = true
            elevation = dp(10).toFloat()
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = dp(8).toFloat()
                setColor(Color.BLACK)
            }
            outlineProvider = ViewOutlineProvider.BACKGROUND
            clipToOutline = true

            addView(
                ytKernel.ensureView(),
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    Gravity.CENTER
                )
            )
        }

        rootContainer = FrameLayout(this).apply {
            clipChildren = true
            setBackgroundColor(Color.parseColor("#121212"))
            addView(
                ytCard,
                FrameLayout.LayoutParams(
                    dp(336),
                    dp(336),
                    Gravity.TOP or Gravity.START
                ).apply {
                    topMargin = dp(64)
                    marginStart = dp(24)
                }
            )
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { v, windowInsets ->
            val bars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            lastBarLeft = bars.left
            lastBarTop = bars.top
            lastBarRight = bars.right
            lastBarBottom = bars.bottom
            lastImeBottom = ime.bottom
            if (immersiveFullscreen) {
                v.setPadding(0, 0, 0, ime.bottom)
            } else {
                v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            }
            WindowInsetsCompat.CONSUMED
        }

        setContentView(rootContainer)
        window.setBackgroundDrawableResource(R.color.splash_bg)
        applySystemBarColors("#121212", "#000000")
        webView.loadUrl("https://appassets.tovcore.local/${packStore.currentEntryPath}")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback?.let { cb ->
                onBackInvokedDispatcher.registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    cb
                )
            }
        }
        armBootWatchdogIfNeeded()
        mainHandler.postDelayed(progressRunnable, 500L)
        triggerSilentPackCheck()
    }

    private fun restoreHostConfigFromPrefs() {
        val cfg = getSharedPreferences(PREFS_HOST_CFG, Context.MODE_PRIVATE)
        cfg.getString("data_mirrors", null)?.let { raw ->
            val arr = runCatching { JSONArray(raw) }.getOrNull()
            if (arr != null) {
                val list = mutableListOf<String>()
                for (i in 0 until arr.length()) {
                    val o = arr.optString(i, "").trim().trimEnd('/')
                    if (PackStore.isTrustedHost(o)) list.add(o)
                }
                if (list.isNotEmpty()) dataMirrorOrigins = list
            }
        }
        val eh = cfg.getString("yt_embed_host", null)
        val ro = cfg.getString("yt_referer", null)
        val varsRaw = cfg.getString("yt_player_vars", null)
        val cScript = cfg.getString("yt_controller_script", null)
        if (!eh.isNullOrBlank() || !ro.isNullOrBlank() || !varsRaw.isNullOrBlank() || !cScript.isNullOrBlank()) {
            val map = varsRaw?.let { raw ->
                runCatching { JSONObject(raw) }.getOrNull()?.let { obj ->
                    val m = LinkedHashMap<String, String>()
                    val keys = obj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        m[k] = obj.optString(k, "")
                    }
                    m
                }
            }
            if (::ytKernel.isInitialized) {
                ytKernel.updateConfig(eh, ro, map, cScript)
            } else {
                mainHandler.post {
                    if (::ytKernel.isInitialized) ytKernel.updateConfig(eh, ro, map, cScript)
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createMainWebView(): WebView {
        return WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.cacheMode = WebSettings.LOAD_DEFAULT
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    pendingFilePathCallback?.onReceiveValue(null)
                    pendingFilePathCallback = filePathCallback
                    val chooserIntent = runCatching { fileChooserParams?.createIntent() }.getOrNull()
                        ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                    return try {
                        @Suppress("DEPRECATION")
                        startActivityForResult(chooserIntent, REQ_FILE_CHOOSER)
                        true
                    } catch (_: Throwable) {
                        pendingFilePathCallback?.onReceiveValue(null)
                        pendingFilePathCallback = null
                        false
                    }
                }
            }
            addJavascriptInterface(TovJsBridge(), "TovAndroidHost")
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val url = request?.url ?: return null
                    if (url.host != "appassets.tovcore.local") return null
                    return serveAppRequest(url.path ?: "/")
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val url = request?.url ?: return false
                    val scheme = url.scheme?.lowercase() ?: ""
                    if (url.host == "appassets.tovcore.local") return false
                    if (!request.isForMainFrame) {
                        if (scheme == "about") return false
                        if (scheme == "http" || scheme == "https") {
                            if (request.hasGesture()) {
                                openExternalUrl(url.toString())
                                return true
                            }
                            val h = url.host?.lowercase() ?: ""
                            val allowedSubframe = PackStore.isTrustedHost(url.toString()) ||
                                h == "youtube.com" || h.endsWith(".youtube.com") ||
                                h == "youtube-nocookie.com" || h.endsWith(".youtube-nocookie.com")
                            return !allowedSubframe
                        }
                        return true
                    }
                    if (scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel") {
                        openExternalUrl(url.toString())
                        return true
                    }
                    if (scheme == "about") return true
                    return false
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    if (view === this@MainActivity.webView && url?.startsWith("https://appassets.tovcore.local/") == true) {
                        armBootWatchdogIfNeeded()
                    }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    if (request?.isForMainFrame == true && packStore.needsBootHealthCheck()) {
                        mainHandler.removeCallbacks(bootWatchdogRunnable)
                        val rolled = packStore.rollbackUnhealthyActiveBundle("nav_load_failed", force = false)
                        if (rolled) {
                            reloadAppUrlNoCache()
                            armBootWatchdogIfNeeded()
                        }
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: RenderProcessGoneDetail?
                ): Boolean {
                    val now = System.currentTimeMillis()
                    consecutiveRenderGone = if (now - lastRenderGoneAtMs < 30_000L) consecutiveRenderGone + 1 else 1
                    lastRenderGoneAtMs = now
                    if (packStore.needsBootHealthCheck() || consecutiveRenderGone >= 2) {
                        consecutiveRenderGone = 0
                        mainHandler.removeCallbacks(bootWatchdogRunnable)
                        packStore.rollbackUnhealthyActiveBundle("render_process_gone", force = true)
                    }
                    mainHandler.post {
                        if (isFinishing || isDestroyed) return@post
                        val old = webView
                        (old.parent as? FrameLayout)?.removeView(old)
                        runCatching { old.destroy() }
                        val fresh = createMainWebView()
                        webView = fresh
                        rootContainer.addView(
                            fresh,
                            FrameLayout.LayoutParams(
                                FrameLayout.LayoutParams.MATCH_PARENT,
                                FrameLayout.LayoutParams.MATCH_PARENT
                            )
                        )
                        hasHandledInitialHostInfo = false
                        syncYtCardVisibility()
                        fresh.loadUrl("https://appassets.tovcore.local/${packStore.currentEntryPath}")
                        armBootWatchdogIfNeeded()
                    }
                    return true
                }
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_FILE_CHOOSER) {
            val cb = pendingFilePathCallback
            pendingFilePathCallback = null
            if (cb != null) {
                val uris = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
                    ?: if (resultCode == RESULT_OK && data?.data != null) arrayOf(data.data!!) else null
                cb.onReceiveValue(uris)
            }
        }
    }

    private fun armBootWatchdogIfNeeded() {
        mainHandler.removeCallbacks(bootWatchdogRunnable)
        if (isActivityResumed && packStore.needsBootHealthCheck()) {
            mainHandler.postDelayed(bootWatchdogRunnable, 6_000L)
        }
    }

    private fun triggerSilentPackCheck() {
        packStore.maybeCheck { res ->
            if (res.optString("status") == "applied") {
                notifyPackReady(res)
            }
        }
    }

    private fun notifyPackReady(res: JSONObject) {
        if (!::webView.isInitialized) return
        val json = res.toString()
        webView.evaluateJavascript("window.__tovOnPackReady && window.__tovOnPackReady($json);", null)
    }

    private var lastBarLeft = 0
    private var lastBarTop = 0
    private var lastBarRight = 0
    private var lastBarBottom = 0
    private var lastImeBottom = 0
    private var ytSlotHiddenByScroll = false
    private var ytUnderWebView = false
    private var immersiveFullscreen = false
    private var ytBlurLevel = 0
    private var inPipMode = false
    private var savedYtLp: FrameLayout.LayoutParams? = null
    private var savedYtViewLp: FrameLayout.LayoutParams? = null
    private var savedYtScaleX = 1f
    private var savedYtScaleY = 1f

    private val pipActionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                ACTION_PIP_PREV -> PlaybackHub.onTransport?.invoke("prev")
                ACTION_PIP_NEXT -> PlaybackHub.onTransport?.invoke("next")
                ACTION_PIP_TOGGLE -> {
                    if (currentSourceKind == "youtube") {
                        if (ytWantPlay || ytKernel.playing) {
                            ytWantPlay = false
                            ytKernel.pause()
                        } else if (currentYoutubeId.isNotEmpty()) {
                            ytWantPlay = true
                            ytKernel.play()
                        }
                        pushPlayerState()
                        updatePipParams()
                    } else {
                        if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                        pushPlayerState()
                        updatePipParams()
                    }
                }
            }
        }
    }

    private fun isVideoActiveForPip(): Boolean {
        return currentSourceKind == "youtube" &&
            currentYoutubeId.isNotEmpty() &&
            (ytWantPlay || ytKernel.playing)
    }

    private fun buildPipActions(): List<RemoteAction> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return emptyList()
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val prevPi = PendingIntent.getBroadcast(this, 101, Intent(ACTION_PIP_PREV).setPackage(packageName), flags)
        val togglePi = PendingIntent.getBroadcast(this, 102, Intent(ACTION_PIP_TOGGLE).setPackage(packageName), flags)
        val nextPi = PendingIntent.getBroadcast(this, 103, Intent(ACTION_PIP_NEXT).setPackage(packageName), flags)
        val playing = if (currentSourceKind == "youtube") (ytWantPlay || ytKernel.playing) else exoPlayer.isPlaying
        return listOf(
            RemoteAction(
                Icon.createWithResource(this, android.R.drawable.ic_media_previous),
                "上一首",
                "上一首",
                prevPi
            ),
            RemoteAction(
                Icon.createWithResource(
                    this,
                    if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
                ),
                if (playing) "暂停" else "播放",
                if (playing) "暂停" else "播放",
                togglePi
            ),
            RemoteAction(
                Icon.createWithResource(this, android.R.drawable.ic_media_next),
                "下一首",
                "下一首",
                nextPi
            )
        )
    }

    private fun buildPipParams(): PictureInPictureParams {
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
            .setActions(buildPipActions())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(isVideoActiveForPip())
            builder.setSeamlessResizeEnabled(true)
        }
        return builder.build()
    }

    private var lastPipAutoEnabled: Boolean? = null
    private var lastPipPlaying: Boolean? = null

    private fun updatePipParams(force: Boolean = false) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        if (!::ytCard.isInitialized) return
        val autoEnabled = isVideoActiveForPip()
        val playing = if (currentSourceKind == "youtube") (ytWantPlay || ytKernel.playing) else exoPlayer.isPlaying
        if (!force && lastPipAutoEnabled == autoEnabled && lastPipPlaying == playing) return
        lastPipAutoEnabled = autoEnabled
        lastPipPlaying = playing
        runCatching {
            setPictureInPictureParams(buildPipParams())
        }
    }

    private fun applyPipVisualLayout(entering: Boolean) {
        if (!::ytCard.isInitialized || !::webView.isInitialized) return
        if (entering) {
            val curLp = ytCard.layoutParams as? FrameLayout.LayoutParams
            if (curLp != null && savedYtLp == null) {
                savedYtLp = FrameLayout.LayoutParams(curLp.width, curLp.height, curLp.gravity).apply {
                    marginStart = curLp.marginStart
                    topMargin = curLp.topMargin
                }
            }
            val ytView = ytKernel.ensureView()
            val curChildLp = ytView.layoutParams as? FrameLayout.LayoutParams
            if (curChildLp != null && savedYtViewLp == null) {
                savedYtViewLp = FrameLayout.LayoutParams(curChildLp.width, curChildLp.height, curChildLp.gravity)
                savedYtScaleX = ytView.scaleX
                savedYtScaleY = ytView.scaleY
            }
            webView.visibility = View.INVISIBLE
            ytCard.visibility = View.VISIBLE
            ytCard.alpha = 1f
            ytCard.elevation = dp(16).toFloat()
            (ytCard.background as? GradientDrawable)?.cornerRadius = 0f
            if (Build.VERSION.SDK_INT >= 31) {
                ytCard.setRenderEffect(null)
            }
            ytCard.layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            ytView.layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
                Gravity.CENTER
            )
            ytView.scaleX = 1f
            ytView.scaleY = 1f
            rootContainer.bringChildToFront(ytCard)
        } else {
            webView.visibility = View.VISIBLE
            savedYtLp?.let {
                ytCard.layoutParams = it
                savedYtLp = null
            }
            val ytView = ytKernel.ensureView()
            savedYtViewLp?.let {
                ytView.layoutParams = it
                ytView.scaleX = savedYtScaleX
                ytView.scaleY = savedYtScaleY
                savedYtViewLp = null
            }
            (ytCard.background as? GradientDrawable)?.cornerRadius =
                if (ytUnderWebView) 0f else dp(8).toFloat()
            syncYtCardVisibility()
        }
    }

    private fun applyImmersiveSystemBars(full: Boolean) {
        if (Build.VERSION.SDK_INT >= 28) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = if (full) {
                    if (Build.VERSION.SDK_INT >= 30) {
                        android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    } else {
                        android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
                } else {
                    android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT
                }
            }
        }
        val controller = WindowCompat.getInsetsController(window, rootContainer)
        if (full) {
            controller.hide(WindowInsetsCompat.Type.systemBars())
            controller.systemBarsBehavior =
                androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            rootContainer.setPadding(0, 0, 0, lastImeBottom)
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
            rootContainer.setPadding(lastBarLeft, lastBarTop, lastBarRight, maxOf(lastBarBottom, lastImeBottom))
        }
    }

    private fun applySystemBarColors(topHex: String, bottomHex: String, lightBars: Boolean = isLightTheme) {
        val topBg = runCatching { Color.parseColor(topHex) }.getOrDefault(Color.parseColor("#121212"))
        val navBg = runCatching { Color.parseColor(bottomHex) }.getOrDefault(Color.parseColor("#000000"))
        rootContainer.setBackgroundColor(topBg)
        @Suppress("DEPRECATION")
        window.statusBarColor = topBg
        @Suppress("DEPRECATION")
        window.navigationBarColor = navBg
        WindowCompat.getInsetsController(window, rootContainer).apply {
            isAppearanceLightStatusBars = lightBars
            isAppearanceLightNavigationBars = lightBars
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val raw = intent.dataString ?: return
        if (raw.startsWith("http://") || raw.startsWith("https://") || raw.startsWith("tovcore://")) {
            if (hasHandledInitialHostInfo && ::webView.isInitialized) {
                pendingDeepLink = null
                val quoted = JSONObject.quote(raw)
                webView.evaluateJavascript("window.__tovOnDeepLink && window.__tovOnDeepLink($quoted);", null)
            } else {
                pendingDeepLink = raw
            }
        }
    }

    private fun openExternalUrl(rawUrl: String): Boolean {
        val parsed = runCatching { Uri.parse(rawUrl) }.getOrNull() ?: return false
        val scheme = parsed.scheme?.lowercase() ?: ""
        if (scheme != "http" && scheme != "https" && scheme != "mailto" && scheme != "tel") return false
        return runCatching {
            startActivity(Intent(Intent.ACTION_VIEW, parsed))
            true
        }.getOrDefault(false)
    }

    private fun mirrorEffectivePath(origin: String, pathSuffix: String): String {
        if (pathSuffix == PACK_PATH || pathSuffix == PACK_DIR_PATH) {
            val host = runCatching { URL(origin).host?.lowercase() ?: "" }.getOrDefault("")
            if (host.startsWith("dl.")) {
                return "/v2$pathSuffix"
            }
        }
        return pathSuffix
    }

    private fun openMirrorConnection(
        pathSuffix: String,
        connectTimeoutMs: Int,
        readTimeoutMs: Int,
        rangeHeader: String? = null
    ): HttpURLConnection? {
        for (origin in dataMirrorOrigins) {
            val effectivePath = mirrorEffectivePath(origin, pathSuffix)
            val conn = runCatching {
                (URL("$origin$effectivePath").openConnection() as HttpURLConnection).apply {
                    connectTimeout = connectTimeoutMs
                    readTimeout = readTimeoutMs
                    if (rangeHeader != null) setRequestProperty("Range", rangeHeader)
                }
            }.getOrNull() ?: continue
            val code = runCatching { conn.responseCode }.getOrDefault(-1)
            if (code == 200 || code == 206) return conn
            runCatching { conn.disconnect() }
        }
        return null
    }

    private fun syncYtCardVisibility() {
        updatePipParams()
        if (inPipMode) {
            applyPipVisualLayout(true)
            return
        }
        val activeYt = (currentSourceKind == "youtube" && currentYoutubeId.isNotEmpty())
        if (!activeYt) {
            ytCard.visibility = View.GONE
            if (Build.VERSION.SDK_INT >= 31) {
                ytCard.setRenderEffect(null)
            }
            return
        }
        ytCard.visibility = View.VISIBLE
        if (Build.VERSION.SDK_INT >= 31) {
            val radii = floatArrayOf(0f, 14f, 28f, 48f)
            val r = radii[ytBlurLevel.coerceIn(0, 3)]
            ytCard.setRenderEffect(
                if (r > 0f && ytUnderWebView) {
                    android.graphics.RenderEffect.createBlurEffect(
                        r,
                        r,
                        android.graphics.Shader.TileMode.CLAMP
                    )
                } else {
                    null
                }
            )
        }
        if (ytUnderWebView) {
            // In Douyin Feed (Portrait & Landscape Fullscreen), ytCard renders underneath transparent WebView
            // so floating action rail, subtitles, blur scrim, and swipe gestures sit cleanly on top of the video!
            ytCard.alpha = 1f
            ytCard.elevation = 0f
            webView.elevation = dp(4).toFloat()
            rootContainer.bringChildToFront(webView)
        } else if (playerSheetOpen && !ytSlotHiddenByScroll && (ytKernel.playing || ytWantPlay)) {
            ytCard.alpha = 1f
            ytCard.elevation = dp(12).toFloat()
            rootContainer.bringChildToFront(ytCard)
        } else {
            // Keep >=200x200dp view live behind opaque WebView while user browses or scrolls Lyrics!
            ytCard.alpha = 1f
            ytCard.elevation = 0f
            webView.elevation = dp(2).toFloat()
            rootContainer.bringChildToFront(webView)
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            Build.VERSION.SDK_INT < Build.VERSION_CODES.S &&
            isVideoActiveForPip() &&
            !isInPictureInPictureMode
        ) {
            runCatching { enterPictureInPictureMode(buildPipParams()) }
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        inPipMode = isInPictureInPictureMode
        applyPipVisualLayout(isInPictureInPictureMode)
        updatePipParams()
    }

    override fun onResume() {
        super.onResume()
        isActivityResumed = true
        if (pendingReloadOnResume && ::webView.isInitialized) {
            pendingReloadOnResume = false
            reloadAppUrlNoCache()
        }
        armBootWatchdogIfNeeded()
        triggerSilentPackCheck()
        updatePipParams()
        if (!inPipMode && (exoPlayer.isPlaying || ytWantPlay)) {
            webView.evaluateJavascript(
                "window.__tovOnNativeTransport && window.__tovOnNativeTransport('open_sheet');",
                null
            )
        }
    }

    override fun onPause() {
        isActivityResumed = false
        mainHandler.removeCallbacks(bootWatchdogRunnable)
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        isActivityResumed = false
        mainHandler.removeCallbacks(bootWatchdogRunnable)
        if (isInPictureInPictureMode || inPipMode) {
            return
        }
        // Screen-Off / Background Seamless Continuation (JOSHUA 2026-10-08 / 10-10):
        //   - Dual-source song: seamlessly switch from YouTube to MP3 at the exact same timestamp!
        //   - Pure-YouTube song: pause video and auto-hop to the next MP3 song in queue!
        if (currentSourceKind == "youtube" && ytWantPlay) {
            val resumeMs = ytKernel.positionMs.coerceAtLeast(0L)
            ytWantPlay = false
            ytKernel.stop()
            syncYtCardVisibility()

            if (currentAudioUrl.isNotEmpty()) {
                Log.i(TAG, "onStop seamless YT->MP3 handoff at ${resumeMs}ms song=$currentSongId")
                currentSourceKind = "mp3"
                exoPlayer.setMediaItem(buildExoItem(currentAudioUrl), resumeMs)
                exoPlayer.prepare()
                exoPlayer.play()
                pushPlayerState()
            } else {
                pushPlayerState()
                webView.evaluateJavascript(
                    "window.__tovOnNativeTransport && window.__tovOnNativeTransport('bg_skip_yt');",
                    null
                )
            }
        }
        val activePlayback = (currentSourceKind == "mp3" && exoPlayer.isPlaying) ||
            (currentSourceKind == "youtube" && ytWantPlay)
        if (!activePlayback && packStore.hasPendingSwap() && ::webView.isInitialized) {
            val swapRes = packStore.commitPendingSwap()
            if (swapRes.optBoolean("swapped", false)) {
                pendingReloadOnResume = true
            }
        }
    }

    private val backInvokedCallback = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        OnBackInvokedCallback { handleBackNavigation() }
    } else {
        null
    }

    private fun handleBackNavigation() {
        if (interceptBackInJs) {
            interceptBackInJs = false
            webView.evaluateJavascript(
                "window.__tovOnNativeTransport && window.__tovOnNativeTransport('close_sheet');",
                null
            )
            return
        }
        if (::webView.isInitialized && webView.canGoBack()) {
            webView.goBack()
        } else {
            finish()
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (interceptBackInJs || (::webView.isInitialized && webView.canGoBack())) {
            handleBackNavigation()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backInvokedCallback?.let { cb ->
                runCatching { onBackInvokedDispatcher.unregisterOnBackInvokedCallback(cb) }
            }
        }
        runCatching { unregisterReceiver(pipActionReceiver) }
        mainHandler.removeCallbacks(progressRunnable)
        mainHandler.removeCallbacks(bootWatchdogRunnable)
        mainHandler.removeCallbacks(mp3StallRunnable)
        PlaybackHub.onTransport = null
        exoPlayer.removeListener(exoListener)
        ytKernel.release()
        (webView.parent as? FrameLayout)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    private fun serveAppRequest(rawPath: String): WebResourceResponse {
        val cors = mapOf("Access-Control-Allow-Origin" to "*")

        // 1. CORS-free native proxy for R2 Static Lyrics (`/lyrics/v1/s/123.json`)
        if (rawPath.startsWith(LYRICS_PATH_PREFIX)) {
            val sub = rawPath.removePrefix(LYRICS_PATH_PREFIX)
            val c = openMirrorConnection("$LYRICS_PATH_PREFIX$sub", 8000, 12000)
            if (c != null) {
                return WebResourceResponse("application/json", "UTF-8", 200, "OK", cors, c.inputStream)
            }
            return WebResourceResponse("application/json", "UTF-8", 200, "OK", cors, ByteArrayInputStream("{}".toByteArray()))
        }

        // 1b. CORS-free OTA incremental catalog delta (`/corpus/catalog-delta.json`)
        if (rawPath == CORPUS_DELTA_PATH) {
            val c = openMirrorConnection(CORPUS_DELTA_PATH, 5000, 8000)
            if (c != null) {
                return WebResourceResponse("application/json", "UTF-8", 200, "OK", cors, c.inputStream)
            }
        }

        // 2. CORS-free stream for One-Click Full Offline Pack (`/corpus/tovcore-offline.pack`)
        if (rawPath == "/corpus/tovcore-offline.pack") {
            val c = openMirrorConnection(PACK_PATH, 10000, 30000)
            if (c != null) {
                val len = c.contentLengthLong
                val headers = if (len > 0) cors + ("Content-Length" to len.toString()) else cors
                return WebResourceResponse("application/octet-stream", null, 200, "OK", headers, c.inputStream)
            }
            return WebResourceResponse("application/json", "UTF-8", 502, "Bad Gateway", cors, ByteArrayInputStream("{}".toByteArray()))
        }

        // 3. On-demand 9KB HTTP 206 Range Shard Slicer (`/corpus/shards/<bucket>.json`)
        if (rawPath.startsWith("/corpus/shards/") && rawPath.endsWith(".json")) {
            val bucketStr = rawPath.removePrefix("/corpus/shards/").removeSuffix(".json")
            val bucketIdx = bucketStr.toIntOrNull()
            if (bucketIdx != null) {
                val jsonBytes = runCatching { fetchRemoteShardViaRange(bucketIdx) }.getOrNull()
                if (jsonBytes != null) {
                    return WebResourceResponse("application/json", "UTF-8", 200, "OK", cors, ByteArrayInputStream(jsonBytes))
                }
            }
            return WebResourceResponse("application/json", "UTF-8", 200, "OK", cors, ByteArrayInputStream("""{"shard":0,"songs":{},"verses":{}}""".toByteArray()))
        }

        // 4. Hot-updated PackStore bundle first, then bundled local UI & 1.05MB Hot Index (`assets/v2/...`)
        val cleanRel = when (rawPath) {
            "", "/", "/index.html" -> "bundle/index.html"
            "/styles.css" -> "bundle/styles.css"
            "/app.js" -> "bundle/app.js"
            else -> rawPath.trimStart('/')
        }
        val rel = "v2/$cleanRel"
        val mime = when {
            cleanRel.endsWith(".html") -> "text/html"
            cleanRel.endsWith(".css") -> "text/css"
            cleanRel.endsWith(".js") || cleanRel.endsWith(".mjs") -> "application/javascript"
            cleanRel.endsWith(".json") -> "application/json"
            cleanRel.endsWith(".svg") -> "image/svg+xml"
            cleanRel.endsWith(".png") -> "image/png"
            cleanRel.endsWith(".jpg") || cleanRel.endsWith(".jpeg") -> "image/jpeg"
            cleanRel.endsWith(".webp") -> "image/webp"
            cleanRel.endsWith(".woff2") -> "font/woff2"
            cleanRel.endsWith(".wasm") -> "application/wasm"
            else -> "application/octet-stream"
        }
        val noStoreHeaders = cors + ("Cache-Control" to "no-store, no-cache")
        return try {
            val stream = packStore.openHotStream(cleanRel)
                ?: packStore.openHotStream("$cleanRel.gz")?.let { GZIPInputStream(it) }
                ?: try {
                    assets.open(rel)
                } catch (_: Exception) {
                    GZIPInputStream(assets.open("$rel.gz"))
                }
            WebResourceResponse(mime, "UTF-8", 200, "OK", noStoreHeaders, stream)
        } catch (_: Exception) {
            WebResourceResponse("application/json", "UTF-8", 404, "Not Found", noStoreHeaders, ByteArrayInputStream("{}".toByteArray()))
        }
    }

    private fun ensureRemotePackDir(): Pair<IntArray, IntArray>? {
        val curOff = packOffsets
        val curLen = packLengths
        if (curOff != null && curLen != null) return curOff to curLen

        val c = openMirrorConnection(PACK_DIR_PATH, 8000, 8000) ?: return null
        val dirBytes = try {
            c.inputStream.use { it.readBytes() }
        } finally {
            c.disconnect()
        }
        if (dirBytes.size < 24 || String(dirBytes, 0, 8, Charsets.US_ASCII) != "TOVPACK2") return null
        val bb = ByteBuffer.wrap(dirBytes).order(ByteOrder.LITTLE_ENDIAN)
        val count = bb.getInt(8)
        if (dirBytes.size < 16 + count * 8) return null
        val offs = IntArray(count)
        val lens = IntArray(count)
        for (i in 0 until count) {
            val pos = 16 + i * 8
            offs[i] = bb.getInt(pos)
            lens[i] = bb.getInt(pos + 4)
        }
        packOffsets = offs
        packLengths = lens
        return offs to lens
    }

    private fun inflateRangeBlock(offset: Int, length: Int): ByteArray {
        val c = openMirrorConnection(PACK_PATH, 8000, 12000, "bytes=$offset-${offset + length - 1}")
            ?: throw IllegalStateException("Pack mirror unavailable")
        val compressed = try {
            c.inputStream.use { it.readBytes() }
        } finally {
            c.disconnect()
        }
        val inflater = Inflater(true)
        inflater.setInput(compressed)
        val out = ByteArrayOutputStream(compressed.size * 3)
        val buf = ByteArray(16 * 1024)
        while (!inflater.finished()) {
            val n = inflater.inflate(buf)
            if (n <= 0) break
            out.write(buf, 0, n)
        }
        inflater.end()
        return out.toByteArray()
    }

    private fun fetchRemoteShardViaRange(bucketIdx: Int): ByteArray? {
        val (offs, lens) = ensureRemotePackDir() ?: return null
        if (bucketIdx < 0 || bucketIdx >= offs.size) return null
        val shardRaw = inflateRangeBlock(offs[bucketIdx], lens[bucketIdx])
        val shardObj = JSONObject(String(shardRaw, Charsets.UTF_8))

        if (offs.size > 1024) {
            val songsObj = shardObj.optJSONObject("songs")
            if (songsObj != null) {
                val needed = HashSet<String>()
                val keys = songsObj.keys()
                while (keys.hasNext()) {
                    val sObj = songsObj.optJSONObject(keys.next()) ?: continue
                    sObj.optJSONObject("eval")?.optJSONArray("scriptureRefs")?.let { arr ->
                        for (i in 0 until arr.length()) needed.add(arr.optString(i))
                    }
                    sObj.optJSONObject("meta")?.optJSONArray("scripture")?.let { arr ->
                        for (i in 0 until arr.length()) needed.add(arr.optString(i))
                    }
                }
                if (needed.isNotEmpty()) {
                    val allVerses = cachedVersesObj ?: JSONObject(
                        String(inflateRangeBlock(offs[1024], lens[1024]), Charsets.UTF_8)
                    ).also { cachedVersesObj = it }
                    val vOut = JSONObject()
                    for (ref in needed) {
                        allVerses.optJSONObject(ref)?.let { vOut.put(ref, it) }
                    }
                    shardObj.put("verses", vOut)
                }
            }
        }
        return shardObj.toString().toByteArray(Charsets.UTF_8)
    }

    /** Reads V1 `SharedPreferences("store")` once so upgrading from v0.3.35 preserves all saves & playlists! */
    private fun extractLegacyV1Migration(): JSONObject? {
        val migPrefs = getSharedPreferences("tov_v2_mig", Context.MODE_PRIVATE)
        if (migPrefs.getBoolean("v1_done", false)) return null
        val v1Raw = getSharedPreferences("store", Context.MODE_PRIVATE).getString("state", null)
        migPrefs.edit().putBoolean("v1_done", true).apply()
        if (v1Raw.isNullOrBlank()) return null

        return runCatching {
            val old = JSONObject(v1Raw)
            val savedArr = JSONArray()
            val seenSaved = HashSet<String>()
            old.optJSONArray("saved")?.let { a ->
                for (i in 0 until a.length()) {
                    val id = a.optString(i)
                    if (id.isNotEmpty() && seenSaved.add(id)) savedArr.put(id)
                }
            }
            old.optJSONArray("more")?.let { a ->
                for (i in 0 until a.length()) {
                    val id = a.optString(i)
                    if (id.isNotEmpty() && seenSaved.add(id)) savedArr.put(id)
                }
            }
            val plOut = JSONArray()
            old.optJSONArray("playlists")?.let { pls ->
                for (i in 0 until pls.length()) {
                    val p = pls.optJSONObject(i) ?: continue
                    if (p.optLong("deleted", 0L) > 0L) continue
                    plOut.put(JSONObject().apply {
                        put("id", p.optString("id"))
                        put("name", p.optString("name"))
                        put("songs", p.optJSONArray("songs") ?: JSONArray())
                    })
                }
            }
            JSONObject().apply {
                put("saved", savedArr)
                put("liked", old.optJSONArray("liked") ?: JSONArray())
                put("skip", old.optJSONArray("skip") ?: JSONArray())
                put("block", old.optJSONArray("block") ?: JSONArray())
                put("playlists", plOut)
            }
        }.getOrNull()
    }

    private fun buildStateJson(ended: Boolean = false): JSONObject {
        val isMp3 = (currentSourceKind == "mp3")
        val isYt = (currentSourceKind == "youtube")
        val posSec = when {
            isMp3 -> exoPlayer.currentPosition.coerceAtLeast(0L) / 1000.0
            isYt -> ytKernel.positionMs.coerceAtLeast(0L) / 1000.0
            else -> 0.0
        }
        val durSec = when {
            isMp3 && exoPlayer.duration > 0 -> exoPlayer.duration / 1000.0
            isYt && ytKernel.durationMs > 0 -> ytKernel.durationMs / 1000.0
            else -> 0.0
        }
        val playingNow = when {
            isMp3 -> exoPlayer.isPlaying || (exoPlayer.playWhenReady && exoPlayer.playbackState == Player.STATE_BUFFERING)
            isYt -> ytWantPlay || ytKernel.playing
            else -> false
        }
        return JSONObject().apply {
            put("songId", currentSongId)
            put("title", currentTitle)
            put("artist", currentArtist)
            put("sourceKind", currentSourceKind)
            put("playing", playingNow)
            put("positionSec", posSec)
            put("durationSec", durSec)
            put("usingCachedFile", usingCachedFile)
            put("error", lastError ?: JSONObject.NULL)
            if (ended) put("ended", true)
        }
    }

    private fun pushPlayerState(ended: Boolean = false) {
        val snap = buildStateJson(ended).toString()
        webView.evaluateJavascript("window.__tovOnNativePlayerEvent && window.__tovOnNativePlayerEvent($snap);", null)
    }

    inner class TovJsBridge {
        @JavascriptInterface
        fun postMessage(rawJson: String) {
            mainHandler.post {
                val msg = runCatching { JSONObject(rawJson) }.getOrNull() ?: return@post
                val id = msg.optInt("id", 0)
                val action = msg.optString("action", "")
                val payload = msg.optJSONObject("payload") ?: JSONObject()
                handleBridgeAction(id, action, payload)
            }
        }
    }

    private fun handleBridgeAction(id: Int, action: String, payload: JSONObject) {
        when (action) {
            "host.info" -> {
                hasHandledInitialHostInfo = true
                reply(id, JSONObject().apply {
                    put("platform", "android")
                    put("shellVersion", UpdateChecker.currentVersionLabel(this@MainActivity))
                    put("bundleId", packStore.currentBundleId)
                    put("shellProtocolVersion", PackStore.SUPPORTED_SHELL_PROTOCOL)
                    put("packChannel", packStore.getChannel())
                    put("quarantinedCount", packStore.quarantinedBundleIds().size)
                    put("hasPendingSwap", packStore.hasPendingSwap())
                    put("nativeAudio", true)
                    pendingDeepLink?.let {
                        put("initialDeepLink", it)
                        pendingDeepLink = null
                    }
                    extractLegacyV1Migration()?.let { put("legacyMigration", it) }
                })
            }

            "pack.bootHealthy" -> {
                mainHandler.removeCallbacks(bootWatchdogRunnable)
                consecutiveRenderGone = 0
                val marked = packStore.markCurrentBundleHealthy()
                reply(id, JSONObject().apply {
                    put("ok", true)
                    put("marked", marked)
                    put("bundleId", packStore.currentBundleId)
                })
            }

            "pack.bootFailed" -> {
                mainHandler.removeCallbacks(bootWatchdogRunnable)
                val reason = payload.optString("reason", "js_boot_failed")
                val rolled = packStore.rollbackUnhealthyActiveBundle(reason, force = false)
                reply(id, JSONObject().apply {
                    put("ok", true)
                    put("rolledBack", rolled)
                })
                if (rolled && ::webView.isInitialized) {
                    reloadAppUrlNoCache()
                    armBootWatchdogIfNeeded()
                }
            }

            "pack.commitPending" -> {
                val res = packStore.commitPendingSwap()
                reply(id, res)
            }

            "pack.setBases" -> {
                val arr = payload.optJSONArray("bases")
                val list = mutableListOf<String>()
                if (arr != null) {
                    for (i in 0 until arr.length()) {
                        val s = arr.optString(i, "").trim()
                        if (s.isNotEmpty()) list.add(s)
                    }
                }
                val saved = packStore.setCustomBases(list)
                reply(id, JSONObject().apply { put("ok", true); put("bases", JSONArray(saved)) })
            }

            "pack.setChannel" -> {
                val ch = payload.optString("channel", "stable")
                val applied = packStore.setChannel(ch)
                reply(id, JSONObject().apply {
                    put("ok", true)
                    put("channel", applied)
                })
            }

            "host.theme" -> {
                val theme = payload.optString("theme", "dark").lowercase()
                isLightTheme = (theme == "light")
                val bgHex = payload.optString("backgroundHex", if (isLightTheme) "#F7F5F0" else "#121212")
                themeBgHex = bgHex
                themeNavBgHex = bgHex
                if (!playerSheetOpen) applySystemBarColors(bgHex, bgHex, isLightTheme)
                reply(id, JSONObject().apply { put("ok", true); put("theme", if (isLightTheme) "light" else "dark") })
            }

            "host.ytConfig" -> {
                val eh = payload.optString("embedHost", "").takeIf { it.isNotEmpty() }
                val ro = payload.optString("refererOrigin", "").takeIf { it.isNotEmpty() }
                val cScript = if (payload.has("controllerScript")) payload.optString("controllerScript", "") else null
                val pVarsObj = payload.optJSONObject("playerVars")
                val pVars = pVarsObj?.let { obj ->
                    val map = LinkedHashMap<String, String>()
                    val keys = obj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        map[k] = obj.optString(k, "")
                    }
                    map
                }
                ytKernel.updateConfig(eh, ro, pVars, cScript)
                val ed = getSharedPreferences(PREFS_HOST_CFG, Context.MODE_PRIVATE).edit()
                if (eh != null) ed.putString("yt_embed_host", eh)
                if (ro != null) ed.putString("yt_referer", ro)
                if (pVarsObj != null) ed.putString("yt_player_vars", pVarsObj.toString())
                if (cScript != null) {
                    if (cScript.trim().isEmpty()) ed.remove("yt_controller_script")
                    else if (cScript.trim().length <= 16_384) ed.putString("yt_controller_script", cScript.trim())
                }
                ed.apply()
                reply(id, JSONObject().apply { put("ok", true) })
            }

            "host.setDataMirrors" -> {
                val arr = payload.optJSONArray("origins")
                if (arr != null) {
                    val list = mutableListOf<String>()
                    for (i in 0 until arr.length()) {
                        val o = arr.optString(i, "").trim().trimEnd('/')
                        if (PackStore.isTrustedHost(o)) list.add(o)
                    }
                    if (list.isNotEmpty()) {
                        dataMirrorOrigins = list
                        getSharedPreferences(PREFS_HOST_CFG, Context.MODE_PRIVATE)
                            .edit()
                            .putString("data_mirrors", JSONArray(list).toString())
                            .apply()
                    }
                }
                reply(id, JSONObject().apply { put("ok", true) })
            }

            "system.openExternal" -> {
                val ok = openExternalUrl(payload.optString("url", ""))
                reply(id, JSONObject().apply { put("ok", ok) })
            }

            "system.copyText" -> {
                val text = payload.optString("text", "")
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                cm?.setPrimaryClip(ClipData.newPlainText("TovCore", text))
                reply(id, JSONObject().apply { put("ok", true) })
            }

            "system.keepAwake" -> {
                val enabled = payload.optBoolean("enabled", false)
                if (enabled) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                reply(id, JSONObject().apply { put("ok", true); put("enabled", enabled) })
            }

            "system.haptic" -> {
                if (::webView.isInitialized) {
                    webView.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                }
                reply(id, JSONObject().apply { put("ok", true) })
            }

            "host.sheet" -> {
                playerSheetOpen = payload.optBoolean("open", false)
                interceptBackInJs = payload.optBoolean("interceptBack", playerSheetOpen)
                ytUnderWebView = payload.optBoolean("ytUnderWebView", false)
                val wantFull = payload.optBoolean("immersiveFullscreen", false)
                if (wantFull != immersiveFullscreen) {
                    immersiveFullscreen = wantFull
                    applyImmersiveSystemBars(wantFull)
                }
                ytBlurLevel = payload.optInt("blurLevel", 0).coerceIn(0, 3)

                val orient = payload.optString("orientation", "")
                if (orient == "landscape") {
                    requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                } else if (orient == "portrait") {
                    requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                    mainHandler.postDelayed({
                        if (!immersiveFullscreen) {
                            requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                        }
                    }, 750L)
                } else if (orient == "unspecified") {
                    requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                }

                if (inPipMode) {
                    applyPipVisualLayout(true)
                } else {
                (ytCard.background as? GradientDrawable)?.cornerRadius =
                    if (ytUnderWebView) 0f else dp(8).toFloat()

                if (playerSheetOpen) {
                    val topHex = payload.optString("topHex", "#121212")
                    val bottomHex = payload.optString("bottomHex", "#121212")
                    applySystemBarColors(topHex, bottomHex, lightBars = false)
                    val rect = payload.optJSONObject("ytRect")
                    if (rect != null) {
                        val xDp = rect.optInt("x", 24)
                        val yDp = rect.optInt("y", 64)
                        val wDp = rect.optInt("w", 336).coerceAtLeast(204)
                        val hDp = rect.optInt("h", 336).coerceAtLeast(204)
                        ytSlotHiddenByScroll = (!ytUnderWebView && yDp < -40)
                        val boxW = dp(wDp)
                        val boxH = dp(hDp)
                        val lp = ytCard.layoutParams as FrameLayout.LayoutParams
                        lp.width = boxW
                        lp.height = boxH
                        lp.marginStart = if (ytUnderWebView) dp(xDp) else dp(xDp.coerceAtLeast(0))
                        lp.topMargin = if (ytUnderWebView) dp(yDp) else dp(yDp.coerceAtLeast(0))
                        ytCard.layoutParams = lp

                        // Keep inner YouTube WebView at exact 16:9 (baseW x baseH) so YouTube NEVER letterboxes internally,
                        // then GPU-scale around center to fill (boxW x boxH) so 1:1 and 9:16 truly zoom & crop the video!
                        val baseW = boxW
                        val baseH = ((boxW * 9) / 16).coerceAtLeast(1)
                        val ytView = ytKernel.ensureView()
                        val childLp = ytView.layoutParams as FrameLayout.LayoutParams
                        childLp.width = baseW
                        childLp.height = baseH
                        childLp.gravity = Gravity.CENTER
                        ytView.layoutParams = childLp
                        val scale = maxOf(1f, boxH.toFloat() / baseH.toFloat())
                        ytView.pivotX = baseW / 2f
                        ytView.pivotY = baseH / 2f
                        ytView.scaleX = scale
                        ytView.scaleY = scale
                    } else {
                        ytSlotHiddenByScroll = false
                    }
                } else {
                    ytSlotHiddenByScroll = false
                    ytUnderWebView = false
                    ytBlurLevel = 0
                    if (immersiveFullscreen) {
                        immersiveFullscreen = false
                        applyImmersiveSystemBars(false)
                    }
                    applySystemBarColors(themeBgHex, themeNavBgHex, isLightTheme)
                }
                }
                syncYtCardVisibility()
                reply(id, JSONObject().apply { put("ok", true) })
            }

            "system.share" -> {
                val title = payload.optString("title", "TovCore")
                val url = payload.optString("url", "https://tovcore.com")
                val text = payload.optString("text", "$title · $url")
                val imageDataUrl = payload.optString("imageDataUrl", "")
                val fileDataB64 = payload.optString("fileDataBase64", "")
                val rawFileName = payload.optString("fileName", "tovcore-export.bin")
                val mimeType = payload.optString("mimeType", "*/*").ifBlank { "*/*" }
                runCatching {
                    val send = if (fileDataB64.isNotEmpty()) {
                        val safeName = rawFileName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "tovcore-export.bin" }
                        val bytes = Base64.decode(fileDataB64, Base64.DEFAULT)
                        val shareDir = File(cacheDir, "share").apply { mkdirs() }
                        val exportFile = File(shareDir, safeName)
                        exportFile.writeBytes(bytes)
                        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", exportFile)
                        Intent(Intent.ACTION_SEND).apply {
                            type = mimeType
                            putExtra(Intent.EXTRA_SUBJECT, title)
                            putExtra(Intent.EXTRA_STREAM, uri)
                            clipData = ClipData.newRawUri(title, uri)
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                    } else if (imageDataUrl.startsWith("data:image/png;base64,")) {
                        val b64 = imageDataUrl.removePrefix("data:image/png;base64,")
                        val bytes = Base64.decode(b64, Base64.DEFAULT)
                        val shareDir = File(cacheDir, "share").apply { mkdirs() }
                        val posterFile = File(shareDir, "tovcore-group-poster.png")
                        posterFile.writeBytes(bytes)
                        val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", posterFile)
                        Intent(Intent.ACTION_SEND).apply {
                            type = "image/png"
                            putExtra(Intent.EXTRA_SUBJECT, title)
                            putExtra(Intent.EXTRA_TEXT, text)
                            putExtra(Intent.EXTRA_STREAM, uri)
                            clipData = ClipData.newRawUri(title, uri)
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        }
                    } else {
                        Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(Intent.EXTRA_SUBJECT, title)
                            putExtra(Intent.EXTRA_TEXT, text)
                        }
                    }
                    startActivity(Intent.createChooser(send, title))
                }
                reply(id, JSONObject().apply { put("ok", true) })
            }

            "pack.checkUpdate" -> {
                val manual = payload.optBoolean("manual", true)
                packStore.check(manual = manual) { res ->
                    if (res.optString("status") == "applied") {
                        notifyPackReady(res)
                    }
                    reply(id, res)
                }
            }

            "app.checkUpdate" -> {
                val manual = payload.optBoolean("manual", true)
                packStore.check(manual = manual) { res ->
                    val status = res.optString("status", "latest")
                    val hostUpgradeNeeded = res.optBoolean("hostUpgradeNeeded", false)
                    val curVer = runCatching { packageManager.getPackageInfo(packageName, 0).versionName ?: "2.1.10" }.getOrDefault("2.1.10")
                    if (status == "applied") {
                        notifyPackReady(res)
                        reply(id, JSONObject().apply {
                            put("hasUpdate", true)
                            put("channel", "pack")
                            put("status", "applied")
                            put("bundleId", res.optString("bundleId", packStore.currentBundleId))
                            put("currentVersion", curVer)
                            put("latestVersion", res.optString("version", curVer).ifEmpty { curVer })
                            put("message", "已静默就绪新版，切后台或空闲时自动生效")
                        })
                    } else if (!hostUpgradeNeeded) {
                        reply(id, JSONObject().apply {
                            put("hasUpdate", false)
                            put("channel", "pack")
                            put("status", status)
                            put("bundleId", packStore.currentBundleId)
                            put("currentVersion", curVer)
                            put("latestVersion", curVer)
                            put("message", "当前已是最新版本 v$curVer")
                        })
                    } else {
                        UpdateChecker.checkManual(this, packStore.effectiveMirrorOrigins()) { hasUpdate, cVer, latestVer, msg ->
                            reply(id, JSONObject().apply {
                                put("hasUpdate", hasUpdate)
                                put("channel", "native")
                                put("currentVersion", cVer)
                                put("latestVersion", latestVer)
                                put("message", msg)
                            })
                        }
                    }
                }
            }

            "player.preloadNext" -> {
                val url = payload.optString("audioUrl")
                if (url.startsWith("https://") && url != prewarmedAudioUrl) {
                    prewarmedAudioUrl = url
                    Thread {
                        var conn: HttpURLConnection? = null
                        try {
                            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                                connectTimeout = 5000
                                readTimeout = 5000
                                setRequestProperty("Range", "bytes=0-32767")
                                setRequestProperty("User-Agent", "TovCore/2.0 (Android)")
                            }
                            conn.inputStream.use { it.read(ByteArray(4096)) }
                        } catch (_: Throwable) {
                        } finally {
                            conn?.disconnect()
                        }
                    }.start()
                }
                reply(id, JSONObject().apply { put("ok", true) })
            }

            "player.load" -> {
                mainHandler.removeCallbacks(mp3StallRunnable)
                currentSongId = payload.optString("songId")
                currentTitle = payload.optString("title")
                currentArtist = payload.optString("artist")
                currentSourceKind = payload.optString("sourceKind", "mp3")
                currentYoutubeId = payload.optString("youtubeId")
                currentAudioUrl = payload.optString("audioUrl")
                fallbackAudioUrl = payload.optString("fallbackAudioUrl").takeIf { it.isNotEmpty() }
                allowAudioFallback = payload.optBoolean("allowAudioFallback", currentAudioUrl.isNotEmpty())
                allowVideoFallback = payload.optBoolean("allowVideoFallback", currentYoutubeId.isNotEmpty())
                val autoplay = payload.optBoolean("autoplay", false)
                lastError = null
                Log.i(TAG, "player.load id=$currentSongId kind=$currentSourceKind yt=$currentYoutubeId auto=$autoplay")

                if (currentSourceKind == "mp3") {
                    ytWantPlay = false
                    ytKernel.stop()
                    syncYtCardVisibility()

                    val safeCacheId = currentSongId.replace(Regex("[^A-Za-z0-9._-]"), "_")
                    val cacheFile = File(filesDir, "audio-cache/${safeCacheId}.mp3")
                    val targetUri = if (cacheFile.exists()) {
                        usingCachedFile = true
                        cacheFile.toURI().toString()
                    } else {
                        usingCachedFile = false
                        payload.optString("audioUrl")
                    }
                    if (targetUri.isNotEmpty()) {
                        exoPlayer.setMediaItem(buildExoItem(targetUri))
                        exoPlayer.prepare()
                        exoPlayer.playWhenReady = autoplay
                        if (autoplay && !usingCachedFile && !fallbackAudioUrl.isNullOrEmpty()) {
                            stallSongId = currentSongId
                            mainHandler.postDelayed(mp3StallRunnable, 3500L)
                        }
                    }
                } else if (currentSourceKind == "youtube") {
                    exoPlayer.pause()
                    usingCachedFile = false
                    ytWantPlay = autoplay
                    syncYtCardVisibility()
                    if (currentYoutubeId.isNotEmpty() && autoplay) {
                        ytKernel.load(currentYoutubeId, play = true, startMs = 0L)
                    } else if (currentYoutubeId.isNotEmpty()) {
                        // Defer loading YouTube WebView until user explicitly presses Play
                        ytKernel.stop()
                    }
                } else {
                    ytWantPlay = false
                    ytKernel.stop()
                    syncYtCardVisibility()
                    exoPlayer.pause()
                }
                val snap = buildStateJson()
                pushPlayerState()
                reply(id, snap)
            }

            "player.control" -> {
                val cmd = payload.optString("cmd")
                Log.i(TAG, "player.control cmd=$cmd kind=$currentSourceKind yt=$currentYoutubeId")
                if (currentSourceKind == "youtube") {
                    when (cmd) {
                        "play" -> {
                            ytWantPlay = true
                            syncYtCardVisibility()
                            ytKernel.load(currentYoutubeId, play = true, startMs = ytKernel.positionMs)
                        }
                        "pause" -> {
                            ytWantPlay = false
                            ytKernel.pause()
                        }
                        "toggle" -> {
                            if (ytWantPlay || ytKernel.playing) {
                                ytWantPlay = false
                                ytKernel.pause()
                            } else {
                                ytWantPlay = true
                                syncYtCardVisibility()
                                ytKernel.load(currentYoutubeId, play = true, startMs = ytKernel.positionMs)
                            }
                        }
                        "seek" -> {
                            val targetMs = (payload.optDouble("positionSec", 0.0) * 1000.0).toLong()
                            ytKernel.seek(targetMs)
                        }
                        "stop" -> {
                            ytWantPlay = false
                            ytKernel.stop()
                            syncYtCardVisibility()
                        }
                    }
                } else {
                    when (cmd) {
                        "play" -> {
                            if (exoPlayer.playbackState == Player.STATE_IDLE) exoPlayer.prepare()
                            exoPlayer.play()
                        }
                        "pause" -> exoPlayer.pause()
                        "toggle" -> {
                            if (exoPlayer.isPlaying || exoPlayer.playWhenReady) {
                                exoPlayer.pause()
                            } else {
                                if (exoPlayer.playbackState == Player.STATE_IDLE) exoPlayer.prepare()
                                exoPlayer.play()
                            }
                        }
                        "seek" -> exoPlayer.seekTo((payload.optDouble("positionSec", 0.0) * 1000).toLong())
                        "stop" -> exoPlayer.stop()
                    }
                }
                val snap = buildStateJson()
                pushPlayerState()
                reply(id, snap)
            }

            "player.state" -> reply(id, buildStateJson())

            "keychain.get" -> {
                val prefs = getSharedPreferences("tov_v2_vault", Context.MODE_PRIVATE)
                val token = prefs.getString(payload.optString("accountKey"), null)
                reply(id, JSONObject().apply { put("token", token ?: JSONObject.NULL) })
            }

            "keychain.set" -> {
                val prefs = getSharedPreferences("tov_v2_vault", Context.MODE_PRIVATE)
                val key = payload.optString("accountKey")
                if (payload.isNull("token")) prefs.edit().remove(key).apply()
                else prefs.edit().putString(key, payload.optString("token")).apply()
                reply(id, JSONObject().apply { put("ok", true) })
            }

            "system.metrics" -> {
                val pssKb = Debug.getPss()
                val mb = ((pssKb / 1024.0) * 10.0).toInt() / 10.0
                reply(id, JSONObject().apply {
                    put("platform", "android")
                    put("shellVersion", UpdateChecker.currentVersionLabel(this@MainActivity))
                    put("nativeAudio", true)
                    put("physFootprintMB", mb)
                    put("cpuPercent", 0.5)
                    put("cachedAudioCount", 0)
                    put("cachedAudioBytes", 0)
                })
            }

            else -> reply(id, JSONObject().apply {
                put("ok", false)
                put("unsupported", true)
                put("action", action)
            })
        }
    }

    private fun reply(id: Int, data: JSONObject) {
        val env = JSONObject().apply {
            put("id", id)
            put("ok", true)
            put("data", data)
        }.toString()
        webView.evaluateJavascript("window.__tovHostResolve && window.__tovHostResolve($env);", null)
    }
}
