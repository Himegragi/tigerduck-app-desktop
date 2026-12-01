// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "ScoreGrades",
    dependencies: [.package(path: "SwiftSoup")],
    targets: [
        .executableTarget(
            name: "ScoreGrades",
            dependencies: ["SwiftSoup"],
            linkerSettings: [.unsafeFlags([
                "-Xlinker", "--strip-all",
                "-Xlinker", "--export=score_alloc",
                "-Xlinker", "--export=score_free",
                "-Xlinker", "--export=score_semesters"
            ])]
        )
    ]
)
