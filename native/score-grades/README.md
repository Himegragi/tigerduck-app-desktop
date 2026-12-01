# Score grade parser

The desktop score page runs SwiftSoup 2.14.4 (commit
`8397a860c6955924b584c50c5265c6aac0970015`) in WebAssembly. Its Swift wrapper
selects transcript rows and applies the Mac app's `cleanText` and
`isPassStatusPassed` logic. The wrapper exposes SwiftSoup's existing source
offsets so the desktop can reuse the other fields from its matching parse5 row.
The WASI mutex patch supports the single-threaded reactor.

The app build copies the checked-in compressed module into the main-process
assets for both Windows and Linux. It runs with Electron's Node.js WASI host
and needs no Swift installation on the build or user machine. The module links
the Swift runtime, Foundation, and ICU. See the license and notices here.

To rebuild the module, use Swift 6.4.3 on Linux and install the matching
[Swift WebAssembly SDK](https://www.swift.org/documentation/articles/wasm-getting-started.html).
The SDK archive is `swift-6.4.3-RELEASE_wasm.artifactbundle.tar.gz` with SHA-256
`5f24408dc9737ce4cb23b7e3ed4306cabfa02cc02f22ab260b14579b955d4b12`.

```sh
bash scripts/rebuild-score-grades.sh /path/to/new/scratch-directory /path/to/swift-sdks
```
