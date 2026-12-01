# Score grade parser

The desktop score page runs SwiftSoup 2.14.4 (commit
`8397a860c6955924b584c50c5265c6aac0970015`) in WebAssembly. The Swift wrapper
selects course rows and normalizes their text. It also groups and orders
the semesters and splits four-grapheme term codes for localized card headings.
The `score_semesters` reactor export returns the resulting semesters as JSON.
The wrapper was implemented from the behavior of the Mac score page. The first table row with cells occupies the column-header position,
including in a headerless table. Subsequent rows with at least nine descendant
cells can supply courses, including repeated column headers. The WASI mutex
patch supports the single-threaded reactor. The WASI whitespace patch enables
the same SwiftSoup whitespace scan used by its Darwin and Linux builds.

The app build copies the checked-in compressed module into the main-process
assets for both Windows and Linux. It runs with Electron's Node.js WASI host
and needs no Swift installation on the build or user machine. TigerDuck's
Open-source licenses catalog includes the SwiftSoup license and the licenses
under `licenses/`.

To rebuild the module, use Swift 6.4.3 on Linux and install the matching
[Swift WebAssembly SDK](https://www.swift.org/documentation/articles/wasm-getting-started.html).
The SDK archive is `swift-6.4.3-RELEASE_wasm.artifactbundle.tar.gz` with SHA-256
`5f24408dc9737ce4cb23b7e3ed4306cabfa02cc02f22ab260b14579b955d4b12`.

```sh
bash scripts/rebuild-score-grades.sh /path/to/new/scratch-directory /path/to/swift-sdks
```

The rebuild writes `score-grades.map` alongside the scratch build.
Review the objects and archive members that contributed symbols and data
before updating the checked-in module. For the pinned build, the map contains
the wrapper and SwiftSoup, the Swift runtime (`swiftrt.o` and `libswift*.a`),
CoreFoundation and Swift Foundation (`libCoreFoundation.a`, `libFoundation*.a`
and `lib_FoundationCShims.a`), Swift Collections (`lib_FoundationCollections.a`),
ICU (`lib_FoundationICU.a`), LLVM runtimes (`libc++.a`, `libc++abi.a` and
`libclang_rt.builtins-wasm32.a`) and WASI libc (`crt1-reactor.o`, `libc.a`
and the getpid and mman emulation archives).
The Swift 6.4.3 build configuration pins Swift Collections 1.1.6 and WASI libc
at the `wasi-sdk-31` tag. The WASI libc notices include copyright and
permission headers from the source files corresponding to linked libc members.
