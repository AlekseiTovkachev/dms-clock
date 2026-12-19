import { selectPrimaryAlert } from "./alerts.mjs";
import { formatOvertimeDuration, formatTimerDuration, getTimerOvertimeMs, getTimerProgress, getTimerRemainingMs, parseTimerDurationMs, } from "./timers.mjs";
import { formatStopwatchDuration, getCurrentLapSplitMs, getStopwatchElapsedMs } from "./stopwatch.mjs";
import { getPomodoroPhaseLabel, getPomodoroProgress, getPomodoroRemainingMs, getPomodoroSessionNumber, } from "./pomodoro.mjs";
import { formatAlarmTime, formatNextRingPreview, formatWeekdaySummary, getNextUpcomingAlarm } from "./alarms.mjs";
import { computeWorldClockDisplay, getLocalOffsetMinutes, resolveUse24HourClock } from "./worldClock.mjs";
const MAX_IPC_TIMER_DURATION_MS = (99 * 3600 + 59 * 60 + 59) * 1000;
export const IPC_COMMANDS = [
    "openTab", "timerStart", "timerPauseAll", "stopwatchToggle", "stopwatchLap",
    "stopwatchReset", "pomodoroToggle", "pomodoroSkip", "snooze", "dismiss", "dismissAll", "status",
];
const SUB_TAB_ALIASES = {
    alarm: "alarm",
    world: "worldClock",
    worldclock: "worldClock",
    timer: "timer",
    stopwatch: "stopwatch",
    pomodoro: "pomodoro",
};
export const parseIpcSubTab = (raw) => { var _a; return typeof raw === "string" ? ((_a = SUB_TAB_ALIASES[raw.trim().toLowerCase()]) !== null && _a !== void 0 ? _a : null) : null; };
function parseIpcTimerDurationMs(raw) {
    const requiredMsg = "timerStart requires a positive duration in seconds (e.g. 300, 5m, or 05:00)";
    if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) {
        return { durationMs: null, error: requiredMsg };
    }
    const durationMs = typeof raw === "number"
        ? (isFinite(raw) && raw > 0 && Math.floor(raw) === raw ? raw * 1000 : null)
        : typeof raw === "string"
            ? parseTimerDurationMs(raw.trim())
            : null;
    if (durationMs === null || !isFinite(durationMs) || durationMs <= 0) {
        return { durationMs: null, error: `Invalid timer duration '${String(raw)}'. Expected positive seconds (e.g. 300) or duration (e.g. 5m, 05:00)` };
    }
    if (durationMs > MAX_IPC_TIMER_DURATION_MS) {
        return { durationMs: null, error: `Timer duration '${String(raw)}' exceeds maximum (99:59:59)` };
    }
    return { durationMs, error: null };
}
const err = (engine, nowMs, message) => ({
    ok: false, response: "ERROR: " + message, snapshot: engine.getSnapshot(nowMs), effects: [],
});
const ok = (action, response) => ({
    ok: true, response, snapshot: action.snapshot, effects: action.effects,
});
export function buildIpcStatusPayload(snapshot, nowMs, systemUse24Hour) {
    const now = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : snapshot.nowMs;
    const use24Hour = resolveUse24HourClock(snapshot.settings.timeFormatOverride, systemUse24Hour !== false);
    const overtimeEnabled = snapshot.settings.timerOvertimeEnabled !== false;
    const timerItems = snapshot.state.timers.map((timer) => {
        const remainingMs = getTimerRemainingMs(timer, now);
        const overtimeMs = getTimerOvertimeMs(timer, now, overtimeEnabled);
        return {
            id: timer.id,
            label: timer.label,
            status: timer.status,
            durationMs: timer.durationMs,
            remainingMs,
            overtimeMs,
            formattedRemaining: formatTimerDuration(remainingMs),
            formattedOvertime: overtimeMs > 0 ? formatOvertimeDuration(overtimeMs) : "",
            progress: getTimerProgress(timer, now),
            endAtMs: timer.endAtMs,
            expiredAtMs: timer.expiredAtMs,
        };
    });
    const sw = snapshot.state.stopwatch;
    const elapsedMs = getStopwatchElapsedMs(sw, now);
    const pomo = snapshot.state.pomodoro;
    const pomoRemainingMs = getPomodoroRemainingMs(pomo, now);
    const upcoming = getNextUpcomingAlarm(snapshot.state.alarms, now);
    let nextAlarm = null;
    if (upcoming) {
        const preview = formatNextRingPreview(upcoming.alarm, now, use24Hour);
        nextAlarm = {
            id: upcoming.alarm.id,
            label: upcoming.alarm.label,
            hour: upcoming.alarm.hour,
            minute: upcoming.alarm.minute,
            displayTime: formatAlarmTime(upcoming.alarm.hour, upcoming.alarm.minute, use24Hour).displayTime,
            weekdays: upcoming.alarm.weekdays.slice(),
            weekdaySummary: formatWeekdaySummary(upcoming.alarm.weekdays),
            nextRingMs: upcoming.nextRingMs,
            relativeLabel: preview ? preview.relativeLabel : "",
            isSnoozed: upcoming.isSnoozed,
        };
    }
    const localOffset = getLocalOffsetMinutes(now);
    return {
        pluginId: "dmsClock",
        nowMs: now,
        activeSubTab: snapshot.activeSubTab,
        visibleSubTabs: snapshot.visibleSubTabs.slice(),
        hasActiveWork: snapshot.hasActiveWork,
        barVisible: snapshot.barVisible,
        use24Hour,
        ringingAlerts: snapshot.ringingAlerts.map(({ id, sourceType, sourceId, label, startedAtMs, autoStopAtMs, ringMode, urgency, bypassDnd }) => ({
            id, sourceType, sourceId, label, startedAtMs, autoStopAtMs, ringMode, urgency, bypassDnd,
        })),
        timers: {
            total: timerItems.length,
            runningCount: timerItems.filter((t) => t.status === "running").length,
            pausedCount: timerItems.filter((t) => t.status === "paused").length,
            ringingCount: timerItems.filter((t) => t.status === "ringing").length,
            items: timerItems,
        },
        stopwatch: {
            running: sw.running,
            elapsedMs,
            formatted: formatStopwatchDuration(elapsedMs),
            currentLapSplitMs: getCurrentLapSplitMs(sw, now),
            lapCount: sw.laps.length,
            laps: sw.laps.slice(),
        },
        pomodoro: {
            phase: pomo.phase,
            phaseLabel: getPomodoroPhaseLabel(pomo.phase),
            status: pomo.status,
            durationMs: pomo.durationMs,
            remainingMs: pomoRemainingMs,
            formattedRemaining: formatTimerDuration(pomoRemainingMs),
            progress: getPomodoroProgress(pomo, now),
            completedWorkSessions: pomo.completedWorkSessions,
            sessionNumber: getPomodoroSessionNumber(pomo, snapshot.settings),
            sessionsPerCycle: snapshot.settings.pomodoroSessionsPerCycle,
            autoAdvance: snapshot.settings.pomodoroAutoAdvance,
            autoDnd: snapshot.settings.pomodoroAutoDnd,
        },
        alarms: {
            total: snapshot.state.alarms.length,
            enabledCount: snapshot.state.alarms.filter((a) => a.enabled).length,
            snoozedCount: snapshot.state.alarms.filter((a) => typeof a.snoozeUntilMs === "number" && isFinite(a.snoozeUntilMs)).length,
        },
        nextAlarm,
        worldClocks: snapshot.state.worldClocks.map((c) => computeWorldClockDisplay(c, now, localOffset, use24Hour)),
    };
}
export function executeIpcCommand(engine, command, args, nowMs, use24Hour) {
    const cmdName = typeof command === "string" ? command.trim() : "";
    switch (cmdName) {
        case "openTab": {
            const rawTab = args[0];
            if (rawTab === undefined || rawTab === null || (typeof rawTab === "string" && !rawTab.trim())) {
                const action = engine.dispatch({ type: "openTab" }, nowMs);
                return ok(action, `OK: opened ${action.snapshot.activeSubTab}`);
            }
            const parsedTab = parseIpcSubTab(rawTab);
            if (!parsedTab)
                return err(engine, nowMs, `Unknown tab '${String(rawTab)}'. Valid tabs: alarm, world, timer, stopwatch, pomodoro`);
            if (!engine.getSnapshot(nowMs).visibleSubTabs.includes(parsedTab)) {
                return err(engine, nowMs, `Tab '${parsedTab}' is currently hidden in settings`);
            }
            const action = engine.dispatch({ type: "openTab", subTab: parsedTab }, nowMs);
            return ok(action, `OK: opened ${action.snapshot.activeSubTab}`);
        }
        case "timerStart": {
            const parsed = parseIpcTimerDurationMs(args[0]);
            if (parsed.durationMs === null)
                return err(engine, nowMs, parsed.error || "Invalid timer duration");
            const label = typeof args[1] === "string" ? args[1].trim() : "";
            const action = engine.dispatch({ type: "startTimer", durationMs: parsed.durationMs, label }, nowMs);
            return ok(action, `OK: timer started (${formatTimerDuration(parsed.durationMs)}${label ? " - " + label : ""})`);
        }
        case "timerPauseAll": {
            const pausedBefore = new Set(engine.getSnapshot(nowMs).state.timers.filter((t) => t.status === "paused").map((t) => t.id));
            const action = engine.dispatch({ type: "pauseAllTimers" }, nowMs);
            const count = action.snapshot.state.timers.filter((t) => t.status === "paused" && !pausedBefore.has(t.id)).length;
            return ok(action, count === 0 ? "OK: no running timers to pause" : `OK: paused ${count} ${count === 1 ? "timer" : "timers"}`);
        }
        case "stopwatchToggle": {
            const action = engine.dispatch({ type: "stopwatchToggle" }, nowMs);
            return ok(action, action.snapshot.state.stopwatch.running ? "OK: stopwatch running" : "OK: stopwatch paused");
        }
        case "stopwatchLap": {
            if (!engine.getSnapshot(nowMs).state.stopwatch.running)
                return err(engine, nowMs, "Stopwatch is not running");
            const action = engine.dispatch({ type: "stopwatchLap" }, nowMs);
            const laps = action.snapshot.state.stopwatch.laps;
            const latest = laps[laps.length - 1];
            return ok(action, `OK: lap ${laps.length} recorded${latest ? ` (${formatStopwatchDuration(latest.splitMs)})` : ""}`);
        }
        case "stopwatchReset":
            return ok(engine.dispatch({ type: "stopwatchReset" }, nowMs), "OK: stopwatch reset");
        case "pomodoroToggle": {
            const action = engine.dispatch({ type: "pomodoroToggle" }, nowMs);
            const pomo = action.snapshot.state.pomodoro;
            return ok(action, `OK: pomodoro ${pomo.status === "running" ? "running" : "paused"} (${getPomodoroPhaseLabel(pomo.phase)})`);
        }
        case "pomodoroSkip": {
            const action = engine.dispatch({ type: "pomodoroSkip" }, nowMs);
            return ok(action, `OK: pomodoro skipped to ${getPomodoroPhaseLabel(action.snapshot.state.pomodoro.phase)}`);
        }
        case "snooze": {
            const alarmAlert = selectPrimaryAlert(engine.getSnapshot(nowMs).ringingAlerts, "alarm");
            if (!alarmAlert)
                return err(engine, nowMs, "No ringing alarm to snooze");
            const action = engine.dispatch({ type: "snoozeAlarm", id: alarmAlert.sourceId }, nowMs);
            return ok(action, `OK: snoozed alarm for ${action.snapshot.settings.snoozeDurationMinutes}m`);
        }
        case "dismiss": {
            const snap = engine.getSnapshot(nowMs);
            const primary = selectPrimaryAlert(snap.ringingAlerts);
            if (!primary)
                return { ok: true, response: "OK: no active alerts to dismiss", snapshot: snap, effects: [] };
            const action = engine.dispatch({ type: "dismissAlert", alertId: primary.id }, nowMs);
            return ok(action, `OK: dismissed ${primary.sourceType} alert${primary.label ? ` (${primary.label})` : ""}`);
        }
        case "dismissAll": {
            const snap = engine.getSnapshot(nowMs);
            const count = snap.ringingAlerts.length;
            if (count === 0)
                return { ok: true, response: "OK: no active alerts to dismiss", snapshot: snap, effects: [] };
            const action = engine.dispatch({ type: "dismissAllAlerts" }, nowMs);
            return ok(action, `OK: dismissed ${count} ${count === 1 ? "alert" : "alerts"}`);
        }
        case "status": {
            const snap = engine.getSnapshot(nowMs);
            return { ok: true, response: JSON.stringify(buildIpcStatusPayload(snap, nowMs, use24Hour)), snapshot: snap, effects: [] };
        }
        default:
            return err(engine, nowMs, `Unknown IPC command '${cmdName}'. Valid commands: ${IPC_COMMANDS.join(", ")}`);
    }
}
