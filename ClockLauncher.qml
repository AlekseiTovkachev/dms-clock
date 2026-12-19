import QtQuick
import Quickshell.Io
import qs.Common
import qs.Services
import "./engine/worldClock.mjs" as World
import "./engine/worldLauncher.mjs" as Cities
import "./engine/launcher.mjs" as Launcher
import "./engine/launcherHome.mjs" as Home
import "./engine/timers.mjs" as Timers

QtObject {
    id: root
    property var pluginService: null
    readonly property var daemon: pluginService?.pluginDaemonInstances?.dmsClock ?? null

    // Keep transient city lookups separate from the daemon's saved cities and weather sync.
    property var offsets: ({})
    property int offsetMinute: -1
    property string pendingKey: ""
    property var pendingZones: []

    function tr(text) { return I18n.trFor("dmsClock", text) }
    function warn(msg, sub = "") { ToastService.showWarning(tr(msg), sub, "", "dmsClock") }

    readonly property Timer lookupDelay: Timer {
        interval: 65
        onTriggered: {
            const process = lookupProcess.createObject(root, {
                key: root.pendingKey, zones: root.pendingZones,
                command: World.buildBatchedTimezoneCommand(root.pendingZones)
            })
            process.running = true
        }
    }

    readonly property Component lookupProcess: Component {
        Process {
            id: job
            required property string key
            required property var zones
            stdout: StdioCollector {
                onStreamFinished: {
                    if (job.key !== root.pendingKey)
                        return
                    const parsed = World.parseBatchedTimezoneOutput(text)
                    for (const zone of job.zones)
                        root.offsets[zone] = parsed[zone] ?? null
                    root.pendingKey = ""
                    root.pluginService?.requestLauncherUpdate("dmsClock")
                }
            }
            onExited: destroy()
        }
    }

    function cityItems(query, lookup) {
        const hint = message => [{ name: tr(message), keywords: [query], icon: "material:public" }]
        if (lookup.kind === "hint")
            return hint(lookup.message)
        const now = Date.now()
        const minute = Math.floor(now / 60000)
        if (offsetMinute !== minute) {
            offsetMinute = minute
            offsets = {}
        }
        const missing = lookup.cities.map(c => c.iana).filter(zone => offsets[zone] === undefined)
        if (missing.length) {
            const key = minute + ":" + query
            if (pendingKey !== key) {
                pendingKey = key
                pendingZones = missing
                lookupDelay.restart()
            }
            return hint("Looking up local time…")
        }
        const results = Cities.worldResults(lookup, offsets, daemon.formattedCityWeather, now, daemon.use24HourClock, tr)
        return results.length ? results.map(row => Object.assign(row, { keywords: [query], action: "worldClock" }))
                              : hint("Local time unavailable")
    }

    function choices() {
        return daemon?.clockState ? Launcher.timerChoices(daemon.clockState, Date.now(), tr) : []
    }

    function timerItems(query) {
        const verbs = {
            pauseTimer: tr("Pause"), resumeTimer: tr("Resume"),
            dismissAlert: tr("Dismiss"), startTimerFromPreset: tr("Start preset")
        }
        const options = choices()
        const results = options.map(choice => ({
            id: choice.id, name: verbs[choice.command.type] + " · " + choice.label, comment: choice.detail,
            icon: "material:timer", keywords: [query], action: "timerControl", presetVersion: choice.presetVersion
        }))
        if (!options.length || options[0].command.type === "startTimerFromPreset") {
            results.unshift({
                name: tr("Start a timer"), comment: tr("Try %1 1m30s Tea").arg("timer"),
                icon: "material:timer", keywords: [query]
            })
        }
        return results
    }

    function alarmItems(query, input) {
        const now = Date.now()
        const base = { icon: "material:alarm", keywords: [query] }
        if (input.kind === "alarms") {
            const actions = input.control ? [input.control] : ["snooze", "dismiss"]
            const controls = []
            for (const { alert, title } of Launcher.ringingAlarms(daemon.clockState, tr)) {
                for (const control of actions) {
                    const snooze = control === "snooze"
                    controls.push({
                        id: control + ":" + alert.id, action: "alarmControl", control,
                        alertId: alert.id, startedAtMs: alert.startedAtMs, keywords: [query],
                        durationMinutes: snooze ? daemon.settings.snoozeDurationMinutes : undefined,
                        name: tr(snooze ? "Snooze" : "Dismiss") + " · " + title,
                        comment: snooze ? tr("Snooze for %1 min").arg(daemon.settings.snoozeDurationMinutes) : tr("Ringing"),
                        icon: snooze ? "material:snooze" : "material:notifications_off",
                        _preScored: 1000 - controls.length
                    })
                }
            }
            if (input.control)
                return controls.length ? controls : [Object.assign(base, { name: tr("No alarms ringing") })]
            const rows = Launcher.upcomingAlarms(daemon.clockState, now, daemon.use24HourClock, tr)
            // Rank the entire list so DMS text matches cannot outrank ringing controls.
            const open = Object.assign(base, { name: tr("Open alarms"), action: "openAlarms", _preScored: 1000 - controls.length })
            return [...controls, open, ...rows.map((row, index) => Object.assign({}, open, {
                _preScored: open._preScored - index - 1, id: "alarm:" + row.id,
                name: row.label || tr("Alarm"), comment: row.summary
            }))]
        }
        const preview = input.kind === "alarm" && Launcher.alarmPreview(input, now, daemon.use24HourClock, tr)
        if (!preview)
            return [Object.assign(base, { name: tr("Enter a valid alarm time"), comment: tr("Try alarm 0730 or alarm 7:30 pm") })]
        return [Object.assign(base, {
            name: tr("Set alarm") + " · " + preview.scheduleLabel,
            comment: tr("One-time") + " · " + preview.relativeLabel,
            action: "createAlarm", query, nextRingMs: preview.nextRingMs
        })]
    }

    function homeRows(now) {
        return daemon?.snapshot && pluginService?.getPluginTrigger?.("dmsClock")
            ? Home.launcherHome(daemon.snapshot, now, daemon.use24HourClock, tr)
            : []
    }

    function sessionChoice(mode) {
        return daemon?.snapshot ? Launcher.sessionChoice(mode, daemon.snapshot, Date.now(), tr) : null
    }

    function getItems(query) {
        const input = Launcher.parseLauncherQuery(query)
        if (pendingKey && pendingKey !== Math.floor(Date.now() / 60000) + ":" + query) {
            pendingKey = ""
            lookupDelay.stop()
        }
        if (input.kind === "unhandled") {
            if (!daemon?.visibleSubTabs.includes("worldClock"))
                return []
            const lookup = Cities.parseCityQuery(query, daemon.places)
            return lookup ? cityItems(query, lookup) : []
        }

        // Keep the original query searchable after formatting the duration for display.
        const item = { icon: "material:timer", keywords: [query] }
        if (!daemon) {
            item.name = tr("Clock is unavailable")
        } else if (input.kind === "home") {
            // Keep Clock priorities ahead of DMS usage-based sorting.
            return homeRows(Date.now()).map((row, index) => ({
                id: row.id, name: row.name, comment: row.comment, icon: "material:" + row.icon,
                action: "home", version: row.version, _preScored: 1000 - index
            }))
        } else if (input.kind === "alarms" || input.kind === "alarm" || input.kind === "invalidAlarm") {
            return alarmItems(query, input)
        } else if (input.kind === "stopwatch" || input.kind === "pomodoro") {
            const choice = sessionChoice(input.kind)
            if (!choice)
                return []
            Object.assign(item, {
                id: input.kind, name: choice.title, comment: choice.detail, action: "sessionControl",
                icon: input.kind === "stopwatch" ? "material:timer" : "material:self_improvement",
                version: choice.version
            })
        } else if (input.kind === "timers") {
            return timerItems(query)
        } else if (input.kind === "timer") {
            Object.assign(item, {
                name: tr("Start timer · %1").arg(Timers.formatTimerDuration(input.durationMs, true)),
                comment: input.label, action: "startTimer", query
            })
        } else {
            const trigger = pluginService?.getPluginTrigger?.("dmsClock")
            const direct = /^timer(?:\s|$)/i.test(query.trim())
            if (!direct && !trigger)
                return []
            item.name = tr("Enter a duration from 1 second to 99:59:59")
            item.comment = tr("Try %1 1m30s Tea").arg(direct ? "timer" : trigger)
        }
        return [item]
    }

    function executeItem(item) {
        if (!item?.action)
            return
        if (!daemon) {
            ToastService.showError(tr("Clock is unavailable"), "", "", "dmsClock")
            return
        }
        switch (item.action) {
        case "home": {
            const now = Date.now()
            const row = homeRows(now).find(candidate => candidate.id === item.id)
            return row && row.version === item.version ? daemon.dispatch(row.command, now) : warn("Clock changed. Search again.")
        }
        case "alarmControl": {
            if (item.control !== "snooze" && item.control !== "dismiss")
                return
            const current = daemon.ringingAlerts.find(a => a.sourceType === "alarm" && a.id === item.alertId && a.startedAtMs === item.startedAtMs)
            if (!current)
                return warn("Clock changed. Search again.")
            daemon.dispatch(item.control === "snooze"
                ? { type: "snoozeAlarm", id: current.sourceId, durationMinutes: item.durationMinutes }
                : { type: "dismissAlert", alertId: current.id })
            return
        }
        case "openAlarms":
            return daemon.dispatch({ type: "openTab", subTab: "alarm" })
        case "createAlarm": {
            const input = Launcher.parseLauncherQuery(item.query)
            if (input.kind !== "alarm")
                return
            // Validate and save against the same instant, even at a minute boundary.
            const now = Date.now()
            const preview = Launcher.alarmPreview(input, now, daemon.use24HourClock, tr)
            if (!preview || preview.nextRingMs !== item.nextRingMs) {
                warn("Alarm time changed. Select the new time to confirm.", preview?.summary ?? "")
                pluginService?.requestLauncherUpdate?.("dmsClock")
                return
            }
            const before = daemon.alarms.length
            daemon.dispatch({ type: "addAlarm", hour: input.hour, minute: input.minute, enabled: true, weekdays: [] }, now)
            if (daemon.alarms.length > before)
                ToastService.showInfo(tr("Alarm set") + " · " + preview.scheduleLabel, preview.relativeLabel, "", "dmsClock")
            return
        }
        case "sessionControl": {
            const choice = sessionChoice(item.id)
            return choice && choice.version === item.version ? daemon.dispatch(choice.command) : warn("Session changed. Search again.")
        }
        case "worldClock":
            if (daemon.visibleSubTabs.includes("worldClock"))
                daemon.dispatch({ type: "openTab", subTab: "worldClock" })
            return
        case "timerControl": {
            // Resolve the exact action again. A stale Pause must never become Resume.
            const choice = choices().find(entry => entry.id === item.id)
            return choice && choice.presetVersion === item.presetVersion ? daemon.dispatch(choice.command) : warn("Timer or preset changed. Search again.")
        }
        case "startTimer": {
            const input = typeof item.query === "string" ? Launcher.parseLauncherQuery(item.query) : null
            if (input?.kind === "timer")
                daemon.startTimer(input.durationMs, input.label)
        }
        }
    }
}
