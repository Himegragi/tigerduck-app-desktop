#!/usr/bin/env bash
set -euo pipefail

for tool in Xvfb xvfb-run xauth xprop openbox; do
  command -v "$tool" >/dev/null || { echo "Missing Linux verification prerequisite: $tool" >&2; exit 1; }
done
# Force X11 even when launched from a Wayland or WSLg session.
unset WAYLAND_DISPLAY
export XDG_SESSION_TYPE=x11
exec xvfb-run -a -s "-screen 0 1920x1080x24 -nolisten tcp" bash -euc '
  openbox --sm-disable &
  wm=$!
  trap "kill $wm 2>/dev/null || true; wait $wm 2>/dev/null || true" EXIT
  for ((i=0; i<100; i++)); do
    kill -0 "$wm"
    id=$(xprop -root _NET_SUPPORTING_WM_CHECK | sed -n "s/.*window id # //p")
    if [[ -n "$id" ]] && xprop -id "$id" _NET_WM_NAME | grep -q Openbox; then
      "$@"
      exit
    fi
    sleep 0.1
  done
  echo "Openbox failed to manage the verification display" >&2
  exit 1
' bash "$@"
