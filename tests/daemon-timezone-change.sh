#!/usr/bin/env bash
# Isolated live system timezone change test using unshare + overlayfs on /etc.
# Swaps /etc/localtime from New York to Tokyo, UTC and GMT without touching the host.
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
    NY_ABBR=$(date +%Z)
    NY_OFFSET=$(date +%z)
    HAIFA_OFFSET=$(TZ=Asia/Jerusalem date +%z)
    export NY_ABBR NY_OFFSET HAIFA_OFFSET

    cat > "$dir/shell.qml" <<'\''QML'\''
import Quickshell
import QtQuick
import "./engine/alarms.mjs" as Alarms

ShellRoot {
    id: root
    property var pluginDaemonInstances: ({ dmsClock: daemon })
    property int phase: 0
    property bool swapped: false
    property string idleZone: ""
    readonly property string nyAbbr: Quickshell.env("NY_ABBR")
    // Both zones have whole-hour offsets, but change daylight saving on different dates.
    readonly property int nyHours: Number(Quickshell.env("NY_OFFSET")) / 100
    readonly property int haifaHours: Number(Quickshell.env("HAIFA_OFFSET")) / 100
    property real nyFutureMs: 0
    property int nyFutureOffset: 0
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
        // Future in both cities, avoiding the skipped hour on a New York spring transition.
        futureHour = (utcH + 12) % 24
        if (futureHour === 2) futureHour = 3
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
                if (idleZone) {
                    check(!daemon._engineTickTimer.running && !daemon._idleMinuteClock.enabled, "Timezone swap started idle polling")
                    if (daemon.localTimezoneIana !== "Etc/" + idleZone || daemon.localTimezoneAbbr !== idleZone || daemon.localTimezoneOffsetMinutes !== 0) {
                        if (phase > 15) throw Error("Expected " + idleZone + ", idle timezone is " + daemon.localTimezoneIana)
                        return
                    }
                    if (idleZone === "UTC") {
                        idleZone = "GMT"
                        phase = 0
                        console.warn("READY_FOR_GMT")
                        return
                    }
                    console.warn("TIMEZONE_CHANGE PASS"); Qt.quit(); return
                }
                if (!swapped) {
                    const haifa = launcher.getItems("time in Haifa")
                    if (daemon.localTimezoneIana !== "America/New_York" || !daemon.worldClocks.every(c => c.offsetMinutes !== null)
                        || !haifa.length || haifa[0].name.includes("Looking up")) {
                        if (phase > 15) throw Error("Timed out waiting for NY refresh: " + daemon.localTimezoneIana)
                        return
                    }
                    const proj = daemon.getSurfaceProjection(now)
                    const haifaDelta = "+" + (haifaHours - nyHours) + "h"
                    check(daemon.localTimezoneAbbr === nyAbbr && daemon.localTimezoneOffsetMinutes === nyHours * 60 && proj.localClock.abbr === nyAbbr, "Wrong NY tz")
                    check(rel(proj, c => c.id === "new-york") === "Same time" && rel(proj, c => c.id === "tokyo") === "+" + (9 - nyHours) + "h"
                        && rel(proj, c => c.city === "Haifa") === haifaDelta && haifa[0].comment.includes(haifaDelta), "Wrong NY relative offsets")
                    nyFutureMs = Alarms.computeNextAlarmRingMs(daemon.alarms.find(a => a.id === "future"), now)
                    nyFutureOffset = -new Date(nyFutureMs).getTimezoneOffset()
                    check(new Date(nyFutureMs).getHours() === futureHour && new Date(nyFutureMs).getMinutes() === 30, "NY future mismatch")
                    nyPreviewMs = launcher.getItems("alarm 07:30")[0]?.nextRingMs ?? 0
                    check(new Date(nyPreviewMs).getHours() === 7 && new Date(nyPreviewMs).getMinutes() === 30, "NY preview mismatch")
                    check(daemon._engineTickTimer.interval > 1000, "Snoozed alarm should not poll at 1 Hz: " + daemon._engineTickTimer.interval)
                    swapped = true; console.warn("READY_FOR_TZ_SWAP"); return
                }
                if (daemon.localTimezoneIana !== "Asia/Tokyo" || daemon.localTimezoneAbbr !== "JST" || daemon.localTimezoneOffsetMinutes !== 540) {
                    if (phase > 30) throw Error("Timed out waiting for Tokyo refresh: " + daemon.localTimezoneIana)
                    return
                }
                const proj = daemon.getSurfaceProjection(now)
                check(proj.localClock.abbr === "JST", "Wrong Tokyo abbr")
                const haifaDelta = (haifaHours - 9) + "h"
                check(rel(proj, c => c.id === "tokyo") === "Same time" && rel(proj, c => c.id === "new-york") === (nyHours - 9) + "h"
                    && rel(proj, c => c.city === "Haifa") === haifaDelta, "Wrong Tokyo relative offsets")
                const result = launcher.getItems("time in Haifa")[0]
                if (result?.name.includes("Looking up") && phase < 30) return
                check(result?.comment?.includes(haifaDelta), "Launcher Haifa offset stale after swap")

                const future = daemon.alarms.find(a => a.id === "future")
                const tokyoFutureMs = Alarms.computeNextAlarmRingMs(future, now)
                check(future.enabled && new Date(tokyoFutureMs).getHours() === futureHour && tokyoFutureMs === nyFutureMs - (540 - nyFutureOffset) * 60000, "Future alarm did not shift to Tokyo time")
                const daily = daemon.alarms.find(a => a.id === "daily")
                const tokyoDailyMs = Alarms.computeNextAlarmRingMs(daily, now)
                check(daily.enabled && tokyoDailyMs > now && new Date(tokyoDailyMs).getHours() === crossedHour && new Date(tokyoDailyMs).getMinutes() === 15, "Daily alarm failed")
                check(Alarms.computeNextAlarmRingMs(daemon.alarms.find(a => a.id === "snz"), now) === snoozeTargetMs, "Snooze shifted across TZ change")
                const preview = launcher.getItems("alarm 07:30")[0]?.nextRingMs ?? 0
                check(new Date(preview).getHours() === 7 && new Date(preview).getMinutes() === 30 && preview !== nyPreviewMs, "Tokyo alarm preview stale")
                // Repeat without a scheduled tick or a surface requesting a projection.
                for (const a of daemon.alarms.slice()) daemon.deleteAlarm(a.id)
                for (const c of daemon.worldClocks.slice()) daemon.removeWorldClock(c.id)
                check(!daemon._engineTickTimer.running && !daemon._idleMinuteClock.enabled, "Daemon did not go idle")
                phase = 0
                idleZone = "UTC"
                console.warn("READY_FOR_UTC")
            } catch (err) { console.error("TZ_ERROR", err); Qt.quit() }
        }
    }
}
QML

    dbus-run-session -- qs -p "$dir/shell.qml" > log 2>&1 &
    qs_pid=$!
    swap_timezone() {
        for _ in $(seq 1 130); do
            if grep -q "$1" log 2>/dev/null; then
                ln -sfn "/usr/share/zoneinfo/$2" /etc/localtime
                return
            fi
            kill -0 "$qs_pid" 2>/dev/null || break
            sleep 0.1
        done
        cat log
        exit 1
    }
    swap_timezone READY_FOR_TZ_SWAP Asia/Tokyo
    swap_timezone READY_FOR_UTC Etc/UTC
    # Same offset and potentially identical file metadata, different zone and abbreviation.
    swap_timezone READY_FOR_GMT Etc/GMT
    for _ in $(seq 1 100); do kill -0 "$qs_pid" 2>/dev/null || break; sleep 0.1; done
    kill "$qs_pid" 2>/dev/null || true; wait "$qs_pid" || true
    if grep -E "TZ_ERROR|Error:|ERROR:" log; then cat log; exit 1; fi
    grep -q "TIMEZONE_CHANGE PASS" log || { cat log; exit 1; }
    echo "TIMEZONE_CHANGE PASS"
' _ "$script_dir"
