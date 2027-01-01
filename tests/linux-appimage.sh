#!/usr/bin/env bash
set -euo pipefail

image=$(realpath "${1:?Usage: bash tests/linux-appimage.sh path/to/TigerDuck.AppImage}")
test -x "$image"
icon_sources=$(realpath "$(dirname "${BASH_SOURCE[0]}")/../packaging/icons")

scratch=$(mktemp -d)
trap 'rm -r -- "$scratch"' EXIT

# Inspect the launcher a desktop integrator installs for this AppImage.
(
  cd "$scratch"
  "$image" --appimage-extract '*.desktop' >/dev/null
  "$image" --appimage-extract 'usr/share/icons' >/dev/null
  "$image" --appimage-extract '.DirIcon' >/dev/null
  desktop=$(find squashfs-root -maxdepth 1 -name '*.desktop')
  grep -Eq '^MimeType=(.*;)?x-scheme-handler/tigerduck(;|$)' "$desktop"
  grep -Eq '^Exec=.* %[uU]( |$)' "$desktop"
  icon=$(sed -n 's/^Icon=//p' "$desktop")
  for size in 16 512; do
    packaged="squashfs-root/usr/share/icons/hicolor/${size}x${size}/apps/$icon.png"
    if [[ ! -f "$packaged" ]]; then
      echo "AppImage desktop icon is missing at ${size}x${size}" >&2
      exit 1
    fi
    cmp "$packaged" "$icon_sources/${size}x${size}.png"
  done
  cmp squashfs-root/.DirIcon "$icon_sources/512x512.png"
  desktop_name=$(basename "$desktop" .desktop)
  grep -Fx "StartupWMClass=$desktop_name" "$desktop"
)

# Check notices in the distributed image.
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
(
  cd "$scratch"
  for file in resources/LICENSE resources/NOTICE LICENSES.chromium.html; do
    "$image" --appimage-extract "$file" >/dev/null
    test -s "squashfs-root/$file"
  done
  cmp "$repo/LICENSE" squashfs-root/resources/LICENSE
  cmp "$repo/NOTICE" squashfs-root/resources/NOTICE
)

# Disable service activation so the installed keyring starts only in the second session.
cat > "$scratch/session.conf" <<'EOF'
<busconfig>
  <type>session</type>
  <listen>unix:tmpdir=/tmp</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*"/>
    <allow receive_sender="*"/>
    <allow own="*"/>
  </policy>
</busconfig>
EOF

export XDG_CURRENT_DESKTOP=GNOME
export XDG_CONFIG_HOME="$scratch/config"
export XDG_DATA_HOME="$scratch/data"
export XDG_RUNTIME_DIR="$scratch/runtime"
mkdir -m 700 "$XDG_RUNTIME_DIR"

dbus-run-session --config-file="$scratch/session.conf" -- \
  node tests/linux-appimage.mjs "$image" absent

dbus-run-session --config-file="$scratch/session.conf" -- bash -e -c '
  printf "%s" tigerduck-smoke-test | gnome-keyring-daemon --unlock --components=secrets
  node tests/linux-appimage.mjs "$1" present
' bash "$image"
