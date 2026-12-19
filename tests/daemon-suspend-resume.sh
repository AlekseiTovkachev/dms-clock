#!/usr/bin/env bash
# Isolated suspend/resume regression test using SIGSTOP/SIGCONT process freeze
# and persisted-state jump hydration. Does not suspend the host machine.
set -eu
source "$(dirname "$0")/daemon-fixture.sh"
singleton Common/SettingsData 'property bool use24HourClock: true; function getPluginSettingsForPlugin() { return ({ timerRingMode: "silent", alarmRingMode: "silent", pomodoroRingMode: "silent", pomodoroAutoDnd: true, timerInteractiveActions: false, alarmInteractiveActions: false, pomodoroInteractiveActions: false }) }'

printf '#!/bin/sh\necho "NOTIFY $*" >> notify.log\necho 41\n' > fake-dms
chmod +x fake-dms
ln -s /usr/bin/true pw-play
ln -s /usr/bin/true paplay

cat > shell.qml <<'QML'
import Quickshell
import QtQuick
import qs.Common
import "./engine/timers.mjs" as Timers

ShellRoot {
    id: root
    signal pluginDataChanged(string changedPluginId)
    property var pluginDaemonInstances: ({ dmsClock: daemon })
    property string phase: "init"
    property var savedState: null
    function getPluginTrigger() { return "clock" }
    function loadPluginState() { return savedState }
    function savePluginState(id, key, value) { savedState = value }
    function requestLauncherUpdate() {}
    function check(cond, msg) { if (!cond) throw Error(msg) }

    ClockDaemon { id: daemon }
    Component { id: daemonFactory; ClockDaemon {} }
    ClockLauncher { id: launcher; pluginService: root }

    Component.onCompleted: {
        daemon.pluginData = SettingsData.getPluginSettingsForPlugin()
        daemon.startTimer(1500, "ShortTimer")
        daemon.startTimer(10000, "Long")
        daemon.dispatch({ type: "stopwatchStart" })
    }

    Timer {
        running: true; repeat: true; interval: 250
        property int postResumeTicks: 0
        onTriggered: {
            try {
                const now = Date.now()
                if (root.phase === "init") { root.phase = "freeze"; console.warn("READY_FOR_FREEZE", now); return }
                const shortT = daemon.timers.find(t => t.label === "ShortTimer")
                if (root.phase === "freeze") { if (!shortT || shortT.status === "running") return; root.phase = "verify" }
                if (++postResumeTicks < 2) return

                // Part 1: Post-SIGCONT wall-clock reconciliation.
                const longT = daemon.timers.find(t => t.label === "Long")
                check(shortT?.status === "ringing" && shortT.remainingMs === 0, "Expired timer did not ring: " + JSON.stringify(shortT))
                check(daemon.ringingAlerts.length === 1 && daemon.ringingAlerts[0].label === "ShortTimer", "Wrong alerts: " + JSON.stringify(daemon.ringingAlerts))
                check(now - daemon.ringingAlerts[0].startedAtMs >= 1200, "Overtime missed freeze duration")
                const longRem = Timers.getTimerRemainingMs(longT, now)
                check(longT.status === "running" && longRem > 3500 && longRem <= 7500, "Running timer remaining stale: " + longRem)
                const sw = daemon.clockState.stopwatch
                check(sw.accumulatedMs + Math.max(0, now - sw.startedAtMs) >= 3200, "Stopwatch missed freeze")
                const items = launcher.getItems("timer")
                check(items.some(i => i.name === "Dismiss · ShortTimer"), "Launcher missing ringing timer")
                check(items.some(i => i.name === "Pause · Long" && i.comment <= "00:00:07"), "Launcher timer stale: " + JSON.stringify(items))
                daemon.dismissAllAlerts()
                check(daemon.ringingAlerts.length === 0, "Dismiss failed after freeze")

                // Part 2: Long suspend wake hydration (recent vs stale timer, Pomodoro + DND restore, grace-window alarms).
                const ago = m => new Date(now - m * 60000)
                const mkAlarm = (id, label, d) => ({ id, hour: d.getHours(), minute: d.getMinutes(), label, enabled: true, weekdays: [], snoozeUntilMs: null, lastTriggeredDateKey: null })
                SessionData.doNotDisturb = true
                root.savedState = {
                    schemaVersion: 1, worldClocks: [], timerPresets: [], activeAlerts: [], activeSubTab: "timer",
                    alarms: [mkAlarm("grace", "Grace", ago(2)), mkAlarm("stale", "Stale", ago(20))],
                    timers: [
                        { id: "t1", label: "Pasta", durationMs: 300000, remainingMs: 300000, status: "running", endAtMs: now - 60000, completedAtMs: null },
                        { id: "t2", label: "OldSoup", durationMs: 300000, remainingMs: 300000, status: "running", endAtMs: now - 600000, completedAtMs: null }
                    ],
                    stopwatch: { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] },
                    pomodoro: { phase: "work", status: "running", durationMs: 1500000, remainingMs: 1500000, endAtMs: now - 60000, completedWorkSessions: 0, priorDndState: false }
                }
                const woken = daemonFactory.createObject(root, { pluginId: "dmsClock", pluginService: root })
                const labels = woken.ringingAlerts.map(a => a.sourceType + ":" + a.label).sort()
                check(labels.includes("timer:Pasta") && !labels.includes("timer:OldSoup"), "Timer hydration mismatch: " + labels)
                check(labels.some(l => l.startsWith("pomodoro:")), "Pomodoro did not ring: " + labels)
                check(labels.some(l => l.startsWith("alarm:") && l.includes("Grace")) && !labels.some(l => l.includes("Stale")), "Alarm grace mismatch: " + labels)
                check(woken.ringingAlerts.length === 3 && SessionData.doNotDisturb === false, "Count or DND restore failed")
                woken.dismissAllAlerts(); woken.destroy()
                console.warn("SUSPEND_RESUME PASS"); Qt.quit()
            } catch (err) { console.error("SUSPEND_ERROR", err); Qt.quit() }
        }
    }
}
QML

dbus-run-session -- qs -p "$dir/shell.qml" >log 2>&1 &
qs_pid=$!
trap 'kill -CONT "$qs_pid" 2>/dev/null || true; kill "$qs_pid" 2>/dev/null || true; rm -rf "$dir"' EXIT
for _ in $(seq 1 50); do grep -q 'READY_FOR_FREEZE' log 2>/dev/null && break; sleep 0.1; done
grep -q 'READY_FOR_FREEZE' log || { cat log; exit 1; }

child_pid=$(pgrep -P "$qs_pid" qs 2>/dev/null || echo "$qs_pid")
kill -STOP "$child_pid"; sleep 3.5; kill -CONT "$child_pid"

for _ in $(seq 1 80); do kill -0 "$qs_pid" 2>/dev/null || break; sleep 0.1; done
wait "$qs_pid" || true
if grep -E 'SUSPEND_ERROR|Error:|ERROR:' log; then cat log; exit 1; fi
grep -q 'SUSPEND_RESUME PASS' log || { cat log; exit 1; }
test "$(grep -c 'NOTIFY.*ShortTimer' notify.log)" = 1 || { cat notify.log; exit 1; }
test "$(grep -c 'closed 41' log)" -ge 1
echo "SUSPEND_RESUME PASS"
