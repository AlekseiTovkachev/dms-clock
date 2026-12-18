#!/bin/bash
# Offscreen integration test. No desktop services, notifications or sound.
set -eu
source "$(dirname "$0")/daemon-fixture.sh"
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
timeout 8 dbus-run-session -- qs -p "$dir/shell.qml" >log 2>&1 || { cat log; exit 1; }
cat log
test "$(grep -c 'closed 41' log)" = 1
test "$(grep -c 'closed 42' log)" = 1
