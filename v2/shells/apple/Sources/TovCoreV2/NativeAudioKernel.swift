import AVFoundation
import Foundation
import MediaPlayer

@MainActor
final class NativeAudioKernel {
    struct PlaybackSnapshot: Codable {
        var songId: String
        var title: String
        var artist: String
        var sourceKind: String
        var playing: Bool
        var positionSec: Double
        var durationSec: Double
        var usingCachedFile: Bool
        var error: String?
    }

    var onStateChanged: ((PlaybackSnapshot) -> Void)?

    private let player = AVPlayer()
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var failObserver: NSObjectProtocol?
    private var stallTask: Task<Void, Never>?
    private var fallbackURL: URL?
    private var preloadedAsset: AVURLAsset?
    private var preloadedURLString: String = ""
    private(set) var state = PlaybackSnapshot(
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

    let audioCacheDir: URL

    init() {
        let fm = FileManager.default
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        self.audioCacheDir = support
            .appendingPathComponent("TovCoreV2", isDirectory: true)
            .appendingPathComponent("audio-cache", isDirectory: true)
        try? fm.createDirectory(at: audioCacheDir, withIntermediateDirectories: true)

        player.automaticallyWaitsToMinimizeStalling = false
        #if !os(iOS)
        setupRemoteTransportControls()
        #endif
        setupTimeObserver()
    }

    private func configureAudioSession() {
#if os(iOS)
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, options: [])
        try? session.setActive(true)
#endif
    }

    #if !os(iOS)
    private func setupRemoteTransportControls() {
        let center = MPRemoteCommandCenter.shared()
        center.playCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.control(cmd: "play", positionSec: nil) }
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.control(cmd: "pause", positionSec: nil) }
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor in self?.control(cmd: "toggle", positionSec: nil) }
            return .success
        }
    }
    #endif

    private func setupTimeObserver() {
        let interval = CMTime(seconds: 0.5, preferredTimescale: 600)
        timeObserver = player.addPeriodicTimeObserver(forInterval: interval, queue: .main) { [weak self] time in
            Task { @MainActor [weak self] in
                guard let self, self.state.sourceKind == "mp3" else { return }
                let cur = time.seconds.isFinite ? max(0, time.seconds) : 0
                let durRaw = self.player.currentItem?.duration.seconds ?? 0
                let dur = durRaw.isFinite ? max(0, durRaw) : 0
                self.state.positionSec = cur
                self.state.durationSec = dur
                self.state.playing = self.player.rate > 0
                self.onStateChanged?(self.state)
            }
        }
    }

    func cachedFileURL(for songId: String) -> URL {
        let safe = songId.replacingOccurrences(
            of: "[^A-Za-z0-9._-]",
            with: "_",
            options: .regularExpression
        )
        return audioCacheDir.appendingPathComponent("\(safe).mp3")
    }

    func load(
        songId: String,
        title: String,
        artist: String,
        sourceKind: String,
        audioUrl: String?,
        fallbackAudioUrl: String?,
        autoplay: Bool
    ) -> PlaybackSnapshot {
        state = PlaybackSnapshot(
            songId: songId,
            title: title,
            artist: artist,
            sourceKind: sourceKind,
            playing: autoplay,
            positionSec: 0,
            durationSec: 0,
            usingCachedFile: false,
            error: nil
        )

        updateNowPlayingMetadata()

        guard sourceKind == "mp3" else {
            player.pause()
            onStateChanged?(state)
            return state
        }

        let localFile = cachedFileURL(for: songId)
        let primaryURL: URL?
        if FileManager.default.fileExists(atPath: localFile.path) {
            primaryURL = localFile
            state.usingCachedFile = true
        } else if let raw = audioUrl, let parsed = URL(string: raw) {
            primaryURL = parsed
        } else {
            primaryURL = nil
        }

        self.fallbackURL = fallbackAudioUrl.flatMap(URL.init(string:))

        guard let targetURL = primaryURL else {
            state.playing = false
            state.error = "无可用音频地址"
            onStateChanged?(state)
            return state
        }

        playItem(url: targetURL, autoplay: autoplay, allowFallback: true)
        return state
    }

    func preloadNext(audioUrl: String?) {
        guard let raw = audioUrl, !raw.isEmpty, raw != preloadedURLString, let url = URL(string: raw) else { return }
        preloadedURLString = raw
        let asset = AVURLAsset(url: url)
        preloadedAsset = asset
        Task.detached {
            _ = try? await asset.load(.isPlayable)
        }
        // Warm TCP+TLS socket pool with minimal 32KB head range
        var req = URLRequest(url: url)
        req.setValue("bytes=0-32767", forHTTPHeaderField: "Range")
        req.timeoutInterval = 6
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }

    private func playItem(url: URL, autoplay: Bool, allowFallback: Bool) {
        stallTask?.cancel()
        stallTask = nil
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        if let failObserver { NotificationCenter.default.removeObserver(failObserver) }

        let item: AVPlayerItem
        if url.absoluteString == preloadedURLString, let asset = preloadedAsset {
            item = AVPlayerItem(asset: asset)
            preloadedAsset = nil
            preloadedURLString = ""
        } else {
            item = AVPlayerItem(url: url)
        }
        item.preferredForwardBufferDuration = 12
        endObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemDidPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.stallTask?.cancel()
                self.state.playing = false
                self.onStateChanged?(self.state)
            }
        }

        failObserver = NotificationCenter.default.addObserver(
            forName: .AVPlayerItemFailedToPlayToEndTime,
            object: item,
            queue: .main
        ) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.stallTask?.cancel()
                if allowFallback, let fb = self.fallbackURL {
                    self.fallbackURL = nil
                    self.playItem(url: fb, autoplay: autoplay, allowFallback: false)
                } else {
                    self.state.playing = false
                    self.state.error = "音源加载失败"
                    self.onStateChanged?(self.state)
                }
            }
        }

        player.replaceCurrentItem(with: item)
        if autoplay {
            configureAudioSession()
            player.playImmediately(atRate: 1.0)
            if allowFallback, !url.isFileURL, fallbackURL != nil {
                let snapSongId = state.songId
                stallTask = Task { @MainActor [weak self] in
                    try? await Task.sleep(nanoseconds: 3_500_000_000)
                    guard !Task.isCancelled, let self else { return }
                    guard self.state.songId == snapSongId,
                          self.state.sourceKind == "mp3",
                          self.state.playing,
                          self.player.currentTime().seconds <= 0.05,
                          let fb = self.fallbackURL else { return }
                    self.fallbackURL = nil
                    self.playItem(url: fb, autoplay: true, allowFallback: false)
                }
            }
        } else {
            player.pause()
        }
        onStateChanged?(state)
    }

    func control(cmd: String, positionSec: Double?) -> PlaybackSnapshot {
        if state.sourceKind == "mp3" {
            switch cmd {
            case "play":
                player.play()
                state.playing = true
            case "pause":
                player.pause()
                state.playing = false
            case "toggle":
                if player.rate > 0 {
                    player.pause()
                    state.playing = false
                } else {
                    player.play()
                    state.playing = true
                }
            case "seek":
                if let sec = positionSec {
                    player.seek(to: CMTime(seconds: sec, preferredTimescale: 600))
                    state.positionSec = sec
                }
            case "stop":
                player.pause()
                player.seek(to: .zero)
                state.playing = false
                state.positionSec = 0
            default:
                break
            }
        } else {
            if cmd == "toggle" { state.playing.toggle() }
            else if cmd == "play" { state.playing = true }
            else if cmd == "pause" || cmd == "stop" { state.playing = false }
        }
        updateNowPlayingMetadata()
        onStateChanged?(state)
        return state
    }

    func cacheStats() -> (count: Int, bytes: Int64) {
        guard let urls = try? FileManager.default.contentsOfDirectory(at: audioCacheDir, includingPropertiesForKeys: [.fileSizeKey]) else {
            return (0, 0)
        }
        var total: Int64 = 0
        var count = 0
        for u in urls where u.pathExtension == "mp3" {
            count += 1
            let sz = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            total += Int64(sz)
        }
        return (count, total)
    }

    private func updateNowPlayingMetadata() {
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: state.title,
            MPMediaItemPropertyArtist: state.artist,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: state.positionSec,
            MPNowPlayingInfoPropertyPlaybackRate: state.playing ? 1.0 : 0.0
        ]
        if state.durationSec > 0 {
            info[MPMediaItemPropertyPlaybackDuration] = state.durationSec
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }
}
