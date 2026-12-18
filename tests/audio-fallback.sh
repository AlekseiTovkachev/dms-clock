#!/usr/bin/env bash
# Run the real QML adapter with no system audio players on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp -r engine "$dir"
mkdir "$dir"/{components,Common,Services}
cp components/AudioPlayer.qml "$dir/components"
qs_bin=$(command -v qs)
cd "$dir"
echo 'singleton I18n 1.0 I18n.qml' >Common/qmldir
echo 'singleton ToastService 1.0 ToastService.qml' >Services/qmldir
printf 'pragma Singleton\nimport QtQuick\nQtObject { function trFor(id, msg) { return msg } }\n' >Common/I18n.qml
printf 'pragma Singleton\nimport QtQuick\nQtObject { function showError(msg) { console.warn("ERROR_TOAST", msg) } }\n' >Services/ToastService.qml
cat >shell.qml <<'QML'
import Quickshell
import QtQuick
import "./components"
ShellRoot {
    AudioPlayer { id: audio; showToasts: true }
    Component.onCompleted: audio.sync({playing:true, mode:"chime", sound:"/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga", alertId:"test"})
    Timer { running: true; interval: 700; onTriggered: { console.warn("playing", audio.playing); Qt.quit() } }
}
QML
export QT_QPA_PLATFORMTHEME=basic QT_STYLE_OVERRIDE=Basic XDG_CURRENT_DESKTOP=none XDG_RUNTIME_DIR="$dir" QT_QPA_PLATFORM=offscreen
unset WAYLAND_DISPLAY DISPLAY
run_audio() {
    timeout 6 dbus-run-session -- env PATH="$dir" "$qs_bin" -p "$dir/shell.qml" >log 2>&1 || { cat log; exit 1; }
    grep 'playing false' log || { cat log; exit 1; }
}
printf '#!/bin/sh\necho used > "$XDG_RUNTIME_DIR/played"\n' >paplay
chmod +x paplay
run_audio
test -f played
if grep -q ERROR_TOAST log; then exit 1; fi
rm paplay
run_audio
grep 'ERROR_TOAST Clock sound playback failed' log
