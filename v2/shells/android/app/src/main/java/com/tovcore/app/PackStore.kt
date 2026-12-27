// 用途：Android 不死壳离线前端包托管与静默热更（多域名容灾 + 灰度通道 + staging/active/previous 原子切包 + 看门狗熔断回滚）。
package com.tovcore.app

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.UUID
import java.util.concurrent.Executors

class PackStore(
    private val context: Context,
    private val signingPublicKeyBase64: String = PACK_SIGNING_PUBLIC_KEY_B64
) {
    companion object {
        const val SUPPORTED_SHELL_PROTOCOL = 1
        const val PACK_SIGNING_PUBLIC_KEY_B64 =
            "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEG4n96fxYhIrWiSivuP6616QNAH7+cODgcudgPL/U1R95aax1C6+b0PiWpiGZMWRn3XzT/oF82JWT9Kw1zQRdOQ=="
        val PROD_BASES = listOf(
            "https://dl.tovcore.com/v3/",
            "https://sg.askbible.me/v3/",
            "https://tovcore.com/v3/",
        )
        private const val CHECK_EVERY_MS = 15 * 60 * 1000L
        private const val TAG = "TovPackStore"
        private const val PREFS = "tov_pack_store_v3"
        private const val KEY_CHANNEL = "update_channel"
        private const val KEY_BAD_BUNDLES = "bad_bundle_ids"
        private const val KEY_LAST_BUILTIN_ID = "last_builtin_id"
        private const val KEY_CUSTOM_BASES = "custom_bases"

        fun isTrustedHost(rawUrl: String): Boolean {
            val trimmed = rawUrl.trim()
            if (!trimmed.startsWith("https://")) return false
            val uri = runCatching { URI(trimmed) }.getOrNull() ?: return false
            if (!uri.userInfo.isNullOrEmpty()) return false
            val host = uri.host?.lowercase() ?: return false
            return host == "tovcore.com" || host.endsWith(".tovcore.com") ||
                host == "askbible.me" || host.endsWith(".askbible.me")
        }

        private fun normalizeHttpsBase(rawUrl: String): String? {
            val trimmed = rawUrl.trim()
            if (!trimmed.startsWith("https://")) return null
            val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
            if (!uri.userInfo.isNullOrEmpty() || uri.host.isNullOrEmpty()) return null
            return if (trimmed.endsWith("/")) trimmed else "$trimmed/"
        }
    }

    private val lock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()
    private val storeRoot = File(context.filesDir, "pack_store_v3").apply { mkdirs() }
    private val activeDir = File(storeRoot, "active")
    private val previousDir = File(storeRoot, "previous")
    private val stagingDir = File(storeRoot, "staging")
    private val activeFile = File(storeRoot, "active.json")
    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private var builtinId = "builtin"
    private var builtinBuiltAt = 0L
    private var builtinEntry = "bundle/index.html"

    @Volatile private var hasActiveHot: Boolean = false
    @Volatile private var activeVerified: Boolean = true
    @Volatile private var activeEntry: String = "bundle/index.html"
    @Volatile private var pendingBundleId: String? = null
    @Volatile var currentBundleId: String = "builtin"
        private set
    val currentEntryPath: String
        get() = activeEntry.trimStart('/').takeIf { isSafeRelPath(it) } ?: "bundle/index.html"
    @Volatile private var lastCheckMs: Long = 0L
    @Volatile private var isChecking: Boolean = false

    init {
        bootstrap()
    }

    private fun currentBuiltinFingerprint(): String {
        val (verCode, lastUpdate) = runCatching {
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            val code = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
            code to info.lastUpdateTime
        }.getOrDefault(0L to 0L)
        return "$verCode:$lastUpdate:$builtinId"
    }

    fun getChannel(): String {
        val raw = prefs.getString(KEY_CHANNEL, "stable")?.trim()?.lowercase()
        return if (raw == "preview") "preview" else "stable"
    }

    fun setChannel(raw: String): String {
        val norm = if (raw.trim().lowercase() == "preview") "preview" else "stable"
        synchronized(lock) {
            val prev = getChannel()
            prefs.edit().putString(KEY_CHANNEL, norm).apply()
            if (prev != norm) {
                lastCheckMs = 0L
                pendingBundleId = null
                stagingDir.deleteRecursively()
            }
        }
        return norm
    }

    fun quarantinedBundleIds(): List<String> {
        val raw = prefs.getString(KEY_BAD_BUNDLES, "") ?: ""
        return raw.split(',').map { it.trim() }.filter { it.isNotEmpty() }
    }

    private fun addQuarantinedBundleId(bundleId: String) {
        val norm = bundleId.trim()
        if (norm.isEmpty()) return
        val list = quarantinedBundleIds().filter { it != norm }.toMutableList()
        list.add(norm)
        val trimmed = if (list.size > 20) list.takeLast(20) else list
        prefs.edit().putString(KEY_BAD_BUNDLES, trimmed.joinToString(",")).apply()
    }

    fun hasPendingSwap(): Boolean {
        synchronized(lock) {
            return pendingBundleId != null && File(stagingDir, "pack-manifest.json").isFile
        }
    }

    fun needsBootHealthCheck(): Boolean {
        synchronized(lock) {
            return hasActiveHot && !activeVerified
        }
    }

    fun markCurrentBundleHealthy(): Boolean {
        synchronized(lock) {
            if (!hasActiveHot || !activeFile.isFile) return false
            if (activeVerified) return true
            val rec = runCatching { JSONObject(activeFile.readText()) }.getOrNull() ?: return false
            rec.put("verified", true)
            rec.put("bootAttempts", 0)
            writeAtomicText(activeFile, rec.toString())
            activeVerified = true
            return true
        }
    }

    fun rollbackUnhealthyActiveBundle(reason: String, force: Boolean = false): Boolean {
        synchronized(lock) {
            if (!hasActiveHot || !activeFile.isFile) return false
            if (!force && activeVerified) return false

            val badId = currentBundleId
            addQuarantinedBundleId(badId)
            val badTmp = File(storeRoot, ".bad-${UUID.randomUUID()}")
            if (activeDir.exists()) {
                if (!activeDir.renameTo(badTmp)) activeDir.deleteRecursively()
                else badTmp.deleteRecursively()
            }

            val fp = currentBuiltinFingerprint()
            val prevManifest = readManifest(File(previousDir, "pack-manifest.json"))
            val prevId = prevManifest?.optString("bundleId", "") ?: ""
            val prevProto = prevManifest?.let { effectiveProtocol(it) } ?: Int.MAX_VALUE
            if (prevManifest != null &&
                prevProto <= SUPPORTED_SHELL_PROTOCOL &&
                !quarantinedBundleIds().contains(prevId) &&
                verifyDirectory(previousDir, prevManifest) &&
                previousDir.renameTo(activeDir)
            ) {
                val recObj = runCatching { JSONObject(activeFile.readText()) }.getOrNull()
                val prevWasVerified = recObj?.optBoolean("previousVerified", false) == true
                val restored = JSONObject()
                    .put("bundleId", prevId)
                    .put("builtAt", prevManifest.optLong("builtAt", 0L))
                    .put("installedOnBuiltinId", fp)
                    .put("verified", prevWasVerified)
                    .put("bootAttempts", 0)
                    .put("channel", getChannel())
                writeAtomicText(activeFile, restored.toString())
                hasActiveHot = true
                activeVerified = prevWasVerified
                activeEntry = effectiveEntry(prevManifest)
                currentBundleId = prevId
                Log.w(TAG, "Rolled back $badId -> previous $prevId (verified=$prevWasVerified, $reason)")
            } else {
                previousDir.deleteRecursively()
                activeFile.delete()
                hasActiveHot = false
                activeVerified = true
                activeEntry = builtinEntry
                currentBundleId = builtinId
                Log.w(TAG, "Rolled back $badId -> builtin $builtinId ($reason)")
            }
            pendingBundleId = null
            stagingDir.deleteRecursively()
            return true
        }
    }

    private fun bootstrap() {
        synchronized(lock) {
            runCatching {
                val raw = context.assets.open("v2/pack-manifest.json").use { it.readBytes().decodeToString() }
                val bm = JSONObject(raw)
                builtinId = bm.optString("bundleId", "builtin")
                builtinBuiltAt = bm.optLong("builtAt", 0L)
                builtinEntry = effectiveEntry(bm)
            }
            currentBundleId = builtinId
            activeEntry = builtinEntry

            val fp = currentBuiltinFingerprint()
            if (prefs.getString(KEY_LAST_BUILTIN_ID, null) != fp) {
                prefs.edit().putString(KEY_LAST_BUILTIN_ID, fp).remove(KEY_BAD_BUNDLES).apply()
                evictSandboxLocked(keepStaging = false)
            }

            if (activeFile.isFile) {
                val rec = runCatching { JSONObject(activeFile.readText()) }.getOrNull()
                val recId = rec?.optString("bundleId", "") ?: ""
                val recOnBuiltin = rec?.optString("installedOnBuiltinId", "") ?: ""
                val recVerified = rec?.optBoolean("verified", true) ?: true
                val activeManifest = readManifest(File(activeDir, "pack-manifest.json"))
                val entryRel = activeManifest?.let { effectiveEntry(it) } ?: "bundle/index.html"
                if (rec != null &&
                    isValidId(recId) &&
                    recOnBuiltin == fp &&
                    recId != builtinId &&
                    !quarantinedBundleIds().contains(recId) &&
                    activeManifest != null &&
                    activeManifest.optString("bundleId", "") == recId &&
                    allFilesExist(activeDir, activeManifest)
                ) {
                    hasActiveHot = true
                    activeVerified = recVerified
                    activeEntry = entryRel
                    currentBundleId = recId
                    if (!recVerified) {
                        val nextAttempts = rec.optInt("bootAttempts", 0) + 1
                        if (nextAttempts >= 2) {
                            rollbackUnhealthyActiveBundle("repeated_unverified_boot", force = true)
                        } else {
                            rec.put("bootAttempts", nextAttempts)
                            writeAtomicText(activeFile, rec.toString())
                        }
                    }
                } else {
                    evictSandboxLocked(keepStaging = true)
                }
            }

            val staged = readManifest(File(stagingDir, "pack-manifest.json"))
            if (staged != null && verifyManifestSignature(staged) && verifyDirectory(stagingDir, staged)) {
                val stagedId = staged.optString("bundleId", "")
                if (effectiveProtocol(staged) > SUPPORTED_SHELL_PROTOCOL || quarantinedBundleIds().contains(stagedId)) {
                    stagingDir.deleteRecursively()
                    pendingBundleId = null
                } else if (stagedId == builtinId) {
                    evictSandboxLocked(keepStaging = false)
                } else {
                    runCatching { promoteStagingToActiveLocked(staged, fp, getChannel(), initialBootAttempts = 1) }
                    pendingBundleId = null
                }
            } else {
                pendingBundleId = null
            }
        }
    }

    private fun evictSandboxLocked(keepStaging: Boolean) {
        activeDir.deleteRecursively()
        previousDir.deleteRecursively()
        activeFile.delete()
        if (!keepStaging) {
            stagingDir.deleteRecursively()
            pendingBundleId = null
        }
        hasActiveHot = false
        activeVerified = true
        activeEntry = builtinEntry
        currentBundleId = builtinId
    }

    private fun promoteStagingToActiveLocked(
        manifest: JSONObject,
        fp: String,
        channel: String,
        initialBootAttempts: Int = 0
    ): JSONObject {
        val backupDir = File(storeRoot, ".swap-${UUID.randomUUID()}")
        val prevId = if (hasActiveHot) currentBundleId else null
        val prevWasVerified = if (hasActiveHot) activeVerified else false
        var movedOld = false
        try {
            if (activeDir.exists()) {
                if (!activeDir.renameTo(backupDir)) {
                    activeDir.copyRecursively(backupDir, overwrite = true)
                    activeDir.deleteRecursively()
                }
                movedOld = true
            }
            if (!stagingDir.renameTo(activeDir)) {
                stagingDir.copyRecursively(activeDir, overwrite = true)
                stagingDir.deleteRecursively()
            }
            val bundleId = manifest.getString("bundleId")
            val builtAt = manifest.optLong("builtAt", System.currentTimeMillis())
            val rec = JSONObject()
                .put("bundleId", bundleId)
                .put("builtAt", builtAt)
                .put("installedOnBuiltinId", fp)
                .put("verified", false)
                .put("bootAttempts", initialBootAttempts)
                .put("channel", channel)
            if (prevId != null) {
                rec.put("previousBundleId", prevId)
                rec.put("previousVerified", prevWasVerified)
            }
            writeAtomicText(activeFile, rec.toString())

            if (movedOld) {
                if (previousDir.exists()) previousDir.deleteRecursively()
                if (!backupDir.renameTo(previousDir)) {
                    backupDir.copyRecursively(previousDir, overwrite = true)
                    backupDir.deleteRecursively()
                }
            }
            hasActiveHot = true
            activeVerified = false
            activeEntry = effectiveEntry(manifest)
            currentBundleId = bundleId
            return rec
        } catch (e: Exception) {
            if (!activeDir.exists() && movedOld && backupDir.exists()) {
                backupDir.renameTo(activeDir)
            }
            throw e
        }
    }

    fun commitPendingSwap(): JSONObject {
        synchronized(lock) {
            val fp = currentBuiltinFingerprint()
            val staged = readManifest(File(stagingDir, "pack-manifest.json"))
            if (staged == null || !verifyManifestSignature(staged) || !verifyDirectory(stagingDir, staged)) {
                stagingDir.deleteRecursively()
                pendingBundleId = null
                return JSONObject().put("ok", false).put("swapped", false).put("bundleId", currentBundleId)
            }
            val stagedId = staged.optString("bundleId", "")
            if (effectiveProtocol(staged) > SUPPORTED_SHELL_PROTOCOL || quarantinedBundleIds().contains(stagedId)) {
                stagingDir.deleteRecursively()
                pendingBundleId = null
                return JSONObject().put("ok", false).put("swapped", false).put("reason", "rejected_swap").put("bundleId", currentBundleId)
            }
            if (stagedId == builtinId) {
                evictSandboxLocked(keepStaging = false)
                return JSONObject()
                    .put("ok", true)
                    .put("swapped", true)
                    .put("bundleId", builtinId)
                    .put("verified", true)
            }
            return try {
                val rec = promoteStagingToActiveLocked(staged, fp, getChannel())
                pendingBundleId = null
                JSONObject()
                    .put("ok", true)
                    .put("swapped", true)
                    .put("bundleId", rec.getString("bundleId"))
                    .put("verified", false)
            } catch (e: Exception) {
                JSONObject()
                    .put("ok", false)
                    .put("swapped", false)
                    .put("error", e.message ?: "swap_failed")
                    .put("bundleId", currentBundleId)
            }
        }
    }

    /**
     * Opens a hot-updated file from `active/` (with fallback to `previous/` for non-entry lazy assets).
     * Returns null when not in hot bundle so MainActivity falls back seamlessly to bundled `assets/v2/...`.
     */
    fun openHotStream(relPath: String): InputStream? {
        val clean = relPath.trimStart('/')
        if (!isSafeRelPath(clean)) return null
        synchronized(lock) {
            if (!hasActiveHot) return null
            openContainedStream(activeDir, clean)?.let { return it }
            val isCoreEntry = clean == activeEntry ||
                clean == "bundle/index.html" ||
                clean == "bundle/app.js" ||
                clean == "bundle/styles.css"
            if (!isCoreEntry) {
                openContainedStream(previousDir, clean)?.let { return it }
            }
            return null
        }
    }

    private fun openContainedStream(dir: File, clean: String): InputStream? {
        if (!dir.isDirectory) return null
        val rootPath = runCatching { dir.canonicalPath }.getOrNull() ?: return null
        val target = File(dir, clean)
        val candPath = runCatching { target.canonicalPath }.getOrNull() ?: return null
        if (!candPath.startsWith("$rootPath/") && candPath != rootPath) return null
        if (!target.isFile) return null
        return runCatching { FileInputStream(target) }.getOrNull()
    }

    fun maybeCheck(onResult: ((JSONObject) -> Unit)? = null) {
        if (System.currentTimeMillis() - lastCheckMs < CHECK_EVERY_MS) return
        check(manual = false, onResult = onResult)
    }

    fun check(manual: Boolean, onResult: ((JSONObject) -> Unit)? = null) {
        worker.execute {
            val skip = synchronized(lock) {
                if (isChecking || (!manual && System.currentTimeMillis() - lastCheckMs < CHECK_EVERY_MS)) {
                    true
                } else {
                    isChecking = true
                    false
                }
            }
            if (skip) {
                if (manual && onResult != null) {
                    val res = JSONObject()
                        .put("type", "update")
                        .put("channel", "pack")
                        .put("status", "latest")
                        .put("bundleId", currentBundleId)
                        .put("packChannel", getChannel())
                        .put("manual", true)
                    mainHandler.post { onResult(res) }
                }
                return@execute
            }
            val res = try {
                performUpdate(manual)
            } finally {
                synchronized(lock) { isChecking = false }
            }
            if (onResult != null) {
                mainHandler.post { onResult(res) }
            }
        }
    }

    fun setCustomBases(rawBases: List<String>): List<String> {
        val clean = mutableListOf<String>()
        for (item in rawBases) {
            if (!isTrustedHost(item)) continue
            val norm = normalizeHttpsBase(item) ?: continue
            if (!clean.contains(norm)) clean.add(norm)
        }
        synchronized(lock) {
            if (clean.isEmpty()) {
                prefs.edit().remove(KEY_CUSTOM_BASES).apply()
            } else {
                prefs.edit().putString(KEY_CUSTOM_BASES, JSONArray(clean).toString()).apply()
            }
        }
        return clean
    }

    private fun setSignedMirrors(rawBases: List<String>) {
        val clean = mutableListOf<String>()
        for (item in rawBases) {
            val norm = normalizeHttpsBase(item) ?: continue
            if (!clean.contains(norm)) clean.add(norm)
        }
        synchronized(lock) {
            if (clean.isEmpty()) {
                prefs.edit().remove(KEY_CUSTOM_BASES).apply()
            } else {
                prefs.edit().putString(KEY_CUSTOM_BASES, JSONArray(clean).toString()).apply()
            }
        }
    }

    fun effectiveMirrorOrigins(): List<String> {
        val out = mutableListOf<String>()
        for (raw in effectiveBases()) {
            val uri = runCatching { URI(raw) }.getOrNull() ?: continue
            val scheme = uri.scheme?.lowercase() ?: continue
            val host = uri.host?.lowercase() ?: continue
            if (scheme != "https" || host.isEmpty()) continue
            val portPart = if (uri.port > 0) ":${uri.port}" else ""
            val origin = "$scheme://$host$portPart"
            if (!out.contains(origin)) out.add(origin)
        }
        return if (out.isEmpty()) listOf("https://dl.tovcore.com", "https://sg.askbible.me", "https://tovcore.com") else out
    }

    private fun effectiveBases(): List<String> {
        val out = mutableListOf<String>()
        val rawSaved = prefs.getString(KEY_CUSTOM_BASES, null)
        if (!rawSaved.isNullOrBlank()) {
            val arr = runCatching { JSONArray(rawSaved) }.getOrNull()
            if (arr != null) {
                for (i in 0 until arr.length()) {
                    val s = arr.optString(i, "").trim()
                    if (!s.startsWith("https://")) continue
                    val norm = if (s.endsWith("/")) s else "$s/"
                    if (!out.contains(norm)) out.add(norm)
                }
            }
        }
        for (b in PROD_BASES) {
            if (!out.contains(b)) out.add(b)
        }
        return out
    }

    private fun fetchManifestWithFailover(manifestName: String): Triple<String, ByteArray, JSONObject> {
        var lastErr: Exception = IllegalStateException("无可用更新源")
        for (base in effectiveBases()) {
            try {
                val bytes = fetchBytes("${base}${manifestName}?t=${System.currentTimeMillis() / 1000}", 12_000)
                val obj = JSONObject(bytes.decodeToString())
                val schema = obj.optInt("schemaVersion", 0)
                val remoteId = obj.optString("bundleId", "")
                val entryRel = effectiveEntry(obj)
                val files = obj.optJSONArray("files")
                if (schema != 1 || !isValidId(remoteId) || !isSafeRelPath(entryRel) || files == null || files.length() == 0) {
                    throw IllegalStateException("热更清单格式无效")
                }
                if (!verifyManifestSignature(obj)) {
                    throw IllegalStateException("热更清单数字签名校验失败")
                }
                return Triple(base, bytes, obj)
            } catch (e: Exception) {
                lastErr = e
            }
        }
        throw lastErr
    }

    private fun fetchBytesWithFailover(rel: String, primaryBase: String): ByteArray {
        val ordered = mutableListOf(primaryBase)
        for (b in effectiveBases()) {
            if (b != primaryBase) ordered.add(b)
        }
        var lastErr: Exception = IllegalStateException("下载失败: $rel")
        for (base in ordered) {
            try {
                return fetchBytes("$base$rel", 30_000)
            } catch (e: Exception) {
                lastErr = e
            }
        }
        throw lastErr
    }

    private fun performUpdate(manual: Boolean): JSONObject {
        val curId = currentBundleId
        val channel = getChannel()
        val manifestName = if (channel == "preview") "pack-manifest-preview.json" else "pack-manifest.json"

        return try {
            val (activeBase, manifestBytes, remote) = fetchManifestWithFailover(manifestName)

            val remoteId = remote.getString("bundleId")
            val entryRel = effectiveEntry(remote)
            val files = remote.getJSONArray("files")
            if (remote.has("mirrors")) {
                val mArr = remote.optJSONArray("mirrors")
                val list = mutableListOf<String>()
                if (mArr != null) {
                    for (i in 0 until mArr.length()) {
                        val m = mArr.optString(i, "").trim()
                        if (m.startsWith("https://")) list.add(m)
                    }
                }
                setSignedMirrors(list)
            }
            if (effectiveProtocol(remote) > SUPPORTED_SHELL_PROTOCOL) {
                lastCheckMs = System.currentTimeMillis()
                return JSONObject()
                    .put("type", "update")
                    .put("channel", "pack")
                    .put("status", "latest")
                    .put("bundleId", curId)
                    .put("hostUpgradeNeeded", true)
                    .put("packChannel", channel)
                    .put("manual", manual)
            }
            if (quarantinedBundleIds().contains(remoteId)) {
                lastCheckMs = System.currentTimeMillis()
                return JSONObject()
                    .put("type", "update")
                    .put("channel", "pack")
                    .put("status", "latest")
                    .put("bundleId", curId)
                    .put("packChannel", channel)
                    .put("quarantinedSkip", remoteId)
                    .put("manual", manual)
            }
            val remoteBuiltAt = remote.optLong("builtAt", 0L)
            if (remoteId == curId || remoteId == pendingBundleId || (!manual && !hasActiveHot && remoteBuiltAt in 1 until builtinBuiltAt)) {
                lastCheckMs = System.currentTimeMillis()
                return JSONObject()
                    .put("type", "update")
                    .put("channel", "pack")
                    .put("status", "latest")
                    .put("bundleId", curId)
                    .put("packChannel", channel)
                    .put("manual", manual)
            }

            val tmpStage = File(storeRoot, ".staging-${UUID.randomUUID()}")
            tmpStage.mkdirs()
            try {
                var downloaded = 0
                var reused = 0
                val remotePrefix = effectiveObjectPrefix(remote)
                if (remotePrefix.isNotEmpty() && !isSafeRelPath(remotePrefix)) {
                    throw IllegalStateException("非法对象前缀: $remotePrefix")
                }
                for (i in 0 until files.length()) {
                    val item = files.getJSONObject(i)
                    val rel = item.getString("path")
                    val expectedSha = item.getString("sha256").lowercase()
                    val size = item.getInt("size")
                    if (!isSafeRelPath(rel) || size < 0) throw IllegalStateException("非法文件路径: $rel")

                    val dest = File(tmpStage, rel)
                    dest.parentFile?.mkdirs()

                    val localBytes = reusableBytes(rel, size, expectedSha)
                    val copied = if (localBytes != null) {
                        runCatching { dest.writeBytes(localBytes); true }.getOrDefault(false)
                    } else {
                        false
                    }
                    if (copied) {
                        reused++
                    } else {
                        val q = expectedSha.take(8)
                        val dl = fetchBytesWithFailover("${remotePrefix}$rel?v=$q", activeBase)
                        if (dl.size != size || sha256Hex(dl) != expectedSha) {
                            throw IllegalStateException("文件校验不一致: $rel")
                        }
                        dest.writeBytes(dl)
                        downloaded++
                    }
                }

                if (!File(tmpStage, entryRel).isFile) {
                    throw IllegalStateException("核心入口文件缺失")
                }
                File(tmpStage, "pack-manifest.json").writeBytes(manifestBytes)

                synchronized(lock) {
                    if (stagingDir.exists()) stagingDir.deleteRecursively()
                    if (!tmpStage.renameTo(stagingDir)) {
                        tmpStage.copyRecursively(stagingDir, overwrite = true)
                        tmpStage.deleteRecursively()
                    }
                    pendingBundleId = remoteId
                }
                lastCheckMs = System.currentTimeMillis()

                Log.i(TAG, "PackStore staged $remoteId (dl=$downloaded, reused=$reused, channel=$channel)")
                JSONObject()
                    .put("type", "update")
                    .put("channel", "pack")
                    .put("status", "applied")
                    .put("readyToSwap", true)
                    .put("bundleId", remoteId)
                    .put("version", remote.optString("version", ""))
                    .put("packChannel", channel)
                    .put("downloadedFiles", downloaded)
                    .put("reusedFiles", reused)
                    .put("manual", manual)
            } finally {
                if (tmpStage.exists()) tmpStage.deleteRecursively()
            }
        } catch (e: Exception) {
            Log.d(TAG, "PackStore silent skip: ${e.message}")
            JSONObject()
                .put("type", "update")
                .put("channel", "pack")
                .put("status", "error")
                .put("bundleId", curId)
                .put("packChannel", channel)
                .put("message", e.message ?: "update_failed")
                .put("manual", manual)
        }
    }

    private fun reusableBytes(rel: String, size: Int, expectedSha: String): ByteArray? {
        for (dir in listOf(activeDir, stagingDir, previousDir)) {
            val f = File(dir, rel)
            if (f.isFile && f.length().toInt() == size) {
                val b = runCatching { f.readBytes() }.getOrNull()
                if (b != null && sha256Hex(b) == expectedSha) return b
            }
        }
        val b = runCatching { context.assets.open("v2/$rel").use { it.readBytes() } }.getOrNull()
        if (b != null && b.size == size && sha256Hex(b) == expectedSha) return b
        return null
    }

    private fun verifyManifestSignature(manifest: JSONObject): Boolean {
        if (manifest.optString("sigAlg", "") != "ECDSA-P256-SHA256") return false
        val sigB64 = manifest.optString("signature", "")
        if (sigB64.isEmpty()) return false
        return runCatching {
            val pubBytes = Base64.decode(signingPublicKeyBase64, Base64.DEFAULT)
            val sigBytes = Base64.decode(sigB64, Base64.DEFAULT)
            val pubKey = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(pubBytes))
            val verifier = Signature.getInstance("SHA256withECDSA")
            verifier.initVerify(pubKey)
            verifier.update(canonicalManifestPayload(manifest))
            verifier.verify(sigBytes)
        }.getOrDefault(false)
    }

    private fun canonicalManifestPayload(manifest: JSONObject): ByteArray {
        val schemaVersion = manifest.optInt("schemaVersion", 0)
        val protocol = effectiveProtocol(manifest)
        val bundleId = manifest.optString("bundleId", "")
        val builtAt = manifest.optLong("builtAt", 0L)
        val entry = effectiveEntry(manifest)
        val objectPrefix = manifest.optString("objectPrefix", "").trim().trim('/')
        val mirrorsList = mutableListOf<String>()
        manifest.optJSONArray("mirrors")?.let { mArr ->
            for (i in 0 until mArr.length()) {
                val raw = mArr.optString(i, "").trim().trimEnd('/')
                if (!raw.startsWith("https://")) continue
                val uri = runCatching { URI(raw) }.getOrNull() ?: continue
                if (!uri.userInfo.isNullOrEmpty() || uri.host.isNullOrEmpty()) continue
                val norm = uri.toString().trimEnd('/')
                if (!mirrorsList.contains(norm)) mirrorsList.add(norm)
            }
        }
        val files = manifest.optJSONArray("files") ?: JSONArray()
        val sb = StringBuilder()
        sb.append("TOVPACK-SIG-V1\n")
        sb.append("schemaVersion=").append(schemaVersion).append('\n')
        sb.append("protocol=").append(protocol).append('\n')
        sb.append("bundleId=").append(bundleId).append('\n')
        sb.append("builtAt=").append(builtAt).append('\n')
        sb.append("entry=").append(entry).append('\n')
        sb.append("objectPrefix=").append(objectPrefix).append('\n')
        sb.append("mirrors=").append(mirrorsList.joinToString(",")).append('\n')
        sb.append("files=").append(files.length())
        for (i in 0 until files.length()) {
            val f = files.optJSONObject(i) ?: continue
            val p = f.optString("path", "")
            val sz = f.optLong("size", 0L)
            val sha = f.optString("sha256", "").lowercase()
            sb.append('\n').append(p).append('\t').append(sz).append('\t').append(sha)
        }
        return sb.toString().toByteArray(Charsets.UTF_8)
    }

    private fun readManifest(file: File): JSONObject? {
        if (!file.isFile) return null
        return runCatching { JSONObject(file.readText()) }.getOrNull()
    }

    private fun effectiveProtocol(manifest: JSONObject): Int {
        if (manifest.has("shellProtocolVersion")) return manifest.optInt("shellProtocolVersion", 1)
        return manifest.optInt("hostProtocol", 1)
    }

    private fun effectiveEntry(manifest: JSONObject): String {
        val e = manifest.optString("entry", "")
        return if (e.isNotEmpty()) e else "bundle/index.html"
    }

    private fun effectiveObjectPrefix(manifest: JSONObject): String {
        val raw = manifest.optString("objectPrefix", "").trim().trim('/')
        return if (raw.isEmpty()) "" else "$raw/"
    }

    private fun allFilesExist(dir: File, manifest: JSONObject): Boolean {
        val bid = manifest.optString("bundleId", "")
        val entry = effectiveEntry(manifest)
        val files = manifest.optJSONArray("files") ?: return false
        if (!isValidId(bid) || !isSafeRelPath(entry) || files.length() == 0) return false
        for (i in 0 until files.length()) {
            val item = files.optJSONObject(i) ?: return false
            val rel = item.optString("path", "")
            if (!isSafeRelPath(rel) || !File(dir, rel).isFile) return false
        }
        return File(dir, entry).isFile
    }

    private fun verifyDirectory(dir: File, manifest: JSONObject): Boolean {
        val bid = manifest.optString("bundleId", "")
        val entry = effectiveEntry(manifest)
        val files = manifest.optJSONArray("files") ?: return false
        if (!isValidId(bid) || !isSafeRelPath(entry) || files.length() == 0) return false
        for (i in 0 until files.length()) {
            val item = files.optJSONObject(i) ?: return false
            val rel = item.optString("path", "")
            val expectedSha = item.optString("sha256", "").lowercase()
            val size = item.optInt("size", -1)
            if (!isSafeRelPath(rel) || size < 0) return false
            val f = File(dir, rel)
            if (!f.isFile || f.length().toInt() != size) return false
            val bytes = runCatching { f.readBytes() }.getOrNull() ?: return false
            if (sha256Hex(bytes) != expectedSha) return false
        }
        return File(dir, entry).isFile
    }

    private fun writeAtomicText(dest: File, content: String) {
        val tmp = File(dest.parentFile, "${dest.name}.tmp")
        tmp.writeText(content)
        if (!tmp.renameTo(dest)) {
            dest.writeText(content)
            tmp.delete()
        }
    }

    private fun fetchBytes(urlString: String, timeoutMs: Int): ByteArray {
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            connectTimeout = timeoutMs
            readTimeout = timeoutMs
            useCaches = false
            setRequestProperty("Cache-Control", "no-cache")
            setRequestProperty("User-Agent", "TovCoreV3-PackStore/1.0")
        }
        try {
            val code = conn.responseCode
            if (code != 200) throw IllegalStateException("HTTP $code")
            return conn.inputStream.use { it.readBytes() }
        } finally {
            conn.disconnect()
        }
    }

    private fun sha256Hex(data: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(data)
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun isValidId(id: String): Boolean {
        if (id.length < 6 || id.length > 64) return false
        return id.all { it.isLetterOrDigit() || it == '-' || it == '_' }
    }

    private fun isSafeRelPath(rel: String): Boolean {
        if (rel.isEmpty() || rel.startsWith("/") || rel.contains("..") || rel.contains("\\")) return false
        return true
    }
}
