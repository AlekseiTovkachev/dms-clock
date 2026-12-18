import { formatOvertimeDuration, formatTimerDuration, getTimerOvertimeMs, getTimerProgress, getTimerRemainingMs, parseTimerDurationMs, } from "./timers.mjs";
import { formatStopwatchDuration, getCurrentLapSplitMs, getStopwatchElapsedMs, } from "./stopwatch.mjs";
import { getPomodoroPhaseLabel, getPomodoroProgress, getPomodoroRemainingMs, getPomodoroSessionNumber, } from "./pomodoro.mjs";
import { formatAlarmTime, formatNextRingPreview, formatWeekdaySummary, getNextUpcomingAlarm, } from "./alarms.mjs";
import { computeWorldClockDisplay, getLocalOffsetMinutes, resolveUse24HourClock, } from "./worldClock.mjs";
const MAX_IPC_TIMER_DURATION_MS = (99 * 3600 + 59 * 60 + 59) * 1000;
export const IPC_COMMANDS = [
    "openTab",
    "timerStart",
    "timerPauseAll",
    "stopwatchToggle",
    "stopwatchLap",
    "stopwatchReset",
    "pomodoroToggle",
    "pomodoroSkip",
    "snooze",
    "dismiss",
    "dismissAll",
    "status",
];
export function parseIpcSubTab(raw) {
    if (typeof raw !== "string") {
        return null;
    }
    const normalized = raw.trim().toLowerCase();
    if (normalized === "alarm") {
        return "alarm";
    }
    if (normalized === "world" || normalized === "worldclock") {
        return "worldClock";
    }
    if (normalized === "timer") {
        return "timer";
    }
    if (normalized === "stopwatch") {
        return "stopwatch";
    }
    if (normalized === "pomodoro") {
        return "pomodoro";
    }
    return null;
}
function parseIpcTimerDurationMs(raw) {
    if (raw === undefined || raw === null) {
        return {
            durationMs: null,
            error: "timerStart requires a positive duration in seconds (e.g. 300, 5m, or 05:00)",
        };
    }
    let durationMs = null;
    if (typeof raw === "number") {
        if (isFinite(raw) && raw > 0 && Math.floor(raw) === raw) {
            durationMs = raw * 1000;
        }
    }
    else if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed.length === 0) {
            return {
                durationMs: null,
                error: "timerStart requires a positive duration in seconds (e.g. 300, 5m, or 05:00)",
            };
        }
        durationMs = parseTimerDurationMs(trimmed);
    }
    if (durationMs === null || !isFinite(durationMs) || durationMs <= 0) {
        return {
            durationMs: null,
            error: "Invalid timer duration '" +
                String(raw) +
                "'. Expected positive seconds (e.g. 300) or duration (e.g. 5m, 05:00)",
        };
    }
    if (durationMs > MAX_IPC_TIMER_DURATION_MS) {
        return {
            durationMs: null,
            error: "Timer duration '" + String(raw) + "' exceeds maximum (99:59:59)",
        };
    }
    return { durationMs: durationMs, error: null };
}
function getAlertPriorityRank(sourceType) {
    if (sourceType === "alarm") {
        return 0;
    }
    if (sourceType === "timer") {
        return 1;
    }
    return 2;
}
function selectPrimaryAlert(alerts, sourceFilter) {
    let best = null;
    for (let i = 0; i < alerts.length; i++) {
        const alert = alerts[i];
        if (!alert) {
            continue;
        }
        if (sourceFilter && alert.sourceType !== sourceFilter) {
            continue;
        }
        if (!best) {
            best = alert;
            continue;
        }
        const rankDiff = getAlertPriorityRank(alert.sourceType) - getAlertPriorityRank(best.sourceType);
        if (rankDiff < 0) {
            best = alert;
            continue;
        }
        if (rankDiff === 0 && alert.startedAtMs < best.startedAtMs) {
            best = alert;
        }
    }
    return best;
}
function errorResult(engine, nowMs, message) {
    return {
        ok: false,
        response: "ERROR: " + message,
        snapshot: engine.getSnapshot(nowMs),
        effects: [],
    };
}
function okResult(action, message) {
    return {
        ok: true,
        response: message,
        snapshot: action.snapshot,
        effects: action.effects,
    };
}
export function buildIpcStatusPayload(snapshot, nowMs, systemUse24Hour) {
    const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : snapshot.nowMs;
    const effectiveUse24Hour = resolveUse24HourClock(snapshot.settings.timeFormatOverride, systemUse24Hour !== false);
    // 1. Ringing alerts
    const ringingAlerts = [];
    for (let i = 0; i < snapshot.ringingAlerts.length; i++) {
        const alert = snapshot.ringingAlerts[i];
        if (!alert) {
            continue;
        }
        ringingAlerts.push({
            id: alert.id,
            sourceType: alert.sourceType,
            sourceId: alert.sourceId,
            label: alert.label,
            startedAtMs: alert.startedAtMs,
            autoStopAtMs: alert.autoStopAtMs,
            ringMode: alert.ringMode,
            urgency: alert.urgency,
            bypassDnd: alert.bypassDnd,
        });
    }
    // 2. Timers
    let runningCount = 0;
    let pausedCount = 0;
    let ringingCount = 0;
    const timerItems = [];
    const overtimeEnabled = snapshot.settings.timerOvertimeEnabled !== false;
    for (let i = 0; i < snapshot.state.timers.length; i++) {
        const timer = snapshot.state.timers[i];
        if (!timer) {
            continue;
        }
        if (timer.status === "running") {
            runningCount += 1;
        }
        else if (timer.status === "paused") {
            pausedCount += 1;
        }
        else if (timer.status === "ringing") {
            ringingCount += 1;
        }
        const remainingMs = getTimerRemainingMs(timer, effectiveNow);
        const overtimeMs = getTimerOvertimeMs(timer, effectiveNow, overtimeEnabled);
        timerItems.push({
            id: timer.id,
            label: timer.label,
            status: timer.status,
            durationMs: timer.durationMs,
            remainingMs: remainingMs,
            overtimeMs: overtimeMs,
            formattedRemaining: formatTimerDuration(remainingMs),
            formattedOvertime: overtimeMs > 0 ? formatOvertimeDuration(overtimeMs) : "",
            progress: getTimerProgress(timer, effectiveNow),
            endAtMs: timer.endAtMs,
            expiredAtMs: timer.expiredAtMs,
        });
    }
    // 3. Stopwatch
    const sw = snapshot.state.stopwatch;
    const elapsedMs = getStopwatchElapsedMs(sw, effectiveNow);
    const currentLapSplitMs = getCurrentLapSplitMs(sw, effectiveNow);
    // 4. Pomodoro
    const pomo = snapshot.state.pomodoro;
    const pomoRemainingMs = getPomodoroRemainingMs(pomo, effectiveNow);
    // 5. Alarms & next upcoming alarm
    let enabledCount = 0;
    let snoozedCount = 0;
    for (let i = 0; i < snapshot.state.alarms.length; i++) {
        const alarm = snapshot.state.alarms[i];
        if (!alarm) {
            continue;
        }
        if (alarm.enabled) {
            enabledCount += 1;
        }
        if (typeof alarm.snoozeUntilMs === "number" && isFinite(alarm.snoozeUntilMs)) {
            snoozedCount += 1;
        }
    }
    const upcoming = getNextUpcomingAlarm(snapshot.state.alarms, effectiveNow);
    let nextAlarm = null;
    if (upcoming) {
        const timeDisplay = formatAlarmTime(upcoming.alarm.hour, upcoming.alarm.minute, effectiveUse24Hour);
        const preview = formatNextRingPreview(upcoming.alarm, effectiveNow, effectiveUse24Hour);
        nextAlarm = {
            id: upcoming.alarm.id,
            label: upcoming.alarm.label,
            hour: upcoming.alarm.hour,
            minute: upcoming.alarm.minute,
            displayTime: timeDisplay.displayTime,
            weekdays: upcoming.alarm.weekdays.slice(),
            weekdaySummary: formatWeekdaySummary(upcoming.alarm.weekdays),
            nextRingMs: upcoming.nextRingMs,
            relativeLabel: preview ? preview.relativeLabel : "",
            isSnoozed: upcoming.isSnoozed,
        };
    }
    // 6. World clocks
    const localOffsetMinutes = getLocalOffsetMinutes(effectiveNow);
    const worldClocks = [];
    for (let i = 0; i < snapshot.state.worldClocks.length; i++) {
        const city = snapshot.state.worldClocks[i];
        if (!city) {
            continue;
        }
        worldClocks.push(computeWorldClockDisplay(city, effectiveNow, localOffsetMinutes, effectiveUse24Hour));
    }
    return {
        pluginId: "dmsClock",
        nowMs: effectiveNow,
        activeSubTab: snapshot.activeSubTab,
        visibleSubTabs: snapshot.visibleSubTabs.slice(),
        hasActiveWork: snapshot.hasActiveWork,
        barVisible: snapshot.barVisible,
        use24Hour: effectiveUse24Hour,
        ringingAlerts: ringingAlerts,
        timers: {
            total: timerItems.length,
            runningCount: runningCount,
            pausedCount: pausedCount,
            ringingCount: ringingCount,
            items: timerItems,
        },
        stopwatch: {
            running: sw.running,
            elapsedMs: elapsedMs,
            formatted: formatStopwatchDuration(elapsedMs),
            currentLapSplitMs: currentLapSplitMs,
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
            progress: getPomodoroProgress(pomo, effectiveNow),
            completedWorkSessions: pomo.completedWorkSessions,
            sessionNumber: getPomodoroSessionNumber(pomo, snapshot.settings),
            sessionsPerCycle: snapshot.settings.pomodoroSessionsPerCycle,
            autoAdvance: snapshot.settings.pomodoroAutoAdvance,
            autoDnd: snapshot.settings.pomodoroAutoDnd,
        },
        alarms: {
            total: snapshot.state.alarms.length,
            enabledCount: enabledCount,
            snoozedCount: snoozedCount,
        },
        nextAlarm: nextAlarm,
        worldClocks: worldClocks,
    };
}
export function executeIpcCommand(engine, command, args, nowMs, use24Hour) {
    const cmdName = typeof command === "string" ? command.trim() : "";
    if (cmdName === "openTab") {
        const rawTab = args.length > 0 ? args[0] : undefined;
        const isEmpty = rawTab === undefined ||
            rawTab === null ||
            (typeof rawTab === "string" && rawTab.trim().length === 0);
        if (isEmpty) {
            const action = engine.dispatch({ type: "openTab" }, nowMs);
            return okResult(action, "OK: opened " + action.snapshot.activeSubTab);
        }
        const parsedTab = parseIpcSubTab(rawTab);
        if (parsedTab === null) {
            return errorResult(engine, nowMs, "Unknown tab '" +
                String(rawTab) +
                "'. Valid tabs: alarm, world, timer, stopwatch, pomodoro");
        }
        const currentSnap = engine.getSnapshot(nowMs);
        if (currentSnap.visibleSubTabs.indexOf(parsedTab) === -1) {
            return errorResult(engine, nowMs, "Tab '" + parsedTab + "' is currently hidden in settings");
        }
        const action = engine.dispatch({ type: "openTab", subTab: parsedTab }, nowMs);
        return okResult(action, "OK: opened " + action.snapshot.activeSubTab);
    }
    if (cmdName === "timerStart") {
        const rawDuration = args.length > 0 ? args[0] : undefined;
        const parsed = parseIpcTimerDurationMs(rawDuration);
        if (parsed.durationMs === null) {
            return errorResult(engine, nowMs, parsed.error || "Invalid timer duration");
        }
        const rawLabel = args.length > 1 ? args[1] : undefined;
        const label = typeof rawLabel === "string" ? rawLabel.trim() : "";
        const action = engine.dispatch({ type: "startTimer", durationMs: parsed.durationMs, label: label }, nowMs);
        const formatted = formatTimerDuration(parsed.durationMs);
        const suffix = label.length > 0 ? " - " + label : "";
        return okResult(action, "OK: timer started (" + formatted + suffix + ")");
    }
    if (cmdName === "timerPauseAll") {
        const beforeSnap = engine.getSnapshot(nowMs);
        let runningCount = 0;
        for (let i = 0; i < beforeSnap.state.timers.length; i++) {
            const timer = beforeSnap.state.timers[i];
            if (timer && timer.status === "running") {
                runningCount += 1;
            }
        }
        const action = engine.dispatch({ type: "pauseAllTimers" }, nowMs);
        if (runningCount === 0) {
            return okResult(action, "OK: no running timers to pause");
        }
        return okResult(action, "OK: paused " + String(runningCount) + (runningCount === 1 ? " timer" : " timers"));
    }
    if (cmdName === "stopwatchToggle") {
        const action = engine.dispatch({ type: "stopwatchToggle" }, nowMs);
        return okResult(action, action.snapshot.state.stopwatch.running
            ? "OK: stopwatch running"
            : "OK: stopwatch paused");
    }
    if (cmdName === "stopwatchLap") {
        const beforeSnap = engine.getSnapshot(nowMs);
        if (!beforeSnap.state.stopwatch.running) {
            return errorResult(engine, nowMs, "Stopwatch is not running");
        }
        const action = engine.dispatch({ type: "stopwatchLap" }, nowMs);
        const laps = action.snapshot.state.stopwatch.laps;
        const latest = laps.length > 0 ? laps[laps.length - 1] : null;
        const formattedSplit = latest ? " (" + formatStopwatchDuration(latest.splitMs) + ")" : "";
        return okResult(action, "OK: lap " + String(laps.length) + " recorded" + formattedSplit);
    }
    if (cmdName === "stopwatchReset") {
        const action = engine.dispatch({ type: "stopwatchReset" }, nowMs);
        return okResult(action, "OK: stopwatch reset");
    }
    if (cmdName === "pomodoroToggle") {
        const action = engine.dispatch({ type: "pomodoroToggle" }, nowMs);
        const pomo = action.snapshot.state.pomodoro;
        const phaseLabel = getPomodoroPhaseLabel(pomo.phase);
        return okResult(action, pomo.status === "running"
            ? "OK: pomodoro running (" + phaseLabel + ")"
            : "OK: pomodoro paused (" + phaseLabel + ")");
    }
    if (cmdName === "pomodoroSkip") {
        const action = engine.dispatch({ type: "pomodoroSkip" }, nowMs);
        const phaseLabel = getPomodoroPhaseLabel(action.snapshot.state.pomodoro.phase);
        return okResult(action, "OK: pomodoro skipped to " + phaseLabel);
    }
    if (cmdName === "snooze") {
        const snap = engine.getSnapshot(nowMs);
        const alarmAlert = selectPrimaryAlert(snap.ringingAlerts, "alarm");
        if (!alarmAlert) {
            return errorResult(engine, nowMs, "No ringing alarm to snooze");
        }
        const action = engine.dispatch({ type: "snoozeAlarm", id: alarmAlert.sourceId }, nowMs);
        const mins = action.snapshot.settings.snoozeDurationMinutes;
        return okResult(action, "OK: snoozed alarm for " + String(mins) + "m");
    }
    if (cmdName === "dismiss") {
        const snap = engine.getSnapshot(nowMs);
        const primary = selectPrimaryAlert(snap.ringingAlerts);
        if (!primary) {
            return {
                ok: true,
                response: "OK: no active alerts to dismiss",
                snapshot: snap,
                effects: [],
            };
        }
        const action = engine.dispatch({ type: "dismissAlert", alertId: primary.id }, nowMs);
        const labelSuffix = primary.label ? " (" + primary.label + ")" : "";
        return okResult(action, "OK: dismissed " + primary.sourceType + " alert" + labelSuffix);
    }
    if (cmdName === "dismissAll") {
        const snap = engine.getSnapshot(nowMs);
        const count = snap.ringingAlerts.length;
        if (count === 0) {
            return {
                ok: true,
                response: "OK: no active alerts to dismiss",
                snapshot: snap,
                effects: [],
            };
        }
        const action = engine.dispatch({ type: "dismissAllAlerts" }, nowMs);
        return okResult(action, "OK: dismissed " + String(count) + (count === 1 ? " alert" : " alerts"));
    }
    if (cmdName === "status") {
        const snap = engine.getSnapshot(nowMs);
        const payload = buildIpcStatusPayload(snap, nowMs, use24Hour);
        return {
            ok: true,
            response: JSON.stringify(payload),
            snapshot: snap,
            effects: [],
        };
    }
    return errorResult(engine, nowMs, "Unknown IPC command '" +
        cmdName +
        "'. Valid commands: " +
        IPC_COMMANDS.join(", "));
}
