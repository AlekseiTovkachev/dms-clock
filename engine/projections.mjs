import { selectPrimaryAlert } from "./alerts.mjs";
import { resolveVisibleSubTab } from "./settings.mjs";
import { formatAlarmTime, formatNextRingPreview, getNextUpcomingAlarm } from "./alarms.mjs";
import { formatStopwatchDuration, getStopwatchElapsedMs } from "./stopwatch.mjs";
import { getPomodoroPhaseLabel, getPomodoroProgress, getPomodoroRemainingMs, getPomodoroSessionNumber, } from "./pomodoro.mjs";
import { formatOvertimeDuration, formatTimerDuration, getTimerProgress, getTimerRemainingMs } from "./timers.mjs";
import { computeLocalClockDisplay, computeWorldClockDisplay, getLocalOffsetMinutes, resolveUse24HourClock, } from "./worldClock.mjs";
function formatShortLocalTime(localClock, use24Hour) {
    const parts = localClock.timeDigits.split(":");
    const hhmm = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : localClock.timeDigits;
    return use24Hour || !localClock.period ? hhmm : `${hhmm} ${localClock.period}`;
}
function findShortestTimer(timers, status, nowMs) {
    let best = null;
    let bestRem = 0;
    let count = 0;
    for (const timer of timers) {
        if (timer.status !== status)
            continue;
        count += 1;
        const rem = getTimerRemainingMs(timer, nowMs);
        if (!best ||
            rem < bestRem ||
            (rem === bestRem && (timer.durationMs < best.durationMs || (timer.durationMs === best.durationMs && timer.id < best.id)))) {
            best = timer;
            bestRem = rem;
        }
    }
    return best ? { timer: best, remainingMs: bestRem, count } : null;
}
function alertActions(alert) {
    const primary = {
        label: "Dismiss",
        icon: "notifications_off",
        danger: true,
        command: { type: "dismissAlert", alertId: alert.id },
    };
    if (alert.sourceType === "alarm") {
        return {
            primary,
            secondary: { label: "Snooze", icon: "snooze", command: { type: "handleAlertAction", alertId: alert.id, action: "snooze" } },
        };
    }
    if (alert.sourceType === "timer") {
        return {
            primary,
            secondary: { label: "+1 min", icon: "more_time", command: { type: "handleAlertAction", alertId: alert.id, action: "addMinute" } },
        };
    }
    return { primary, secondary: null };
}
function timerActions(timer) {
    return {
        primary: timer.status === "running"
            ? { label: "Pause", icon: "pause", command: { type: "pauseTimer", id: timer.id } }
            : { label: "Resume", icon: "play_arrow", command: { type: "resumeTimer", id: timer.id } },
        secondary: { label: "+1 min", icon: "more_time", command: { type: "addTimerMinute", id: timer.id } },
    };
}
function pomodoroActions(running) {
    return {
        primary: running
            ? { label: "Pause", icon: "pause", command: { type: "pomodoroPause" } }
            : { label: "Resume", icon: "play_arrow", command: { type: "pomodoroStart" } },
        secondary: { label: "Skip", icon: "skip_next", command: { type: "pomodoroSkip" } },
    };
}
function stopwatchActions(running) {
    return {
        primary: running
            ? { label: "Pause", icon: "pause", command: { type: "stopwatchPause" } }
            : { label: "Resume", icon: "play_arrow", command: { type: "stopwatchStart" } },
        secondary: running ? { label: "Lap", icon: "flag", command: { type: "stopwatchLap" } } : null,
    };
}
function buildAlertRow(alert, settings, now) {
    const { primary, secondary } = alertActions(alert);
    if (alert.sourceType === "alarm") {
        return {
            id: alert.id,
            sourceType: alert.sourceType,
            icon: "alarm",
            title: alert.label.trim() || "Alarm",
            subtitle: "Alarm ringing",
            primary,
            secondary,
        };
    }
    if (alert.sourceType === "timer") {
        const overtime = settings.timerOvertimeEnabled
            ? `Timer • ${formatOvertimeDuration(Math.max(0, now - alert.startedAtMs))}`
            : "Timer finished";
        return {
            id: alert.id,
            sourceType: alert.sourceType,
            icon: "hourglass_bottom",
            title: alert.label.trim() || "Timer",
            subtitle: overtime,
            primary,
            secondary,
        };
    }
    return {
        id: alert.id,
        sourceType: alert.sourceType,
        icon: "self_improvement",
        title: alert.label.trim() || "Pomodoro",
        subtitle: "Pomodoro complete",
        primary,
        secondary,
    };
}
function buildQuickItems(state, settings, now, use24Hour, primaryKey, tr) {
    const items = [];
    for (const alert of state.activeAlerts) {
        const rawTab = alert.sourceType === "alarm" ? "alarm" : alert.sourceType === "timer" ? "timer" : "pomodoro";
        const { primary, secondary } = alertActions(alert);
        items.push({
            id: `alert:${alert.id}`,
            title: alert.label.trim() || (alert.sourceType === "alarm" ? "Alarm" : alert.sourceType === "timer" ? "Timer" : "Pomodoro"),
            time: tr("Ringing"),
            isRinging: true,
            isPaused: false,
            targetSubTab: resolveVisibleSubTab(rawTab, settings),
            primary,
            secondary,
        });
    }
    for (const timer of state.timers) {
        if (timer.status !== "running" && timer.status !== "paused")
            continue;
        const { primary, secondary } = timerActions(timer);
        items.push({
            id: `timer:${timer.id}`,
            title: timer.label.trim() || "Timer",
            time: formatTimerDuration(getTimerRemainingMs(timer, now)),
            isRinging: false,
            isPaused: timer.status === "paused",
            targetSubTab: "timer",
            primary,
            secondary,
        });
    }
    if (state.pomodoro.status === "running" || state.pomodoro.status === "paused") {
        const running = state.pomodoro.status === "running";
        const { primary, secondary } = pomodoroActions(running);
        items.push({
            id: "pomodoro",
            title: tr(getPomodoroPhaseLabel(state.pomodoro.phase)),
            time: formatTimerDuration(getPomodoroRemainingMs(state.pomodoro, now)),
            isRinging: false,
            isPaused: !running,
            targetSubTab: resolveVisibleSubTab("pomodoro", settings),
            primary,
            secondary,
        });
    }
    const sw = state.stopwatch;
    if (sw.running || sw.accumulatedMs > 0 || sw.laps.length > 0) {
        const { primary, secondary } = stopwatchActions(sw.running);
        items.push({
            id: "stopwatch",
            title: "Stopwatch",
            time: formatStopwatchDuration(getStopwatchElapsedMs(sw, now), { precision: "seconds" }),
            isRinging: false,
            isPaused: !sw.running,
            targetSubTab: "stopwatch",
            primary,
            secondary,
        });
    }
    for (const alarm of state.alarms) {
        if (typeof alarm.snoozeUntilMs !== "number" || !isFinite(alarm.snoozeUntilMs))
            continue;
        const target = new Date(alarm.snoozeUntilMs);
        items.push({
            id: `alarm:${alarm.id}`,
            title: alarm.label.trim() || "Snoozed Alarm",
            time: formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime,
            isRinging: false,
            isPaused: false,
            targetSubTab: "alarm",
            primary: { label: "Cancel Snooze", icon: "alarm_off", command: { type: "cancelAlarmSnooze", id: alarm.id } },
            secondary: null,
        });
    }
    if (primaryKey) {
        const idx = items.findIndex((item) => item.id === primaryKey);
        if (idx > 0)
            items.unshift(...items.splice(idx, 1));
    }
    return items;
}
export function computeSurfaceProjection(state, settings, nowMs, systemUse24Hour, options) {
    var _a, _b;
    const tr = (_a = options === null || options === void 0 ? void 0 : options.translate) !== null && _a !== void 0 ? _a : ((text) => text);
    const now = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now();
    const use24Hour = resolveUse24HourClock(settings.timeFormatOverride, systemUse24Hour !== undefined ? systemUse24Hour : true);
    const localOffset = typeof (options === null || options === void 0 ? void 0 : options.localOffsetMinutes) === "number" && isFinite(options.localOffsetMinutes)
        ? options.localOffsetMinutes
        : getLocalOffsetMinutes(now);
    const localClock = computeLocalClockDisplay(now, localOffset, (_b = options === null || options === void 0 ? void 0 : options.localTimezoneAbbr) !== null && _b !== void 0 ? _b : "", use24Hour);
    const worldClocks = state.worldClocks.map((c) => computeWorldClockDisplay(c, now, localOffset, use24Hour));
    const shortLocalTime = formatShortLocalTime(localClock, use24Hour);
    const ringingRows = state.activeAlerts.map((a) => buildAlertRow(a, settings, now));
    const finish = (patch, primaryKey = null) => (Object.assign({ isRinging: false, isActive: false, isPaused: false, progress: -1, alertId: null, alertSourceType: null, ringingCount: state.activeAlerts.length, timerId: null, runningTimerCount: 0, alarmId: null, alarmIsSnoozed: false, nextRingMs: null, pomodoroPhase: null, pomodoroPhaseLabel: "", pomodoroSessionNumber: 0, pomodoroSessionsPerCycle: settings.pomodoroSessionsPerCycle, stopwatchLapCount: state.stopwatch.laps.length, remainingMs: null, elapsedMs: null, primaryAction: null, secondaryAction: null, quickItems: buildQuickItems(state, settings, now, use24Hour, primaryKey, tr), ringingRows,
        localClock,
        worldClocks }, patch));
    // Tier 1: Ringing alert
    const primaryAlert = selectPrimaryAlert(state.activeAlerts);
    if (primaryAlert) {
        const extra = state.activeAlerts.length - 1;
        const { primary, secondary } = alertActions(primaryAlert);
        let rawTab = "pomodoro";
        let defaultTitle = "Pomodoro";
        let statusLabel = "Pomodoro complete";
        let text = "00:00";
        let timerId = null;
        let alarmId = null;
        let elapsedMs = null;
        if (primaryAlert.sourceType === "alarm") {
            rawTab = "alarm";
            defaultTitle = "Alarm";
            statusLabel = "Alarm ringing";
            alarmId = primaryAlert.sourceId;
            const alarm = state.alarms.find((a) => a.id === primaryAlert.sourceId);
            text = alarm ? formatAlarmTime(alarm.hour, alarm.minute, use24Hour).displayTime : "Alarm";
        }
        else if (primaryAlert.sourceType === "timer") {
            rawTab = "timer";
            defaultTitle = "Timer";
            statusLabel = "Timer finished";
            timerId = primaryAlert.sourceId;
            elapsedMs = Math.max(0, now - primaryAlert.startedAtMs);
            text = settings.timerOvertimeEnabled ? formatOvertimeDuration(elapsedMs) : "00:00";
        }
        return finish({
            kind: "ringing",
            targetSubTab: resolveVisibleSubTab(rawTab, settings),
            icon: "notifications_active",
            title: primaryAlert.label.trim() || defaultTitle,
            subtitle: extra > 0 ? `${statusLabel} · +${extra} more` : statusLabel,
            primaryText: text,
            compactText: text,
            isRinging: true,
            isActive: true,
            progress: 1,
            alertId: primaryAlert.id,
            alertSourceType: primaryAlert.sourceType,
            timerId,
            alarmId,
            elapsedMs,
            primaryAction: primary,
            secondaryAction: secondary,
        }, `alert:${primaryAlert.id}`);
    }
    // Tier 2: Shortest running timer
    const shortestRunning = findShortestTimer(state.timers, "running", now);
    if (shortestRunning) {
        const time = formatTimerDuration(shortestRunning.remainingMs);
        const extra = shortestRunning.count - 1;
        const { primary, secondary } = timerActions(shortestRunning.timer);
        return finish({
            kind: "timer",
            targetSubTab: "timer",
            icon: "hourglass_bottom",
            title: shortestRunning.timer.label.trim() || "Timer",
            subtitle: extra > 0 ? `Running · +${extra} more` : "Running",
            primaryText: time,
            compactText: time,
            isActive: true,
            progress: getTimerProgress(shortestRunning.timer, now),
            timerId: shortestRunning.timer.id,
            runningTimerCount: shortestRunning.count,
            remainingMs: shortestRunning.remainingMs,
            primaryAction: primary,
            secondaryAction: secondary,
        }, `timer:${shortestRunning.timer.id}`);
    }
    // Tier 3: Active Pomodoro
    if (state.pomodoro.status === "running" || state.pomodoro.status === "ringing") {
        const remainingMs = getPomodoroRemainingMs(state.pomodoro, now);
        const phaseLabel = tr(getPomodoroPhaseLabel(state.pomodoro.phase));
        const sessionNumber = getPomodoroSessionNumber(state.pomodoro, settings);
        const time = formatTimerDuration(remainingMs);
        const { primary, secondary } = pomodoroActions(true);
        return finish({
            kind: "pomodoro",
            targetSubTab: resolveVisibleSubTab("pomodoro", settings),
            icon: "self_improvement",
            title: phaseLabel,
            subtitle: `Session ${sessionNumber} of ${settings.pomodoroSessionsPerCycle}`,
            primaryText: time,
            compactText: time,
            isActive: true,
            progress: getPomodoroProgress(state.pomodoro, now),
            pomodoroPhase: state.pomodoro.phase,
            pomodoroPhaseLabel: phaseLabel,
            pomodoroSessionNumber: sessionNumber,
            remainingMs,
            primaryAction: primary,
            secondaryAction: secondary,
        }, "pomodoro");
    }
    // Tier 4: Running stopwatch
    if (state.stopwatch.running) {
        const elapsedMs = getStopwatchElapsedMs(state.stopwatch, now);
        const laps = state.stopwatch.laps.length;
        const { primary, secondary } = stopwatchActions(true);
        return finish({
            kind: "stopwatch",
            targetSubTab: "stopwatch",
            icon: "timer",
            title: "Stopwatch",
            subtitle: laps === 0 ? "Running" : `Running · ${laps} ${laps === 1 ? "lap" : "laps"}`,
            primaryText: formatStopwatchDuration(elapsedMs, { precision: "centis" }),
            compactText: formatStopwatchDuration(elapsedMs, { precision: "seconds" }),
            isActive: true,
            elapsedMs,
            primaryAction: primary,
            secondaryAction: secondary,
        }, "stopwatch");
    }
    // Tier 5: Snoozed alarm (actively counting down to re-ring)
    const snoozed = getNextUpcomingAlarm(state.alarms.filter(a => a.snoozeUntilMs !== null), now);
    if (snoozed === null || snoozed === void 0 ? void 0 : snoozed.isSnoozed) {
        const target = new Date(snoozed.nextRingMs);
        const time = formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime;
        const preview = formatNextRingPreview(snoozed.alarm, now, use24Hour, tr);
        return finish({
            kind: "alarm",
            targetSubTab: "alarm",
            icon: "snooze",
            title: snoozed.alarm.label.trim() || "Snoozed Alarm",
            subtitle: preview ? preview.summary : time,
            primaryText: time,
            compactText: time,
            isActive: true,
            alarmId: snoozed.alarm.id,
            alarmIsSnoozed: true,
            nextRingMs: snoozed.nextRingMs,
            primaryAction: {
                label: "Cancel Snooze",
                icon: "alarm_off",
                command: { type: "cancelAlarmSnooze", id: snoozed.alarm.id },
            },
        }, `alarm:${snoozed.alarm.id}`);
    }
    // Tier 6: Paused work (shortest paused timer > paused Pomodoro > paused Stopwatch)
    const shortestPaused = findShortestTimer(state.timers, "paused", now);
    if (shortestPaused) {
        const time = formatTimerDuration(shortestPaused.remainingMs);
        const { primary, secondary } = timerActions(shortestPaused.timer);
        return finish({
            kind: "timer",
            targetSubTab: "timer",
            icon: "pause",
            title: shortestPaused.timer.label.trim() || "Timer",
            subtitle: "Paused",
            primaryText: time,
            compactText: time,
            isPaused: true,
            progress: getTimerProgress(shortestPaused.timer, now),
            timerId: shortestPaused.timer.id,
            remainingMs: shortestPaused.remainingMs,
            primaryAction: primary,
            secondaryAction: secondary,
        }, `timer:${shortestPaused.timer.id}`);
    }
    if (state.pomodoro.status === "paused") {
        const remainingMs = getPomodoroRemainingMs(state.pomodoro, now);
        const phaseLabel = tr(getPomodoroPhaseLabel(state.pomodoro.phase));
        const sessionNumber = getPomodoroSessionNumber(state.pomodoro, settings);
        const time = formatTimerDuration(remainingMs);
        const { primary, secondary } = pomodoroActions(false);
        return finish({
            kind: "pomodoro",
            targetSubTab: resolveVisibleSubTab("pomodoro", settings),
            icon: "pause",
            title: phaseLabel,
            subtitle: "Paused",
            primaryText: time,
            compactText: time,
            isPaused: true,
            progress: getPomodoroProgress(state.pomodoro, now),
            pomodoroPhase: state.pomodoro.phase,
            pomodoroPhaseLabel: phaseLabel,
            pomodoroSessionNumber: sessionNumber,
            remainingMs,
            primaryAction: primary,
            secondaryAction: secondary,
        }, "pomodoro");
    }
    if (state.stopwatch.accumulatedMs > 0 || state.stopwatch.laps.length > 0) {
        const elapsedMs = getStopwatchElapsedMs(state.stopwatch, now);
        const laps = state.stopwatch.laps.length;
        const { primary, secondary } = stopwatchActions(false);
        return finish({
            kind: "stopwatch",
            targetSubTab: "stopwatch",
            icon: "pause",
            title: "Stopwatch",
            subtitle: laps === 0 ? "Paused" : `Paused · ${laps} ${laps === 1 ? "lap" : "laps"}`,
            primaryText: formatStopwatchDuration(elapsedMs, { precision: "centis" }),
            compactText: formatStopwatchDuration(elapsedMs, { precision: "seconds" }),
            isPaused: true,
            elapsedMs,
            primaryAction: primary,
            secondaryAction: secondary,
        }, "stopwatch");
    }
    // Tier 7: Next upcoming scheduled alarm
    const upcoming = getNextUpcomingAlarm(state.alarms, now);
    if (upcoming) {
        const target = new Date(upcoming.nextRingMs);
        const time = formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime;
        const preview = formatNextRingPreview(upcoming.alarm, now, use24Hour, tr);
        return finish({
            kind: "alarm",
            targetSubTab: "alarm",
            icon: "alarm",
            title: upcoming.alarm.label.trim() || "Next Alarm",
            subtitle: preview ? preview.summary : time,
            primaryText: time,
            compactText: time,
            alarmId: upcoming.alarm.id,
            nextRingMs: upcoming.nextRingMs,
        });
    }
    // Tier 8: World clocks / Local time fallback
    return finish({
        kind: "worldClock",
        targetSubTab: resolveVisibleSubTab("worldClock", settings),
        icon: worldClocks.length > 0 ? "public" : "schedule",
        title: worldClocks.length > 0 ? "World Clock" : "Local Time",
        subtitle: localClock.abbr ? `${localClock.dateLabel} · ${localClock.abbr}` : localClock.dateLabel,
        primaryText: shortLocalTime,
        compactText: shortLocalTime,
    });
}
