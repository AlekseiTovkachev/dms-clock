import { resolveVisibleSubTab } from "./settings.mjs";
import { formatAlarmTime, formatNextRingPreview, getNextUpcomingAlarm, } from "./alarms.mjs";
import { formatStopwatchDuration, getStopwatchElapsedMs } from "./stopwatch.mjs";
import { getPomodoroPhaseLabel, getPomodoroProgress, getPomodoroRemainingMs, getPomodoroSessionNumber, } from "./pomodoro.mjs";
import { formatOvertimeDuration, formatTimerDuration, getTimerProgress, getTimerRemainingMs, } from "./timers.mjs";
import { computeLocalClockDisplay, computeWorldClockDisplay, getLocalOffsetMinutes, resolveUse24HourClock, } from "./worldClock.mjs";
function formatShortLocalTime(localClock, use24Hour) {
    const parts = localClock.timeDigits.split(":");
    const hhmm = parts.length >= 2 ? parts[0] + ":" + parts[1] : localClock.timeDigits;
    if (use24Hour || !localClock.period) {
        return hhmm;
    }
    return hhmm + " " + localClock.period;
}
function getAlertSourcePriority(sourceType) {
    if (sourceType === "alarm") {
        return 0;
    }
    if (sourceType === "timer") {
        return 1;
    }
    return 2;
}
function selectPrimaryRingingAlert(alerts) {
    let best = null;
    for (let i = 0; i < alerts.length; i++) {
        const alert = alerts[i];
        if (!alert) {
            continue;
        }
        if (!best) {
            best = alert;
            continue;
        }
        const rankDiff = getAlertSourcePriority(alert.sourceType) - getAlertSourcePriority(best.sourceType);
        if (rankDiff < 0) {
            best = alert;
            continue;
        }
        if (rankDiff > 0) {
            continue;
        }
        if (alert.startedAtMs < best.startedAtMs) {
            best = alert;
        }
        else if (alert.startedAtMs === best.startedAtMs && alert.id < best.id) {
            best = alert;
        }
    }
    return best;
}
function findAlarmById(alarms, id) {
    for (let i = 0; i < alarms.length; i++) {
        const alarm = alarms[i];
        if (alarm && alarm.id === id) {
            return alarm;
        }
    }
    return null;
}
function findShortestRunningTimer(timers, nowMs) {
    let best = null;
    let bestRemaining = 0;
    let runningCount = 0;
    for (let i = 0; i < timers.length; i++) {
        const timer = timers[i];
        if (!timer || timer.status !== "running") {
            continue;
        }
        runningCount += 1;
        const rem = getTimerRemainingMs(timer, nowMs);
        if (!best) {
            best = timer;
            bestRemaining = rem;
            continue;
        }
        if (rem < bestRemaining) {
            best = timer;
            bestRemaining = rem;
            continue;
        }
        if (rem === bestRemaining) {
            if (timer.durationMs < best.durationMs) {
                best = timer;
                bestRemaining = rem;
            }
            else if (timer.durationMs === best.durationMs && timer.id < best.id) {
                best = timer;
                bestRemaining = rem;
            }
        }
    }
    if (!best) {
        return null;
    }
    return {
        timer: best,
        remainingMs: bestRemaining,
        runningCount: runningCount,
    };
}
export function computeSurfaceProjection(state, settings, nowMs, systemUse24Hour, options) {
    const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now();
    const use24Hour = resolveUse24HourClock(settings.timeFormatOverride, systemUse24Hour !== undefined ? systemUse24Hour : true);
    const localOffsetMinutes = options && typeof options.localOffsetMinutes === "number" && isFinite(options.localOffsetMinutes)
        ? options.localOffsetMinutes
        : getLocalOffsetMinutes(effectiveNow);
    const localTimezoneAbbr = options && typeof options.localTimezoneAbbr === "string" ? options.localTimezoneAbbr : "";
    const localClock = computeLocalClockDisplay(effectiveNow, localOffsetMinutes, localTimezoneAbbr, use24Hour);
    const worldClocks = [];
    for (let i = 0; i < state.worldClocks.length; i++) {
        const city = state.worldClocks[i];
        if (city) {
            worldClocks.push(computeWorldClockDisplay(city, effectiveNow, localOffsetMinutes, use24Hour));
        }
    }
    const shortLocalTime = formatShortLocalTime(localClock, use24Hour);
    const subtitle = localClock.abbr
        ? localClock.dateLabel + " · " + localClock.abbr
        : localClock.dateLabel;
    const base = {
        isRinging: false,
        isActive: false,
        isPaused: false,
        progress: -1,
        alertId: null,
        alertSourceType: null,
        ringingCount: state.activeAlerts.length,
        timerId: null,
        runningTimerCount: 0,
        alarmId: null,
        alarmIsSnoozed: false,
        nextRingMs: null,
        pomodoroPhase: null,
        pomodoroPhaseLabel: "",
        pomodoroSessionNumber: 0,
        pomodoroSessionsPerCycle: settings.pomodoroSessionsPerCycle,
        stopwatchLapCount: state.stopwatch.laps.length,
        remainingMs: null,
        elapsedMs: null,
        localClock: localClock,
        worldClocks: worldClocks,
    };
    // Tier 1: Ringing alert
    const primaryAlert = selectPrimaryRingingAlert(state.activeAlerts);
    if (primaryAlert) {
        const extraCount = state.activeAlerts.length - 1;
        let rawTargetSubTab = "alarm";
        let defaultTitle = "Alarm";
        let statusLabel = "Alarm ringing";
        let primaryText = "Ringing";
        let compactText = "Ringing";
        let timerId = null;
        let alarmId = null;
        let elapsedMs = null;
        if (primaryAlert.sourceType === "alarm") {
            rawTargetSubTab = "alarm";
            defaultTitle = "Alarm";
            statusLabel = "Alarm ringing";
            alarmId = primaryAlert.sourceId;
            const alarm = findAlarmById(state.alarms, primaryAlert.sourceId);
            if (alarm) {
                const formatted = formatAlarmTime(alarm.hour, alarm.minute, use24Hour).displayTime;
                primaryText = formatted;
                compactText = formatted;
            }
            else {
                primaryText = "Alarm";
                compactText = "Alarm";
            }
        }
        else if (primaryAlert.sourceType === "timer") {
            rawTargetSubTab = "timer";
            defaultTitle = "Timer";
            statusLabel = "Timer finished";
            timerId = primaryAlert.sourceId;
            const overtimeMs = Math.max(0, effectiveNow - primaryAlert.startedAtMs);
            elapsedMs = overtimeMs;
            if (settings.timerOvertimeEnabled) {
                const overtimeStr = formatOvertimeDuration(overtimeMs);
                primaryText = overtimeStr;
                compactText = overtimeStr;
            }
            else {
                primaryText = "00:00";
                compactText = "00:00";
            }
        }
        else {
            rawTargetSubTab = "pomodoro";
            defaultTitle = "Pomodoro";
            statusLabel = "Pomodoro complete";
            primaryText = "00:00";
            compactText = "00:00";
        }
        const alertTitle = primaryAlert.label.trim() ? primaryAlert.label.trim() : defaultTitle;
        const alertSubtitle = extraCount > 0 ? statusLabel + " · +" + String(extraCount) + " more" : statusLabel;
        return Object.assign({}, base, {
            kind: "ringing",
            targetSubTab: resolveVisibleSubTab(rawTargetSubTab, settings),
            icon: "notifications_active",
            title: alertTitle,
            subtitle: alertSubtitle,
            primaryText: primaryText,
            compactText: compactText,
            isRinging: true,
            isActive: true,
            progress: 1,
            alertId: primaryAlert.id,
            alertSourceType: primaryAlert.sourceType,
            ringingCount: state.activeAlerts.length,
            timerId: timerId,
            alarmId: alarmId,
            elapsedMs: elapsedMs,
        });
    }
    // Tier 2: Shortest running timer
    const shortestTimer = findShortestRunningTimer(state.timers, effectiveNow);
    if (shortestTimer) {
        const timer = shortestTimer.timer;
        const formattedRemaining = formatTimerDuration(shortestTimer.remainingMs);
        const extraCount = shortestTimer.runningCount - 1;
        return Object.assign({}, base, {
            kind: "timer",
            targetSubTab: "timer",
            icon: "hourglass_bottom",
            title: timer.label.trim() ? timer.label.trim() : "Timer",
            subtitle: extraCount > 0 ? "Running · +" + String(extraCount) + " more" : "Running",
            primaryText: formattedRemaining,
            compactText: formattedRemaining,
            isActive: true,
            progress: getTimerProgress(timer, effectiveNow),
            timerId: timer.id,
            runningTimerCount: shortestTimer.runningCount,
            remainingMs: shortestTimer.remainingMs,
        });
    }
    // Tier 3: Active Pomodoro
    if (state.pomodoro.status === "running" || state.pomodoro.status === "ringing") {
        const remainingMs = getPomodoroRemainingMs(state.pomodoro, effectiveNow);
        const phaseLabel = getPomodoroPhaseLabel(state.pomodoro.phase);
        const sessionNumber = getPomodoroSessionNumber(state.pomodoro, settings);
        const formattedRemaining = formatTimerDuration(remainingMs);
        return Object.assign({}, base, {
            kind: "pomodoro",
            targetSubTab: resolveVisibleSubTab("pomodoro", settings),
            icon: "self_improvement",
            title: phaseLabel,
            subtitle: "Session " +
                String(sessionNumber) +
                " of " +
                String(settings.pomodoroSessionsPerCycle),
            primaryText: formattedRemaining,
            compactText: formattedRemaining,
            isActive: true,
            progress: getPomodoroProgress(state.pomodoro, effectiveNow),
            pomodoroPhase: state.pomodoro.phase,
            pomodoroPhaseLabel: phaseLabel,
            pomodoroSessionNumber: sessionNumber,
            remainingMs: remainingMs,
        });
    }
    // Tier 4: Running stopwatch
    if (state.stopwatch.running) {
        const elapsedMs = getStopwatchElapsedMs(state.stopwatch, effectiveNow);
        const lapCount = state.stopwatch.laps.length;
        const swSubtitle = lapCount === 0
            ? "Running"
            : lapCount === 1
                ? "Running · 1 lap"
                : "Running · " + String(lapCount) + " laps";
        return Object.assign({}, base, {
            kind: "stopwatch",
            targetSubTab: "stopwatch",
            icon: "timer",
            title: "Stopwatch",
            subtitle: swSubtitle,
            primaryText: formatStopwatchDuration(elapsedMs, { precision: "centis" }),
            compactText: formatStopwatchDuration(elapsedMs, { precision: "seconds" }),
            isActive: true,
            stopwatchLapCount: lapCount,
            elapsedMs: elapsedMs,
        });
    }
    // Keep Resume available after pausing from the card, without overriding running work.
    const paused = (options === null || options === void 0 ? void 0 : options.pausedTimerId)
        ? state.timers.find(timer => timer.id === options.pausedTimerId && timer.status === "paused")
        : undefined;
    if (paused) {
        const remainingMs = getTimerRemainingMs(paused, effectiveNow);
        const time = formatTimerDuration(remainingMs);
        return Object.assign(Object.assign({}, base), { kind: "timer", targetSubTab: "timer", icon: "pause", title: paused.label.trim() || "Timer", subtitle: "Paused", isPaused: true, primaryText: time, compactText: time, timerId: paused.id, remainingMs, progress: getTimerProgress(paused, effectiveNow) });
    }
    // Tier 5: Next upcoming alarm
    const upcomingAlarm = getNextUpcomingAlarm(state.alarms, effectiveNow);
    if (upcomingAlarm) {
        const alarmTarget = new Date(upcomingAlarm.nextRingMs);
        const alarmTime = formatAlarmTime(alarmTarget.getHours(), alarmTarget.getMinutes(), use24Hour).displayTime;
        const preview = formatNextRingPreview(upcomingAlarm.alarm, effectiveNow, use24Hour);
        const alarmTitle = upcomingAlarm.alarm.label.trim()
            ? upcomingAlarm.alarm.label.trim()
            : upcomingAlarm.isSnoozed
                ? "Snoozed Alarm"
                : "Next Alarm";
        return Object.assign({}, base, {
            kind: "alarm",
            targetSubTab: "alarm",
            icon: upcomingAlarm.isSnoozed ? "snooze" : "alarm",
            title: alarmTitle,
            subtitle: preview ? preview.summary : alarmTime,
            primaryText: alarmTime,
            compactText: alarmTime,
            isActive: upcomingAlarm.isSnoozed,
            alarmId: upcomingAlarm.alarm.id,
            alarmIsSnoozed: upcomingAlarm.isSnoozed,
            nextRingMs: upcomingAlarm.nextRingMs,
        });
    }
    // Tier 6: World clocks / Local time fallback
    return Object.assign({}, base, {
        kind: "worldClock",
        targetSubTab: resolveVisibleSubTab("worldClock", settings),
        icon: worldClocks.length > 0 ? "public" : "schedule",
        title: worldClocks.length > 0 ? "World Clock" : "Local Time",
        subtitle: subtitle,
        primaryText: shortLocalTime,
        compactText: shortLocalTime,
    });
}
// Keep the first action aligned with the pill even with concurrent alerts/timers.
export function quickItems(state, projection, now) {
    const items = [];
    for (const alert of state.activeAlerts) {
        const item = {
            title: alert.label || (alert.sourceType === "alarm" ? "Alarm" : alert.sourceType === "timer" ? "Timer" : "Pomodoro"),
            time: "Ringing",
            primary: { type: "dismissAlert", alertId: alert.id },
        };
        if (alert.sourceType !== "pomodoro") {
            item.secondary = { type: "handleAlertAction", alertId: alert.id,
                action: alert.sourceType === "alarm" ? "snooze" : "addMinute" };
        }
        items.push(item);
    }
    for (const timer of state.timers) {
        if (timer.status !== "running" && timer.status !== "paused")
            continue;
        items.push({
            title: timer.label || "Timer",
            time: formatTimerDuration(getTimerRemainingMs(timer, now)),
            primary: { type: timer.status === "running" ? "pauseTimer" : "resumeTimer", id: timer.id },
            secondary: { type: "addTimerMinute", id: timer.id },
        });
    }
    const pomo = state.pomodoro;
    if (pomo.status === "running" || pomo.status === "paused") {
        items.push({
            title: getPomodoroPhaseLabel(pomo.phase),
            time: formatTimerDuration(getPomodoroRemainingMs(pomo, now)),
            primary: { type: pomo.status === "running" ? "pomodoroPause" : "pomodoroStart" },
            secondary: { type: "pomodoroSkip" },
        });
    }
    const sw = state.stopwatch;
    if (sw.running || sw.accumulatedMs > 0) {
        items.push({
            title: "Stopwatch",
            time: formatStopwatchDuration(getStopwatchElapsedMs(sw, now), { precision: "seconds" }),
            primary: { type: sw.running ? "stopwatchPause" : "stopwatchStart" },
            secondary: sw.running ? { type: "stopwatchLap" } : undefined,
        });
    }
    const index = items.findIndex(({ primary }) => (primary.type === "dismissAlert" && primary.alertId === projection.alertId) ||
        (primary.type === "pauseTimer" && primary.id === projection.timerId) ||
        (primary.type === "pomodoroPause" && projection.kind === "pomodoro") ||
        (primary.type === "stopwatchPause" && projection.kind === "stopwatch"));
    if (index > 0)
        items.unshift(...items.splice(index, 1));
    return items;
}
