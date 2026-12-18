import { getVisibleSubTabs, normalizeSettings, resolveVisibleSubTab, } from "./settings.mjs";
import { clonePersistedState, createDefaultState, hydratePersistedState, } from "./state.mjs";
import { SILENT_AUDIO_STREAM, areAudioStreamsEqual, buildNotificationEffect, collectExpiredAutoStopAlerts, createRingingAlert, findAlertBySource, findAlertIndexById, resolveAudioStream, } from "./alerts.mjs";
import { ONE_MINUTE_MS, addTimerDurationItem, addTimerPresetItem, collectExpiredRunningTimers, deleteTimerItem, deleteTimerPresetItem, findPresetById, formatPresetDuration, pauseAllTimerItems, pauseTimerItem, resetTimerItem, resumeTimerItem, startTimerItem, updateTimerPresetItem, } from "./timers.mjs";
import { addWorldClockCity, applyWorldClockOffsets, collectUniqueIanas, getTimezoneRefreshBucket, removeWorldClockCity, reorderWorldClockCities, } from "./worldClock.mjs";
import { formatStopwatchLapsForClipboard, pauseStopwatch, recordStopwatchLap, resetStopwatch, startStopwatch, toggleStopwatch, } from "./stopwatch.mjs";
import { POMODORO_SOURCE_ID, completePomodoroIfExpired, getPomodoroPhaseDurationMs, pausePomodoro, reconcilePomodoroAutoDnd, resetPomodoro, skipPomodoroPhase, startPomodoro, } from "./pomodoro.mjs";
import { addAlarmItem, cancelAlarmSnoozeItem, deleteAlarmItem, evaluateDueAlarms, formatAlarmDisplayLabel, formatMissedAlarmBody, setAlarmSnoozeUntil, toggleAlarmItem, updateAlarmItem, } from "./alarms.mjs";
import { computeSurfaceProjection } from "./projections.mjs";
import { executeIpcCommand } from "./ipc.mjs";
export { ONE_MINUTE_MS, formatOvertimeDuration, formatPresetDuration, formatTimerDuration, getTimerOvertimeMs, getTimerProgress, getTimerRemainingMs, parseTimerDurationMs, } from "./timers.mjs";
export { resolveAlertPolicy, resolveAudioStream, } from "./alerts.mjs";
export { ALL_SUB_TABS, DEFAULT_SOUND_PRESETS, FREEDESKTOP_SOUND_DIR, buildSoundOptions, createDefaultSettings, formatSoundPresetLabel, getDefaultSoundPath, getVisibleSubTabs, inspectSoundResolution, isValidCustomSoundPath, normalizeCustomSoundPath, normalizeSettings, parseDiscoveredSoundsOutput, resolveSoundPath, resolveTestSoundPath, resolveVisibleSubTab, } from "./settings.mjs";
export { STATE_SCHEMA_VERSION, createDefaultState, createDefaultTimerPresets, hydratePersistedState, } from "./state.mjs";
export { LOCAL_TIMEZONE_KEY, WORLD_CLOCK_CATALOG, buildBatchedTimezoneCommand, computeLocalClockDisplay, computeWorldClockDisplay, findCatalogCityById, formatDayDelta, formatRelativeOffset, formatUtcOffset, getLocalOffsetMinutes, isValidIanaTimezone, parseBatchedTimezoneOutput, parseUtcOffsetString, resolveUse24HourClock, searchWorldClockCatalog, } from "./worldClock.mjs";
export { formatStopwatchDuration, formatStopwatchLapsForClipboard, getCurrentLapSplitMs, getStopwatchElapsedMs, } from "./stopwatch.mjs";
export { POMODORO_SOURCE_ID, getNextPomodoroTransition, getPomodoroCompletedInCycle, getPomodoroCompletionLabel, getPomodoroPhaseDurationMs, getPomodoroPhaseLabel, getPomodoroProgress, getPomodoroRemainingMs, getPomodoroSessionNumber, } from "./pomodoro.mjs";
export { computeNextAlarmRingMs, formatAlarmTime, formatLocalDateKey, formatNextRingPreview, formatWeekdaySummary, getNextUpcomingAlarm, isValidAlarmTime, normalizeWeekdays, } from "./alarms.mjs";
export { computeSurfaceProjection, quickItems } from "./projections.mjs";
export { IPC_COMMANDS, buildIpcStatusPayload, parseIpcSubTab, } from "./ipc.mjs";
function computeHasActiveWork(state) {
    if (state.activeAlerts.length > 0) {
        return true;
    }
    if (state.stopwatch.running) {
        return true;
    }
    if (state.pomodoro.status === "running" || state.pomodoro.status === "ringing") {
        return true;
    }
    for (let i = 0; i < state.timers.length; i++) {
        const timer = state.timers[i];
        if (timer && (timer.status === "running" || timer.status === "ringing")) {
            return true;
        }
    }
    for (let i = 0; i < state.alarms.length; i++) {
        const alarm = state.alarms[i];
        if (alarm && typeof alarm.snoozeUntilMs === "number" && isFinite(alarm.snoozeUntilMs)) {
            return true;
        }
    }
    return false;
}
function computeBarVisible(settings, hasActiveWork) {
    if (settings.barVisibility === "always") {
        return true;
    }
    if (settings.barVisibility === "hidden") {
        return false;
    }
    return hasActiveWork;
}
export class ClockEngine {
    constructor(options) {
        const opts = options || {};
        this._nowMs = typeof opts.nowMs === "number" && isFinite(opts.nowMs) ? opts.nowMs : Date.now();
        this._idCounter = 0;
        this._dndActive = false;
        this._lastAudioStream = {
            playing: SILENT_AUDIO_STREAM.playing,
            mode: SILENT_AUDIO_STREAM.mode,
            sound: SILENT_AUDIO_STREAM.sound,
            alertId: SILENT_AUDIO_STREAM.alertId,
        };
        this._completedChimeIds = {};
        this._lastTimezoneBucket = getTimezoneRefreshBucket(this._nowMs);
        this._settings = normalizeSettings(opts.rawSettings);
        this._state =
            opts.rawState !== undefined
                ? hydratePersistedState(opts.rawState, this._settings)
                : createDefaultState(this._settings);
    }
    _generateId(prefix) {
        this._idCounter += 1;
        return prefix + "-" + String(this._nowMs) + "-" + String(this._idCounter);
    }
    _syncAudioEffect(effects, forceEmit) {
        const pomodoroAutoDndOwned = this._state.pomodoro.priorDndState === false;
        const next = resolveAudioStream(this._state.activeAlerts, this._dndActive, this._completedChimeIds, pomodoroAutoDndOwned);
        if (forceEmit || !areAudioStreamsEqual(this._lastAudioStream, next)) {
            this._lastAudioStream = next;
            effects.push({
                type: "syncAudio",
                playing: next.playing,
                mode: next.mode,
                sound: next.sound,
                alertId: next.alertId,
            });
        }
    }
    _reconcilePomodoroDnd(effects) {
        const dndRes = reconcilePomodoroAutoDnd(this._state.pomodoro, this._settings, this._dndActive);
        this._state.pomodoro = dndRes.state;
        this._dndActive = dndRes.nextDndActive;
        if (dndRes.dndEffect !== null) {
            effects.push({ type: "setDnd", enabled: dndRes.dndEffect });
        }
        return dndRes.changed || dndRes.dndEffect !== null;
    }
    _enqueueAlert(input, effects, nowMs) {
        const existing = findAlertBySource(this._state.activeAlerts, input.sourceType, input.sourceId);
        if (existing) {
            return existing;
        }
        const alertId = typeof input.id === "string" && input.id.trim().length > 0
            ? input.id.trim()
            : this._generateId("alert");
        const alert = createRingingAlert({
            id: alertId,
            sourceType: input.sourceType,
            sourceId: input.sourceId,
            label: input.label,
            startedAtMs: input.startedAtMs,
        }, this._settings, nowMs);
        this._state.activeAlerts.push(alert);
        effects.push(buildNotificationEffect(alert, this._dndActive));
        return alert;
    }
    _dismissAlertById(alertId, effects, resetSource) {
        const idx = findAlertIndexById(this._state.activeAlerts, alertId);
        if (idx === -1) {
            return null;
        }
        const removed = this._state.activeAlerts.splice(idx, 1)[0] || null;
        if (!removed) {
            return null;
        }
        delete this._completedChimeIds[removed.id];
        effects.push({ type: "dismissNotification", alertId: removed.id });
        if (resetSource) {
            if (removed.sourceType === "timer") {
                resetTimerItem(this._state.timers, removed.sourceId);
            }
            else if (removed.sourceType === "pomodoro" &&
                this._state.pomodoro.status === "ringing") {
                this._state.pomodoro.status = "idle";
            }
        }
        return removed;
    }
    _dismissAlertBySource(sourceType, sourceId, effects) {
        const alert = findAlertBySource(this._state.activeAlerts, sourceType, sourceId);
        if (!alert) {
            return false;
        }
        this._dismissAlertById(alert.id, effects, false);
        return true;
    }
    _evaluateAlarms(effectiveNow, effects, emitAlertNotifications) {
        const evaluated = evaluateDueAlarms(this._state.alarms, effectiveNow, this._settings.missedAlarmGraceMinutes);
        const use24Hour = this._settings.timeFormatOverride !== "12h";
        for (let i = 0; i < evaluated.ringing.length; i++) {
            const evt = evaluated.ringing[i];
            if (!evt) {
                continue;
            }
            const label = formatAlarmDisplayLabel(evt.alarm, use24Hour);
            if (emitAlertNotifications) {
                this._enqueueAlert({
                    sourceType: "alarm",
                    sourceId: evt.alarm.id,
                    label: label,
                    startedAtMs: effectiveNow,
                }, effects, effectiveNow);
            }
            else if (!findAlertBySource(this._state.activeAlerts, "alarm", evt.alarm.id)) {
                const alert = createRingingAlert({
                    id: this._generateId("alert"),
                    sourceType: "alarm",
                    sourceId: evt.alarm.id,
                    label: label,
                    startedAtMs: effectiveNow,
                }, this._settings, effectiveNow);
                this._state.activeAlerts.push(alert);
            }
        }
        for (let i = 0; i < evaluated.missed.length; i++) {
            const evt = evaluated.missed[i];
            if (!evt) {
                continue;
            }
            effects.push({
                type: "showNotification",
                alertId: "missed-" + evt.alarm.id + "-" + String(evt.dueMs),
                title: "Missed alarm",
                body: formatMissedAlarmBody(evt.alarm, evt.dueMs, evt.fromSnooze, use24Hour),
                urgency: "normal",
                actions: [],
            });
        }
        return evaluated.mutated;
    }
    getSnapshot(nowMs) {
        const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : this._nowMs;
        const stateCopy = clonePersistedState(this._state);
        const settingsCopy = JSON.parse(JSON.stringify(this._settings));
        const visibleSubTabs = getVisibleSubTabs(settingsCopy);
        const activeSubTab = resolveVisibleSubTab(stateCopy.activeSubTab, settingsCopy);
        stateCopy.activeSubTab = activeSubTab;
        const hasActiveWork = computeHasActiveWork(stateCopy);
        return {
            nowMs: effectiveNow,
            state: stateCopy,
            settings: settingsCopy,
            visibleSubTabs: visibleSubTabs,
            activeSubTab: activeSubTab,
            ringingAlerts: stateCopy.activeAlerts,
            hasActiveWork: hasActiveWork,
            barVisible: computeBarVisible(settingsCopy, hasActiveWork),
        };
    }
    serializeState() {
        return clonePersistedState(this._state);
    }
    hydrateState(rawState, nowMs) {
        const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : this._nowMs;
        this._nowMs = effectiveNow;
        this._lastTimezoneBucket = getTimezoneRefreshBucket(effectiveNow);
        this._completedChimeIds = {};
        this._lastAudioStream = {
            playing: SILENT_AUDIO_STREAM.playing,
            mode: SILENT_AUDIO_STREAM.mode,
            sound: SILENT_AUDIO_STREAM.sound,
            alertId: SILENT_AUDIO_STREAM.alertId,
        };
        this._state = hydratePersistedState(rawState, this._settings);
        const effects = [];
        let mutated = false;
        const ianas = collectUniqueIanas(this._state.worldClocks);
        if (ianas.length > 0) {
            effects.push({ type: "refreshTimezones", ianas: ianas });
        }
        // 1. Auto-stop any persisted alerts whose safety timeout already elapsed while offline
        const pomodoroResult = completePomodoroIfExpired(this._state.pomodoro, this._settings, effectiveNow);
        if (pomodoroResult.completed) {
            mutated = true;
            this._state.pomodoro = pomodoroResult.state;
            this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
            if (pomodoroResult.completedPhase === "work") {
                // Restore prior DND before enqueuing Work-complete notification/chime
                this._reconcilePomodoroDnd(effects);
                this._enqueueAlert({
                    sourceType: "pomodoro",
                    sourceId: POMODORO_SOURCE_ID,
                    label: pomodoroResult.completionLabel,
                    startedAtMs: pomodoroResult.completedAtMs,
                }, effects, effectiveNow);
            }
            else {
                // Enqueue Break-complete notification under Break's DND state, then apply Work auto-DND if auto-advanced
                this._enqueueAlert({
                    sourceType: "pomodoro",
                    sourceId: POMODORO_SOURCE_ID,
                    label: pomodoroResult.completionLabel,
                    startedAtMs: pomodoroResult.completedAtMs,
                }, effects, effectiveNow);
                this._reconcilePomodoroDnd(effects);
            }
        }
        const expiredAlerts = collectExpiredAutoStopAlerts(this._state.activeAlerts, effectiveNow);
        for (let i = 0; i < expiredAlerts.length; i++) {
            const alert = expiredAlerts[i];
            if (!alert) {
                continue;
            }
            const idx = findAlertIndexById(this._state.activeAlerts, alert.id);
            if (idx !== -1) {
                this._state.activeAlerts.splice(idx, 1);
            }
            if (alert.sourceType === "timer") {
                resetTimerItem(this._state.timers, alert.sourceId);
            }
            else if (alert.sourceType === "pomodoro" &&
                this._state.pomodoro.status === "ringing") {
                this._state.pomodoro.status = "idle";
            }
            mutated = true;
        }
        // 2. Reconcile running timers that expired while DMS was stopped
        const timerAutoStopMs = Math.max(1, this._settings.timerAutoStopMinutes) * ONE_MINUTE_MS;
        const expiredTimers = collectExpiredRunningTimers(this._state.timers, effectiveNow);
        for (let i = 0; i < expiredTimers.length; i++) {
            const timer = expiredTimers[i];
            if (!timer) {
                continue;
            }
            mutated = true;
            const startedAt = timer.expiredAtMs !== null ? timer.expiredAtMs : effectiveNow;
            if (effectiveNow >= startedAt + timerAutoStopMs) {
                resetTimerItem(this._state.timers, timer.id);
            }
            else if (!findAlertBySource(this._state.activeAlerts, "timer", timer.id)) {
                const alert = createRingingAlert({
                    id: this._generateId("alert"),
                    sourceType: "timer",
                    sourceId: timer.id,
                    label: timer.label || formatPresetDuration(timer.durationMs),
                    startedAtMs: startedAt,
                }, this._settings, effectiveNow);
                this._state.activeAlerts.push(alert);
            }
        }
        // 3. Reconcile orphaned ringing timers without an active alert
        for (let i = 0; i < this._state.timers.length; i++) {
            const timer = this._state.timers[i];
            if (!timer || timer.status !== "ringing") {
                continue;
            }
            if (findAlertBySource(this._state.activeAlerts, "timer", timer.id)) {
                continue;
            }
            mutated = true;
            const startedAt = timer.expiredAtMs !== null ? timer.expiredAtMs : effectiveNow;
            if (effectiveNow >= startedAt + timerAutoStopMs) {
                resetTimerItem(this._state.timers, timer.id);
            }
            else {
                const alert = createRingingAlert({
                    id: this._generateId("alert"),
                    sourceType: "timer",
                    sourceId: timer.id,
                    label: timer.label || formatPresetDuration(timer.durationMs),
                    startedAtMs: startedAt,
                }, this._settings, effectiveNow);
                this._state.activeAlerts.push(alert);
            }
        }
        // 3b. Reconcile persisted Pomodoro phase expiry and auto-DND state
        const pomodoroExpired = completePomodoroIfExpired(this._state.pomodoro, this._settings, effectiveNow);
        if (pomodoroExpired.completed) {
            mutated = true;
            const isStale = effectiveNow >= pomodoroExpired.completedAtMs + timerAutoStopMs;
            if (isStale) {
                this._state.pomodoro = {
                    phase: pomodoroExpired.state.phase,
                    status: "idle",
                    completedWorkSessions: pomodoroExpired.state.completedWorkSessions,
                    durationMs: pomodoroExpired.state.durationMs,
                    remainingMs: pomodoroExpired.state.durationMs,
                    endAtMs: null,
                    priorDndState: pomodoroExpired.state.priorDndState,
                };
                this._reconcilePomodoroDnd(effects);
            }
            else {
                this._state.pomodoro = pomodoroExpired.state;
                this._reconcilePomodoroDnd(effects);
                if (!findAlertBySource(this._state.activeAlerts, "pomodoro", POMODORO_SOURCE_ID)) {
                    const alert = createRingingAlert({
                        id: this._generateId("alert"),
                        sourceType: "pomodoro",
                        sourceId: POMODORO_SOURCE_ID,
                        label: pomodoroExpired.completionLabel,
                        startedAtMs: pomodoroExpired.completedAtMs,
                    }, this._settings, effectiveNow);
                    this._state.activeAlerts.push(alert);
                }
            }
        }
        else {
            if (this._state.pomodoro.status === "ringing" &&
                !findAlertBySource(this._state.activeAlerts, "pomodoro", POMODORO_SOURCE_ID)) {
                this._state.pomodoro.status = "idle";
                mutated = true;
            }
            const needsRunningDndSync = this._state.pomodoro.status === "running";
            const hasStuckAutoDnd = this._state.pomodoro.status !== "running" &&
                this._state.pomodoro.priorDndState === false &&
                this._dndActive === true;
            if ((needsRunningDndSync || hasStuckAutoDnd) && this._reconcilePomodoroDnd(effects)) {
                mutated = true;
            }
        }
        // 3c. Reconcile alarms missed/due while DMS was stopped
        if (this._evaluateAlarms(effectiveNow, effects, false)) {
            mutated = true;
        }
        // 4. Re-emit notifications and coordinated audio for surviving active alerts
        for (let i = 0; i < this._state.activeAlerts.length; i++) {
            const alert = this._state.activeAlerts[i];
            if (alert) {
                effects.push(buildNotificationEffect(alert, this._dndActive));
            }
        }
        this._syncAudioEffect(effects, false);
        if (mutated) {
            effects.push({ type: "persistState", state: this.serializeState() });
        }
        return {
            snapshot: this.getSnapshot(effectiveNow),
            effects: effects,
        };
    }
    updateSettings(rawSettings, nowMs) {
        const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : this._nowMs;
        this._nowMs = effectiveNow;
        this._settings = normalizeSettings(rawSettings);
        const effects = [];
        let mutated = false;
        const resolvedTab = resolveVisibleSubTab(this._state.activeSubTab, this._settings);
        if (resolvedTab !== this._state.activeSubTab) {
            this._state.activeSubTab = resolvedTab;
            mutated = true;
        }
        if (this._state.pomodoro.status === "idle") {
            const nextPhaseMs = getPomodoroPhaseDurationMs(this._state.pomodoro.phase, this._settings);
            if (this._state.pomodoro.durationMs !== nextPhaseMs ||
                this._state.pomodoro.remainingMs !== nextPhaseMs) {
                this._state.pomodoro.durationMs = nextPhaseMs;
                this._state.pomodoro.remainingMs = nextPhaseMs;
                mutated = true;
            }
        }
        if (this._reconcilePomodoroDnd(effects)) {
            mutated = true;
            this._syncAudioEffect(effects, false);
        }
        if (mutated) {
            effects.push({ type: "persistState", state: this.serializeState() });
        }
        return {
            snapshot: this.getSnapshot(effectiveNow),
            effects: effects,
        };
    }
    tick(nowMs) {
        if (typeof nowMs === "number" && isFinite(nowMs)) {
            this._nowMs = nowMs;
        }
        const effectiveNow = this._nowMs;
        const effects = [];
        let mutated = false;
        const currentBucket = getTimezoneRefreshBucket(effectiveNow);
        if (currentBucket !== this._lastTimezoneBucket) {
            this._lastTimezoneBucket = currentBucket;
            const ianas = collectUniqueIanas(this._state.worldClocks);
            if (ianas.length > 0) {
                effects.push({ type: "refreshTimezones", ianas: ianas });
            }
        }
        const expiredTimers = collectExpiredRunningTimers(this._state.timers, effectiveNow);
        for (let i = 0; i < expiredTimers.length; i++) {
            const timer = expiredTimers[i];
            if (!timer) {
                continue;
            }
            mutated = true;
            const startedAt = timer.expiredAtMs !== null ? timer.expiredAtMs : effectiveNow;
            const label = timer.label || formatPresetDuration(timer.durationMs);
            this._enqueueAlert({
                sourceType: "timer",
                sourceId: timer.id,
                label: label,
                startedAtMs: startedAt,
            }, effects, effectiveNow);
        }
        const pomodoroResult = completePomodoroIfExpired(this._state.pomodoro, this._settings, effectiveNow);
        if (pomodoroResult.completed) {
            mutated = true;
            this._state.pomodoro = pomodoroResult.state;
            this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
            if (pomodoroResult.completedPhase === "work") {
                // Restore prior DND before enqueuing Work-complete notification/chime
                this._reconcilePomodoroDnd(effects);
                this._enqueueAlert({
                    sourceType: "pomodoro",
                    sourceId: POMODORO_SOURCE_ID,
                    label: pomodoroResult.completionLabel,
                    startedAtMs: pomodoroResult.completedAtMs,
                }, effects, effectiveNow);
            }
            else {
                // Enqueue Break-complete notification under Break's DND state, then apply Work auto-DND if auto-advanced
                this._enqueueAlert({
                    sourceType: "pomodoro",
                    sourceId: POMODORO_SOURCE_ID,
                    label: pomodoroResult.completionLabel,
                    startedAtMs: pomodoroResult.completedAtMs,
                }, effects, effectiveNow);
                this._reconcilePomodoroDnd(effects);
            }
        }
        if (this._evaluateAlarms(effectiveNow, effects, true)) {
            mutated = true;
        }
        const expiredAlerts = collectExpiredAutoStopAlerts(this._state.activeAlerts, effectiveNow);
        for (let i = 0; i < expiredAlerts.length; i++) {
            const alert = expiredAlerts[i];
            if (!alert) {
                continue;
            }
            this._dismissAlertById(alert.id, effects, true);
            mutated = true;
        }
        this._syncAudioEffect(effects, false);
        if (mutated) {
            effects.push({ type: "persistState", state: this.serializeState() });
        }
        return {
            snapshot: this.getSnapshot(effectiveNow),
            effects: effects,
        };
    }
    dispatch(command, nowMs) {
        const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : this._nowMs;
        this._nowMs = effectiveNow;
        const effects = [];
        switch (command.type) {
            case "setActiveSubTab": {
                const nextTab = resolveVisibleSubTab(command.subTab, this._settings);
                if (nextTab !== this._state.activeSubTab) {
                    this._state.activeSubTab = nextTab;
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "openTab": {
                let targetTab = this._state.activeSubTab;
                if (command.subTab !== undefined) {
                    targetTab = resolveVisibleSubTab(command.subTab, this._settings);
                    if (targetTab !== this._state.activeSubTab) {
                        this._state.activeSubTab = targetTab;
                        effects.push({ type: "persistState", state: this.serializeState() });
                    }
                }
                effects.push({ type: "openTab", subTab: targetTab });
                break;
            }
            // Timers (#3)
            case "startTimer": {
                const timerId = typeof command.id === "string" && command.id.trim().length > 0
                    ? command.id.trim()
                    : this._generateId("timer");
                const created = startTimerItem(this._state.timers, { id: timerId, durationMs: command.durationMs, label: command.label }, effectiveNow);
                if (created) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "startTimerFromPreset": {
                const preset = findPresetById(this._state.timerPresets, command.presetId);
                if (preset) {
                    const timerId = this._generateId("timer");
                    const created = startTimerItem(this._state.timers, { id: timerId, durationMs: preset.durationMs, label: preset.label }, effectiveNow);
                    if (created) {
                        effects.push({ type: "persistState", state: this.serializeState() });
                    }
                }
                break;
            }
            case "pauseTimer": {
                if (pauseTimerItem(this._state.timers, command.id, effectiveNow)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "resumeTimer": {
                if (resumeTimerItem(this._state.timers, command.id, effectiveNow)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "addTimerMinute": {
                const delta = command.deltaMs !== undefined ? command.deltaMs : ONE_MINUTE_MS;
                const res = addTimerDurationItem(this._state.timers, command.id, delta, effectiveNow);
                if (res.changed) {
                    if (res.wasRinging) {
                        this._dismissAlertBySource("timer", command.id, effects);
                        this._syncAudioEffect(effects, false);
                    }
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "resetTimer": {
                const res = resetTimerItem(this._state.timers, command.id);
                if (res.changed) {
                    if (res.wasRinging) {
                        this._dismissAlertBySource("timer", command.id, effects);
                        this._syncAudioEffect(effects, false);
                    }
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "deleteTimer": {
                const res = deleteTimerItem(this._state.timers, command.id);
                if (res.changed) {
                    if (res.wasRinging) {
                        this._dismissAlertBySource("timer", command.id, effects);
                        this._syncAudioEffect(effects, false);
                    }
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "pauseAllTimers": {
                if (pauseAllTimerItems(this._state.timers, effectiveNow)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "addTimerPreset": {
                const presetId = typeof command.id === "string" && command.id.trim().length > 0
                    ? command.id.trim()
                    : this._generateId("preset");
                const created = addTimerPresetItem(this._state.timerPresets, {
                    id: presetId,
                    label: command.label,
                    durationMs: command.durationMs,
                });
                if (created) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "updateTimerPreset": {
                if (updateTimerPresetItem(this._state.timerPresets, {
                    id: command.id,
                    label: command.label,
                    durationMs: command.durationMs,
                })) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "deleteTimerPreset": {
                if (deleteTimerPresetItem(this._state.timerPresets, command.id)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            // Shared Alert Engine (#3)
            case "enqueueAlert": {
                const beforeLen = this._state.activeAlerts.length;
                this._enqueueAlert({
                    id: command.id,
                    sourceType: command.sourceType,
                    sourceId: command.sourceId,
                    label: command.label,
                    startedAtMs: command.startedAtMs,
                }, effects, effectiveNow);
                if (this._state.activeAlerts.length !== beforeLen) {
                    this._syncAudioEffect(effects, false);
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "dismissAlert": {
                if (this._dismissAlertById(command.alertId, effects, true)) {
                    this._syncAudioEffect(effects, false);
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "dismissAllAlerts": {
                if (this._state.activeAlerts.length > 0) {
                    const ids = [];
                    for (let i = 0; i < this._state.activeAlerts.length; i++) {
                        const alert = this._state.activeAlerts[i];
                        if (alert) {
                            ids.push(alert.id);
                        }
                    }
                    for (let i = 0; i < ids.length; i++) {
                        const id = ids[i];
                        if (id) {
                            this._dismissAlertById(id, effects, true);
                        }
                    }
                    this._syncAudioEffect(effects, false);
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "handleAlertAction": {
                const idx = findAlertIndexById(this._state.activeAlerts, command.alertId);
                if (idx !== -1) {
                    const alert = this._state.activeAlerts[idx];
                    if (alert) {
                        if (command.action === "addMinute" && alert.sourceType === "timer") {
                            addTimerDurationItem(this._state.timers, alert.sourceId, ONE_MINUTE_MS, effectiveNow);
                            this._dismissAlertById(alert.id, effects, false);
                        }
                        else if (command.action === "snooze" && alert.sourceType === "alarm") {
                            const snoozeUntil = effectiveNow + this._settings.snoozeDurationMinutes * ONE_MINUTE_MS;
                            setAlarmSnoozeUntil(this._state.alarms, alert.sourceId, snoozeUntil);
                            this._dismissAlertById(alert.id, effects, false);
                        }
                        else {
                            this._dismissAlertById(alert.id, effects, true);
                        }
                        this._syncAudioEffect(effects, false);
                        effects.push({ type: "persistState", state: this.serializeState() });
                    }
                }
                break;
            }
            case "alertChimeFinished": {
                if (findAlertIndexById(this._state.activeAlerts, command.alertId) !== -1) {
                    this._completedChimeIds[command.alertId] = true;
                    this._syncAudioEffect(effects, false);
                }
                break;
            }
            case "setDndState": {
                const nextDnd = command.enabled === true;
                if (nextDnd !== this._dndActive) {
                    this._dndActive = nextDnd;
                    this._syncAudioEffect(effects, false);
                }
                break;
            }
            // World Clock (#5)
            case "addWorldClock": {
                if (addWorldClockCity(this._state.worldClocks, command.catalogId, command.city)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                    const ianas = collectUniqueIanas(this._state.worldClocks);
                    if (ianas.length > 0) {
                        effects.push({ type: "refreshTimezones", ianas: ianas });
                    }
                }
                break;
            }
            case "removeWorldClock": {
                if (removeWorldClockCity(this._state.worldClocks, command.id)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "reorderWorldClock": {
                if (reorderWorldClockCities(this._state.worldClocks, command.fromIndex, command.toIndex)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "applyTimezoneOffsets": {
                if (applyWorldClockOffsets(this._state.worldClocks, command.offsets)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            // Alarms (#6)
            case "addAlarm": {
                const alarmId = typeof command.id === "string" && command.id.trim().length > 0
                    ? command.id.trim()
                    : this._generateId("alarm");
                const created = addAlarmItem(this._state.alarms, {
                    id: alarmId,
                    hour: command.hour,
                    minute: command.minute,
                    label: command.label,
                    weekdays: command.weekdays,
                    enabled: command.enabled,
                }, effectiveNow);
                if (created) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "updateAlarm": {
                const res = updateAlarmItem(this._state.alarms, {
                    id: command.id,
                    hour: command.hour,
                    minute: command.minute,
                    label: command.label,
                    weekdays: command.weekdays,
                    enabled: command.enabled,
                }, effectiveNow);
                if (res.changed) {
                    if (res.shouldDismissAlert) {
                        this._dismissAlertBySource("alarm", command.id, effects);
                        this._syncAudioEffect(effects, false);
                    }
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "toggleAlarm": {
                const res = toggleAlarmItem(this._state.alarms, command.id, effectiveNow, command.enabled);
                if (res.changed) {
                    if (res.shouldDismissAlert) {
                        this._dismissAlertBySource("alarm", command.id, effects);
                        this._syncAudioEffect(effects, false);
                    }
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "deleteAlarm": {
                if (deleteAlarmItem(this._state.alarms, command.id)) {
                    this._dismissAlertBySource("alarm", command.id, effects);
                    this._syncAudioEffect(effects, false);
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "snoozeAlarm": {
                const alert = findAlertBySource(this._state.activeAlerts, "alarm", command.id);
                if (alert) {
                    const minutes = typeof command.durationMinutes === "number" &&
                        isFinite(command.durationMinutes) &&
                        command.durationMinutes > 0
                        ? Math.round(command.durationMinutes)
                        : this._settings.snoozeDurationMinutes;
                    const snoozeUntil = effectiveNow + minutes * ONE_MINUTE_MS;
                    setAlarmSnoozeUntil(this._state.alarms, command.id, snoozeUntil);
                    this._dismissAlertById(alert.id, effects, false);
                    this._syncAudioEffect(effects, false);
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "cancelAlarmSnooze": {
                if (cancelAlarmSnoozeItem(this._state.alarms, command.id)) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            // Stopwatch (#4)
            case "stopwatchStart": {
                const res = startStopwatch(this._state.stopwatch, effectiveNow);
                if (res.changed) {
                    this._state.stopwatch = res.state;
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "stopwatchPause": {
                const res = pauseStopwatch(this._state.stopwatch, effectiveNow);
                if (res.changed) {
                    this._state.stopwatch = res.state;
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "stopwatchToggle": {
                const res = toggleStopwatch(this._state.stopwatch, effectiveNow);
                if (res.changed) {
                    this._state.stopwatch = res.state;
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "stopwatchLap": {
                const res = recordStopwatchLap(this._state.stopwatch, effectiveNow);
                if (res.changed) {
                    this._state.stopwatch = res.state;
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "stopwatchReset": {
                const res = resetStopwatch(this._state.stopwatch);
                if (res.changed) {
                    this._state.stopwatch = res.state;
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "stopwatchCopyLaps": {
                const laps = this._state.stopwatch.laps;
                if (laps.length > 0) {
                    const text = formatStopwatchLapsForClipboard(laps);
                    if (text) {
                        const count = laps.length;
                        const toastMessage = count === 1
                            ? "Copied 1 lap to clipboard"
                            : "Copied " + String(count) + " laps to clipboard";
                        effects.push({
                            type: "copyClipboard",
                            text: text,
                            toastMessage: toastMessage,
                        });
                    }
                }
                break;
            }
            // Pomodoro (#7)
            case "pomodoroStart": {
                const res = startPomodoro(this._state.pomodoro, this._settings, effectiveNow);
                if (res.changed) {
                    this._state.pomodoro = res.state;
                    const hadAlert = this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
                    const dndChanged = this._reconcilePomodoroDnd(effects);
                    if (hadAlert || dndChanged) {
                        this._syncAudioEffect(effects, false);
                    }
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "pomodoroPause": {
                const res = pausePomodoro(this._state.pomodoro, effectiveNow);
                if (res.changed) {
                    this._state.pomodoro = res.state;
                    if (this._reconcilePomodoroDnd(effects)) {
                        this._syncAudioEffect(effects, false);
                    }
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "pomodoroToggle": {
                const wasRunning = this._state.pomodoro.status === "running";
                const res = wasRunning
                    ? pausePomodoro(this._state.pomodoro, effectiveNow)
                    : startPomodoro(this._state.pomodoro, this._settings, effectiveNow);
                if (res.changed) {
                    this._state.pomodoro = res.state;
                    const hadAlert = !wasRunning && this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
                    const dndChanged = this._reconcilePomodoroDnd(effects);
                    if (hadAlert || dndChanged) {
                        this._syncAudioEffect(effects, false);
                    }
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "pomodoroReset": {
                const res = resetPomodoro(this._state.pomodoro, this._settings, command.resetCycle === true);
                const hadAlert = this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
                if (res.changed) {
                    this._state.pomodoro = res.state;
                }
                const dndChanged = this._reconcilePomodoroDnd(effects);
                if (hadAlert || dndChanged) {
                    this._syncAudioEffect(effects, false);
                }
                if (res.changed || hadAlert || dndChanged) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
            case "pomodoroSkip": {
                const res = skipPomodoroPhase(this._state.pomodoro, this._settings);
                const hadAlert = this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
                if (res.changed) {
                    this._state.pomodoro = res.state;
                }
                const dndChanged = this._reconcilePomodoroDnd(effects);
                if (hadAlert || dndChanged) {
                    this._syncAudioEffect(effects, false);
                }
                if (res.changed || hadAlert || dndChanged) {
                    effects.push({ type: "persistState", state: this.serializeState() });
                }
                break;
            }
        }
        return {
            snapshot: this.getSnapshot(effectiveNow),
            effects: effects,
        };
    }
    getSurfaceProjection(nowMs, use24Hour, options) {
        const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : this._nowMs;
        return computeSurfaceProjection(this._state, this._settings, effectiveNow, use24Hour, options);
    }
    handleIpc(command, args, nowMs, use24Hour) {
        const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : this._nowMs;
        this._nowMs = effectiveNow;
        const safeArgs = Array.isArray(args) ? args : [];
        return executeIpcCommand(this, command, safeArgs, effectiveNow, use24Hour);
    }
}
export function createClockEngine(options) {
    return new ClockEngine(options);
}
