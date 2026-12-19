import { getVisibleSubTabs, normalizeSettings, resolveVisibleSubTab } from "./settings.mjs";
import { clonePersistedState, createDefaultState, hydratePersistedState } from "./state.mjs";
import { SILENT_AUDIO_STREAM, areAudioStreamsEqual, buildNotificationEffect, collectExpiredAutoStopAlerts, createRingingAlert, findAlertBySource, findAlertIndexById, resolveAlertPolicy, resolveAudioStream, } from "./alerts.mjs";
import { ONE_MINUTE_MS, addTimerDurationItem, addTimerPresetItem, collectExpiredRunningTimers, deleteTimerItem, deleteTimerPresetItem, findPresetById, formatPresetDuration, pauseAllTimerItems, pauseTimerItem, resetTimerItem, resumeTimerItem, startTimerItem, updateTimerPresetItem, } from "./timers.mjs";
import { formatStopwatchLapsForClipboard, pauseStopwatch, recordStopwatchLap, resetStopwatch, startStopwatch, toggleStopwatch, } from "./stopwatch.mjs";
import { addWorldClockCity, applyWorldClockOffsets, collectUniqueIanas, getLocalOffsetMinutes, getTimezoneRefreshBucket, removeWorldClockCity, reorderWorldClockCities, resolveUse24HourClock, } from "./worldClock.mjs";
import { addAlarmItem, cancelAlarmSnoozeItem, deleteAlarmItem, evaluateDueAlarms, formatAlarmDisplayLabel, formatMissedAlarmBody, setAlarmSnoozeUntil, toggleAlarmItem, updateAlarmItem, } from "./alarms.mjs";
import { POMODORO_SOURCE_ID, completePomodoroIfExpired, getPomodoroPhaseDurationMs, pausePomodoro, reconcilePomodoroAutoDnd, resetPomodoro, skipPomodoroPhase, startPomodoro, } from "./pomodoro.mjs";
import { computeSurfaceProjection } from "./projections.mjs";
import { executeIpcCommand } from "./ipc.mjs";
// Narrow public barrel: only types, ClockEngine, and pure display/lookup helpers called by QML views & daemon.
export * from "./types.mjs";
export { ALL_SUB_TABS, createDefaultSettings } from "./settings.mjs";
export { formatOvertimeDuration, formatPresetDuration, formatTimerDuration, getTimerOvertimeMs, getTimerProgress, getTimerRemainingMs, parseTimerDurationMs, } from "./timers.mjs";
export { LOCAL_TIMEZONE_KEY, buildBatchedTimezoneCommand, computeLocalClockDisplay, computeWorldClockDisplay, findCityCoordinates, formatUtcOffset, getLocalOffsetMinutes, parseBatchedTimezoneOutput, parseLocalIanaFromTimezoneOutput, resolveUse24HourClock, searchWorldClockCatalog, } from "./worldClock.mjs";
export { formatStopwatchDuration, getCurrentLapSplitMs, getStopwatchElapsedMs } from "./stopwatch.mjs";
export { formatAlarmTime, formatNextRingPreview, formatWeekdaySummary, getNextUpcomingAlarm } from "./alarms.mjs";
export { getPomodoroCompletedInCycle, getPomodoroProgress, getPomodoroRemainingMs } from "./pomodoro.mjs";
const finiteNow = (nowMs, fallback) => typeof nowMs === "number" && isFinite(nowMs) ? nowMs : fallback;
function computeHasActiveWork(state) {
    return (state.activeAlerts.length > 0 ||
        state.stopwatch.running ||
        state.pomodoro.status === "running" ||
        state.pomodoro.status === "ringing" ||
        state.timers.some((t) => t.status === "running" || t.status === "ringing") ||
        state.alarms.some((a) => typeof a.snoozeUntilMs === "number" && isFinite(a.snoozeUntilMs)));
}
function computeHasBarWork(state) {
    return (computeHasActiveWork(state) ||
        state.stopwatch.accumulatedMs > 0 ||
        state.stopwatch.laps.length > 0 ||
        state.pomodoro.status === "paused" ||
        state.timers.some((t) => t.status === "paused"));
}
const computeBarVisible = (settings, hasBarWork) => settings.barVisibility === "always" ? true : settings.barVisibility === "hidden" ? false : hasBarWork;
export class ClockEngine {
    constructor(options) {
        this._idCounter = 0;
        this._dndActive = false;
        this._systemUse24Hour = true;
        this._lastAudioStream = Object.assign({}, SILENT_AUDIO_STREAM);
        const opts = options || {};
        this._nowMs = finiteNow(opts.nowMs, Date.now());
        this._lastTimezoneBucket = getTimezoneRefreshBucket(this._nowMs);
        this._lastLocalOffsetMinutes = getLocalOffsetMinutes(this._nowMs);
        this._settings = normalizeSettings(opts.rawSettings);
        this._state = opts.rawState !== undefined
            ? hydratePersistedState(opts.rawState, this._settings)
            : createDefaultState(this._settings);
    }
    _generateId(prefix) {
        return `${prefix}-${this._nowMs}-${++this._idCounter}`;
    }
    _commit(now, effects, mutated, trailingEffects) {
        const nextAudio = resolveAudioStream(this._state.activeAlerts, this._dndActive, undefined, this._state.pomodoro.priorDndState === false);
        if (!areAudioStreamsEqual(this._lastAudioStream, nextAudio)) {
            this._lastAudioStream = nextAudio;
            effects.push(Object.assign({ type: "syncAudio" }, nextAudio));
        }
        if (mutated)
            effects.push({ type: "persistState", state: this.serializeState() });
        if (trailingEffects)
            effects.push(...trailingEffects);
        return { snapshot: this.getSnapshot(now), effects };
    }
    _reconcilePomodoroDnd(effects) {
        const res = reconcilePomodoroAutoDnd(this._state.pomodoro, this._settings, this._dndActive);
        this._state.pomodoro = res.state;
        this._dndActive = res.nextDndActive;
        if (res.dndEffect !== null)
            effects.push({ type: "setDnd", enabled: res.dndEffect });
        return res.changed || res.dndEffect !== null;
    }
    _resetAlertSource(alert) {
        if (alert.sourceType === "timer")
            resetTimerItem(this._state.timers, alert.sourceId);
        else if (alert.sourceType === "pomodoro" && this._state.pomodoro.status === "ringing") {
            this._state.pomodoro.status = "idle";
        }
    }
    _enqueueAlert(input, effects, nowMs, emitNotification = true) {
        const existing = findAlertBySource(this._state.activeAlerts, input.sourceType, input.sourceId);
        if (existing)
            return existing;
        const id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : this._generateId("alert");
        const alert = createRingingAlert(Object.assign(Object.assign({}, input), { id }), this._settings, nowMs);
        this._state.activeAlerts.push(alert);
        if (emitNotification)
            effects.push(buildNotificationEffect(alert, this._dndActive));
        return alert;
    }
    _dismissAlertById(alertId, effects, resetSource, emitDismiss = true) {
        const idx = findAlertIndexById(this._state.activeAlerts, alertId);
        if (idx === -1)
            return null;
        const [removed] = this._state.activeAlerts.splice(idx, 1);
        if (!removed)
            return null;
        if (emitDismiss)
            effects.push({ type: "dismissNotification", alertId: removed.id });
        if (resetSource)
            this._resetAlertSource(removed);
        return removed;
    }
    _dismissAlertBySource(sourceType, sourceId, effects, emitDismiss = true) {
        const alert = findAlertBySource(this._state.activeAlerts, sourceType, sourceId);
        if (!alert)
            return false;
        this._dismissAlertById(alert.id, effects, false, emitDismiss);
        return true;
    }
    _snoozeAlarmById(alarmId, durationMinutes, now, effects) {
        const alert = findAlertBySource(this._state.activeAlerts, "alarm", alarmId);
        if (!alert)
            return false;
        const mins = typeof durationMinutes === "number" && isFinite(durationMinutes) && durationMinutes > 0
            ? Math.round(durationMinutes)
            : this._settings.snoozeDurationMinutes;
        setAlarmSnoozeUntil(this._state.alarms, alarmId, now + mins * ONE_MINUTE_MS);
        this._dismissAlertById(alert.id, effects, false);
        return true;
    }
    _evaluateAlarms(now, effects, emitNotifications) {
        const evaluated = evaluateDueAlarms(this._state.alarms, now, this._settings.missedAlarmGraceMinutes);
        const use24Hour = resolveUse24HourClock(this._settings.timeFormatOverride, this._systemUse24Hour);
        for (const evt of evaluated.ringing) {
            this._enqueueAlert({ sourceType: "alarm", sourceId: evt.alarm.id, label: formatAlarmDisplayLabel(evt.alarm, use24Hour), startedAtMs: now }, effects, now, emitNotifications);
        }
        for (const evt of evaluated.missed) {
            effects.push({
                type: "showNotification",
                alertId: `missed-${evt.alarm.id}-${evt.dueMs}`,
                title: "Missed alarm",
                body: formatMissedAlarmBody(evt.alarm, evt.dueMs, evt.fromSnooze, use24Hour),
                icon: "alarm",
                transient: true,
                urgency: "normal",
                actions: [],
            });
        }
        return evaluated.mutated;
    }
    // Unified live-tick and restart-hydration reconciliation so expiry, auto-stop, and DND ordering never drift.
    _reconcileTime(now, effects, isHydration) {
        var _a;
        let mutated = false;
        const emitLive = !isHydration;
        // 1. Auto-stop already-expired persisted alerts before reconciling newly expired sources on restart.
        if (isHydration) {
            for (const alert of collectExpiredAutoStopAlerts(this._state.activeAlerts, now)) {
                this._dismissAlertById(alert.id, effects, true, false);
                mutated = true;
            }
        }
        // 2. Reconcile expired running timers (and orphaned ringing timers on restart).
        const expiredTimers = collectExpiredRunningTimers(this._state.timers, now);
        if (expiredTimers.length > 0)
            mutated = true;
        const timerAutoStopMs = resolveAlertPolicy("timer", this._settings, this._dndActive).autoStopMs;
        const timersToCheck = isHydration
            ? this._state.timers.filter((t) => t.status === "ringing" && !findAlertBySource(this._state.activeAlerts, "timer", t.id))
            : expiredTimers;
        for (const timer of timersToCheck) {
            mutated = true;
            const startedAt = (_a = timer.expiredAtMs) !== null && _a !== void 0 ? _a : now;
            if (isHydration && now >= startedAt + timerAutoStopMs)
                resetTimerItem(this._state.timers, timer.id);
            else {
                this._enqueueAlert({ sourceType: "timer", sourceId: timer.id, label: timer.label || formatPresetDuration(timer.durationMs), startedAtMs: startedAt }, effects, now, emitLive);
            }
        }
        // 3. Reconcile Pomodoro expiry & auto-DND ordering (Work restores DND before alert; Break enqueues alert before enabling DND).
        const originalDeadline = this._state.pomodoro.endAtMs;
        const staleRestart = isHydration && originalDeadline !== null &&
            now >= originalDeadline + resolveAlertPolicy("pomodoro", this._settings, this._dndActive).autoStopMs;
        const pomo = completePomodoroIfExpired(this._state.pomodoro, this._settings, staleRestart ? originalDeadline : now);
        if (pomo.completed) {
            mutated = true;
            if (staleRestart) {
                this._state.pomodoro = Object.assign(Object.assign({}, pomo.state), { status: "idle", remainingMs: pomo.state.durationMs, endAtMs: null });
                this._reconcilePomodoroDnd(effects);
            }
            else {
                this._state.pomodoro = pomo.state;
                this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects, emitLive);
                const alertInput = { sourceType: "pomodoro", sourceId: POMODORO_SOURCE_ID, label: pomo.completionLabel, startedAtMs: pomo.completedAtMs };
                if (pomo.completedPhase === "work") {
                    this._reconcilePomodoroDnd(effects);
                    this._enqueueAlert(alertInput, effects, now, emitLive);
                }
                else {
                    this._enqueueAlert(alertInput, effects, now, emitLive);
                    this._reconcilePomodoroDnd(effects);
                }
            }
        }
        else if (isHydration) {
            if (this._state.pomodoro.status === "ringing" && !findAlertBySource(this._state.activeAlerts, "pomodoro", POMODORO_SOURCE_ID)) {
                this._state.pomodoro.status = "idle";
                mutated = true;
            }
            const needsSync = this._state.pomodoro.status === "running" ||
                (this._state.pomodoro.priorDndState === false && this._dndActive === true);
            if (needsSync && this._reconcilePomodoroDnd(effects))
                mutated = true;
        }
        // 4. Reconcile due/missed alarms.
        if (this._evaluateAlarms(now, effects, emitLive))
            mutated = true;
        // 5. Re-emit notifications after restart, or auto-stop live alerts whose safety timeout elapsed.
        if (isHydration) {
            for (const alert of this._state.activeAlerts)
                effects.push(buildNotificationEffect(alert, this._dndActive));
        }
        else {
            for (const alert of collectExpiredAutoStopAlerts(this._state.activeAlerts, now)) {
                this._dismissAlertById(alert.id, effects, true);
                mutated = true;
            }
        }
        return mutated;
    }
    _applyStopwatch(res) {
        if (!res.changed)
            return false;
        this._resetStopwatch = undefined;
        this._state.stopwatch = res.state;
        return true;
    }
    _applyPomodoro(res, dismissAlert, forceAlertCheck, effects) {
        if (!res.changed && !forceAlertCheck)
            return false;
        if (res.changed)
            this._state.pomodoro = res.state;
        const hadAlert = dismissAlert && this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
        const dndChanged = this._reconcilePomodoroDnd(effects);
        return res.changed || hadAlert || dndChanged;
    }
    _afterTimerChange(res, id, effects) {
        if (!res.changed)
            return false;
        if (res.wasRinging)
            this._dismissAlertBySource("timer", id, effects);
        return true;
    }
    setSystemUse24Hour(use24Hour) {
        this._systemUse24Hour = use24Hour !== false;
    }
    getSnapshot(nowMs) {
        const now = finiteNow(nowMs, this._nowMs);
        const stateCopy = clonePersistedState(this._state);
        const settingsCopy = JSON.parse(JSON.stringify(this._settings));
        const visibleSubTabs = getVisibleSubTabs(settingsCopy);
        const activeSubTab = resolveVisibleSubTab(stateCopy.activeSubTab, settingsCopy);
        stateCopy.activeSubTab = activeSubTab;
        return {
            nowMs: now,
            state: stateCopy,
            settings: settingsCopy,
            visibleSubTabs,
            activeSubTab,
            ringingAlerts: stateCopy.activeAlerts,
            hasActiveWork: computeHasActiveWork(stateCopy),
            barVisible: computeBarVisible(settingsCopy, computeHasBarWork(stateCopy)),
        };
    }
    serializeState() {
        return clonePersistedState(this._state);
    }
    hydrateState(rawState, nowMs) {
        const now = finiteNow(nowMs, this._nowMs);
        this._nowMs = now;
        this._lastTimezoneBucket = getTimezoneRefreshBucket(now);
        this._lastLocalOffsetMinutes = getLocalOffsetMinutes(now);
        this._lastAudioStream = Object.assign({}, SILENT_AUDIO_STREAM);
        this._deletedAlarm = undefined;
        this._resetStopwatch = undefined;
        this._state = hydratePersistedState(rawState, this._settings);
        const effects = [];
        const ianas = collectUniqueIanas(this._state.worldClocks);
        if (ianas.length > 0)
            effects.push({ type: "refreshTimezones", ianas });
        const mutated = this._reconcileTime(now, effects, true);
        return this._commit(now, effects, mutated);
    }
    updateSettings(rawSettings, nowMs) {
        const now = finiteNow(nowMs, this._nowMs);
        this._nowMs = now;
        this._settings = normalizeSettings(rawSettings);
        const effects = [];
        let mutated = false;
        const resolvedTab = resolveVisibleSubTab(this._state.activeSubTab, this._settings);
        if (resolvedTab !== this._state.activeSubTab) {
            this._state.activeSubTab = resolvedTab;
            mutated = true;
        }
        if (this._state.pomodoro.status === "idle") {
            const nextMs = getPomodoroPhaseDurationMs(this._state.pomodoro.phase, this._settings);
            if (this._state.pomodoro.durationMs !== nextMs || this._state.pomodoro.remainingMs !== nextMs) {
                this._state.pomodoro.durationMs = nextMs;
                this._state.pomodoro.remainingMs = nextMs;
                mutated = true;
            }
        }
        if (this._reconcilePomodoroDnd(effects))
            mutated = true;
        return this._commit(now, effects, mutated);
    }
    tick(nowMs) {
        var _a;
        return (_a = this.tickIfChanged(nowMs)) !== null && _a !== void 0 ? _a : this._commit(this._nowMs, [], false);
    }
    // The daemon advances its display clock independently. Only publish a new
    // snapshot when deadlines or a timezone refresh need host-side work.
    tickIfChanged(nowMs) {
        this._nowMs = finiteNow(nowMs, this._nowMs);
        const now = this._nowMs;
        const effects = [];
        if (this._resetStopwatch && now >= this._resetStopwatch.until)
            this._resetStopwatch = undefined;
        if (this._deletedAlarm && now >= this._deletedAlarm.until)
            this._deletedAlarm = undefined;
        const bucket = getTimezoneRefreshBucket(now);
        const localOffset = getLocalOffsetMinutes(now);
        if (bucket !== this._lastTimezoneBucket || localOffset !== this._lastLocalOffsetMinutes) {
            this._lastTimezoneBucket = bucket;
            this._lastLocalOffsetMinutes = localOffset;
            effects.push({ type: "refreshTimezones", ianas: collectUniqueIanas(this._state.worldClocks) });
        }
        const mutated = this._reconcileTime(now, effects, false);
        if (!mutated && !effects.length)
            return null;
        return this._commit(now, effects, mutated);
    }
    dispatch(command, nowMs) {
        var _a;
        const now = finiteNow(nowMs, this._nowMs);
        this._nowMs = now;
        const effects = [];
        const trailingEffects = [];
        let mutated = false;
        // The command targeted the old phase. Do not pause or skip its successor.
        const phase = this._state.pomodoro;
        if ((command.type === "pomodoroPause" || command.type === "pomodoroToggle") &&
            phase.status === "running" && phase.endAtMs !== null && now >= phase.endAtMs) {
            return this.tick(now);
        }
        switch (command.type) {
            case "setActiveSubTab": {
                const nextTab = resolveVisibleSubTab(command.subTab, this._settings);
                if (nextTab !== this._state.activeSubTab) {
                    this._state.activeSubTab = nextTab;
                    mutated = true;
                }
                break;
            }
            case "openTab": {
                let targetTab = this._state.activeSubTab;
                if (command.subTab !== undefined) {
                    targetTab = resolveVisibleSubTab(command.subTab, this._settings);
                    if (targetTab !== this._state.activeSubTab) {
                        this._state.activeSubTab = targetTab;
                        mutated = true;
                    }
                }
                trailingEffects.push({ type: "openTab", subTab: targetTab });
                break;
            }
            case "startTimer": {
                const id = typeof command.id === "string" && command.id.trim() ? command.id.trim() : this._generateId("timer");
                mutated = startTimerItem(this._state.timers, { id, durationMs: command.durationMs, label: command.label }, now) !== null;
                break;
            }
            case "startTimerFromPreset": {
                const preset = findPresetById(this._state.timerPresets, command.presetId);
                mutated = Boolean(preset && startTimerItem(this._state.timers, { id: this._generateId("timer"), durationMs: preset.durationMs, label: preset.label }, now));
                break;
            }
            case "pauseTimer":
            case "pauseAllTimers": {
                // A deadline can pass between the last daemon tick and a user action.
                const expired = this._reconcileTime(now, effects, false);
                const paused = command.type === "pauseTimer"
                    ? pauseTimerItem(this._state.timers, command.id, now)
                    : pauseAllTimerItems(this._state.timers, now);
                mutated = expired || paused;
                break;
            }
            case "resumeTimer":
                mutated = resumeTimerItem(this._state.timers, command.id, now);
                break;
            case "addTimerMinute":
                mutated = this._afterTimerChange(addTimerDurationItem(this._state.timers, command.id, (_a = command.deltaMs) !== null && _a !== void 0 ? _a : ONE_MINUTE_MS, now), command.id, effects);
                break;
            case "resetTimer":
                mutated = this._afterTimerChange(resetTimerItem(this._state.timers, command.id), command.id, effects);
                break;
            case "deleteTimer":
                mutated = this._afterTimerChange(deleteTimerItem(this._state.timers, command.id), command.id, effects);
                break;
            case "addTimerPreset": {
                const id = typeof command.id === "string" && command.id.trim() ? command.id.trim() : this._generateId("preset");
                mutated = addTimerPresetItem(this._state.timerPresets, { id, label: command.label, durationMs: command.durationMs }) !== null;
                break;
            }
            case "updateTimerPreset":
                mutated = updateTimerPresetItem(this._state.timerPresets, command);
                break;
            case "deleteTimerPreset":
                mutated = deleteTimerPresetItem(this._state.timerPresets, command.id);
                break;
            case "enqueueAlert": {
                const before = this._state.activeAlerts.length;
                this._enqueueAlert(command, effects, now);
                mutated = this._state.activeAlerts.length !== before;
                break;
            }
            case "dismissAlert":
                mutated = this._dismissAlertById(command.alertId, effects, true) !== null;
                break;
            case "dismissAllAlerts":
                if (this._state.activeAlerts.length > 0) {
                    for (const id of this._state.activeAlerts.map((a) => a.id))
                        this._dismissAlertById(id, effects, true);
                    mutated = true;
                }
                break;
            case "handleAlertAction": {
                const alert = this._state.activeAlerts.find((a) => a.id === command.alertId);
                if (alert) {
                    if (command.action === "addMinute" && alert.sourceType === "timer") {
                        mutated = this._afterTimerChange(addTimerDurationItem(this._state.timers, alert.sourceId, ONE_MINUTE_MS, now), alert.sourceId, effects);
                    }
                    else if (command.action === "snooze" && alert.sourceType === "alarm") {
                        mutated = this._snoozeAlarmById(alert.sourceId, undefined, now, effects);
                    }
                    else {
                        mutated = this._dismissAlertById(alert.id, effects, true) !== null;
                    }
                }
                break;
            }
            case "alertChimeFinished": {
                const alert = this._state.activeAlerts.find((a) => a.id === command.alertId);
                if (alert && alert.ringMode === "chime" && !alert.chimeCompleted) {
                    alert.chimeCompleted = true;
                    mutated = true;
                }
                break;
            }
            case "setDndState": {
                const nextDnd = command.enabled === true;
                // The adapter suppresses our own writes. External changes take precedence.
                if (nextDnd !== this._dndActive && this._state.pomodoro.priorDndState !== null) {
                    this._state.pomodoro.priorDndState = null;
                    this._state.pomodoro.dndOverridden = true;
                    mutated = true;
                }
                this._dndActive = nextDnd;
                break;
            }
            case "addWorldClock":
                if (addWorldClockCity(this._state.worldClocks, command.catalogId, command.city)) {
                    mutated = true;
                    const ianas = collectUniqueIanas(this._state.worldClocks);
                    if (ianas.length > 0)
                        trailingEffects.push({ type: "refreshTimezones", ianas });
                }
                break;
            case "removeWorldClock":
                mutated = removeWorldClockCity(this._state.worldClocks, command.id);
                break;
            case "reorderWorldClock":
                mutated = reorderWorldClockCities(this._state.worldClocks, command.fromIndex, command.toIndex);
                break;
            case "applyTimezoneOffsets":
                mutated = applyWorldClockOffsets(this._state.worldClocks, command.offsets);
                break;
            case "addAlarm": {
                const id = typeof command.id === "string" && command.id.trim() ? command.id.trim() : this._generateId("alarm");
                mutated = addAlarmItem(this._state.alarms, Object.assign(Object.assign({}, command), { id }), now) !== null;
                break;
            }
            case "updateAlarm": {
                const res = updateAlarmItem(this._state.alarms, command, now);
                if (res.changed) {
                    if (res.shouldDismissAlert)
                        this._dismissAlertBySource("alarm", command.id, effects);
                    mutated = true;
                }
                break;
            }
            case "toggleAlarm": {
                const res = toggleAlarmItem(this._state.alarms, command.id, now, command.enabled);
                if (res.changed) {
                    if (res.shouldDismissAlert)
                        this._dismissAlertBySource("alarm", command.id, effects);
                    mutated = true;
                }
                break;
            }
            case "undoAlarmDelete": {
                const saved = this._deletedAlarm;
                if (saved && saved.alarm.id === command.id && now < saved.until &&
                    !this._state.alarms.some(a => a.id === command.id)) {
                    this._state.alarms.splice(saved.index, 0, saved.alarm);
                    this._deletedAlarm = undefined;
                    mutated = true;
                }
                break;
            }
            case "deleteAlarm": {
                const index = this._state.alarms.findIndex(a => a.id === command.id);
                const alarm = this._state.alarms[index];
                if (alarm && deleteAlarmItem(this._state.alarms, command.id)) {
                    this._deletedAlarm = { alarm, index, until: now + 8000 };
                    this._dismissAlertBySource("alarm", command.id, effects);
                    mutated = true;
                }
                break;
            }
            case "snoozeAlarm":
                mutated = this._snoozeAlarmById(command.id, command.durationMinutes, now, effects);
                break;
            case "cancelAlarmSnooze":
                mutated = cancelAlarmSnoozeItem(this._state.alarms, command.id);
                break;
            case "stopwatchStart":
                mutated = this._applyStopwatch(startStopwatch(this._state.stopwatch, now));
                break;
            case "stopwatchPause":
                mutated = this._applyStopwatch(pauseStopwatch(this._state.stopwatch, now));
                break;
            case "stopwatchToggle":
                mutated = this._applyStopwatch(toggleStopwatch(this._state.stopwatch, now));
                break;
            case "stopwatchLap":
                mutated = this._applyStopwatch(recordStopwatchLap(this._state.stopwatch, now));
                break;
            case "stopwatchReset": {
                const state = pauseStopwatch(this._state.stopwatch, now).state;
                mutated = this._applyStopwatch(resetStopwatch(this._state.stopwatch));
                if (mutated && state.laps.length)
                    this._resetStopwatch = { state, until: now + 8000 };
                break;
            }
            case "undoStopwatchReset":
                if (this._resetStopwatch && now < this._resetStopwatch.until) {
                    mutated = this._applyStopwatch({ state: this._resetStopwatch.state, changed: true });
                }
                break;
            case "stopwatchCopyLaps": {
                const laps = this._state.stopwatch.laps;
                const text = formatStopwatchLapsForClipboard(laps);
                if (laps.length > 0 && text) {
                    effects.push({
                        type: "copyClipboard",
                        text,
                        toastMessage: laps.length === 1 ? "Copied 1 lap to clipboard" : `Copied ${laps.length} laps to clipboard`,
                    });
                }
                break;
            }
            case "pomodoroStart":
                mutated = this._applyPomodoro(startPomodoro(this._state.pomodoro, this._settings, now), true, false, effects);
                break;
            case "pomodoroPause":
                mutated = this._applyPomodoro(pausePomodoro(this._state.pomodoro, now), false, false, effects);
                break;
            case "pomodoroToggle": {
                const wasRunning = this._state.pomodoro.status === "running";
                const res = wasRunning
                    ? pausePomodoro(this._state.pomodoro, now)
                    : startPomodoro(this._state.pomodoro, this._settings, now);
                mutated = this._applyPomodoro(res, !wasRunning, false, effects);
                break;
            }
            case "pomodoroReset":
                mutated = this._applyPomodoro(resetPomodoro(this._state.pomodoro, this._settings, command.resetCycle === true), true, true, effects);
                break;
            case "pomodoroSkip":
                mutated = this._applyPomodoro(skipPomodoroPhase(this._state.pomodoro, this._settings), true, true, effects);
                break;
        }
        return this._commit(now, effects, mutated, trailingEffects);
    }
    getSurfaceProjection(nowMs, use24Hour, options) {
        return computeSurfaceProjection(this._state, this._settings, finiteNow(nowMs, this._nowMs), use24Hour, options);
    }
    handleIpc(command, args, nowMs, use24Hour) {
        const now = finiteNow(nowMs, this._nowMs);
        this._nowMs = now;
        return executeIpcCommand(this, command, Array.isArray(args) ? args : [], now, use24Hour);
    }
}
export const createClockEngine = (options) => new ClockEngine(options);
