// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "TovCoreV2",
    platforms: [
        .macOS(.v14),
        .iOS(.v17)
    ],
    products: [
        .executable(name: "TovCoreV2", targets: ["TovCoreV2"])
    ],
    targets: [
        .target(
            name: "TovCorePackStore",
            path: "Sources/TovCorePackStore",
            swiftSettings: [
                .swiftLanguageMode(.v5)
            ]
        ),
        .executableTarget(
            name: "TovCoreV2",
            dependencies: ["TovCorePackStore"],
            path: "Sources/TovCoreV2",
            swiftSettings: [
                .swiftLanguageMode(.v5)
            ]
        ),
        .testTarget(
            name: "TovCorePackStoreTests",
            dependencies: ["TovCorePackStore"],
            path: "Tests/TovCorePackStoreTests",
            swiftSettings: [
                .swiftLanguageMode(.v5)
            ]
        )
    ]
)
