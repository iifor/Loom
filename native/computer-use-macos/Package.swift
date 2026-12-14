// swift-tools-version: 6.0

import PackageDescription

let package = Package(
    name: "LoomComputerUseMacOS",
    platforms: [
        // Keep equal to MACOS_DEPLOYMENT_TARGET, the helper's LSMinimumSystemVersion (#20418).
        .macOS("13.4")
    ],
    products: [
        .library(
            name: "LoomComputerUseMacOSCore",
            targets: ["LoomComputerUseMacOSCore"]
        ),
        .executable(
            name: "loom-computer-use-macos",
            targets: ["LoomComputerUseMacOS"]
        )
    ],
    targets: [
        .target(
            name: "LoomComputerUseMacOSCore",
            path: "Sources/LoomComputerUseMacOSCore"
        ),
        .executableTarget(
            name: "LoomComputerUseMacOS",
            dependencies: ["LoomComputerUseMacOSCore"],
            path: "Sources/LoomComputerUseMacOS"
        ),
        .testTarget(
            name: "LoomComputerUseMacOSTests",
            dependencies: ["LoomComputerUseMacOSCore"],
            path: "Tests/LoomComputerUseMacOSTests"
        )
    ]
)
