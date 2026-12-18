#!/bin/bash
# Offscreen integration test. No desktop services, notifications or sound.
set -eu
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp -r ClockDaemon.qml engine "$dir"
mkdir "$dir/components"
cp components/SoundPreview.qml "$dir/components"
cd "$dir"
mkdir Common Services
singleton() {
    printf 'pragma Singleton\nimport QtQuick\nQtObject { %s }\n' "$2" > "$1.qml"
    echo "singleton ${1#*/} 1.0 ${1#*/}.qml" >> "${1%/*}/qmldir"
}
singleton Common/SettingsData 'property bool use24HourClock: true'
singleton Common/SessionData 'property bool doNotDisturb: false'
singleton Common/Proc 'property string dmsBin: "fake-dms"'
singleton Services/NotificationService 'property var allWrappers: [{notification:{id:41}}, {notification:{id:42}}]; function dismissNotification(w) { console.warn("closed", w.notification.id) }'
cat > fake-dms <<'SH'
#!/bin/sh
case "$*" in
    *late*) sleep 1; echo 42 ;;
    *) echo 41 ;;
esac
SH
chmod +x fake-dms
ln -s /usr/bin/true pw-play
ln -s /usr/bin/true paplay
cat > shell.qml <<'QML'
import Quickshell
import QtQuick
ShellRoot {
    ClockDaemon { id: daemon }
    Component.onCompleted: {
        daemon.pluginData = { timerInteractiveActions: false, timerRingMode: "silent" };
        daemon.startTimer(1000, "early");
        daemon.startTimer(1000, "late");
    }
    Timer { running: true; interval: 1700; onTriggered: daemon.dismissAllAlerts() }
    Timer { running: true; interval: 3000; onTriggered: Qt.quit() }
}
QML
export QT_QPA_PLATFORMTHEME=basic QT_STYLE_OVERRIDE=Basic XDG_CURRENT_DESKTOP=none XDG_RUNTIME_DIR="$dir" QT_QPA_PLATFORM=offscreen PATH="$dir:$PATH"
unset WAYLAND_DISPLAY DISPLAY
timeout 8 dbus-run-session -- qs -p "$dir/shell.qml" >log 2>&1 || { cat log; exit 1; }
cat log
test "$(grep -c 'closed 41' log)" = 1
test "$(grep -c 'closed 42' log)" = 1
