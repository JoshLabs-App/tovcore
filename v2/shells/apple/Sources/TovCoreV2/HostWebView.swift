#if os(macOS)
import AppKit
#elseif os(iOS)
import UIKit
#endif
import Compression
import Foundation
import SwiftUI
import WebKit
#if canImport(TovCorePackStore)
import TovCorePackStore
#endif

/// Serves `tov://app/...` directly from bundled resources (`Contents/Resources/v2/`)
/// with zero network latency, transparent `.gz` decompression, and zero CORS overhead.
final class TovSchemeHandler: NSObject, WKURLSchemeHandler {
    private static let mirrorDefaultsKey = "tovcore.host.dataMirrors"
    private let resourceRoot: URL
    private let devDistFallback: URL?
    private let taskLock = NSLock()
    private var activeTasks: [ObjectIdentifier: URLSessionDataTask] = [:]
    private var activeMirrorKeys = Set<ObjectIdentifier>()
    private var activeLocalTasks = Set<ObjectIdentifier>()
    private let ioQueue = DispatchQueue(
        label: "com.tovcore.scheme.io",
        qos: .userInitiated,
        attributes: .concurrent
    )
    private var gunzipCache: [String: (mtime: TimeInterval, data: Data)] = [:]
    private var dataMirrorOrigins: [String] = [
        "https://dl.tovcore.com",
        "https://tovcore.com",
        "https://sg.askbible.me"
    ]

    init(resourceRoot: URL, devDistFallback: URL? = nil) {
        self.resourceRoot = resourceRoot
        self.devDistFallback = devDistFallback
        if let saved = UserDefaults.standard.stringArray(forKey: Self.mirrorDefaultsKey) {
            let valid = saved
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/")) }
                .filter { PackStore.isTrustedHost($0) }
            if !valid.isEmpty {
                self.dataMirrorOrigins = valid
            }
        }
        PackStore.shared.configure(builtinRoot: resourceRoot)
    }

    func updateDataMirrors(_ origins: [String]) {
        let valid = origins
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/")) }
            .filter { PackStore.isTrustedHost($0) }
        guard !valid.isEmpty else { return }
        taskLock.lock()
        dataMirrorOrigins = valid
        taskLock.unlock()
        UserDefaults.standard.set(valid, forKey: Self.mirrorDefaultsKey)
    }

    private static func mirrorPath(origin: String, logicalPath: String) -> String {
        if logicalPath == "/corpus/tovcore-offline.pack" {
            let host = URL(string: origin)?.host?.lowercased() ?? ""
            if host.hasPrefix("dl.") {
                return "/v2/corpus/tovcore-offline.pack"
            }
        }
        return logicalPath
    }

    private func fetchFromMirrors(
        origins: [String],
        idx: Int,
        remotePath: String,
        contentType: String,
        timeout: TimeInterval,
        taskKey: ObjectIdentifier,
        url: URL,
        fallbackDataProvider: (@Sendable () -> Data?)?,
        fallbackStatus: Int,
        urlSchemeTask: any WKURLSchemeTask
    ) {
        if idx >= origins.count {
            let fallbackData = fallbackDataProvider?()
            let status = fallbackData != nil ? 200 : fallbackStatus
            let finalData = fallbackData ?? Data("{}".utf8)
            let finalMime = fallbackData != nil ? contentType : "application/json; charset=utf-8"
            let resp = HTTPURLResponse(
                url: url,
                statusCode: status,
                httpVersion: "HTTP/1.1",
                headerFields: [
                    "Content-Type": finalMime,
                    "Content-Length": "\(finalData.count)",
                    "Access-Control-Allow-Origin": "*"
                ]
            )!
            DispatchQueue.main.async {
                self.taskLock.lock()
                let stillActive = self.activeMirrorKeys.remove(taskKey) != nil
                self.activeTasks.removeValue(forKey: taskKey)
                self.taskLock.unlock()
                guard stillActive else { return }
                urlSchemeTask.didReceive(resp)
                urlSchemeTask.didReceive(finalData)
                urlSchemeTask.didFinish()
            }
            return
        }
        let effectivePath = Self.mirrorPath(origin: origins[idx], logicalPath: remotePath)
        guard let remoteURL = URL(string: "\(origins[idx])\(effectivePath)") else {
            fetchFromMirrors(
                origins: origins,
                idx: idx + 1,
                remotePath: remotePath,
                contentType: contentType,
                timeout: timeout,
                taskKey: taskKey,
                url: url,
                fallbackDataProvider: fallbackDataProvider,
                fallbackStatus: fallbackStatus,
                urlSchemeTask: urlSchemeTask
            )
            return
        }
        var req = URLRequest(url: remoteURL)
        req.timeoutInterval = timeout
        let dataTask = URLSession.shared.dataTask(with: req) { [weak self] netData, netResp, _ in
            guard let self else { return }
            let code = (netResp as? HTTPURLResponse)?.statusCode ?? 0
            if (code == 200 || code == 206), let netData, !netData.isEmpty {
                let resp = HTTPURLResponse(
                    url: url,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: [
                        "Content-Type": contentType,
                        "Content-Length": "\(netData.count)",
                        "Access-Control-Allow-Origin": "*"
                    ]
                )!
                DispatchQueue.main.async {
                    self.taskLock.lock()
                    let stillActive = self.activeMirrorKeys.remove(taskKey) != nil
                    self.activeTasks.removeValue(forKey: taskKey)
                    self.taskLock.unlock()
                    guard stillActive else { return }
                    urlSchemeTask.didReceive(resp)
                    urlSchemeTask.didReceive(netData)
                    urlSchemeTask.didFinish()
                }
                return
            }
            self.fetchFromMirrors(
                origins: origins,
                idx: idx + 1,
                remotePath: remotePath,
                contentType: contentType,
                timeout: timeout,
                taskKey: taskKey,
                url: url,
                fallbackDataProvider: fallbackDataProvider,
                fallbackStatus: fallbackStatus,
                urlSchemeTask: urlSchemeTask
            )
        }
        taskLock.lock()
        let stillActive = activeMirrorKeys.contains(taskKey)
        if stillActive {
            activeTasks[taskKey] = dataTask
        }
        taskLock.unlock()
        if stillActive {
            dataTask.resume()
        }
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }

        var path = url.path
        if path.isEmpty || path == "/" {
            path = "/bundle/index.html"
        } else if path == "/styles.css" || path == "/app.js" || path == "/index.html" {
            path = "/bundle" + path
        }

        if path == "/corpus/catalog-delta.json" || path.hasPrefix("/lyrics/v1/") || path == "/corpus/tovcore-offline.pack" || (path.hasPrefix("/corpus/shards/") && path.hasSuffix(".json")) {
            let taskKey = ObjectIdentifier(urlSchemeTask as AnyObject)
            taskLock.lock()
            let origins = dataMirrorOrigins
            activeMirrorKeys.insert(taskKey)
            taskLock.unlock()
            if path == "/corpus/catalog-delta.json" {
                let cleanFallback = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                let localTarget = resourceRoot.appendingPathComponent(cleanFallback)
                let devTarget = devDistFallback?.appendingPathComponent(cleanFallback)
                fetchFromMirrors(
                    origins: origins,
                    idx: 0,
                    remotePath: "/corpus/catalog-delta.json",
                    contentType: "application/json; charset=utf-8",
                    timeout: 6,
                    taskKey: taskKey,
                    url: url,
                    fallbackDataProvider: {
                        if let raw = try? Data(contentsOf: localTarget) { return raw }
                        if let dt = devTarget, let raw = try? Data(contentsOf: dt) { return raw }
                        return Data("{}".utf8)
                    },
                    fallbackStatus: 200,
                    urlSchemeTask: urlSchemeTask
                )
            } else if path.hasPrefix("/lyrics/v1/") {
                fetchFromMirrors(
                    origins: origins,
                    idx: 0,
                    remotePath: path,
                    contentType: "application/json; charset=utf-8",
                    timeout: 8,
                    taskKey: taskKey,
                    url: url,
                    fallbackDataProvider: { Data("{}".utf8) },
                    fallbackStatus: 200,
                    urlSchemeTask: urlSchemeTask
                )
            } else if path.hasPrefix("/corpus/shards/") {
                let shardOrigins = origins.filter {
                    let h = URL(string: $0)?.host?.lowercased() ?? ""
                    return !h.hasPrefix("dl.")
                }
                let finalShardOrigins = shardOrigins.isEmpty ? ["https://tovcore.com", "https://sg.askbible.me"] : shardOrigins
                fetchFromMirrors(
                    origins: finalShardOrigins,
                    idx: 0,
                    remotePath: path,
                    contentType: "application/json; charset=utf-8",
                    timeout: 10,
                    taskKey: taskKey,
                    url: url,
                    fallbackDataProvider: nil,
                    fallbackStatus: 502,
                    urlSchemeTask: urlSchemeTask
                )
            } else {
                fetchFromMirrors(
                    origins: origins,
                    idx: 0,
                    remotePath: "/corpus/tovcore-offline.pack",
                    contentType: "application/octet-stream",
                    timeout: 30,
                    taskKey: taskKey,
                    url: url,
                    fallbackDataProvider: nil,
                    fallbackStatus: 502,
                    urlSchemeTask: urlSchemeTask
                )
            }
            return
        }

        let cleanRel = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let targetFile = resourceRoot.appendingPathComponent(cleanRel)
        let gzCandidate = URL(fileURLWithPath: targetFile.path + ".gz")
        let fallbackFile = devDistFallback?.appendingPathComponent(cleanRel)
        let taskKey = ObjectIdentifier(urlSchemeTask as AnyObject)

        taskLock.lock()
        activeLocalTasks.insert(taskKey)
        taskLock.unlock()

        ioQueue.async { [weak self] in
            guard let self else { return }
            let resolvedData = self.loadLocalAsset(
                cleanRel: cleanRel,
                targetFile: targetFile,
                gzCandidate: gzCandidate,
                fallbackFile: fallbackFile
            )

            DispatchQueue.main.async {
                self.taskLock.lock()
                let stillActive = self.activeLocalTasks.remove(taskKey) != nil
                self.taskLock.unlock()
                guard stillActive else { return }

                guard let data = resolvedData else {
                    let notFound = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!
                    urlSchemeTask.didReceive(notFound)
                    urlSchemeTask.didFinish()
                    return
                }

                let mime = Self.mimeType(for: targetFile.pathExtension)
                let resp = HTTPURLResponse(
                    url: url,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: [
                        "Content-Type": mime,
                        "Content-Length": "\(data.count)",
                        "Cache-Control": "no-store, no-cache",
                        "Access-Control-Allow-Origin": "*"
                    ]
                )!
                urlSchemeTask.didReceive(resp)
                urlSchemeTask.didReceive(data)
                urlSchemeTask.didFinish()
            }
        }
    }

    private func loadLocalAsset(
        cleanRel: String,
        targetFile: URL,
        gzCandidate: URL,
        fallbackFile: URL?
    ) -> Data? {
        if let hotFile = PackStore.shared.resolveHotFile(cleanRel: cleanRel),
           let hotRaw = try? Data(contentsOf: hotFile) {
            return hotRaw
        }
        if let hotGzFile = PackStore.shared.resolveHotFile(cleanRel: cleanRel + ".gz"),
           let gunzipped = loadGunzipped(at: hotGzFile, cacheKey: "hot:\(cleanRel)") {
            return gunzipped
        }
        if FileManager.default.fileExists(atPath: targetFile.path),
           let raw = try? Data(contentsOf: targetFile) {
            return raw
        }
        if FileManager.default.fileExists(atPath: gzCandidate.path),
           let gunzipped = loadGunzipped(at: gzCandidate, cacheKey: cleanRel) {
            return gunzipped
        }
        if let fb = fallbackFile,
           FileManager.default.fileExists(atPath: fb.path),
           let fbRaw = try? Data(contentsOf: fb) {
            return fbRaw
        }
        return nil
    }

    private func loadGunzipped(at gzURL: URL, cacheKey: String) -> Data? {
        let mtime = ((try? FileManager.default.attributesOfItem(atPath: gzURL.path)[.modificationDate] as? Date)?.timeIntervalSince1970) ?? 0
        if cacheKey.hasSuffix("hot-index.json") {
            taskLock.lock()
            let hit = gunzipCache[cacheKey]
            taskLock.unlock()
            if let hit, hit.mtime == mtime {
                return hit.data
            }
        }
        guard let gzData = try? Data(contentsOf: gzURL),
              let gunzipped = Self.gunzip(gzData) else {
            return nil
        }
        if cacheKey.hasSuffix("hot-index.json") {
            taskLock.lock()
            if gunzipCache.count >= 2, let firstKey = gunzipCache.keys.first {
                gunzipCache.removeValue(forKey: firstKey)
            }
            gunzipCache[cacheKey] = (mtime: mtime, data: gunzipped)
            taskLock.unlock()
        }
        return gunzipped
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {
        let taskKey = ObjectIdentifier(urlSchemeTask as AnyObject)
        taskLock.lock()
        let running = activeTasks.removeValue(forKey: taskKey)
        activeMirrorKeys.remove(taskKey)
        activeLocalTasks.remove(taskKey)
        taskLock.unlock()
        running?.cancel()
    }

    private static func mimeType(for ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "js", "mjs": return "application/javascript; charset=utf-8"
        case "json": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "woff2": return "font/woff2"
        case "wasm": return "application/wasm"
        default: return "application/octet-stream"
        }
    }

    /// Minimal RFC 1952 GZIP header strip + Apple Compression framework raw inflate
    private static func gunzip(_ data: Data) -> Data? {
        guard data.count > 18, data[0] == 0x1f, data[1] == 0x8b, data[2] == 0x08 else { return nil }
        let flags = data[3]
        var headerLen = 10
        if (flags & 0x04) != 0, data.count >= headerLen + 2 {
            let xlen = Int(data[headerLen]) | (Int(data[headerLen + 1]) << 8)
            headerLen += 2 + xlen
        }
        if (flags & 0x08) != 0 {
            while headerLen < data.count && data[headerLen] != 0 { headerLen += 1 }
            headerLen += 1
        }
        if (flags & 0x10) != 0 {
            while headerLen < data.count && data[headerLen] != 0 { headerLen += 1 }
            headerLen += 1
        }
        if (flags & 0x02) != 0 { headerLen += 2 }
        guard headerLen < data.count - 8 else { return nil }

        let deflatePayload = data.subdata(in: headerLen..<(data.count - 8))
        let isizeOffset = data.count - 4
        let expectedSize = data.withUnsafeBytes { raw -> Int in
            let b0 = Int(raw[isizeOffset])
            let b1 = Int(raw[isizeOffset + 1]) << 8
            let b2 = Int(raw[isizeOffset + 2]) << 16
            let b3 = Int(raw[isizeOffset + 3]) << 24
            return max(65536, b0 | b1 | b2 | b3)
        }
        guard expectedSize <= 64 * 1024 * 1024 else { return nil }

        var dst = Data(count: expectedSize + 4096)
        let decodedBytes = dst.withUnsafeMutableBytes { dstPtr -> Int in
            deflatePayload.withUnsafeBytes { srcPtr -> Int in
                guard let dstBase = dstPtr.baseAddress?.assumingMemoryBound(to: UInt8.self),
                      let srcBase = srcPtr.baseAddress?.assumingMemoryBound(to: UInt8.self) else {
                    return 0
                }
                return compression_decode_buffer(
                    dstBase,
                    expectedSize + 4096,
                    srcBase,
                    deflatePayload.count,
                    nil,
                    COMPRESSION_ZLIB
                )
            }
        }
        guard decodedBytes > 0 else { return nil }
        dst.count = decodedBytes
        return dst
    }
}

#if os(macOS)
final class HostContainerView: NSView {
    override var isFlipped: Bool { true }
    var onLayout: (() -> Void)?

    override func layout() {
        super.layout()
        onLayout?()
    }
}
#elseif os(iOS)
final class HostContainerView: UIView {
    var onLayout: (() -> Void)?

    override func layoutSubviews() {
        super.layoutSubviews()
        onLayout?()
    }
}
#endif

@MainActor
final class HostAppState: ObservableObject {
    @Published var preferredColorScheme: ColorScheme = .dark
    var pendingDeepLink: String?
    weak var coordinator: HostBridgeCoordinator?

    func handleIncomingURL(_ url: URL) {
        let raw = url.absoluteString
        if coordinator?.hasHandledInitialHostInfo == true {
            pendingDeepLink = nil
            coordinator?.notifyDeepLink(raw)
        } else {
            pendingDeepLink = raw
        }
    }
}

private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?

    init(_ target: any WKScriptMessageHandler) {
        self.target = target
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

@MainActor
final class HostBridgeCoordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private static let youtubeBaseURL = URL(string: "https://tovcore.com/")!
    private static let ytConfigDefaultsKey = "tovcore.host.ytConfig"

    private static var platformName: String {
        #if os(iOS)
        return "ios"
        #else
        return "macos"
        #endif
    }

    let audioKernel: NativeAudioKernel
    weak var appState: HostAppState?
    weak var schemeHandler: TovSchemeHandler?
    weak var containerView: HostContainerView?
    weak var webView: WKWebView?
    weak var ytWebView: WKWebView?

    private var activeSourceKind: String = "none"
    private var currentYoutubeId: String = ""
    private var ytEmbedHost: String = "https://www.youtube.com"
    private var ytOrigin: String = "https://tovcore.com"
    private var ytIframeApiUrl: String = "https://www.youtube.com/iframe_api"
    private var ytExtraVars: [String: Any] = [:]
    private var ytBootstrapped: Bool = false
    private var ytReady: Bool = false
    private var ytPendingCommand: String?
    private var ytRect: CGRect?
    private var ytUnderWebView: Bool = false
    private var bootWatchdogTask: Task<Void, Never>?
    private var lastTerminateAt: Date = .distantPast
    private var consecutiveTerminations: Int = 0
    private var isAppInForeground: Bool = true
    private var pendingReloadOnForeground: Bool = false
    var hasHandledInitialHostInfo: Bool = false
    private var themeIsLight: Bool = false
    #if os(iOS)
    private var themeBgColor: UIColor = UIColor(red: 0.07, green: 0.07, blue: 0.07, alpha: 1.0)
    #endif
    private var fgObserver: NSObjectProtocol?
    #if os(iOS)
    private var bgObserver: NSObjectProtocol?
    #elseif os(macOS)
    private var resignObserver: NSObjectProtocol?
    #endif
    private var ytState = NativeAudioKernel.PlaybackSnapshot(
        songId: "",
        title: "",
        artist: "",
        sourceKind: "none",
        playing: false,
        positionSec: 0,
        durationSec: 0,
        usingCachedFile: false,
        error: nil
    )

    init(audioKernel: NativeAudioKernel) {
        self.audioKernel = audioKernel
        if let saved = UserDefaults.standard.dictionary(forKey: Self.ytConfigDefaultsKey) {
            if let eh = saved["embedHost"] as? String,
               eh == "https://www.youtube.com" || eh == "https://www.youtube-nocookie.com" {
                self.ytEmbedHost = eh
            }
            if let ro = saved["refererOrigin"] as? String, ro.hasPrefix("https://") {
                self.ytOrigin = ro
            }
            if let api = saved["iframeApiUrl"] as? String, api.hasPrefix("https://") {
                self.ytIframeApiUrl = api
            }
            if let vars = saved["playerVars"] as? [String: Any] {
                self.ytExtraVars = vars
            }
        }
    }

    func attachViews(container: HostContainerView, mainWebView: WKWebView, ytWebView: WKWebView) {
        self.containerView = container
        self.webView = mainWebView
        self.ytWebView = ytWebView

        container.onLayout = { [weak self] in
            self?.layoutChildViews()
        }

        audioKernel.onStateChanged = { [weak self] snap in
            guard let self, self.activeSourceKind != "youtube" else { return }
            self.pushPlayerEvent(snap, ended: false)
        }

        layoutChildViews()
        syncYouTubeVisibility()
        armBootWatchdogIfNeeded()
        #if os(iOS)
        if bgObserver == nil {
            bgObserver = NotificationCenter.default.addObserver(
                forName: UIApplication.didEnterBackgroundNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.handleDidEnterBackground()
                }
            }
        }
        if fgObserver == nil {
            fgObserver = NotificationCenter.default.addObserver(
                forName: UIApplication.willEnterForegroundNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.handleDidBecomeActive()
                }
            }
        }
        #elseif os(macOS)
        if fgObserver == nil {
            fgObserver = NotificationCenter.default.addObserver(
                forName: NSApplication.didBecomeActiveNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor [weak self] in
                    self?.handleDidBecomeActive()
                }
            }
        }
        if resignObserver == nil {
            resignObserver = NotificationCenter.default.addObserver(
                forName: NSApplication.didResignActiveNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor [weak self] in
                    guard let self else { return }
                    self.isAppInForeground = false
                    self.bootWatchdogTask?.cancel()
                    self.bootWatchdogTask = nil
                    if PackStore.shared.hasPendingSwap(),
                       self.activeSourceKind != "youtube",
                       !self.audioKernel.state.playing {
                        let res = PackStore.shared.commitPendingSwap()
                        if (res["swapped"] as? Bool) == true {
                            self.pendingReloadOnForeground = true
                        }
                    }
                }
            }
        }
        #endif
    }

    deinit {
        bootWatchdogTask?.cancel()
        if let fgObserver {
            NotificationCenter.default.removeObserver(fgObserver)
        }
        #if os(iOS)
        if let bgObserver {
            NotificationCenter.default.removeObserver(bgObserver)
        }
        #elseif os(macOS)
        if let resignObserver {
            NotificationCenter.default.removeObserver(resignObserver)
        }
        #endif
    }

    private func reloadMainBundleNoCache() {
        hasHandledInitialHostInfo = false
        let entry = PackStore.shared.currentEntryPath
        let req = URLRequest(
            url: URL(string: "tov://app/\(entry)")!,
            cachePolicy: .reloadIgnoringLocalAndRemoteCacheData
        )
        webView?.load(req)
    }

    func armBootWatchdogIfNeeded() {
        bootWatchdogTask?.cancel()
        bootWatchdogTask = nil
        guard isAppInForeground, PackStore.shared.needsBootHealthCheck() else { return }
        bootWatchdogTask = Task { @MainActor [weak self] in
            try? await Task.sleep(nanoseconds: 6_000_000_000)
            guard !Task.isCancelled, let self else { return }
            self.triggerBootRollback(reason: "watchdog_timeout", force: false, reloadAfter: true)
        }
    }

    @discardableResult
    private func triggerBootRollback(reason: String, force: Bool, reloadAfter: Bool) -> Bool {
        bootWatchdogTask?.cancel()
        bootWatchdogTask = nil
        let rolled = PackStore.shared.rollbackUnhealthyActiveBundle(reason: reason, force: force)
        if rolled && reloadAfter {
            reloadMainBundleNoCache()
            armBootWatchdogIfNeeded()
        }
        return rolled
    }

    private func handleDidBecomeActive() {
        isAppInForeground = true
        if pendingReloadOnForeground {
            pendingReloadOnForeground = false
            reloadMainBundleNoCache()
            armBootWatchdogIfNeeded()
        } else if bootWatchdogTask == nil {
            armBootWatchdogIfNeeded()
        }
        PackStore.shared.check(manual: false) { [weak self] res in
            if (res["status"] as? String) == "applied" {
                self?.notifyPackReady(res)
            }
        }
    }

    #if os(iOS)
    private func handleDidEnterBackground() {
        isAppInForeground = false
        bootWatchdogTask?.cancel()
        bootWatchdogTask = nil
        guard PackStore.shared.hasPendingSwap(),
              activeSourceKind != "youtube",
              !audioKernel.state.playing else { return }
        let res = PackStore.shared.commitPendingSwap()
        if (res["swapped"] as? Bool) == true {
            pendingReloadOnForeground = true
        }
    }
    #endif

    func layoutChildViews() {
        guard let container = containerView, let mainWebView = webView else { return }
        mainWebView.frame = container.bounds
        if let yt = ytWebView {
            if let rect = ytRect, rect.width > 0, rect.height > 0 {
                yt.frame = rect
            } else {
                yt.frame = CGRect(x: 0, y: 0, width: max(204, container.bounds.width), height: 220)
            }
        }
    }

    /// Anti-White-Screen Protection: if macOS/iOS reclaims WebContent under memory pressure, reload or rollback.
    nonisolated func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        Task { @MainActor in
            if webView === self.ytWebView {
                self.ytBootstrapped = false
                self.ytReady = false
                if self.activeSourceKind == "youtube", !self.currentYoutubeId.isEmpty {
                    self.loadYouTubeEmbed(videoId: self.currentYoutubeId, autoplay: self.ytState.playing)
                }
            } else {
                let now = Date()
                if now.timeIntervalSince(self.lastTerminateAt) < 30 {
                    self.consecutiveTerminations += 1
                } else {
                    self.consecutiveTerminations = 1
                }
                self.lastTerminateAt = now
                if PackStore.shared.needsBootHealthCheck() || self.consecutiveTerminations >= 2 {
                    self.consecutiveTerminations = 0
                    if self.triggerBootRollback(reason: "webcontent_crash", force: true, reloadAfter: true) {
                        return
                    }
                }
                self.reloadMainBundleNoCache()
            }
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let scheme = url.scheme?.lowercased() ?? ""
        if webView === self.webView {
            if scheme == "tov" {
                decisionHandler(.allow)
                return
            }
            let isMain = (navigationAction.targetFrame?.isMainFrame != false)
            if !isMain {
                if scheme == "about" {
                    decisionHandler(.allow)
                    return
                }
                if scheme == "http" || scheme == "https" {
                    if navigationAction.navigationType == .linkActivated {
                        self.openExternalURL(url)
                        decisionHandler(.cancel)
                        return
                    }
                    decisionHandler(.allow)
                    return
                }
                decisionHandler(.cancel)
                return
            }
            if scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel" {
                self.openExternalURL(url)
                decisionHandler(.cancel)
                return
            }
            if scheme == "about" {
                decisionHandler(.cancel)
                return
            }
        } else if webView === self.ytWebView,
                  navigationAction.navigationType == .linkActivated,
                  scheme == "http" || scheme == "https" {
            self.openExternalURL(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel" {
            self.openExternalURL(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === self.webView {
            armBootWatchdogIfNeeded()
        }
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        #if os(iOS)
        guard let topVC = topPresentedViewController() else {
            completionHandler()
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler() })
        topVC.present(alert, animated: true)
        #elseif os(macOS)
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "确定")
        alert.runModal()
        completionHandler()
        #endif
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        #if os(iOS)
        guard let topVC = topPresentedViewController() else {
            completionHandler(false)
            return
        }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        topVC.present(alert, animated: true)
        #elseif os(macOS)
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
        #endif
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        #if os(iOS)
        guard let topVC = topPresentedViewController() else {
            completionHandler(nil)
            return
        }
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { tf in tf.text = defaultText ?? "" }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in
            completionHandler(alert.textFields?.first?.text)
        })
        topVC.present(alert, animated: true)
        #elseif os(macOS)
        let alert = NSAlert()
        alert.messageText = prompt
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        input.stringValue = defaultText ?? ""
        alert.accessoryView = input
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let res = alert.runModal()
        completionHandler(res == .alertFirstButtonReturn ? input.stringValue : nil)
        #endif
    }

    #if os(macOS)
    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.begin { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }
    #endif

    #if os(iOS)
    private func topPresentedViewController() -> UIViewController? {
        guard let scene = UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene
            ?? UIApplication.shared.connectedScenes.first as? UIWindowScene,
              var topVC = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController ?? scene.windows.first?.rootViewController else {
            return nil
        }
        while let presented = topVC.presentedViewController { topVC = presented }
        return topVC
    }
    #endif

    nonisolated func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        handleMainNavigationError(webView: webView, error: error)
    }

    nonisolated func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        handleMainNavigationError(webView: webView, error: error)
    }

    private nonisolated func handleMainNavigationError(webView: WKWebView, error: Error) {
        let nsErr = error as NSError
        if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled { return }
        Task { @MainActor [weak self] in
            guard let self, webView === self.webView else { return }
            if PackStore.shared.needsBootHealthCheck() {
                self.triggerBootRollback(reason: "nav_load_failed", force: false, reloadAfter: true)
            }
        }
    }

    private func openExternalURL(_ url: URL) {
        #if os(iOS)
        if let scene = UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene
            ?? UIApplication.shared.connectedScenes.first as? UIWindowScene {
            scene.open(url, options: nil, completionHandler: nil)
        } else {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
        #elseif os(macOS)
        NSWorkspace.shared.open(url)
        #endif
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "tovYt" {
            guard message.webView === self.ytWebView,
                  let body = message.body as? [String: Any] else { return }
            handleYouTubeMessage(body)
            return
        }

        guard message.name == "tovHost",
              message.webView === self.webView,
              message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol.lowercased() == "tov",
              let body = message.body as? [String: Any],
              let reqId = body["id"] as? Int,
              let action = body["action"] as? String else { return }

        let payload = (body["payload"] as? [String: Any]) ?? [:]
        handleAction(id: reqId, action: action, payload: payload)
    }

    private func handleAction(id: Int, action: String, payload: [String: Any]) {
        let curVer = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "2.0.1"
        switch action {
        case "host.info":
            hasHandledInitialHostInfo = true
            var infoData: [String: Any] = [
                "platform": Self.platformName,
                "shellVersion": curVer,
                "bundleId": PackStore.shared.currentBundleId,
                "shellProtocolVersion": PackStore.supportedShellProtocol,
                "packChannel": PackStore.shared.getChannel(),
                "quarantinedCount": PackStore.shared.quarantinedBundleIds().count,
                "hasPendingSwap": PackStore.shared.hasPendingSwap(),
                "nativeAudio": true
            ]
            if let dl = appState?.pendingDeepLink {
                infoData["initialDeepLink"] = dl
                appState?.pendingDeepLink = nil
            }
            reply(id: id, ok: true, data: infoData)

        case "host.theme":
            let theme = (payload["theme"] as? String ?? "dark").lowercased()
            let isLight = (theme == "light")
            themeIsLight = isLight
            appState?.preferredColorScheme = isLight ? .light : .dark
            let bgHex = (payload["backgroundHex"] as? String) ?? (isLight ? "#F7F5F0" : "#121212")
            applyContainerThemeColor(hex: bgHex, isLight: isLight)
            reply(id: id, ok: true, data: ["ok": true, "theme": isLight ? "light" : "dark"])

        case "host.ytConfig":
            if let eh = payload["embedHost"] as? String,
               eh == "https://www.youtube.com" || eh == "https://www.youtube-nocookie.com" {
                ytEmbedHost = eh
            }
            if let ro = payload["refererOrigin"] as? String, ro.hasPrefix("https://") {
                ytOrigin = ro.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            }
            if let api = payload["iframeApiUrl"] as? String,
               api.hasPrefix("https://"),
               let u = URL(string: api),
               u.user == nil, u.password == nil, u.host?.isEmpty == false {
                ytIframeApiUrl = api
            }
            if let vars = payload["playerVars"] as? [String: Any] {
                var cleanVars: [String: Any] = [:]
                for (k, v) in vars where v is String || v is Int || v is Double || v is Bool {
                    cleanVars[k] = v
                }
                ytExtraVars = cleanVars
            }
            let persisted: [String: Any] = [
                "embedHost": ytEmbedHost,
                "refererOrigin": ytOrigin,
                "iframeApiUrl": ytIframeApiUrl,
                "playerVars": ytExtraVars
            ]
            UserDefaults.standard.set(persisted, forKey: Self.ytConfigDefaultsKey)
            ytBootstrapped = false
            ytReady = false
            reply(id: id, ok: true, data: ["ok": true, "embedHost": ytEmbedHost, "origin": ytOrigin])

        case "host.setDataMirrors":
            if let origins = payload["origins"] as? [String] {
                schemeHandler?.updateDataMirrors(origins)
            }
            reply(id: id, ok: true, data: ["ok": true])

        case "pack.setBases":
            let bases = (payload["bases"] as? [String]) ?? []
            let saved = PackStore.shared.setCustomBases(bases)
            reply(id: id, ok: true, data: ["ok": true, "bases": saved])

        case "pack.bootHealthy":
            bootWatchdogTask?.cancel()
            bootWatchdogTask = nil
            consecutiveTerminations = 0
            let marked = PackStore.shared.markCurrentBundleHealthy()
            reply(id: id, ok: true, data: [
                "ok": true,
                "marked": marked,
                "bundleId": PackStore.shared.currentBundleId
            ])

        case "pack.bootFailed":
            let reason = (payload["reason"] as? String) ?? "js_boot_failed"
            let rolled = PackStore.shared.rollbackUnhealthyActiveBundle(reason: reason, force: false)
            reply(id: id, ok: true, data: ["ok": true, "rolledBack": rolled])
            if rolled {
                reloadMainBundleNoCache()
                armBootWatchdogIfNeeded()
            }

        case "pack.commitPending":
            let res = PackStore.shared.commitPendingSwap()
            reply(id: id, ok: true, data: res)

        case "pack.setChannel":
            let ch = (payload["channel"] as? String) ?? "stable"
            let applied = PackStore.shared.setChannel(ch)
            reply(id: id, ok: true, data: ["ok": true, "channel": applied])

        case "pack.checkUpdate":
            let manual = (payload["manual"] as? Bool) ?? true
            PackStore.shared.check(manual: manual) { [weak self] res in
                guard let self else { return }
                if (res["status"] as? String) == "applied" {
                    self.notifyPackReady(res)
                }
                self.reply(id: id, ok: true, data: res)
            }

        case "host.sheet":
            ytUnderWebView = (payload["ytUnderWebView"] as? Bool) ?? false
            if let rectObj = payload["ytRect"] as? [String: Any],
               let x = Self.asDouble(rectObj["x"]),
               let y = Self.asDouble(rectObj["y"]),
               let w = Self.asDouble(rectObj["w"]),
               let h = Self.asDouble(rectObj["h"]),
               w > 0, h > 0 {
                ytRect = CGRect(x: x, y: y, width: w, height: h)
            } else if payload["ytRect"] is NSNull || payload["ytRect"] == nil {
                ytRect = nil
            }
            layoutChildViews()
            syncYouTubeVisibility()
            reply(id: id, ok: true, data: ["ok": true])

        case "app.checkUpdate":
            let manual = (payload["manual"] as? Bool) ?? true
            PackStore.shared.check(manual: manual) { [weak self] packRes in
                guard let self else { return }
                let status = packRes["status"] as? String ?? "latest"
                let hostUpgradeNeeded = (packRes["hostUpgradeNeeded"] as? Bool) ?? false
                if status == "applied" {
                    self.notifyPackReady(packRes)
                    self.reply(id: id, ok: true, data: [
                        "hasUpdate": true,
                        "channel": "pack",
                        "status": "applied",
                        "bundleId": packRes["bundleId"] as? String ?? PackStore.shared.currentBundleId,
                        "currentVersion": curVer,
                        "latestVersion": (packRes["version"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? curVer,
                        "message": "已静默就绪新版，切后台或空闲时自动生效"
                    ])
                    return
                }
                if !hostUpgradeNeeded {
                    self.reply(id: id, ok: true, data: [
                        "hasUpdate": false,
                        "channel": "pack",
                        "status": status,
                        "bundleId": PackStore.shared.currentBundleId,
                        "currentVersion": curVer,
                        "latestVersion": curVer,
                        "message": "当前已是最新版本 v\(curVer)"
                    ])
                    return
                }
                Task {
                    var latestVer = curVer
                    var hasUpd = false
                    let ts = Int(Date().timeIntervalSince1970)
                    for base in PackStore.shared.effectiveMirrorOrigins() {
                        if let url = URL(string: "\(base)/version.json?t=\(ts)"),
                           let (data, resp) = try? await URLSession.shared.data(from: url),
                           (resp as? HTTPURLResponse)?.statusCode == 200,
                           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                           let remoteVer = obj["version"] as? String {
                            latestVer = remoteVer
                            hasUpd = remoteVer.compare(curVer, options: .numeric) == .orderedDescending
                            break
                        }
                    }
                    await MainActor.run {
                        self.reply(id: id, ok: true, data: [
                            "hasUpdate": hasUpd,
                            "channel": "native",
                            "currentVersion": curVer,
                            "latestVersion": latestVer,
                            "message": hasUpd ? "发现新版本 v\(latestVer)" : "当前已是最新版本 v\(curVer)"
                        ])
                    }
                }
            }

        case "player.preloadNext":
            audioKernel.preloadNext(audioUrl: payload["audioUrl"] as? String)
            reply(id: id, ok: true, data: ["ok": true])

        case "player.load":
            let songId = payload["songId"] as? String ?? ""
            let title = payload["title"] as? String ?? ""
            let artist = payload["artist"] as? String ?? ""
            let sourceKind = payload["sourceKind"] as? String ?? "mp3"
            let autoplay = payload["autoplay"] as? Bool ?? false
            let youtubeId = payload["youtubeId"] as? String ?? ""

            if sourceKind == "youtube", Self.isValidYouTubeId(youtubeId) {
                _ = audioKernel.control(cmd: "stop", positionSec: nil)
                activeSourceKind = "youtube"
                currentYoutubeId = youtubeId
                ytState = NativeAudioKernel.PlaybackSnapshot(
                    songId: songId,
                    title: title,
                    artist: artist,
                    sourceKind: "youtube",
                    playing: autoplay,
                    positionSec: 0,
                    durationSec: 0,
                    usingCachedFile: false,
                    error: nil
                )
                loadYouTubeEmbed(videoId: youtubeId, autoplay: autoplay)
                syncYouTubeVisibility()
                pushPlayerEvent(ytState, ended: false)
                replyEncodable(id: id, value: ytState)
            } else {
                #if os(iOS)
                // D-517 (Guideline 5.2.3): iOS App Store edition never loads or streams third-party MP3 audio.
                _ = audioKernel.control(cmd: "stop", positionSec: nil)
                stopYouTubePlayer()
                activeSourceKind = "none"
                syncYouTubeVisibility()
                let silentSnap = NativeAudioKernel.PlaybackSnapshot(
                    songId: songId,
                    title: title,
                    artist: artist,
                    sourceKind: "none",
                    playing: false,
                    positionSec: 0,
                    durationSec: 0,
                    usingCachedFile: false,
                    error: nil
                )
                replyEncodable(id: id, value: silentSnap)
                #else
                stopYouTubePlayer()
                activeSourceKind = sourceKind
                syncYouTubeVisibility()
                let snap = audioKernel.load(
                    songId: songId,
                    title: title,
                    artist: artist,
                    sourceKind: sourceKind,
                    audioUrl: payload["audioUrl"] as? String,
                    fallbackAudioUrl: payload["fallbackAudioUrl"] as? String,
                    autoplay: autoplay
                )
                replyEncodable(id: id, value: snap)
                #endif
            }

        case "player.control":
            let cmd = payload["cmd"] as? String ?? "toggle"
            let pos = Self.asDouble(payload["positionSec"])
            if activeSourceKind == "youtube" {
                switch cmd {
                case "play":
                    ytState.playing = true
                    evalYouTubeJS("window.__ytPlay && window.__ytPlay();")
                case "pause":
                    ytState.playing = false
                    evalYouTubeJS("window.__ytPause && window.__ytPause();")
                case "toggle":
                    if ytState.playing {
                        ytState.playing = false
                        evalYouTubeJS("window.__ytPause && window.__ytPause();")
                    } else {
                        ytState.playing = true
                        evalYouTubeJS("window.__ytPlay && window.__ytPlay();")
                    }
                case "seek":
                    if let pos {
                        ytState.positionSec = max(0, pos)
                        evalYouTubeJS("window.__ytSeek && window.__ytSeek(\(max(0, pos)));")
                    }
                case "stop":
                    stopYouTubePlayer()
                    activeSourceKind = "none"
                    syncYouTubeVisibility()
                default:
                    break
                }
                pushPlayerEvent(ytState, ended: false)
                replyEncodable(id: id, value: ytState)
            } else {
                let snap = audioKernel.control(cmd: cmd, positionSec: pos)
                replyEncodable(id: id, value: snap)
            }

        case "player.state":
            if activeSourceKind == "youtube" {
                replyEncodable(id: id, value: ytState)
            } else {
                replyEncodable(id: id, value: audioKernel.state)
            }

        case "keychain.get":
            let key = payload["accountKey"] as? String ?? "default"
            let token = KeychainVault.load(key: key)
            reply(id: id, ok: true, data: ["token": token as Any])

        case "keychain.set":
            let key = payload["accountKey"] as? String ?? "default"
            if let token = payload["token"] as? String {
                KeychainVault.save(key: key, value: token)
            } else {
                KeychainVault.delete(key: key)
            }
            reply(id: id, ok: true, data: ["ok": true])

        case "system.metrics":
            let m = MetricsProbe.sample()
            let c = audioKernel.cacheStats()
            reply(id: id, ok: true, data: [
                "platform": Self.platformName,
                "shellVersion": curVer,
                "nativeAudio": true,
                "physFootprintMB": m.physFootprintMB,
                "cpuPercent": m.cpuPercent,
                "cachedAudioCount": c.count,
                "cachedAudioBytes": c.bytes
            ])

        case "system.share":
            let title = payload["title"] as? String ?? "TovCore"
            let urlStr = payload["url"] as? String ?? "https://tovcore.com"
            let text = payload["text"] as? String ?? "\(title) · \(urlStr)"
            let imageDataUrl = payload["imageDataUrl"] as? String ?? ""
            let fileDataB64 = payload["fileDataBase64"] as? String ?? ""
            let rawFileName = payload["fileName"] as? String ?? "tovcore-export.bin"
            var items: [Any] = [text]
            if !fileDataB64.isEmpty, let fileData = Data(base64Encoded: fileDataB64, options: .ignoreUnknownCharacters) {
                let safeName = rawFileName.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
                let finalName = safeName.isEmpty ? "tovcore-export.bin" : safeName
                let tmpUrl = FileManager.default.temporaryDirectory.appendingPathComponent(finalName)
                try? fileData.write(to: tmpUrl, options: .atomic)
                items = [tmpUrl]
            } else if imageDataUrl.hasPrefix("data:image/png;base64,") {
                let b64 = String(imageDataUrl.dropFirst("data:image/png;base64,".count))
                if let pngData = Data(base64Encoded: b64) {
                    let tmpUrl = FileManager.default.temporaryDirectory.appendingPathComponent("tovcore-group-poster.png")
                    try? pngData.write(to: tmpUrl, options: .atomic)
                    #if os(iOS)
                    if let img = UIImage(data: pngData) { items = [img, text] }
                    #elseif os(macOS)
                    items = [tmpUrl, text]
                    #endif
                }
            } else if let shareUrl = URL(string: urlStr) {
                items.append(shareUrl)
            }
            #if os(iOS)
            if let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
               let rootVC = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController ?? scene.windows.first?.rootViewController {
                var topVC = rootVC
                while let presented = topVC.presentedViewController { topVC = presented }
                let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
                if let pop = vc.popoverPresentationController {
                    pop.sourceView = topVC.view
                    pop.sourceRect = CGRect(x: topVC.view.bounds.midX, y: topVC.view.bounds.midY, width: 1, height: 1)
                }
                topVC.present(vc, animated: true)
            }
            #elseif os(macOS)
            if let view = self.webView {
                let picker = NSSharingServicePicker(items: items)
                picker.show(relativeTo: CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1), of: view, preferredEdge: .minY)
            }
            #endif
            reply(id: id, ok: true, data: ["ok": true])

        case "system.openExternal":
            let urlStr = payload["url"] as? String ?? ""
            guard let url = URL(string: urlStr),
                  let scheme = url.scheme?.lowercased(),
                  scheme == "https" || scheme == "http" || scheme == "mailto" || scheme == "tel" else {
                reply(id: id, ok: false, data: ["error": "invalid_url"])
                return
            }
            #if os(iOS)
            if let scene = UIApplication.shared.connectedScenes.first(where: { $0.activationState == .foregroundActive }) as? UIWindowScene
                ?? UIApplication.shared.connectedScenes.first as? UIWindowScene {
                scene.open(url, options: nil, completionHandler: nil)
            } else {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
            #elseif os(macOS)
            NSWorkspace.shared.open(url)
            #endif
            reply(id: id, ok: true, data: ["ok": true])

        case "system.copyText":
            let text = payload["text"] as? String ?? ""
            #if os(iOS)
            UIPasteboard.general.string = text
            #elseif os(macOS)
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
            #endif
            reply(id: id, ok: true, data: ["ok": true])

        case "system.keepAwake":
            let enabled = payload["enabled"] as? Bool ?? false
            #if os(iOS)
            UIApplication.shared.isIdleTimerDisabled = enabled
            #endif
            reply(id: id, ok: true, data: ["ok": true, "enabled": enabled])

        case "system.haptic":
            let style = (payload["style"] as? String ?? "light").lowercased()
            #if os(iOS)
            switch style {
            case "medium":
                UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            case "heavy":
                UIImpactFeedbackGenerator(style: .heavy).impactOccurred()
            case "selection":
                UISelectionFeedbackGenerator().selectionChanged()
            default:
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            #endif
            reply(id: id, ok: true, data: ["ok": true])

        default:
            reply(id: id, ok: false, data: ["ok": false, "unsupported": true, "action": action])
        }
    }

    private func loadYouTubeEmbed(videoId: String, autoplay: Bool) {
        guard let yt = ytWebView else { return }
        if ytBootstrapped && ytReady {
            evalYouTubeJS("window.__ytLoad && window.__ytLoad('\(videoId)', \(autoplay ? "true" : "false"));")
            return
        }
        ytBootstrapped = true
        ytReady = false
        ytPendingCommand = nil
        let html = Self.buildYouTubeHostHTML(
            initialVideoId: videoId,
            autoplay: autoplay,
            embedHost: ytEmbedHost,
            origin: ytOrigin,
            iframeApiUrl: ytIframeApiUrl,
            extraVars: ytExtraVars
        )
        let base = URL(string: ytOrigin + "/") ?? Self.youtubeBaseURL
        yt.loadHTMLString(html, baseURL: base)
    }

    func notifyDeepLink(_ rawUrl: String) {
        guard let webView,
              let jsonData = try? JSONSerialization.data(withJSONObject: [rawUrl]),
              let arrStr = String(data: jsonData, encoding: .utf8),
              arrStr.count >= 2 else { return }
        let quoted = String(arrStr.dropFirst().dropLast())
        webView.evaluateJavaScript("window.__tovOnDeepLink && window.__tovOnDeepLink(\(quoted));")
    }

    private func applyContainerThemeColor(hex: String, isLight: Bool) {
        #if os(iOS)
        let fallback = UIColor(red: isLight ? 0.97 : 0.07, green: isLight ? 0.96 : 0.07, blue: isLight ? 0.94 : 0.07, alpha: 1.0)
        let parsed = Self.parseUIColor(hex: hex) ?? fallback
        themeBgColor = parsed
        containerView?.backgroundColor = parsed
        if activeSourceKind != "youtube" || !ytUnderWebView {
            webView?.backgroundColor = parsed
            webView?.scrollView.backgroundColor = parsed
        }
        #endif
    }

    #if os(iOS)
    private static func parseUIColor(hex: String) -> UIColor? {
        let clean = hex.trimmingCharacters(in: CharacterSet(charactersIn: "# "))
        guard clean.count == 6, let val = UInt32(clean, radix: 16) else { return nil }
        return UIColor(
            red: CGFloat((val >> 16) & 0xff) / 255.0,
            green: CGFloat((val >> 8) & 0xff) / 255.0,
            blue: CGFloat(val & 0xff) / 255.0,
            alpha: 1.0
        )
    }
    #endif

    private func stopYouTubePlayer() {
        currentYoutubeId = ""
        ytState.playing = false
        ytState.sourceKind = "none"
        ytState.positionSec = 0
        ytState.durationSec = 0
        ytState.error = nil
        if ytBootstrapped {
            evalYouTubeJS("window.__ytStop && window.__ytStop();")
        }
    }

    private func evalYouTubeJS(_ script: String) {
        guard let yt = ytWebView else { return }
        if ytReady {
            yt.evaluateJavaScript(script, completionHandler: nil)
        } else {
            ytPendingCommand = script
        }
    }

    private func handleYouTubeMessage(_ body: [String: Any]) {
        guard activeSourceKind == "youtube" else { return }
        let kind = body["type"] as? String ?? ""
        switch kind {
        case "ready":
            ytReady = true
            if let pending = ytPendingCommand {
                ytPendingCommand = nil
                ytWebView?.evaluateJavaScript(pending, completionHandler: nil)
            }
        case "state":
            let msgVid = body["vid"] as? String ?? ""
            guard !currentYoutubeId.isEmpty, msgVid.isEmpty || msgVid == currentYoutubeId else { return }
            let code = body["state"] as? Int ?? -1
            if code == 1 {
                ytState.playing = true
                ytState.error = nil
                syncYouTubeVisibility()
                pushPlayerEvent(ytState, ended: false)
            } else if code == 2 {
                ytState.playing = false
                pushPlayerEvent(ytState, ended: false)
            } else if code == 0 {
                guard ytState.positionSec > 1.2 || ytState.durationSec <= 0 else { return }
                ytState.playing = false
                pushPlayerEvent(ytState, ended: true)
            }
        case "time":
            let msgVid = body["vid"] as? String ?? ""
            guard !currentYoutubeId.isEmpty, msgVid.isEmpty || msgVid == currentYoutubeId else { return }
            if let cur = Self.asDouble(body["cur"]) {
                ytState.positionSec = max(0, cur)
            }
            if let dur = Self.asDouble(body["dur"]), dur > 0 {
                ytState.durationSec = dur
            }
            pushPlayerEvent(ytState, ended: false)
        case "error":
            let msgVid = body["vid"] as? String ?? ""
            guard !currentYoutubeId.isEmpty, msgVid.isEmpty || msgVid == currentYoutubeId else { return }
            let code = body["code"] as? Int ?? 0
            ytState.playing = false
            ytState.error = "视频暂不可用 (\(code))"
            pushPlayerEvent(ytState, ended: false)
        default:
            break
        }
    }

    private func syncYouTubeVisibility() {
        guard let container = containerView, let main = webView, let yt = ytWebView else { return }
        let hasActiveYt = (activeSourceKind == "youtube" && !currentYoutubeId.isEmpty)
        let visibleInSlot = (hasActiveYt && ytRect != nil)
        yt.isHidden = !hasActiveYt

        #if os(macOS)
        main.setValue(!(visibleInSlot && ytUnderWebView), forKey: "drawsBackground")
        if hasActiveYt {
            if !visibleInSlot || ytUnderWebView {
                container.addSubview(yt, positioned: .below, relativeTo: main)
            } else {
                container.addSubview(yt, positioned: .above, relativeTo: main)
            }
        }
        #elseif os(iOS)
        let transparentMain = visibleInSlot && ytUnderWebView
        main.isOpaque = !transparentMain
        main.backgroundColor = transparentMain ? .clear : themeBgColor
        main.scrollView.backgroundColor = main.backgroundColor
        if hasActiveYt {
            if !visibleInSlot || ytUnderWebView {
                container.insertSubview(yt, belowSubview: main)
            } else {
                container.bringSubviewToFront(yt)
            }
        }
        #endif
    }

    func notifyPackReady(_ info: [String: Any]) {
        guard let webView,
              let jsonData = try? JSONSerialization.data(withJSONObject: info),
              let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__tovOnPackReady && window.__tovOnPackReady(\(jsonStr));")
    }

    private func pushPlayerEvent(_ snap: NativeAudioKernel.PlaybackSnapshot, ended: Bool) {
        guard let webView,
              let valData = try? JSONEncoder().encode(snap),
              var dict = (try? JSONSerialization.jsonObject(with: valData)) as? [String: Any] else { return }
        if ended {
            dict["ended"] = true
        }
        guard let jsonData = try? JSONSerialization.data(withJSONObject: dict),
              let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__tovOnNativePlayerEvent && window.__tovOnNativePlayerEvent(\(jsonStr));")
    }

    private func reply(id: Int, ok: Bool, data: Any) {
        let envelope: [String: Any] = ["id": id, "ok": ok, "data": data]
        guard let jsonData = try? JSONSerialization.data(withJSONObject: envelope),
              let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.__tovHostResolve && window.__tovHostResolve(\(jsonStr));")
    }

    private func replyEncodable<T: Encodable>(id: Int, value: T) {
        guard let valData = try? JSONEncoder().encode(value),
              let valObj = try? JSONSerialization.jsonObject(with: valData) else { return }
        reply(id: id, ok: true, data: valObj)
    }

    private static func asDouble(_ any: Any?) -> Double? {
        if let d = any as? Double { return d }
        if let i = any as? Int { return Double(i) }
        if let n = any as? NSNumber { return n.doubleValue }
        return nil
    }

    private static func isValidYouTubeId(_ id: String) -> Bool {
        guard id.count == 11 else { return false }
        return id.unicodeScalars.allSatisfy { ch in
            (ch.value >= 48 && ch.value <= 57)
                || (ch.value >= 65 && ch.value <= 90)
                || (ch.value >= 97 && ch.value <= 122)
                || ch == "-"
                || ch == "_"
        }
    }

    private static func buildYouTubeHostHTML(
        initialVideoId: String,
        autoplay: Bool,
        embedHost: String,
        origin: String,
        iframeApiUrl: String,
        extraVars: [String: Any]
    ) -> String {
        let autoNum = autoplay ? 1 : 0
        var playerVars: [String: Any] = [
            "autoplay": autoNum,
            "playsinline": 1,
            "rel": 0,
            "modestbranding": 1,
            "enablejsapi": 1,
            "origin": origin
        ]
        for (k, v) in extraVars {
            if v is String || v is Int || v is Double || v is Bool {
                playerVars[k] = v
            }
        }
        let varsJson = (try? JSONSerialization.data(withJSONObject: playerVars))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        return """
        <!doctype html>
        <html>
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <style>
        html,body,#player{margin:0;padding:0;width:100%;height:100%;background:#000;overflow:hidden;}
        iframe{width:100%;height:100%;border:0;display:block;}
        </style>
        </head>
        <body>
        <div id="player"></div>
        <script>
        (function(){
          var player = null;
          var ready = false;
          var timer = null;
          var pending = null;
          var currentVid = '\(initialVideoId)';
          function post(obj){
            obj.vid = currentVid;
            try { window.webkit.messageHandlers.tovYt.postMessage(obj); } catch(e) {}
          }
          function startTick(){
            if (timer) return;
            timer = setInterval(function(){
              if (!player || !ready) return;
              try {
                var cur = Number(player.getCurrentTime() || 0);
                var dur = Number(player.getDuration() || 0);
                post({ type: 'time', cur: cur, dur: dur });
              } catch(e) {}
            }, 500);
          }
          function stopTick(){
            if (timer) { clearInterval(timer); timer = null; }
          }
          window.__ytLoad = function(vid, auto){
            currentVid = vid;
            if (!player || !ready) { pending = { vid: vid, auto: !!auto }; return; }
            try {
              if (auto) { player.loadVideoById(vid); startTick(); }
              else { player.cueVideoById(vid); }
            } catch(e) {}
          };
          window.__ytPlay = function(){
            if (!player || !ready) return;
            try { player.playVideo(); startTick(); } catch(e) {}
          };
          window.__ytPause = function(){
            if (!player || !ready) return;
            try { player.pauseVideo(); stopTick(); } catch(e) {}
          };
          window.__ytSeek = function(sec){
            if (!player || !ready) return;
            try { player.seekTo(Number(sec) || 0, true); } catch(e) {}
          };
          window.__ytStop = function(){
            stopTick();
            if (!player || !ready) return;
            try { player.stopVideo(); } catch(e) {}
          };
          window.onYouTubeIframeAPIReady = function(){
            player = new YT.Player('player', {
              videoId: '\(initialVideoId)',
              host: '\(embedHost)',
              playerVars: \(varsJson),
              events: {
                onReady: function(){
                  ready = true;
                  post({ type: 'ready' });
                  if (pending) {
                    var p = pending; pending = null;
                    window.__ytLoad(p.vid, p.auto);
                  } else if (\(autoNum) === 1) {
                    try { player.playVideo(); startTick(); } catch(e) {}
                  }
                },
                onStateChange: function(ev){
                  var s = ev && typeof ev.data === 'number' ? ev.data : -1;
                  if (s === 1) startTick();
                  else if (s === 0 || s === 2) stopTick();
                  post({ type: 'state', state: s });
                },
                onError: function(ev){
                  stopTick();
                  post({ type: 'error', code: ev && typeof ev.data === 'number' ? ev.data : 0 });
                }
              }
            });
          };
          var tag = document.createElement('script');
          tag.src = '\(iframeApiUrl)';
          document.head.appendChild(tag);
        })();
        </script>
        </body>
        </html>
        """
    }
}

@MainActor
private func buildHostContainer(
    coordinator: HostBridgeCoordinator,
    appState: HostAppState,
    resourceRoot: URL
) -> HostContainerView {
    let container = HostContainerView(frame: .zero)
    #if os(iOS)
    container.backgroundColor = .black
    #endif

    let mainConfig = WKWebViewConfiguration()
    #if DEBUG && os(macOS)
    // D-528：本机开发产物放 ~/Library/Application Support/TovCore/v2/dist（主目录 v2/dist 软链到这里，不在 TEMP）
    let devFallback: URL? = URL(fileURLWithPath: "/Users/joshua/Library/Application Support/TovCore/v2/dist", isDirectory: true)
    #else
    let devFallback: URL? = nil
    #endif
    let schemeHandler = TovSchemeHandler(resourceRoot: resourceRoot, devDistFallback: devFallback)
    mainConfig.setURLSchemeHandler(schemeHandler, forURLScheme: "tov")
    mainConfig.userContentController.add(WeakScriptMessageHandler(coordinator), name: "tovHost")
    mainConfig.mediaTypesRequiringUserActionForPlayback = []
    #if os(iOS)
    mainConfig.allowsInlineMediaPlayback = true
    #endif

    let mainWebView = WKWebView(frame: .zero, configuration: mainConfig)
    mainWebView.navigationDelegate = coordinator
    mainWebView.uiDelegate = coordinator
    coordinator.appState = appState
    coordinator.schemeHandler = schemeHandler
    appState.coordinator = coordinator
    #if os(iOS)
    mainWebView.scrollView.contentInsetAdjustmentBehavior = .never
    mainWebView.backgroundColor = UIColor(red: 0.07, green: 0.07, blue: 0.07, alpha: 1.0)
    mainWebView.scrollView.backgroundColor = mainWebView.backgroundColor
    #endif

    let ytConfig = WKWebViewConfiguration()
    ytConfig.userContentController.add(WeakScriptMessageHandler(coordinator), name: "tovYt")
    ytConfig.mediaTypesRequiringUserActionForPlayback = []
    #if os(iOS)
    ytConfig.allowsInlineMediaPlayback = true
    #endif

    let ytWebView = WKWebView(frame: .zero, configuration: ytConfig)
    ytWebView.navigationDelegate = coordinator
    ytWebView.uiDelegate = coordinator
    ytWebView.isHidden = true
    #if os(iOS)
    ytWebView.scrollView.isScrollEnabled = false
    ytWebView.scrollView.contentInsetAdjustmentBehavior = .never
    ytWebView.backgroundColor = .black
    ytWebView.scrollView.backgroundColor = .black
    #endif

    container.addSubview(mainWebView)
    container.addSubview(ytWebView)

    coordinator.attachViews(container: container, mainWebView: mainWebView, ytWebView: ytWebView)
    let initialEntry = PackStore.shared.currentEntryPath
    mainWebView.load(URLRequest(url: URL(string: "tov://app/\(initialEntry)")!))
    PackStore.shared.check(manual: false) { [weak coordinator] res in
        if (res["status"] as? String) == "applied" {
            coordinator?.notifyPackReady(res)
        }
    }
    return container
}

#if os(macOS)
struct HostWebView: NSViewRepresentable {
    let audioKernel: NativeAudioKernel
    @ObservedObject var appState: HostAppState
    let resourceRoot: URL

    func makeCoordinator() -> HostBridgeCoordinator {
        HostBridgeCoordinator(audioKernel: audioKernel)
    }

    func makeNSView(context: Context) -> HostContainerView {
        buildHostContainer(coordinator: context.coordinator, appState: appState, resourceRoot: resourceRoot)
    }

    func updateNSView(_ nsView: HostContainerView, context: Context) {
        context.coordinator.layoutChildViews()
    }
}
#elseif os(iOS)
struct HostWebView: UIViewRepresentable {
    let audioKernel: NativeAudioKernel
    @ObservedObject var appState: HostAppState
    let resourceRoot: URL

    func makeCoordinator() -> HostBridgeCoordinator {
        HostBridgeCoordinator(audioKernel: audioKernel)
    }

    func makeUIView(context: Context) -> HostContainerView {
        buildHostContainer(coordinator: context.coordinator, appState: appState, resourceRoot: resourceRoot)
    }

    func updateUIView(_ uiView: HostContainerView, context: Context) {
        context.coordinator.layoutChildViews()
    }
}
#endif

@main
struct TovCoreV2App: App {
    private let audioKernel = NativeAudioKernel()
    @StateObject private var appState = HostAppState()

    private var resourceRoot: URL {
        if let bundled = Bundle.main.resourceURL?.appendingPathComponent("v2", isDirectory: true),
           FileManager.default.fileExists(atPath: bundled.path) {
            return bundled
        }
        return URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
            .appendingPathComponent("../../dist", isDirectory: true)
    }

    var body: some Scene {
        #if os(macOS)
        WindowGroup("TovCore") {
            HostWebView(audioKernel: audioKernel, appState: appState, resourceRoot: resourceRoot)
                .frame(minWidth: 380, minHeight: 620)
                .preferredColorScheme(appState.preferredColorScheme)
                .onOpenURL { appState.handleIncomingURL($0) }
        }
        .defaultSize(width: 1120, height: 760)
        #else
        WindowGroup("TovCore") {
            HostWebView(audioKernel: audioKernel, appState: appState, resourceRoot: resourceRoot)
                .ignoresSafeArea()
                .preferredColorScheme(appState.preferredColorScheme)
                .onOpenURL { appState.handleIncomingURL($0) }
        }
        #endif
    }
}
