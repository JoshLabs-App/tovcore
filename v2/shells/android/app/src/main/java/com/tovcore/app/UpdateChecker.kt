package com.tovcore.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

object UpdateChecker {
    private val VERSION_URLS = listOf(
        "https://dl.tovcore.com/version.json",
        "https://sg.askbible.me/version.json",
        "https://tovcore.com/version.json",
    )
    private const val PREFS = "update_check"
    private const val KEY_SKIPPED = "skipped_code"
    private const val APK_DIR = "apk"
    private const val MIN_INTERVAL_MS = 6 * 3600_000L

    @Volatile private var lastCheck = 0L

    private fun tr(zh: String, en: String): String {
        return if (Locale.getDefault().language.startsWith("zh")) zh else en
    }

    fun checkThrottled(activity: Activity) {
        val now = System.currentTimeMillis()
        if (now - lastCheck < MIN_INTERVAL_MS) return
        lastCheck = now
        check(activity, manual = false, onResult = null)
    }

    fun checkManual(
        activity: Activity,
        extraOrigins: List<String> = emptyList(),
        onResult: (hasUpdate: Boolean, currentVer: String, latestVer: String, message: String) -> Unit
    ) {
        lastCheck = System.currentTimeMillis()
        check(activity, manual = true, extraOrigins = extraOrigins, onResult = onResult)
    }

    fun currentVersionLabel(activity: Activity): String {
        val pi = activity.packageManager.getPackageInfo(activity.packageName, 0)
        val name = pi.versionName ?: "2.0.1"
        val code = if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
        return "$name ($code)"
    }

    fun check(
        activity: Activity,
        manual: Boolean = false,
        extraOrigins: List<String> = emptyList(),
        onResult: ((Boolean, String, String, String) -> Unit)? = null
    ) {
        Thread {
            val curLabel = currentVersionLabel(activity)
            val candidateUrls = mutableListOf<String>()
            for (origin in extraOrigins) {
                val clean = origin.trim().trimEnd('/')
                if (clean.startsWith("https://")) {
                    val u = "$clean/version.json"
                    if (!candidateUrls.contains(u)) candidateUrls.add(u)
                }
            }
            for (u in VERSION_URLS) {
                if (!candidateUrls.contains(u)) candidateUrls.add(u)
            }
            var info: JSONObject? = null
            for (verUrl in candidateUrls) {
                info = runCatching {
                    val c = URL("$verUrl?t=${System.currentTimeMillis()}").openConnection() as HttpURLConnection
                    c.connectTimeout = 8000
                    c.readTimeout = 8000
                    c.useCaches = false
                    c.setRequestProperty("Cache-Control", "no-cache")
                    try {
                        if (c.responseCode == 200) JSONObject(c.inputStream.bufferedReader().readText()) else null
                    } finally {
                        c.disconnect()
                    }
                }.getOrNull()
                if (info != null) break
            }

            if (info == null) {
                if (onResult != null) {
                    activity.runOnUiThread {
                        onResult(false, curLabel, curLabel, tr("网络异常，未能连上更新服务器", "Network error while checking updates"))
                    }
                }
                return@Thread
            }

            val latest = info.optLong("versionCode", 0)
            val version = info.optString("version").ifBlank { latest.toString() }
            val prefs = activity.getSharedPreferences(PREFS, Activity.MODE_PRIVATE)
            if (latest <= currentCode(activity)) {
                File(activity.cacheDir, APK_DIR).deleteRecursively()
                if (onResult != null) {
                    activity.runOnUiThread {
                        onResult(
                            false,
                            curLabel,
                            "$version ($latest)",
                            tr("当前已是最新版本 v$curLabel", "Already up to date (v$curLabel)")
                        )
                    }
                }
                return@Thread
            }
            // Manual check deliberately ignores KEY_SKIPPED so user can always trigger update on demand!
            if (!manual && latest == prefs.getLong(KEY_SKIPPED, 0)) return@Thread

            val notes = info.optString("notes")
            val page = info.optString("downloadUrl")
            val apk = info.optString("apkUrl")
            activity.runOnUiThread {
                onResult?.invoke(
                    true,
                    curLabel,
                    "$version ($latest)",
                    tr("发现新版本 v$version ($latest)，请点击弹窗「立即更新」", "New version v$version ($latest) found!")
                )
                if (activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                AlertDialog.Builder(activity)
                    .setTitle(tr("有新版本 v$version", "New version v$version"))
                    .setMessage(
                        (if (notes.isBlank()) "" else "$notes\n\n") +
                            tr("直接覆盖升级，收藏和歌单都不会丢。", "Updates in place — your saves and playlists stay.")
                    )
                    .setPositiveButton(tr("立即更新", "Update now")) { _, _ ->
                        if (apk.isBlank()) openPage(activity, page) else download(activity, apk, latest, page)
                    }
                    .setNegativeButton(tr("以后再说", "Later")) { _, _ ->
                        prefs.edit().putLong(KEY_SKIPPED, latest).apply()
                    }
                    .show()
            }
        }.start()
    }

    private fun download(activity: Activity, apkUrl: String, code: Long, page: String) {
        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            isIndeterminate = true
        }
        val label = TextView(activity).apply { text = tr("正在下载…", "Downloading…") }
        val pad = (20 * activity.resources.displayMetrics.density).toInt()
        val box = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad / 2, pad, 0)
            addView(bar)
            addView(label)
        }
        val cancel = AtomicBoolean(false)
        val dialog = AlertDialog.Builder(activity)
            .setTitle(tr("下载新版本", "Downloading update"))
            .setView(box)
            .setCancelable(false)
            .setNegativeButton(tr("取消", "Cancel")) { _, _ -> cancel.set(true) }
            .show()

        Thread {
            val dir = File(activity.cacheDir, APK_DIR).apply { deleteRecursively(); mkdirs() }
            val file = File(dir, "tovcore-$code.apk")
            val ok = runCatching {
                val sep = if ('?' in apkUrl) '&' else '?'
                val c = URL("$apkUrl${sep}v=$code").openConnection() as HttpURLConnection
                c.connectTimeout = 10000
                c.readTimeout = 20000
                c.useCaches = false
                try {
                    val total = c.contentLengthLong
                    var done = 0L
                    var lastPct = -1
                    c.inputStream.use { input ->
                        file.outputStream().use { out ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                if (cancel.get()) return@runCatching false
                                val n = input.read(buf)
                                if (n < 0) break
                                out.write(buf, 0, n)
                                done += n
                                val pct = if (total > 0) (done * 100 / total).toInt() else -1
                                if (pct != lastPct) {
                                    lastPct = pct
                                    activity.runOnUiThread {
                                        if (pct >= 0) {
                                            bar.isIndeterminate = false
                                            bar.progress = pct
                                        }
                                        label.text = "%.1f MB".format(done / 1048576.0) +
                                            (if (total > 0) " / %.1f MB".format(total / 1048576.0) else "")
                                    }
                                }
                            }
                        }
                    }
                    total <= 0 || done == total
                } finally {
                    c.disconnect()
                }
            }.getOrDefault(false) && archiveCode(activity, file) >= code

            activity.runOnUiThread {
                runCatching { dialog.dismiss() }
                if (cancel.get() || activity.isFinishing || activity.isDestroyed) return@runOnUiThread
                if (ok) install(activity, file)
                else {
                    file.delete()
                    AlertDialog.Builder(activity)
                        .setTitle(tr("下载没有成功", "Download failed"))
                        .setMessage(tr("可能是网络不稳定。可以稍后重新打开 App 再试，或者去下载页手动安装。", "Try again later or open the download page."))
                        .setPositiveButton(tr("去下载页", "Open download page")) { _, _ -> openPage(activity, page) }
                        .setNegativeButton(tr("关闭", "Close"), null)
                        .show()
                }
            }
        }.start()
    }

    private fun install(activity: Activity, file: File) {
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
        val i = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { activity.startActivity(i) }
    }

    private fun openPage(activity: Activity, url: String) {
        if (url.isNotBlank()) runCatching { activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
    }

    private fun archiveCode(activity: Activity, file: File): Long {
        val pi = activity.packageManager.getPackageArchiveInfo(file.path, 0) ?: return 0
        if (pi.packageName != activity.packageName) return 0
        return if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    }

    private fun currentCode(activity: Activity): Long {
        val pi = activity.packageManager.getPackageInfo(activity.packageName, 0)
        return if (Build.VERSION.SDK_INT >= 28) pi.longVersionCode else @Suppress("DEPRECATION") pi.versionCode.toLong()
    }
}
