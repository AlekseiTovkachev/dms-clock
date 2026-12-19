#!/usr/bin/env bash
# Isolated live system timezone change test using unshare + overlayfs on /etc.
# Swaps /etc/localtime from America/New_York to Asia/Tokyo without touching the host.
set -eu
script_dir="$(cd "$(dirname "$0")" && pwd)"

unshare -Urm bash -ec '
    mount --make-rprivate /
    ov=$(mktemp -d)
    mkdir "$ov/u" "$ov/w"
    mount -t overlay overlay -o lowerdir=/etc,upperdir="$ov/u",workdir="$ov/w" /etc
    ln -sfn /usr/share/zoneinfo/America/New_York /etc/localtime

    source "$1/daemon-fixture.sh"
    trap "rm -rf \"$ov\" \"$dir\"" EXIT
    singleton Common/Proc "property string dmsBin: \"true\""
    unset TZ

    cat > "$dir/shell.qml" <<'\''QML'\''
import Quickshell
import QtQuick
import "./engine/alarms.mjs" as Alarms

ShellRoot {
    id: root
    property var pluginDaemonInstances: ({ dmsClock: daemon })
    property int phase: 0
    property bool swapped: false
    property real nyFutureMs: 0
    property real nyPreviewMs: 0
    property real snoozeTargetMs: 0
    property int futureHour: 0
    property int crossedHour: 0
    function getPluginTrigger() { return "clock" }
    function requestLauncherUpdate() {}
    function check(cond, msg) { if (!cond) throw Error(msg) }
    function rel(proj, pred) { return proj.worldClocks.find(pred)?.relativeOffsetLabel ?? "" }

    ClockDaemon { id: daemon }
    ClockLauncher { id: launcher; pluginService: root }

    Component.onCompleted: {
        daemon.pluginData = { alarmRingMode: "silent", timerRingMode: "silent", timeFormatOverride: "24h" }
        for (const id of ["tokyo", "new-york", "london"]) daemon.addWorldClock(id)
        const haifa = daemon.places.exact("Haifa")[0]
        check(haifa?.iana === "Asia/Jerusalem", "Haifa lookup failed")
        daemon.dispatch({ type: "addWorldClock", city: haifa })
        const now = Date.now(), utcH = new Date(now).getUTCHours()
        // Always +17h in NY & +3h in Tokyo (same calendar date); crossedHour is +11h in NY & -3h in Tokyo.
        futureHour = (utcH + 12) % 24
        crossedHour = (utcH + 6) % 24
        daemon.dispatch({ type: "addAlarm", id: "future", hour: futureHour, minute: 30, weekdays: [], enabled: true, label: "Future" })
        daemon.dispatch({ type: "addAlarm", id: "daily", hour: crossedHour, minute: 15, weekdays: [0,1,2,3,4,5,6], enabled: true, label: "Daily" })
        daemon.dispatch({ type: "addAlarm", id: "snz", hour: 8, minute: 0, weekdays: [1,2,3,4,5], enabled: true, label: "Snoozed" })
        daemon.dispatch({ type: "enqueueAlert", sourceType: "alarm", sourceId: "snz", label: "Snoozed" })
        daemon.dispatch({ type: "snoozeAlarm", id: "snz", durationMinutes: 10 })
        snoozeTargetMs = daemon.alarms.find(a => a.id === "snz").snoozeUntilMs
        check(snoozeTargetMs > now + 500000, "Snooze target missing")
        launcher.getItems("time in Haifa")
    }

    Timer {
        running: true; repeat: true; interval: 400
        onTriggered: {
            try {
                phase++
                const now = Date.now()
                if (!swapped) {
                    const haifa = launcher.getItems("time in Haifa")
                    if (daemon.localTimezoneIana !== "America/New_York" || !daemon.worldClocks.every(c => c.offsetMinutes !== null)
                        || !haifa.length || haifa[0].name.includes("Looking up")) {
                        if (phase > 15) throw Error("Timed out waiting for NY refresh: " + daemon.localTimezoneIana)
                        return
                    }
                    const proj = daemon.getSurfaceProjection(now)
                    check(daemon.localTimezoneAbbr === "EST" && daemon.localTimezoneOffsetMinutes === -300 && proj.localClock.abbr === "EST", "Wrong NY tz")
                    check(rel(proj, c => c.id === "new-york") === "Same time" && rel(proj, c => c.id === "tokyo") === "+14h"
                        && rel(proj, c => c.city === "Haifa") === "+7h" && haifa[0].comment.includes("+7h"), "Wrong NY relative offsets")
                    nyFutureMs = Alarms.computeNextAlarmRingMs(daemon.alarms.find(a => a.id === "future"), now)
                    check(new Date(nyFutureMs).getHours() === futureHour && new Date(nyFutureMs).getMinutes() === 30, "NY future mismatch")
                    nyPreviewMs = launcher.getItems("alarm 07:30")[0]?.nextRingMs ?? 0
                    check(new Date(nyPreviewMs).getHours() === 7 && new Date(nyPreviewMs).getMinutes() === 30, "NY preview mismatch")
                    check(daemon._engineTickTimer.interval > 1000, "Snoozed alarm should not poll at 1 Hz: " + daemon._engineTickTimer.interval)
                    swapped = true; console.warn("READY_FOR_TZ_SWAP"); return
                }
                daemon.getSurfaceProjection(now)
                if (daemon.localTimezoneIana !== "Asia/Tokyo" || daemon.localTimezoneAbbr !== "JST" || daemon.localTimezoneOffsetMinutes !== 540) {
                    if (phase > 30) throw Error("Timed out waiting for Tokyo refresh: " + daemon.localTimezoneIana)
                    return
                }
                const proj = daemon.getSurfaceProjection(now)
                check(proj.localClock.abbr === "JST", "Wrong Tokyo abbr")
                check(rel(proj, c => c.id === "tokyo") === "Same time" && rel(proj, c => c.id === "new-york") === "-14h"
                    && rel(proj, c => c.city === "Haifa") === "-7h", "Wrong Tokyo relative offsets")
                check(launcher.getItems("time in Haifa")[0]?.comment.includes("-7h"), "Launcher Haifa offset stale after swap")

                const future = daemon.alarms.find(a => a.id === "future")
                const tokyoFutureMs = Alarms.computeNextAlarmRingMs(future, now)
                check(future.enabled && new Date(tokyoFutureMs).getHours() === futureHour && tokyoFutureMs === nyFutureMs - 14 * 3600000, "Future alarm did not shift -14h UTC")
                const daily = daemon.alarms.find(a => a.id === "daily")
                const tokyoDailyMs = Alarms.computeNextAlarmRingMs(daily, now)
                check(daily.enabled && tokyoDailyMs > now && new Date(tokyoDailyMs).getHours() === crossedHour && new Date(tokyoDailyMs).getMinutes() === 15, "Daily alarm failed")
                check(Alarms.computeNextAlarmRingMs(daemon.alarms.find(a => a.id === "snz"), now) === snoozeTargetMs, "Snooze shifted across TZ change")
                const preview = launcher.getItems("alarm 07:30")[0]?.nextRingMs ?? 0
                check(new Date(preview).getHours() === 7 && new Date(preview).getMinutes() === 30 && preview !== nyPreviewMs, "Tokyo alarm preview stale")
                console.warn("TIMEZONE_CHANGE PASS"); Qt.quit()
            } catch (err) { console.error("TZ_ERROR", err); Qt.quit() }
        }
    }
}
QML

    dbus-run-session -- qs -p "$dir/shell.qml" > log 2>&1 &
    qs_pid=$!
    for _ in $(seq 1 60); do grep -q "READY_FOR_TZ_SWAP" log 2>/dev/null && break; kill -0 "$qs_pid" 2>/dev/null || break; sleep 0.1; done
    grep -q "READY_FOR_TZ_SWAP" log || { cat log; exit 1; }
    ln -sfn /usr/share/zoneinfo/Asia/Tokyo /etc/localtime
    for _ in $(seq 1 100); do kill -0 "$qs_pid" 2>/dev/null || break; sleep 0.1; done
    kill "$qs_pid" 2>/dev/null || true; wait "$qs_pid" || true
    if grep -E "TZ_ERROR|Error:|ERROR:" log; then cat log; exit 1; fi
    grep -q "TIMEZONE_CHANGE PASS" log || { cat log; exit 1; }
    echo "TIMEZONE_CHANGE PASS"
' _ "$script_dir"
