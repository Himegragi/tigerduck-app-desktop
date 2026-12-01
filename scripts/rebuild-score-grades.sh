#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 NEW_SCRATCH_DIRECTORY SWIFT_SDKS_DIRECTORY" >&2
  exit 2
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
source_dir="$root/native/score-grades"
sdks=$(cd -- "$2" && pwd)
mkdir -- "$1"
scratch=$(cd -- "$1" && pwd)
mkdir -- "$scratch/tmp"
export TMPDIR="$scratch/tmp"

revision=8397a860c6955924b584c50c5265c6aac0970015
mkdir -- "$scratch/package"
cp -R -- "$source_dir/Package.swift" "$source_dir/Sources" "$scratch/package/"
upstream="$scratch/package/SwiftSoup"
git init -q "$upstream"
git -C "$upstream" fetch --depth 1 https://github.com/scinfu/SwiftSoup.git "$revision"
git -C "$upstream" checkout --detach "$revision"
git -C "$upstream" apply --unidiff-zero "$source_dir/wasi-mutex.patch"
git -C "$upstream" apply "$source_dir/wasi-whitespace.patch"

args=(
  --package-path "$scratch/package"
  --scratch-path "$scratch/build"
  --cache-path "$scratch/cache"
  --config-path "$scratch/config"
  --security-path "$scratch/security"
  --swift-sdks-path "$sdks"
  --swift-sdk swift-6.4.3-RELEASE_wasm
  -c release
  -Xswiftc -Osize
  -Xswiftc -Xclang-linker -Xswiftc -mexec-model=reactor
  -Xswiftc -Xlinker -Xswiftc "-Map=$scratch/score-grades.map"
)
swift build "${args[@]}"
bin_dir=$(swift build "${args[@]}" --show-bin-path)
gzip -9n -c "$bin_dir/ScoreGrades.wasm" > "$scratch/score-grades.wasm.gz"
cp -- "$scratch/score-grades.wasm.gz" "$source_dir/score-grades.wasm.gz"
