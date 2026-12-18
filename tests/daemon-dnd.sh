#!/usr/bin/env bash
set -eu
source "$(dirname "$0")/daemon-fixture.sh"
cat >shell.qml <<'QML'
import Quickshell
import QtQuick
import qs.Common
ShellRoot {
    id: root
    property var instance
    property Component factory: Component { ClockDaemon {} }
    function start() {
        instance = factory.createObject(root)
        instance.pluginData = { pomodoroAutoDnd: true }
        instance.dispatch({type:"pomodoroStart"})
        if (!SessionData.doNotDisturb) throw Error("DND not enabled")
    }
    Timer {
        property int step: 0
        running: true; repeat: true; interval: 100
        onTriggered: {
            switch (step++) {
            case 0:
                root.start()
                root.instance.destroy()
                break
            case 1:
                if (SessionData.doNotDisturb) throw Error("DND left enabled")
                SessionData.doNotDisturb = true
                root.start()
                root.instance.destroy()
                break
            case 2:
                if (!SessionData.doNotDisturb) throw Error("Pre-existing DND lost")
                SessionData.doNotDisturb = false
                root.start()
                SessionData.doNotDisturb = false
                SessionData.doNotDisturb = true
                root.instance.destroy()
                break
            case 3:
                if (!SessionData.doNotDisturb) throw Error("Manual DND lost")
                console.warn("DND PASS")
                Qt.quit()
            }
        }
    }
}
QML
timeout 8 dbus-run-session -- qs -p "$dir/shell.qml" >log 2>&1 || { cat log; exit 1; }
if grep -E 'Error:|ERROR:' log; then cat log; exit 1; fi
grep 'DND PASS' log || { cat log; exit 1; }
