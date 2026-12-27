// 用途：Apple（macOS / iOS）不死壳离线前端包托管与静默热更（多域名容灾 + 灰度通道 + staging/active/previous 原子切包 + 看门狗熔断回滚）。
import CryptoKit
import Foundation
import os

public final class PackStore: @unchecked Sendable {
    public static let shared = PackStore()
    public static let supportedShellProtocol = 1
    public static let defaultSigningPublicKeyBase64 =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEG4n96fxYhIrWiSivuP6616QNAH7+cODgcudgPL/U1R95aax1C6+b0PiWpiGZMWRn3XzT/oF82JWT9Kw1zQRdOQ=="
    public static let prodBases = [
        "https://dl.tovcore.com/v3/",
        "https://sg.askbible.me/v3/",
        "https://tovcore.com/v3/",
    ]
    private static let checkInterval: TimeInterval = 15 * 60
    private static let channelDefaultsKey = "tovcore.packstore.channel"
    private static let quarantineDefaultsKey = "tovcore.packstore.quarantined"
    private static let lastBuiltinDefaultsKey = "tovcore.packstore.lastBuiltinId"
    private static let customBasesDefaultsKey = "tovcore.packstore.customBases"

    public struct ManifestFile: Codable, Sendable {
        public let path: String
        public let sha256: String
        public let size: Int
    }

    public struct PackManifest: Codable, Sendable {
        public let schemaVersion: Int
        public let hostProtocol: Int?
        public let shellProtocolVersion: Int?
        public let version: String?
        public let bundleId: String
        public let builtAt: Int64?
        public let entry: String?
        public let objectPrefix: String?
        public let mirrors: [String]?
        public let sigAlg: String?
        public let signature: String?
        public let files: [ManifestFile]

        public var effectiveProtocol: Int {
            shellProtocolVersion ?? hostProtocol ?? 1
        }

        public var effectiveEntry: String {
            if let entry, !entry.isEmpty { return entry }
            return "bundle/index.html"
        }

        public var effectiveObjectPrefix: String {
            let trimmed = (objectPrefix ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
            guard !trimmed.isEmpty else { return "" }
            return trimmed + "/"
        }
    }

    public struct ActiveRecord: Codable, Sendable {
        public let bundleId: String
        public let builtAt: Int64
        public let installedOnBuiltinId: String
        public let verified: Bool
        public let channel: String
        public let previousBundleId: String?
        public let previousVerified: Bool?
        public let bootAttempts: Int?
    }

    private let log = Logger(subsystem: "com.joshlabs.tovcore.v2", category: "packstore")
    private let lock = NSLock()
    private let workQueue = DispatchQueue(label: "com.joshlabs.tovcore.packstore", qos: .utility)

    private let storeRoot: URL
    private let activeDir: URL
    private let previousDir: URL
    private let stagingDir: URL
    private let activeFile: URL
    private let baseURLsOverride: [String]?
    private let builtinFingerprintOverride: String?
    private let signingPublicKeyBase64: String
    private let defaults: UserDefaults
    private let session: URLSession

    private var builtinRoot: URL?
    private var builtinId: String = "builtin"
    private var builtinBuiltAt: Int64 = 0
    private var builtinEntry: String = "bundle/index.html"

    private var activeRecord: ActiveRecord?
    private var activeManifest: PackManifest?
    private var pendingBundleId: String?
    private var lastCheckAt: Date = .distantPast
    private var isChecking = false
    private var configured = false

    public var currentBundleId: String {
        lock.lock()
        defer { lock.unlock() }
        return activeRecord?.bundleId ?? builtinId
    }

    public var currentEntryPath: String {
        lock.lock()
        defer { lock.unlock() }
        let entry = activeManifest?.effectiveEntry ?? builtinEntry
        return Self.isSafeRelPath(entry) ? entry : "bundle/index.html"
    }

    public var currentBuiltinFingerprint: String {
        lock.lock()
        defer { lock.unlock() }
        return builtinFingerprintLocked()
    }

    public init(
        storeRoot: URL? = nil,
        builtinRoot: URL? = nil,
        builtinFingerprintOverride: String? = nil,
        baseURLs: [String]? = nil,
        signingPublicKeyBase64: String = PackStore.defaultSigningPublicKeyBase64,
        defaults: UserDefaults = .standard,
        session: URLSession = .shared
    ) {
        let fm = FileManager.default
        let resolvedRoot: URL
        if let storeRoot {
            resolvedRoot = storeRoot
            try? fm.createDirectory(at: resolvedRoot, withIntermediateDirectories: true)
        } else {
            let appSupport = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            var root = appSupport.appendingPathComponent("TovCore/PackStoreV3", isDirectory: true)
            try? fm.createDirectory(at: root, withIntermediateDirectories: true)
            var rv = URLResourceValues()
            rv.isExcludedFromBackup = true
            try? root.setResourceValues(rv)
            resolvedRoot = root
        }

        self.storeRoot = resolvedRoot
        self.activeDir = resolvedRoot.appendingPathComponent("active", isDirectory: true)
        self.previousDir = resolvedRoot.appendingPathComponent("previous", isDirectory: true)
        self.stagingDir = resolvedRoot.appendingPathComponent("staging", isDirectory: true)
        self.activeFile = resolvedRoot.appendingPathComponent("active.json")
        self.baseURLsOverride = baseURLs
        self.builtinFingerprintOverride = builtinFingerprintOverride
        self.signingPublicKeyBase64 = signingPublicKeyBase64
        self.defaults = defaults
        self.session = session

        if let builtinRoot {
            self.configured = true
            self.builtinRoot = builtinRoot
            bootstrapLocked(builtinRoot: builtinRoot)
        }
    }

    public func configure(builtinRoot: URL) {
        lock.lock()
        if configured {
            lock.unlock()
            return
        }
        configured = true
        self.builtinRoot = builtinRoot
        bootstrapLocked(builtinRoot: builtinRoot)
        lock.unlock()
    }

    public func getChannel() -> String {
        lock.lock()
        defer { lock.unlock() }
        return getChannelLocked()
    }

    @discardableResult
    public func setChannel(_ raw: String) -> String {
        let norm = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "preview" ? "preview" : "stable"
        lock.lock()
        let prev = getChannelLocked()
        defaults.set(norm, forKey: Self.channelDefaultsKey)
        if prev != norm {
            lastCheckAt = .distantPast
            pendingBundleId = nil
            try? FileManager.default.removeItem(at: stagingDir)
        }
        lock.unlock()
        return norm
    }

    public func quarantinedBundleIds() -> [String] {
        lock.lock()
        defer { lock.unlock() }
        return quarantinedIdsLocked(fingerprint: builtinFingerprintLocked())
    }

    public func hasPendingSwap() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return pendingBundleId != nil && FileManager.default.fileExists(atPath: stagingDir.appendingPathComponent("pack-manifest.json").path)
    }

    public func needsBootHealthCheck() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard let rec = activeRecord else { return false }
        return !rec.verified
    }

    @discardableResult
    public func markCurrentBundleHealthy() -> Bool {
        lock.lock()
        defer { lock.unlock() }
        guard let rec = activeRecord else { return false }
        if rec.verified { return true }
        let next = ActiveRecord(
            bundleId: rec.bundleId,
            builtAt: rec.builtAt,
            installedOnBuiltinId: rec.installedOnBuiltinId,
            verified: true,
            channel: rec.channel,
            previousBundleId: rec.previousBundleId,
            previousVerified: rec.previousVerified,
            bootAttempts: 0
        )
        guard let data = try? JSONEncoder().encode(next),
              (try? data.write(to: activeFile, options: .atomic)) != nil else {
            return false
        }
        activeRecord = next
        return true
    }

    @discardableResult
    public func rollbackUnhealthyActiveBundle(reason: String, force: Bool = false) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return rollbackLocked(reason: reason, force: force)
    }

    @discardableResult
    private func rollbackLocked(reason: String, force: Bool) -> Bool {
        guard let rec = activeRecord else { return false }
        guard force || !rec.verified else { return false }

        let fm = FileManager.default
        let fp = builtinFingerprintLocked()
        addQuarantinedIdLocked(rec.bundleId, fingerprint: fp)

        let discard = storeRoot.appendingPathComponent(".bad-\(UUID().uuidString)", isDirectory: true)
        if fm.fileExists(atPath: activeDir.path) {
            try? fm.moveItem(at: activeDir, to: discard)
            try? fm.removeItem(at: discard)
        }

        if let prevManifest = Self.readManifest(at: previousDir.appendingPathComponent("pack-manifest.json")),
           Self.verifyDirectory(previousDir, matches: prevManifest),
           !quarantinedIdsLocked(fingerprint: fp).contains(prevManifest.bundleId),
           prevManifest.effectiveProtocol <= Self.supportedShellProtocol {
            do {
                try fm.moveItem(at: previousDir, to: activeDir)
                let prevWasVerified = (rec.previousVerified == true)
                let restored = ActiveRecord(
                    bundleId: prevManifest.bundleId,
                    builtAt: prevManifest.builtAt ?? 0,
                    installedOnBuiltinId: fp,
                    verified: prevWasVerified,
                    channel: rec.channel,
                    previousBundleId: nil,
                    previousVerified: nil,
                    bootAttempts: 0
                )
                let data = try JSONEncoder().encode(restored)
                try data.write(to: activeFile, options: .atomic)
                activeRecord = restored
                activeManifest = prevManifest
                log.warning("PackStore rolled back \(rec.bundleId, privacy: .public) -> previous \(prevManifest.bundleId, privacy: .public) (verified=\(prevWasVerified), \(reason, privacy: .public))")
            } catch {
                try? fm.removeItem(at: activeDir)
                try? fm.removeItem(at: activeFile)
                activeRecord = nil
                activeManifest = nil
            }
        } else {
            try? fm.removeItem(at: previousDir)
            try? fm.removeItem(at: activeFile)
            activeRecord = nil
            activeManifest = nil
            log.warning("PackStore rolled back \(rec.bundleId, privacy: .public) -> builtin (\(reason, privacy: .public))")
        }

        pendingBundleId = nil
        try? fm.removeItem(at: stagingDir)
        return true
    }

    /// Resolves hot-updated bundle file first; returns nil to let TovSchemeHandler fall back to builtin/dev resources.
    public func resolveHotFile(cleanRel: String) -> URL? {
        guard Self.isSafeRelPath(cleanRel) else { return nil }
        let fm = FileManager.default
        lock.lock()
        let hasActive = (activeRecord != nil)
        let entry = activeManifest?.effectiveEntry ?? "bundle/index.html"
        lock.unlock()
        guard hasActive else { return nil }
        if let activeHit = Self.containedFile(root: activeDir, rel: cleanRel, fm: fm) {
            return activeHit
        }
        let isCoreEntry = (cleanRel == entry || cleanRel == "bundle/index.html" || cleanRel == "bundle/app.js" || cleanRel == "bundle/styles.css")
        if !isCoreEntry,
           let prevHit = Self.containedFile(root: previousDir, rel: cleanRel, fm: fm) {
            return prevHit
        }
        return nil
    }

    public func check(manual: Bool, completion: (([String: Any]) -> Void)? = nil) {
        workQueue.async { [weak self] in
            guard let self else { return }
            let result = self.checkSync(manual: manual)
            if let completion {
                DispatchQueue.main.async { completion(result) }
            }
        }
    }

    @discardableResult
    public func checkSync(manual: Bool) -> [String: Any] {
        lock.lock()
        let curId = activeRecord?.bundleId ?? builtinId
        let ch = getChannelLocked()
        if isChecking || (!manual && Date().timeIntervalSince(lastCheckAt) < Self.checkInterval) {
            lock.unlock()
            return [
                "type": "update",
                "channel": "pack",
                "status": "latest",
                "bundleId": curId,
                "packChannel": ch,
                "manual": manual,
            ]
        }
        isChecking = true
        lock.unlock()
        defer {
            lock.lock()
            isChecking = false
            lock.unlock()
        }
        return performUpdate(manual: manual)
    }

    @discardableResult
    public func commitPendingSwap() -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        let fm = FileManager.default
        let fp = builtinFingerprintLocked()
        let ch = getChannelLocked()
        guard let staged = Self.readManifest(at: stagingDir.appendingPathComponent("pack-manifest.json")),
              verifyManifestSignature(staged),
              Self.verifyDirectory(stagingDir, matches: staged) else {
            try? fm.removeItem(at: stagingDir)
            pendingBundleId = nil
            return ["ok": false, "swapped": false, "bundleId": activeRecord?.bundleId ?? builtinId]
        }
        if staged.effectiveProtocol > Self.supportedShellProtocol || quarantinedIdsLocked(fingerprint: fp).contains(staged.bundleId) {
            try? fm.removeItem(at: stagingDir)
            pendingBundleId = nil
            return ["ok": false, "swapped": false, "reason": "rejected_swap", "bundleId": activeRecord?.bundleId ?? builtinId]
        }
        if staged.bundleId == builtinId {
            evictSandboxLocked(keepStaging: false)
            return ["ok": true, "swapped": true, "bundleId": builtinId, "verified": true]
        }

        do {
            let next = try promoteStagingToActiveLocked(manifest: staged, fingerprint: fp, channel: ch)
            pendingBundleId = nil
            return ["ok": true, "swapped": true, "bundleId": next.bundleId, "verified": next.verified]
        } catch {
            return ["ok": false, "swapped": false, "error": error.localizedDescription, "bundleId": activeRecord?.bundleId ?? builtinId]
        }
    }

    // MARK: - Internal State & Update Engine

    private func getChannelLocked() -> String {
        let raw = (defaults.string(forKey: Self.channelDefaultsKey) ?? "stable").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return raw == "preview" ? "preview" : "stable"
    }

    private func builtinFingerprintLocked() -> String {
        if let builtinFingerprintOverride, !builtinFingerprintOverride.isEmpty {
            return builtinFingerprintOverride
        }
        let info = Bundle.main.infoDictionary ?? [:]
        let shortVer = (info["CFBundleShortVersionString"] as? String) ?? "0"
        let buildVer = (info["CFBundleVersion"] as? String) ?? "0"
        return "\(shortVer)+\(buildVer):\(builtinId)"
    }

    private func loadQuarantineMapLocked() -> [String: [String]] {
        (defaults.dictionary(forKey: Self.quarantineDefaultsKey) as? [String: [String]]) ?? [:]
    }

    private func quarantinedIdsLocked(fingerprint: String) -> [String] {
        loadQuarantineMapLocked()[fingerprint] ?? []
    }

    private func addQuarantinedIdLocked(_ bundleId: String, fingerprint: String) {
        var map = loadQuarantineMapLocked()
        var list = map[fingerprint] ?? []
        if !list.contains(bundleId) {
            list.append(bundleId)
            if list.count > 20 { list.removeFirst(list.count - 20) }
        }
        map[fingerprint] = list
        defaults.set(map, forKey: Self.quarantineDefaultsKey)
    }

    private func pruneQuarantineMapLocked(keeping fingerprint: String) {
        var map = loadQuarantineMapLocked()
        let kept = map[fingerprint]
        map.removeAll()
        if let kept { map[fingerprint] = kept }
        defaults.set(map, forKey: Self.quarantineDefaultsKey)
    }

    private func bootstrapLocked(builtinRoot: URL) {
        let fm = FileManager.default
        if let bm = Self.readManifest(at: builtinRoot.appendingPathComponent("pack-manifest.json")) {
            builtinId = bm.bundleId
            builtinBuiltAt = bm.builtAt ?? 0
            if Self.isSafeRelPath(bm.effectiveEntry) {
                builtinEntry = bm.effectiveEntry
            }
        }

        let fp = builtinFingerprintLocked()
        if defaults.string(forKey: Self.lastBuiltinDefaultsKey) != fp {
            defaults.set(fp, forKey: Self.lastBuiltinDefaultsKey)
            pruneQuarantineMapLocked(keeping: fp)
            evictSandboxLocked(keepStaging: false)
        }

        if let raw = try? Data(contentsOf: activeFile),
           let rec = try? JSONDecoder().decode(ActiveRecord.self, from: raw),
           Self.isValidId(rec.bundleId) {
            if rec.installedOnBuiltinId != fp || rec.bundleId == builtinId || quarantinedIdsLocked(fingerprint: fp).contains(rec.bundleId) {
                evictSandboxLocked(keepStaging: false)
            } else if let am = Self.readManifest(at: activeDir.appendingPathComponent("pack-manifest.json")),
                      am.bundleId == rec.bundleId,
                      Self.allFilesExist(activeDir, manifest: am) {
                if !rec.verified {
                    let nextAttempts = (rec.bootAttempts ?? 0) + 1
                    if nextAttempts >= 2 {
                        activeRecord = rec
                        activeManifest = am
                        _ = rollbackLocked(reason: "repeated_unverified_boot", force: true)
                    } else {
                        let bumped = ActiveRecord(
                            bundleId: rec.bundleId,
                            builtAt: rec.builtAt,
                            installedOnBuiltinId: rec.installedOnBuiltinId,
                            verified: false,
                            channel: rec.channel,
                            previousBundleId: rec.previousBundleId,
                            previousVerified: rec.previousVerified,
                            bootAttempts: nextAttempts
                        )
                        if let bData = try? JSONEncoder().encode(bumped) {
                            try? bData.write(to: activeFile, options: .atomic)
                        }
                        activeRecord = bumped
                        activeManifest = am
                    }
                } else {
                    activeRecord = rec
                    activeManifest = am
                }
            } else {
                evictSandboxLocked(keepStaging: true)
            }
        } else {
            activeRecord = nil
            activeManifest = nil
        }

        if let staged = Self.readManifest(at: stagingDir.appendingPathComponent("pack-manifest.json")),
           verifyManifestSignature(staged),
           Self.verifyDirectory(stagingDir, matches: staged) {
            if staged.effectiveProtocol > Self.supportedShellProtocol || quarantinedIdsLocked(fingerprint: fp).contains(staged.bundleId) {
                try? fm.removeItem(at: stagingDir)
                pendingBundleId = nil
            } else if staged.bundleId == builtinId {
                evictSandboxLocked(keepStaging: false)
            } else {
                _ = try? promoteStagingToActiveLocked(manifest: staged, fingerprint: fp, channel: getChannelLocked(), initialBootAttempts: 1)
                pendingBundleId = nil
            }
        } else {
            pendingBundleId = nil
        }
    }

    private func evictSandboxLocked(keepStaging: Bool) {
        let fm = FileManager.default
        try? fm.removeItem(at: activeDir)
        try? fm.removeItem(at: previousDir)
        try? fm.removeItem(at: activeFile)
        if !keepStaging {
            try? fm.removeItem(at: stagingDir)
            pendingBundleId = nil
        }
        activeRecord = nil
        activeManifest = nil
    }

    private func promoteStagingToActiveLocked(
        manifest: PackManifest,
        fingerprint: String,
        channel: String,
        initialBootAttempts: Int = 0
    ) throws -> ActiveRecord {
        let fm = FileManager.default
        let backupDir = storeRoot.appendingPathComponent(".swap-\(UUID().uuidString)", isDirectory: true)
        let prevBundleId = activeRecord?.bundleId
        let prevWasVerified = activeRecord?.verified
        var movedOld = false
        do {
            if fm.fileExists(atPath: activeDir.path) {
                try fm.moveItem(at: activeDir, to: backupDir)
                movedOld = true
            }
            try fm.moveItem(at: stagingDir, to: activeDir)
            let next = ActiveRecord(
                bundleId: manifest.bundleId,
                builtAt: manifest.builtAt ?? Int64(Date().timeIntervalSince1970 * 1000),
                installedOnBuiltinId: fingerprint,
                verified: false,
                channel: channel,
                previousBundleId: prevBundleId,
                previousVerified: prevWasVerified,
                bootAttempts: initialBootAttempts
            )
            let data = try JSONEncoder().encode(next)
            try data.write(to: activeFile, options: .atomic)
            if movedOld {
                if fm.fileExists(atPath: previousDir.path) { try? fm.removeItem(at: previousDir) }
                try? fm.moveItem(at: backupDir, to: previousDir)
            }
            activeRecord = next
            activeManifest = manifest
            return next
        } catch {
            if !fm.fileExists(atPath: activeDir.path), movedOld, fm.fileExists(atPath: backupDir.path) {
                try? fm.moveItem(at: backupDir, to: activeDir)
            }
            throw error
        }
    }

    public static func isTrustedHost(_ urlString: String) -> Bool {
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("https://"),
              let u = URL(string: trimmed),
              u.user == nil, u.password == nil,
              let host = u.host?.lowercased() else {
            return false
        }
        return host == "tovcore.com" || host.hasSuffix(".tovcore.com")
            || host == "askbible.me" || host.hasSuffix(".askbible.me")
    }

    private static func normalizeHttpsBase(_ urlString: String) -> String? {
        let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.hasPrefix("https://"),
              let u = URL(string: trimmed),
              u.user == nil, u.password == nil,
              u.host?.isEmpty == false else {
            return nil
        }
        return trimmed.hasSuffix("/") ? trimmed : trimmed + "/"
    }

    @discardableResult
    public func setCustomBases(_ rawBases: [String]) -> [String] {
        var clean: [String] = []
        for item in rawBases {
            guard Self.isTrustedHost(item), let norm = Self.normalizeHttpsBase(item) else { continue }
            if !clean.contains(norm) {
                clean.append(norm)
            }
        }
        lock.lock()
        if clean.isEmpty {
            defaults.removeObject(forKey: Self.customBasesDefaultsKey)
        } else {
            defaults.set(clean, forKey: Self.customBasesDefaultsKey)
        }
        lock.unlock()
        return clean
    }

    private func setSignedMirrors(_ rawBases: [String]) {
        var clean: [String] = []
        for item in rawBases {
            guard let norm = Self.normalizeHttpsBase(item) else { continue }
            if !clean.contains(norm) {
                clean.append(norm)
            }
        }
        lock.lock()
        if clean.isEmpty {
            defaults.removeObject(forKey: Self.customBasesDefaultsKey)
        } else {
            defaults.set(clean, forKey: Self.customBasesDefaultsKey)
        }
        lock.unlock()
    }

    public func effectiveMirrorOrigins() -> [String] {
        var origins: [String] = []
        for raw in baseURLs() {
            guard let u = URL(string: raw),
                  let scheme = u.scheme?.lowercased(),
                  scheme == "https",
                  let host = u.host?.lowercased(),
                  !host.isEmpty else { continue }
            let portPart = u.port.map { ":\($0)" } ?? ""
            let origin = "\(scheme)://\(host)\(portPart)"
            if !origins.contains(origin) { origins.append(origin) }
        }
        return origins.isEmpty ? ["https://dl.tovcore.com", "https://sg.askbible.me", "https://tovcore.com"] : origins
    }

    private func baseURLs() -> [String] {
        if let baseURLsOverride, !baseURLsOverride.isEmpty {
            return baseURLsOverride.map { $0.hasSuffix("/") ? $0 : $0 + "/" }
        }
        #if DEBUG
        if let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first {
            let overrideFile = caches.appendingPathComponent("tovcore-pack-base.txt")
            if let custom = try? String(contentsOf: overrideFile, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
               !custom.isEmpty {
                return [custom.hasSuffix("/") ? custom : custom + "/"]
            }
        }
        #endif
        var combined: [String] = []
        let saved = defaults.stringArray(forKey: Self.customBasesDefaultsKey) ?? []
        for raw in saved + Self.prodBases {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard trimmed.hasPrefix("https://") else { continue }
            let norm = trimmed.hasSuffix("/") ? trimmed : trimmed + "/"
            if !combined.contains(norm) { combined.append(norm) }
        }
        return combined.isEmpty ? Self.prodBases : combined
    }

    private func fetchManifestWithFailover(manifestName: String, bases: [String]) throws -> (base: String, data: Data, manifest: PackManifest) {
        var lastError: Error = NSError(domain: "PackStore", code: -1, userInfo: [NSLocalizedDescriptionKey: "无可用更新源"])
        for rawBase in bases {
            let base = rawBase.hasSuffix("/") ? rawBase : rawBase + "/"
            do {
                let data = try fetchBytes(urlString: "\(base)\(manifestName)?t=\(Int(Date().timeIntervalSince1970))", timeout: 12)
                let manifest = try JSONDecoder().decode(PackManifest.self, from: data)
                guard manifest.schemaVersion == 1,
                      Self.isValidId(manifest.bundleId),
                      !manifest.files.isEmpty,
                      Self.isSafeRelPath(manifest.effectiveEntry) else {
                    throw NSError(domain: "PackStore", code: 1, userInfo: [NSLocalizedDescriptionKey: "热更清单格式无效"])
                }
                guard verifyManifestSignature(manifest) else {
                    throw NSError(domain: "PackStore", code: 5, userInfo: [NSLocalizedDescriptionKey: "热更清单数字签名校验失败"])
                }
                return (base, data, manifest)
            } catch {
                lastError = error
            }
        }
        throw lastError
    }

    private func performUpdate(manual: Bool) -> [String: Any] {
        let fm = FileManager.default
        let bases = baseURLs()
        lock.lock()
        let curId = activeRecord?.bundleId ?? builtinId
        let hasActiveHot = (activeRecord != nil)
        let bRoot = builtinRoot
        let fp = builtinFingerprintLocked()
        let channel = getChannelLocked()
        let quarantined = Set(quarantinedIdsLocked(fingerprint: fp))
        let existingPending = pendingBundleId
        lock.unlock()

        let manifestName = channel == "preview" ? "pack-manifest-preview.json" : "pack-manifest.json"

        do {
            let fetched = try fetchManifestWithFailover(manifestName: manifestName, bases: bases)
            let remote = fetched.manifest
            let manifestData = fetched.data
            let activeBase = fetched.base

            if let remoteMirrors = remote.mirrors {
                setSignedMirrors(remoteMirrors)
            }
            if remote.effectiveProtocol > Self.supportedShellProtocol {
                lock.lock()
                lastCheckAt = Date()
                lock.unlock()
                return [
                    "type": "update",
                    "channel": "pack",
                    "status": "latest",
                    "bundleId": curId,
                    "hostUpgradeNeeded": true,
                    "packChannel": channel,
                    "manual": manual,
                ]
            }
            if quarantined.contains(remote.bundleId) {
                lock.lock()
                lastCheckAt = Date()
                lock.unlock()
                return [
                    "type": "update",
                    "channel": "pack",
                    "status": "latest",
                    "bundleId": curId,
                    "packChannel": channel,
                    "quarantinedSkip": remote.bundleId,
                    "manual": manual,
                ]
            }
            let remoteBuiltAt = remote.builtAt ?? 0
            if remote.bundleId == curId || remote.bundleId == existingPending || (!manual && !hasActiveHot && remoteBuiltAt > 0 && remoteBuiltAt < builtinBuiltAt) {
                lock.lock()
                lastCheckAt = Date()
                lock.unlock()
                return [
                    "type": "update",
                    "channel": "pack",
                    "status": "latest",
                    "bundleId": curId,
                    "packChannel": channel,
                    "manual": manual,
                ]
            }

            let tmpStage = storeRoot.appendingPathComponent(".staging-\(UUID().uuidString)", isDirectory: true)
            try fm.createDirectory(at: tmpStage, withIntermediateDirectories: true)
            defer { try? fm.removeItem(at: tmpStage) }

            var downloaded = 0
            var reused = 0
            let remotePrefix = remote.effectiveObjectPrefix
            if !remotePrefix.isEmpty && !Self.isSafeRelPath(remotePrefix) {
                throw NSError(domain: "PackStore", code: 2, userInfo: [NSLocalizedDescriptionKey: "非法对象前缀"])
            }
            for item in remote.files {
                guard Self.isSafeRelPath(item.path), item.size >= 0 else {
                    throw NSError(domain: "PackStore", code: 2, userInfo: [NSLocalizedDescriptionKey: "非法文件路径"])
                }
                let expectedSha = item.sha256.lowercased()
                let dest = tmpStage.appendingPathComponent(item.path)
                try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)

                var copied = false
                if let localSource = reusableSource(rel: item.path, size: item.size, sha256: expectedSha, builtinRoot: bRoot) {
                    if (try? fm.copyItem(at: localSource, to: dest)) != nil {
                        copied = true
                        reused += 1
                    }
                }
                if !copied {
                    let q = String(expectedSha.prefix(8))
                    let dl = try fetchBytesWithFallback(rel: "\(remotePrefix)\(item.path)?v=\(q)", primaryBase: activeBase, allBases: bases, timeout: 30)
                    guard dl.count == item.size, Self.sha256Hex(dl) == expectedSha else {
                        throw NSError(domain: "PackStore", code: 3, userInfo: [NSLocalizedDescriptionKey: "文件校验不一致: \(item.path)"])
                    }
                    try dl.write(to: dest, options: .atomic)
                    downloaded += 1
                }
            }

            guard fm.fileExists(atPath: tmpStage.appendingPathComponent(remote.effectiveEntry).path) else {
                throw NSError(domain: "PackStore", code: 4, userInfo: [NSLocalizedDescriptionKey: "核心入口文件缺失"])
            }
            try manifestData.write(to: tmpStage.appendingPathComponent("pack-manifest.json"), options: .atomic)

            lock.lock()
            if fm.fileExists(atPath: stagingDir.path) {
                try? fm.removeItem(at: stagingDir)
            }
            try fm.moveItem(at: tmpStage, to: stagingDir)
            pendingBundleId = remote.bundleId
            lastCheckAt = Date()
            lock.unlock()

            log.info("PackStore staged \(remote.bundleId, privacy: .public) (dl=\(downloaded), reused=\(reused), channel=\(channel, privacy: .public))")
            return [
                "type": "update",
                "channel": "pack",
                "status": "applied",
                "readyToSwap": true,
                "bundleId": remote.bundleId,
                "version": remote.version ?? "",
                "packChannel": channel,
                "downloadedFiles": downloaded,
                "reusedFiles": reused,
                "manual": manual,
            ]
        } catch {
            log.debug("PackStore silent skip: \(error.localizedDescription, privacy: .public)")
            return [
                "type": "update",
                "channel": "pack",
                "status": "error",
                "bundleId": curId,
                "packChannel": channel,
                "message": error.localizedDescription,
                "manual": manual,
            ]
        }
    }

    private func fetchBytesWithFallback(rel: String, primaryBase: String, allBases: [String], timeout: TimeInterval) throws -> Data {
        var ordered = [primaryBase]
        for b in allBases {
            let norm = b.hasSuffix("/") ? b : b + "/"
            if norm != primaryBase { ordered.append(norm) }
        }
        var lastErr: Error = URLError(.cannotLoadFromNetwork)
        for base in ordered {
            do {
                return try fetchBytes(urlString: "\(base)\(rel)", timeout: timeout)
            } catch {
                lastErr = error
            }
        }
        throw lastErr
    }

    private func reusableSource(rel: String, size: Int, sha256: String, builtinRoot: URL?) -> URL? {
        let fm = FileManager.default
        let candidates = [activeDir, stagingDir, previousDir, builtinRoot].compactMap { $0 }
        for root in candidates {
            guard let url = Self.containedFile(root: root, rel: rel, fm: fm),
                  let data = try? Data(contentsOf: url),
                  data.count == size,
                  Self.sha256Hex(data) == sha256 else {
                continue
            }
            return url
        }
        return nil
    }

    private func fetchBytes(urlString: String, timeout: TimeInterval) throws -> Data {
        guard let url = URL(string: urlString) else {
            throw URLError(.badURL)
        }
        var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: timeout)
        req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        let sem = DispatchSemaphore(value: 0)
        var outData: Data?
        var outErr: Error?
        var statusCode = 0
        let task = session.dataTask(with: req) { data, resp, err in
            outData = data
            outErr = err
            statusCode = (resp as? HTTPURLResponse)?.statusCode ?? 0
            sem.signal()
        }
        task.resume()
        if sem.wait(timeout: .now() + timeout + 2) == .timedOut {
            task.cancel()
            throw URLError(.timedOut)
        }
        if let outErr { throw outErr }
        guard statusCode == 200, let outData else {
            throw NSError(domain: "PackStore", code: statusCode, userInfo: [NSLocalizedDescriptionKey: "HTTP \(statusCode)"])
        }
        return outData
    }

    private func verifyManifestSignature(_ manifest: PackManifest) -> Bool {
        guard manifest.sigAlg == "ECDSA-P256-SHA256",
              let sigB64 = manifest.signature, !sigB64.isEmpty,
              let pubData = Data(base64Encoded: signingPublicKeyBase64),
              let sigData = Data(base64Encoded: sigB64),
              let publicKey = try? P256.Signing.PublicKey(derRepresentation: pubData),
              let signature = try? P256.Signing.ECDSASignature(derRepresentation: sigData) else {
            return false
        }
        let payload = Self.canonicalManifestPayload(manifest)
        return publicKey.isValidSignature(signature, for: payload)
    }

    private static func canonicalManifestPayload(_ manifest: PackManifest) -> Data {
        let prefixTrimmed = (manifest.objectPrefix ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        let normalizedMirrors: [String] = (manifest.mirrors ?? []).compactMap { raw in
            let s = raw.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            guard s.hasPrefix("https://"),
                  let u = URL(string: s),
                  u.user == nil, u.password == nil,
                  u.host?.isEmpty == false else {
                return nil
            }
            return u.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        }
        var dedupMirrors: [String] = []
        for m in normalizedMirrors where !dedupMirrors.contains(m) {
            dedupMirrors.append(m)
        }
        var lines: [String] = [
            "TOVPACK-SIG-V1",
            "schemaVersion=\(manifest.schemaVersion)",
            "protocol=\(manifest.effectiveProtocol)",
            "bundleId=\(manifest.bundleId)",
            "builtAt=\(manifest.builtAt ?? 0)",
            "entry=\(manifest.effectiveEntry)",
            "objectPrefix=\(prefixTrimmed)",
            "mirrors=\(dedupMirrors.joined(separator: ","))",
            "files=\(manifest.files.count)"
        ]
        for f in manifest.files {
            lines.append("\(f.path)\t\(f.size)\t\(f.sha256.lowercased())")
        }
        return Data(lines.joined(separator: "\n").utf8)
    }

    private static func readManifest(at url: URL) -> PackManifest? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(PackManifest.self, from: data)
    }

    private static func allFilesExist(_ dir: URL, manifest: PackManifest) -> Bool {
        let fm = FileManager.default
        guard isValidId(manifest.bundleId), !manifest.files.isEmpty, isSafeRelPath(manifest.effectiveEntry) else {
            return false
        }
        for item in manifest.files {
            guard isSafeRelPath(item.path),
                  containedFile(root: dir, rel: item.path, fm: fm) != nil else {
                return false
            }
        }
        return fm.fileExists(atPath: dir.appendingPathComponent(manifest.effectiveEntry).path)
    }

    private static func verifyDirectory(_ dir: URL, matches manifest: PackManifest) -> Bool {
        let fm = FileManager.default
        guard isValidId(manifest.bundleId), !manifest.files.isEmpty, isSafeRelPath(manifest.effectiveEntry) else {
            return false
        }
        for item in manifest.files {
            guard isSafeRelPath(item.path), item.size >= 0,
                  let fileURL = containedFile(root: dir, rel: item.path, fm: fm),
                  let data = try? Data(contentsOf: fileURL),
                  data.count == item.size,
                  sha256Hex(data) == item.sha256.lowercased() else {
                return false
            }
        }
        return fm.fileExists(atPath: dir.appendingPathComponent(manifest.effectiveEntry).path)
    }

    private static func sha256Hex(_ data: Data) -> String {
        let digest = SHA256.hash(data: data)
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    private static func isValidId(_ id: String) -> Bool {
        guard id.count >= 6 && id.count <= 64 else { return false }
        return id.allSatisfy { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
    }

    private static func isSafeRelPath(_ rel: String) -> Bool {
        if rel.isEmpty || rel.hasPrefix("/") || rel.contains("..") || rel.contains("\\") { return false }
        return true
    }

    private static func containedFile(root: URL, rel: String, fm: FileManager) -> URL? {
        let resolvedRoot = root.standardizedFileURL.path
        let candidate = root.appendingPathComponent(rel).standardizedFileURL
        guard candidate.path.hasPrefix(resolvedRoot + "/") || candidate.path == resolvedRoot else { return nil }
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: candidate.path, isDirectory: &isDir), !isDir.boolValue else { return nil }
        return candidate
    }
}
