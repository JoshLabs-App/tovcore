import CryptoKit
import Foundation
import Testing
@testable import TovCorePackStore

private final class MockPackURLProtocol: URLProtocol {
    nonisolated(unsafe) static var handler: ((URLRequest) throws -> (HTTPURLResponse, Data))?

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        guard let handler = Self.handler else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        do {
            let (resp, data) = try handler(request)
            client?.urlProtocol(self, didReceive: resp, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: data)
            client?.urlProtocolDidFinishLoading(self)
        } catch {
            client?.urlProtocol(self, didFailWithError: error)
        }
    }

    override func stopLoading() {}
}

private func sha256(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

private func makeMockSession() -> URLSession {
    let cfg = URLSessionConfiguration.ephemeral
    cfg.protocolClasses = [MockPackURLProtocol.self]
    return URLSession(configuration: cfg)
}

private let testSigningKey = P256.Signing.PrivateKey()
private let testPublicKeyB64 = testSigningKey.publicKey.derRepresentation.base64EncodedString()

private func signManifestObj(_ obj: [String: Any], key: P256.Signing.PrivateKey = testSigningKey) throws -> Data {
    let schemaVersion = obj["schemaVersion"] as? Int ?? 1
    let proto = (obj["shellProtocolVersion"] as? Int) ?? (obj["hostProtocol"] as? Int) ?? 1
    let bundleId = obj["bundleId"] as? String ?? ""
    let builtAt = (obj["builtAt"] as? Int64) ?? Int64(obj["builtAt"] as? Int ?? 0)
    let entry = (obj["entry"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "bundle/index.html"
    let objectPrefix = (obj["objectPrefix"] as? String ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
    let mirrors = ((obj["mirrors"] as? [String]) ?? []).compactMap { raw -> String? in
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard s.hasPrefix("https://"), let u = URL(string: s), u.user == nil, u.password == nil, u.host?.isEmpty == false else {
            return nil
        }
        return u.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }
    var dedupMirrors: [String] = []
    for m in mirrors where !dedupMirrors.contains(m) { dedupMirrors.append(m) }
    let files = (obj["files"] as? [[String: Any]]) ?? []
    var lines = [
        "TOVPACK-SIG-V1",
        "schemaVersion=\(schemaVersion)",
        "protocol=\(proto)",
        "bundleId=\(bundleId)",
        "builtAt=\(builtAt)",
        "entry=\(entry)",
        "objectPrefix=\(objectPrefix)",
        "mirrors=\(dedupMirrors.joined(separator: ","))",
        "files=\(files.count)",
    ]
    for f in files {
        let p = f["path"] as? String ?? ""
        let sz = f["size"] as? Int ?? 0
        let sha = (f["sha256"] as? String ?? "").lowercased()
        lines.append("\(p)\t\(sz)\t\(sha)")
    }
    let payload = Data(lines.joined(separator: "\n").utf8)
    let sig = try key.signature(for: payload)
    var signed = obj
    signed["sigAlg"] = "ECDSA-P256-SHA256"
    signed["signature"] = sig.derRepresentation.base64EncodedString()
    return try JSONSerialization.data(withJSONObject: signed)
}

private func writeBundle(
    to root: URL,
    bundleId: String,
    html: String,
    js: String,
    css: String = "body{}",
    protocolVer: Int = 1,
    builtAt: Int64 = 1_700_000_000_000
) throws -> (manifestData: Data, files: [String: Data]) {
    let fm = FileManager.default
    try fm.createDirectory(at: root.appendingPathComponent("bundle"), withIntermediateDirectories: true)
    let htmlData = Data(html.utf8)
    let jsData = Data(js.utf8)
    let cssData = Data(css.utf8)
    try htmlData.write(to: root.appendingPathComponent("bundle/index.html"))
    try jsData.write(to: root.appendingPathComponent("bundle/app.js"))
    try cssData.write(to: root.appendingPathComponent("bundle/styles.css"))

    let manifestObj: [String: Any] = [
        "schemaVersion": 1,
        "hostProtocol": 1,
        "shellProtocolVersion": protocolVer,
        "version": "2.1.13",
        "bundleId": bundleId,
        "builtAt": builtAt,
        "entry": "bundle/index.html",
        "files": [
            ["path": "bundle/index.html", "sha256": sha256(htmlData), "size": htmlData.count],
            ["path": "bundle/styles.css", "sha256": sha256(cssData), "size": cssData.count],
            ["path": "bundle/app.js", "sha256": sha256(jsData), "size": jsData.count],
        ],
    ]
    let mData = try signManifestObj(manifestObj)
    try mData.write(to: root.appendingPathComponent("pack-manifest.json"))
    return (
        mData,
        [
            "bundle/index.html": htmlData,
            "bundle/styles.css": cssData,
            "bundle/app.js": jsData,
        ]
    )
}

@Suite(.serialized)
struct PackStoreTests {
    @Test func stagingDoesNotMutateRunningActiveAndCommitsSafelyWithPreviousBackup() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin001", html: "builtin", js: "console.log('builtin')")
        let v1 = try writeBundle(
            to: tmp.appendingPathComponent("remote-v1"),
            bundleId: "bundle_v1_aaa",
            html: "v1-html",
            js: "console.log('v1')",
            builtAt: 1_700_000_001_000
        )

        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, v1.manifestData)
            }
            for (rel, data) in v1.files where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+15:builtin001",
            baseURLs: ["https://primary.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )

        let checkRes = store.checkSync(manual: true)
        #expect((checkRes["status"] as? String) == "applied")
        #expect((checkRes["readyToSwap"] as? Bool) == true)
        #expect(store.currentBundleId == "builtin001")
        #expect(store.hasPendingSwap())
        #expect(store.resolveHotFile(cleanRel: "bundle/index.html") == nil)

        let swapRes = store.commitPendingSwap()
        #expect((swapRes["swapped"] as? Bool) == true)
        #expect(store.currentBundleId == "bundle_v1_aaa")
        #expect(store.needsBootHealthCheck() == true)
        #expect(store.markCurrentBundleHealthy() == true)
        #expect(store.needsBootHealthCheck() == false)

        let activeHtml = try String(contentsOf: store.resolveHotFile(cleanRel: "bundle/index.html")!, encoding: .utf8)
        #expect(activeHtml == "v1-html")

        // Stage v2 and commit: verify v1 moves to previous/ and rollback restores v1
        let v2 = try writeBundle(
            to: tmp.appendingPathComponent("remote-v2"),
            bundleId: "bundle_v2_bbb",
            html: "v2-html",
            js: "throw new Error('boom')",
            builtAt: 1_700_000_002_000
        )
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, v2.manifestData)
            }
            for (rel, data) in v2.files where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let check2 = store.checkSync(manual: true)
        #expect((check2["status"] as? String) == "applied")
        #expect((store.commitPendingSwap()["swapped"] as? Bool) == true)
        #expect(store.currentBundleId == "bundle_v2_bbb")
        #expect(store.needsBootHealthCheck() == true)

        let rolled = store.rollbackUnhealthyActiveBundle(reason: "watchdog_timeout")
        #expect(rolled == true)
        #expect(store.currentBundleId == "bundle_v1_aaa")
        #expect(store.needsBootHealthCheck() == false)
        #expect(store.quarantinedBundleIds().contains("bundle_v2_bbb"))

        // Subsequent check for quarantined bad bundle must skip
        let skipBad = store.checkSync(manual: true)
        #expect((skipBad["status"] as? String) == "latest")
        #expect((skipBad["quarantinedSkip"] as? String) == "bundle_v2_bbb")
    }

    @Test func protocolGateFailoverPreviewAndBuiltinEviction() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test2-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let suite = "packstore.test2.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin002", html: "builtin2", js: "ok")
        let futureProto = try writeBundle(
            to: tmp.appendingPathComponent("remote-proto99"),
            bundleId: "bundle_proto99",
            html: "proto99",
            js: "ok",
            protocolVer: 99,
            builtAt: 1_700_000_005_000
        )

        // Primary fails 500, mirror succeeds with future protocol -> hostUpgradeNeeded
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.hasPrefix("https://primary.test/") {
                return (HTTPURLResponse(url: req.url!, statusCode: 502, httpVersion: nil, headerFields: nil)!, Data())
            }
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, futureProto.manifestData)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+15:builtin002",
            baseURLs: ["https://primary.test/v3/", "https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )

        let protoRes = store.checkSync(manual: true)
        #expect((protoRes["hostUpgradeNeeded"] as? Bool) == true)
        #expect(!store.hasPendingSwap())

        // Switch to preview channel and verify preview manifest is fetched
        #expect(store.setChannel("preview") == "preview")
        let prevPack = try writeBundle(
            to: tmp.appendingPathComponent("remote-preview"),
            bundleId: "bundle_preview_1",
            html: "preview-html",
            js: "preview()",
            builtAt: 1_700_000_006_000
        )
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.hasPrefix("https://primary.test/") {
                return (HTTPURLResponse(url: req.url!, statusCode: 503, httpVersion: nil, headerFields: nil)!, Data())
            }
            if urlStr.contains("pack-manifest-preview.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, prevPack.manifestData)
            }
            for (rel, data) in prevPack.files where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let prevRes = store.checkSync(manual: true)
        #expect((prevRes["status"] as? String) == "applied")
        #expect((prevRes["packChannel"] as? String) == "preview")
        #expect((store.commitPendingSwap()["swapped"] as? Bool) == true)
        #expect(store.currentBundleId == "bundle_preview_1")

        // Rollback with no previous -> returns cleanly to builtin
        #expect(store.rollbackUnhealthyActiveBundle(reason: "js_error") == true)
        #expect(store.currentBundleId == "builtin002")
        #expect(store.quarantinedBundleIds().contains("bundle_preview_1"))

        // New native binary builtin fingerprint evicts old sandbox & clears quarantine
        let storeUpgraded = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.14+16:builtin002",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect(storeUpgraded.quarantinedBundleIds().isEmpty)
    }

    @Test func objectPrefixCoreEntryIsolationAndChannelReset() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test3-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test3.\(UUID().uuidString)")!

        let builtin = try writeBundle(to: builtinDir, bundleId: "builtin003", html: "builtin3", js: "ok3")
        let htmlData = Data("v3-prefixed-html".utf8)
        let cssData = Data("body{color:#fff}".utf8)
        let jsData = Data("console.log('prefixed')".utf8)
        let mObj: [String: Any] = [
            "schemaVersion": 1,
            "hostProtocol": 1,
            "shellProtocolVersion": 1,
            "version": "2.1.13",
            "bundleId": "bundle_prefixed_1",
            "builtAt": 1_700_000_010_000,
            "entry": "bundle/index.html",
            "objectPrefix": "bundles/bundle_prefixed_1/",
            "files": [
                ["path": "bundle/index.html", "sha256": sha256(htmlData), "size": htmlData.count],
                ["path": "bundle/styles.css", "sha256": sha256(cssData), "size": cssData.count],
                ["path": "bundle/app.js", "sha256": sha256(jsData), "size": jsData.count],
            ],
        ]
        let mData = try signManifestObj(mObj)
        let filesMap = [
            "bundle/index.html": htmlData,
            "bundle/styles.css": cssData,
            "bundle/app.js": jsData,
        ]
        var requestedUrls: [String] = []
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            requestedUrls.append(urlStr)
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, mData)
            }
            for (rel, data) in filesMap where urlStr.contains("/bundles/bundle_prefixed_1/\(rel)") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+15:builtin003",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        let res = store.checkSync(manual: true)
        #expect((res["status"] as? String) == "applied")
        #expect(requestedUrls.contains { $0.contains("/bundles/bundle_prefixed_1/bundle/app.js") })
        #expect((store.commitPendingSwap()["swapped"] as? Bool) == true)
        #expect(store.markCurrentBundleHealthy() == true)

        // Stage builtin rollback and ensure channel switch clears old staging
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest-preview.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, builtin.manifestData)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }
        #expect(store.setChannel("preview") == "preview")
        let revertRes = store.checkSync(manual: true)
        #expect((revertRes["status"] as? String) == "applied")
        #expect(store.hasPendingSwap())
        #expect(store.setChannel("stable") == "stable")
        #expect(!store.hasPendingSwap())

        // Re-fetch builtin in preview, then commitPendingSwap must revert cleanly to builtin
        #expect(store.setChannel("preview") == "preview")
        _ = store.checkSync(manual: true)
        let swapBuiltin = store.commitPendingSwap()
        #expect((swapBuiltin["swapped"] as? Bool) == true)
        #expect((swapBuiltin["bundleId"] as? String) == "builtin003")
        #expect(store.currentBundleId == "builtin003")

        // Ensure core bundle/app.js missing in active never falls back to previous/
        let activeAppJs = storeDir.appendingPathComponent("active/bundle/app.js")
        let prevBundle = storeDir.appendingPathComponent("previous/bundle")
        try FileManager.default.createDirectory(at: prevBundle, withIntermediateDirectories: true)
        try Data("console.log('stale-prev')".utf8).write(to: prevBundle.appendingPathComponent("app.js"))
        #expect(!FileManager.default.fileExists(atPath: activeAppJs.path))
        #expect(store.resolveHotFile(cleanRel: "bundle/app.js") == nil)
    }

    @Test func repeatedQuickKillBeforeWatchdogTriggersImmediateColdBootRollback() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test4-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test4.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin004", html: "builtin4", js: "ok4")
        let badPack = try writeBundle(
            to: tmp.appendingPathComponent("remote-bad"),
            bundleId: "bundle_quick_kill",
            html: "bad-html",
            js: "while(true){}",
            builtAt: 1_700_000_020_000
        )

        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, badPack.manifestData)
            }
            for (rel, data) in badPack.files where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let s1 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+15:builtin004",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect((s1.checkSync(manual: true)["status"] as? String) == "applied")
        #expect((s1.commitPendingSwap()["swapped"] as? Bool) == true)
        #expect(s1.currentBundleId == "bundle_quick_kill")

        // Simulate user force-killing app at 1s (first unverified cold boot: bootAttempts -> 1, still tries once)
        let s2 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+15:builtin004",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect(s2.currentBundleId == "bundle_quick_kill")

        // Simulate user force-killing again before 6s watchdog: 2nd unverified cold boot immediately rolls back!
        let s3 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+15:builtin004",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect(s3.currentBundleId == "builtin004")
        #expect(s3.quarantinedBundleIds().contains("bundle_quick_kill"))
    }

    @Test func bootstrapStagedPromotionCountsInitialColdBootAttempt() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test5-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test5.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin005", html: "builtin5", js: "ok5")
        let badStaged = try writeBundle(
            to: tmp.appendingPathComponent("remote-staged"),
            bundleId: "bundle_staged_kill",
            html: "bad-staged",
            js: "while(true){}",
            builtAt: 1_700_000_030_000
        )

        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, badStaged.manifestData)
            }
            for (rel, data) in badStaged.files where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let s1 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+16:builtin005",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect((s1.checkSync(manual: true)["status"] as? String) == "applied")
        #expect(s1.hasPendingSwap())

        // Cold boot promotes staging -> active with initialBootAttempts = 1 (1st attempt)
        let s2 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+16:builtin005",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect(s2.currentBundleId == "bundle_staged_kill")

        // Next cold boot without markCurrentBundleHealthy (attempt = 2) rolls back immediately
        let s3 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+16:builtin005",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect(s3.currentBundleId == "builtin005")
        #expect(s3.quarantinedBundleIds().contains("bundle_staged_kill"))
    }

    @Test func manifestMirrorsPersistIntoCustomBases() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test6-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test6.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin006", html: "builtin6", js: "ok6")
        let nextPack = try writeBundle(
            to: tmp.appendingPathComponent("remote-mirrors"),
            bundleId: "bundle_with_mirrors",
            html: "mirrors-html",
            js: "console.log('mirrors')",
            builtAt: 1_700_000_040_000
        )
        var obj = try JSONSerialization.jsonObject(with: nextPack.manifestData) as! [String: Any]
        obj["mirrors"] = ["https://cdn-next.example.com/v3"]
        let manifestWithMirrors = try signManifestObj(obj)

        var requestedUrls: [String] = []
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            requestedUrls.append(urlStr)
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, manifestWithMirrors)
            }
            for (rel, data) in nextPack.files where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let s1 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+17:builtin006",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect((s1.checkSync(manual: true)["status"] as? String) == "applied")

        requestedUrls.removeAll()
        let s2 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+17:builtin006",
            baseURLs: nil,
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        _ = s2.checkSync(manual: true)
        #expect(requestedUrls.first?.hasPrefix("https://cdn-next.example.com/v3/") == true)
    }

    @Test func rejectsTamperedSignatureAndEnforcesTrustedCustomBases() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test7-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test7.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin007", html: "builtin7", js: "ok7")
        let validPack = try writeBundle(
            to: tmp.appendingPathComponent("remote-valid"),
            bundleId: "bundle_tamper_01",
            html: "v1",
            js: "ok()",
            builtAt: 1_700_000_050_000
        )
        // Tamper bundleId without re-signing
        var tamperedObj = try JSONSerialization.jsonObject(with: validPack.manifestData) as! [String: Any]
        tamperedObj["bundleId"] = "bundle_tamper_evil"
        let tamperedData = try JSONSerialization.data(withJSONObject: tamperedObj)

        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, tamperedData)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+18:builtin007",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        let badRes = store.checkSync(manual: true)
        #expect((badRes["status"] as? String) == "error")
        #expect(!store.hasPendingSwap())

        // Verify JS-supplied setCustomBases rejects untrusted domains and allows trusted domains
        let filtered = store.setCustomBases(["https://evil.example.com/v3/", "https://dl.tovcore.com/v3/", "https://sg.askbible.me/v3"])
        #expect(filtered == ["https://dl.tovcore.com/v3/", "https://sg.askbible.me/v3/"])
    }

    @Test func unverifiedPreviousRollbackStaysUnverifiedAndCascadesToBuiltin() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test8-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test8.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin008", html: "builtin8", js: "ok8")
        let p1 = try writeBundle(to: tmp.appendingPathComponent("p1"), bundleId: "bundle_p1_unverified", html: "p1", js: "p1()", builtAt: 1_700_000_060_000)
        let p2 = try writeBundle(to: tmp.appendingPathComponent("p2"), bundleId: "bundle_p2_broken", html: "p2", js: "p2()", builtAt: 1_700_000_070_000)

        var activePack = p1
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, activePack.manifestData)
            }
            for (rel, data) in activePack.files where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+19:builtin008",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        // Swap p1 without calling markCurrentBundleHealthy
        #expect((store.checkSync(manual: true)["status"] as? String) == "applied")
        #expect((store.commitPendingSwap()["swapped"] as? Bool) == true)
        #expect(store.needsBootHealthCheck() == true)

        // Swap p2 over unverified p1
        activePack = p2
        #expect((store.checkSync(manual: true)["status"] as? String) == "applied")
        #expect((store.commitPendingSwap()["swapped"] as? Bool) == true)
        #expect(store.currentBundleId == "bundle_p2_broken")

        // Roll back p2 -> p1, but p1 MUST remain unverified (no false greenwash)
        #expect(store.rollbackUnhealthyActiveBundle(reason: "p2_bad") == true)
        #expect(store.currentBundleId == "bundle_p1_unverified")
        #expect(store.needsBootHealthCheck() == true)

        // Roll back p1 -> builtin008
        #expect(store.rollbackUnhealthyActiveBundle(reason: "p1_also_bad") == true)
        #expect(store.currentBundleId == "builtin008")
        #expect(store.needsBootHealthCheck() == false)
    }

    @Test func nodeJsSignedManifestVerifiesInAppleCryptoKit() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test9-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test9.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin009", html: "builtin9", js: "ok9")

        // Real signature produced by Node.js crypto.sign('sha256', canonicalPayload, P256)
        let nodePubB64 = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEJ47oA7+mPoxy8oGKoQLyQYJAv2H3B2bqKtwRk9NBlLx21+O5G2nqYJkN6aCRE9PVgw+2OLqe5o0EuabiEzxoVw=="
        let nodeSigB64 = "MEUCIAuSX2W8Wz1GSGQo+zTwtxVr1RwnCDX+hdXy6fruJRO6AiEA/dJ/sUBS6QvIDEZIFV0GFLMV3u7QcNtgt1wwhYmdQ6w="
        let okData = Data("ok".utf8)
        let nodeManifestObj: [String: Any] = [
            "schemaVersion": 1,
            "hostProtocol": 1,
            "shellProtocolVersion": 1,
            "bundleId": "node_cross_01",
            "builtAt": 1_700_000_099_000 as Int64,
            "entry": "bundle/index.html",
            "objectPrefix": "bundles/node_cross_01/",
            "mirrors": ["https://dl.tovcore.com/v3/"],
            "sigAlg": "ECDSA-P256-SHA256",
            "signature": nodeSigB64,
            "files": [
                ["path": "bundle/index.html", "sha256": "2689367b205c16ce32ed4200942b8b8b1e262dfc70d9bc9fbc77c49699a4f1df", "size": 2],
            ],
        ]
        let nodeManifestData = try JSONSerialization.data(withJSONObject: nodeManifestObj)

        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, nodeManifestData)
            }
            if urlStr.contains("/bundles/node_cross_01/bundle/index.html") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, okData)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+20:builtin009",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: nodePubB64,
            defaults: defaults,
            session: makeMockSession()
        )
        let res = store.checkSync(manual: true)
        #expect((res["status"] as? String) == "applied")
        #expect((store.commitPendingSwap()["swapped"] as? Bool) == true)
        #expect(store.currentBundleId == "node_cross_01")
    }

    @Test func tamperedPrimaryManifestFailsOverToSignedMirror() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test10-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test10.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin010", html: "builtin10", js: "ok10")
        let good = try writeBundle(
            to: tmp.appendingPathComponent("good"),
            bundleId: "bundle_failover_ok",
            html: "good",
            js: "good()",
            builtAt: 1_700_000_110_000
        )
        var evilObj = try JSONSerialization.jsonObject(with: good.manifestData) as! [String: Any]
        evilObj["bundleId"] = "bundle_hijacked_evil"
        let evilData = try JSONSerialization.data(withJSONObject: evilObj)

        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.hasPrefix("https://primary.test/") && urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, evilData)
            }
            if urlStr.hasPrefix("https://mirror.test/") && urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, good.manifestData)
            }
            for (rel, data) in good.files where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+21:builtin010",
            baseURLs: ["https://primary.test/v3/", "https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        let res = store.checkSync(manual: true)
        #expect((res["status"] as? String) == "applied")
        #expect((res["bundleId"] as? String) == "bundle_failover_ok")
    }

    @Test func emptySignedMirrorsArrayClearsCustomBases() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test11-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test11.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin011", html: "builtin11", js: "ok11")
        let pack1 = try writeBundle(to: tmp.appendingPathComponent("p1"), bundleId: "bundle_mirrors_add", html: "p1", js: "p1()", builtAt: 1_700_000_120_000)
        var obj1 = try JSONSerialization.jsonObject(with: pack1.manifestData) as! [String: Any]
        obj1["mirrors"] = ["https://cdn-temp.example.com/v3"]
        let m1 = try signManifestObj(obj1)

        let pack2 = try writeBundle(to: tmp.appendingPathComponent("p2"), bundleId: "bundle_mirrors_clear", html: "p2", js: "p2()", builtAt: 1_700_000_130_000)
        var obj2 = try JSONSerialization.jsonObject(with: pack2.manifestData) as! [String: Any]
        obj2["mirrors"] = []
        let m2 = try signManifestObj(obj2)

        var useSecond = false
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            let cur = useSecond ? (m2, pack2.files) : (m1, pack1.files)
            if urlStr.contains("pack-manifest.json") {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, cur.0)
            }
            for (rel, data) in cur.1 where urlStr.contains(rel) {
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+22:builtin011",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect((store.checkSync(manual: true)["status"] as? String) == "applied")
        let s2 = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+22:builtin011",
            baseURLs: nil,
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        #expect(s2.effectiveMirrorOrigins().first == "https://cdn-temp.example.com")

        useSecond = true
        #expect((store.checkSync(manual: true)["status"] as? String) == "applied")
        #expect(s2.effectiveMirrorOrigins().first == "https://dl.tovcore.com")
    }

    @Test func failedDownloadDoesNotTriggerCheckCooldown() throws {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("packstore-test12-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        let builtinDir = tmp.appendingPathComponent("builtin")
        let storeDir = tmp.appendingPathComponent("store")
        let defaults = UserDefaults(suiteName: "packstore.test12.\(UUID().uuidString)")!

        _ = try writeBundle(to: builtinDir, bundleId: "builtin012", html: "builtin12", js: "ok12")
        let pack = try writeBundle(to: tmp.appendingPathComponent("p1"), bundleId: "bundle_retry_01", html: "ok", js: "ok()", builtAt: 1_700_000_140_000)

        var failAssets = true
        var manifestFetches = 0
        MockPackURLProtocol.handler = { req in
            let urlStr = req.url?.absoluteString ?? ""
            if urlStr.contains("pack-manifest.json") {
                manifestFetches += 1
                return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, pack.manifestData)
            }
            if !failAssets {
                for (rel, data) in pack.files where urlStr.contains(rel) {
                    return (HTTPURLResponse(url: req.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, data)
                }
            }
            return (HTTPURLResponse(url: req.url!, statusCode: 500, httpVersion: nil, headerFields: nil)!, Data())
        }

        let store = PackStore(
            storeRoot: storeDir,
            builtinRoot: builtinDir,
            builtinFingerprintOverride: "2.1.13+23:builtin012",
            baseURLs: ["https://mirror.test/v3/"],
            signingPublicKeyBase64: testPublicKeyB64,
            defaults: defaults,
            session: makeMockSession()
        )
        let first = store.checkSync(manual: true)
        #expect((first["status"] as? String) == "error")

        // Automatic non-manual check right after download failure MUST retry instead of hitting 15m cooldown
        failAssets = false
        let beforeFetches = manifestFetches
        let second = store.checkSync(manual: false)
        #expect(manifestFetches > beforeFetches)
        #expect((second["status"] as? String) == "applied")
    }
}
