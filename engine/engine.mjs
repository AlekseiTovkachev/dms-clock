import { getVisibleSubTabs, normalizeSettings, resolveVisibleSubTab } from "./settings.mjs";
import { clonePersistedState, createDefaultState, hydratePersistedState } from "./state.mjs";
import { SILENT_AUDIO_STREAM, areAudioStreamsEqual, buildNotificationEffect, collectExpiredAutoStopAlerts, createRingingAlert, findAlertBySource, findAlertIndexById, resolveAudioStream, } from "./alerts.mjs";
import { ONE_MINUTE_MS, addTimerDurationItem, addTimerPresetItem, collectExpiredRunningTimers, deleteTimerItem, deleteTimerPresetItem, findPresetById, formatPresetDuration, pauseAllTimerItems, pauseTimerItem, resetTimerItem, resumeTimerItem, startTimerItem, updateTimerPresetItem, } from "./timers.mjs";
import { formatStopwatchLapsForClipboard, pauseStopwatch, recordStopwatchLap, resetStopwatch, startStopwatch, toggleStopwatch, } from "./stopwatch.mjs";
import { addWorldClockCity, applyWorldClockOffsets, collectUniqueIanas, getTimezoneRefreshBucket, removeWorldClockCity, reorderWorldClockCities, } from "./worldClock.mjs";
import { addAlarmItem, cancelAlarmSnoozeItem, deleteAlarmItem, evaluateDueAlarms, formatAlarmDisplayLabel, formatMissedAlarmBody, setAlarmSnoozeUntil, toggleAlarmItem, updateAlarmItem, } from "./alarms.mjs";
import { POMODORO_SOURCE_ID, completePomodoroIfExpired, getPomodoroPhaseDurationMs, pausePomodoro, reconcilePomodoroAutoDnd, resetPomodoro, skipPomodoroPhase, startPomodoro, } from "./pomodoro.mjs";
import { computeSurfaceProjection } from "./projections.mjs";
import { executeIpcCommand } from "./ipc.mjs";
export * from "./types.mjs";
export { ALL_SUB_TABS, DEFAULT_SOUND_PRESETS, FREEDESKTOP_SOUND_DIR, buildSoundOptions, createDefaultSettings, formatSoundPresetLabel, getDefaultSoundPath, getVisibleSubTabs, inspectSoundResolution, isValidCustomSoundPath, normalizeCustomSoundPath, normalizeSettings, parseDiscoveredSoundsOutput, resolveSoundPath, resolveTestSoundPath, resolveVisibleSubTab, } from "./settings.mjs";
export { STATE_SCHEMA_VERSION, createDefaultState, createDefaultTimerPresets, hydratePersistedState } from "./state.mjs";
export { SILENT_AUDIO_STREAM, areAudioStreamsEqual, buildNotificationEffect, collectExpiredAutoStopAlerts, createRingingAlert, findAlertBySource, findAlertIndexById, getAlertNotificationActions, getAlertNotificationBody, getAlertNotificationTitle, resolveAlertPolicy, resolveAudioStream, selectPrimaryAlert, } from "./alerts.mjs";
export { ONE_MINUTE_MS, formatOvertimeDuration, formatPresetDuration, formatTimerDuration, getTimerOvertimeMs, getTimerProgress, getTimerRemainingMs, parseTimerDurationMs, } from "./timers.mjs";
export { LOCAL_IANA_KEY, LOCAL_TIMEZONE_KEY, WORLD_CLOCK_CATALOG, buildBatchedTimezoneCommand, computeLocalClockDisplay, computeWorldClockDisplay, findCatalogCityById, findCityCoordinates, formatDayDelta, formatRelativeOffset, formatUtcOffset, getLocalOffsetMinutes, isValidIanaTimezone, parseBatchedTimezoneOutput, parseLocalIanaFromTimezoneOutput, parseUtcOffsetString, resolveUse24HourClock, searchWorldClockCatalog, } from "./worldClock.mjs";
export { formatStopwatchDuration, formatStopwatchLapsForClipboard, getCurrentLapSplitMs, getStopwatchElapsedMs, } from "./stopwatch.mjs";
export { computeInitialDateKeyWatermark, computeNextAlarmRingMs, formatAlarmDisplayLabel, formatAlarmTime, formatLocalDateKey, formatMissedAlarmBody, formatNextRingPreview, formatWeekdaySummary, getNextUpcomingAlarm, isValidAlarmTime, normalizeWeekdays, parseLocalDateKey, } from "./alarms.mjs";
export { POMODORO_SOURCE_ID, getNextPomodoroTransition, getPomodoroCompletedInCycle, getPomodoroCompletionLabel, getPomodoroPhaseDurationMs, getPomodoroPhaseLabel, getPomodoroProgress, getPomodoroRemainingMs, getPomodoroSessionNumber, } from "./pomodoro.mjs";
export { computeSurfaceProjection, quickItems } from "./projections.mjs";
export { IPC_COMMANDS, buildIpcStatusPayload, executeIpcCommand, parseIpcSubTab } from "./ipc.mjs";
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
        this._lastAudioStream = Object.assign({}, SILENT_AUDIO_STREAM);
        const opts = options || {};
        this._nowMs = finiteNow(opts.nowMs, Date.now());
        this._lastTimezoneBucket = getTimezoneRefreshBucket(this._nowMs);
        this._settings = normalizeSettings(opts.rawSettings);
        this._state = opts.rawState !== undefined
            ? hydratePersistedState(opts.rawState, this._settings)
            : createDefaultState(this._settings);
    }
    _generateId(prefix) {
        return `${prefix}-${this._nowMs}-${++this._idCounter}`;
    }
    _persist(effects) {
        effects.push({ type: "persistState", state: this.serializeState() });
    }
    _syncAudioEffect(effects, forceEmit = false) {
        const next = resolveAudioStream(this._state.activeAlerts, this._dndActive, undefined, this._state.pomodoro.priorDndState === false);
        if (forceEmit || !areAudioStreamsEqual(this._lastAudioStream, next)) {
            this._lastAudioStream = next;
            effects.push(Object.assign({ type: "syncAudio" }, next));
        }
    }
    _reconcilePomodoroDnd(effects) {
        const res = reconcilePomodoroAutoDnd(this._state.pomodoro, this._settings, this._dndActive);
        this._state.pomodoro = res.state;
        this._dndActive = res.nextDndActive;
        if (res.dndEffect !== null)
            effects.push({ type: "setDnd", enabled: res.dndEffect });
        return res.changed || res.dndEffect !== null;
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
    _dismissAlertById(alertId, effects, resetSource) {
        const idx = findAlertIndexById(this._state.activeAlerts, alertId);
        if (idx === -1)
            return null;
        const [removed] = this._state.activeAlerts.splice(idx, 1);
        if (!removed)
            return null;
        effects.push({ type: "dismissNotification", alertId: removed.id });
        if (resetSource) {
            if (removed.sourceType === "timer")
                resetTimerItem(this._state.timers, removed.sourceId);
            else if (removed.sourceType === "pomodoro" && this._state.pomodoro.status === "ringing") {
                this._state.pomodoro.status = "idle";
            }
        }
        return removed;
    }
    _dismissAlertBySource(sourceType, sourceId, effects) {
        const alert = findAlertBySource(this._state.activeAlerts, sourceType, sourceId);
        if (!alert)
            return false;
        this._dismissAlertById(alert.id, effects, false);
        return true;
    }
    _evaluateAlarms(now, effects, emitNotifications) {
        const evaluated = evaluateDueAlarms(this._state.alarms, now, this._settings.missedAlarmGraceMinutes);
        const use24Hour = this._settings.timeFormatOverride !== "12h";
        for (const evt of evaluated.ringing) {
            this._enqueueAlert({ sourceType: "alarm", sourceId: evt.alarm.id, label: formatAlarmDisplayLabel(evt.alarm, use24Hour), startedAtMs: now }, effects, now, emitNotifications);
        }
        for (const evt of evaluated.missed) {
            effects.push({
                type: "showNotification",
                alertId: `missed-${evt.alarm.id}-${evt.dueMs}`,
                title: "Missed alarm",
                body: formatMissedAlarmBody(evt.alarm, evt.dueMs, evt.fromSnooze, use24Hour),
                urgency: "normal",
                actions: [],
            });
        }
        return evaluated.mutated;
    }
    _applyStopwatch(res, effects) {
        if (!res.changed)
            return;
        this._state.stopwatch = res.state;
        this._persist(effects);
    }
    _applyPomodoro(res, dismissAlert, forceAlertCheck, effects) {
        if (!res.changed && !forceAlertCheck)
            return;
        if (res.changed)
            this._state.pomodoro = res.state;
        const hadAlert = dismissAlert && this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
        const dndChanged = this._reconcilePomodoroDnd(effects);
        if (hadAlert || dndChanged)
            this._syncAudioEffect(effects);
        if (res.changed || hadAlert || dndChanged)
            this._persist(effects);
    }
    _afterTimerChange(res, id, effects) {
        if (!res.changed)
            return;
        if (res.wasRinging) {
            this._dismissAlertBySource("timer", id, effects);
            this._syncAudioEffect(effects);
        }
        this._persist(effects);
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
        var _a;
        const now = finiteNow(nowMs, this._nowMs);
        this._nowMs = now;
        this._lastTimezoneBucket = getTimezoneRefreshBucket(now);
        this._lastAudioStream = Object.assign({}, SILENT_AUDIO_STREAM);
        this._state = hydratePersistedState(rawState, this._settings);
        const effects = [];
        let mutated = false;
        const ianas = collectUniqueIanas(this._state.worldClocks);
        if (ianas.length > 0)
            effects.push({ type: "refreshTimezones", ianas });
        // 1. Auto-stop persisted alerts whose safety timeout elapsed while offline
        for (const alert of collectExpiredAutoStopAlerts(this._state.activeAlerts, now)) {
            const idx = findAlertIndexById(this._state.activeAlerts, alert.id);
            if (idx !== -1)
                this._state.activeAlerts.splice(idx, 1);
            if (alert.sourceType === "timer")
                resetTimerItem(this._state.timers, alert.sourceId);
            else if (alert.sourceType === "pomodoro" && this._state.pomodoro.status === "ringing")
                this._state.pomodoro.status = "idle";
            mutated = true;
        }
        // 2. Reconcile newly expired and orphaned ringing timers
        const timerAutoStopMs = Math.max(1, this._settings.timerAutoStopMinutes) * ONE_MINUTE_MS;
        if (collectExpiredRunningTimers(this._state.timers, now).length > 0)
            mutated = true;
        for (const timer of this._state.timers) {
            if (timer.status !== "ringing" || findAlertBySource(this._state.activeAlerts, "timer", timer.id))
                continue;
            mutated = true;
            const startedAt = (_a = timer.expiredAtMs) !== null && _a !== void 0 ? _a : now;
            if (now >= startedAt + timerAutoStopMs)
                resetTimerItem(this._state.timers, timer.id);
            else
                this._enqueueAlert({ sourceType: "timer", sourceId: timer.id, label: timer.label || formatPresetDuration(timer.durationMs), startedAtMs: startedAt }, effects, now, false);
        }
        // 3. Reconcile Pomodoro expiry & auto-DND state
        const pomoExp = completePomodoroIfExpired(this._state.pomodoro, this._settings, now);
        if (pomoExp.completed) {
            mutated = true;
            if (now >= pomoExp.completedAtMs + timerAutoStopMs) {
                this._state.pomodoro = Object.assign(Object.assign({}, pomoExp.state), { status: "idle", remainingMs: pomoExp.state.durationMs, endAtMs: null });
                this._reconcilePomodoroDnd(effects);
            }
            else {
                this._state.pomodoro = pomoExp.state;
                this._reconcilePomodoroDnd(effects);
                this._enqueueAlert({ sourceType: "pomodoro", sourceId: POMODORO_SOURCE_ID, label: pomoExp.completionLabel, startedAtMs: pomoExp.completedAtMs }, effects, now, false);
            }
        }
        else {
            if (this._state.pomodoro.status === "ringing" && !findAlertBySource(this._state.activeAlerts, "pomodoro", POMODORO_SOURCE_ID)) {
                this._state.pomodoro.status = "idle";
                mutated = true;
            }
            const needsSync = this._state.pomodoro.status === "running" ||
                (this._state.pomodoro.priorDndState === false && this._dndActive === true);
            if (needsSync && this._reconcilePomodoroDnd(effects))
                mutated = true;
        }
        // 4. Reconcile due/missed alarms & re-emit notifications + audio
        if (this._evaluateAlarms(now, effects, false))
            mutated = true;
        for (const alert of this._state.activeAlerts)
            effects.push(buildNotificationEffect(alert, this._dndActive));
        this._syncAudioEffect(effects);
        if (mutated)
            this._persist(effects);
        return { snapshot: this.getSnapshot(now), effects };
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
        if (this._reconcilePomodoroDnd(effects)) {
            mutated = true;
            this._syncAudioEffect(effects);
        }
        if (mutated)
            this._persist(effects);
        return { snapshot: this.getSnapshot(now), effects };
    }
    tick(nowMs) {
        var _a;
        this._nowMs = finiteNow(nowMs, this._nowMs);
        const now = this._nowMs;
        const effects = [];
        let mutated = false;
        const bucket = getTimezoneRefreshBucket(now);
        if (bucket !== this._lastTimezoneBucket) {
            this._lastTimezoneBucket = bucket;
            effects.push({ type: "refreshTimezones", ianas: collectUniqueIanas(this._state.worldClocks) });
        }
        for (const timer of collectExpiredRunningTimers(this._state.timers, now)) {
            mutated = true;
            this._enqueueAlert({ sourceType: "timer", sourceId: timer.id, label: timer.label || formatPresetDuration(timer.durationMs), startedAtMs: (_a = timer.expiredAtMs) !== null && _a !== void 0 ? _a : now }, effects, now);
        }
        const pomo = completePomodoroIfExpired(this._state.pomodoro, this._settings, now);
        if (pomo.completed) {
            mutated = true;
            this._state.pomodoro = pomo.state;
            this._dismissAlertBySource("pomodoro", POMODORO_SOURCE_ID, effects);
            const alertInput = { sourceType: "pomodoro", sourceId: POMODORO_SOURCE_ID, label: pomo.completionLabel, startedAtMs: pomo.completedAtMs };
            if (pomo.completedPhase === "work") {
                this._reconcilePomodoroDnd(effects);
                this._enqueueAlert(alertInput, effects, now);
            }
            else {
                this._enqueueAlert(alertInput, effects, now);
                this._reconcilePomodoroDnd(effects);
            }
        }
        if (this._evaluateAlarms(now, effects, true))
            mutated = true;
        for (const alert of collectExpiredAutoStopAlerts(this._state.activeAlerts, now)) {
            this._dismissAlertById(alert.id, effects, true);
            mutated = true;
        }
        this._syncAudioEffect(effects);
        if (mutated)
            this._persist(effects);
        return { snapshot: this.getSnapshot(now), effects };
    }
    dispatch(command, nowMs) {
        var _a;
        const now = finiteNow(nowMs, this._nowMs);
        this._nowMs = now;
        const effects = [];
        switch (command.type) {
            case "setActiveSubTab": {
                const nextTab = resolveVisibleSubTab(command.subTab, this._settings);
                if (nextTab !== this._state.activeSubTab) {
                    this._state.activeSubTab = nextTab;
                    this._persist(effects);
                }
                break;
            }
            case "openTab": {
                let targetTab = this._state.activeSubTab;
                if (command.subTab !== undefined) {
                    targetTab = resolveVisibleSubTab(command.subTab, this._settings);
                    if (targetTab !== this._state.activeSubTab) {
                        this._state.activeSubTab = targetTab;
                        this._persist(effects);
                    }
                }
                effects.push({ type: "openTab", subTab: targetTab });
                break;
            }
            case "startTimer": {
                const id = typeof command.id === "string" && command.id.trim() ? command.id.trim() : this._generateId("timer");
                if (startTimerItem(this._state.timers, { id, durationMs: command.durationMs, label: command.label }, now))
                    this._persist(effects);
                break;
            }
            case "startTimerFromPreset": {
                const preset = findPresetById(this._state.timerPresets, command.presetId);
                if (preset && startTimerItem(this._state.timers, { id: this._generateId("timer"), durationMs: preset.durationMs, label: preset.label }, now)) {
                    this._persist(effects);
                }
                break;
            }
            case "pauseTimer":
                if (pauseTimerItem(this._state.timers, command.id, now))
                    this._persist(effects);
                break;
            case "resumeTimer":
                if (resumeTimerItem(this._state.timers, command.id, now))
                    this._persist(effects);
                break;
            case "addTimerMinute":
                this._afterTimerChange(addTimerDurationItem(this._state.timers, command.id, (_a = command.deltaMs) !== null && _a !== void 0 ? _a : ONE_MINUTE_MS, now), command.id, effects);
                break;
            case "resetTimer":
                this._afterTimerChange(resetTimerItem(this._state.timers, command.id), command.id, effects);
                break;
            case "deleteTimer":
                this._afterTimerChange(deleteTimerItem(this._state.timers, command.id), command.id, effects);
                break;
            case "pauseAllTimers":
                if (pauseAllTimerItems(this._state.timers, now))
                    this._persist(effects);
                break;
            case "addTimerPreset": {
                const id = typeof command.id === "string" && command.id.trim() ? command.id.trim() : this._generateId("preset");
                if (addTimerPresetItem(this._state.timerPresets, { id, label: command.label, durationMs: command.durationMs }))
                    this._persist(effects);
                break;
            }
            case "updateTimerPreset":
                if (updateTimerPresetItem(this._state.timerPresets, command))
                    this._persist(effects);
                break;
            case "deleteTimerPreset":
                if (deleteTimerPresetItem(this._state.timerPresets, command.id))
                    this._persist(effects);
                break;
            case "enqueueAlert": {
                const before = this._state.activeAlerts.length;
                this._enqueueAlert(command, effects, now);
                if (this._state.activeAlerts.length !== before) {
                    this._syncAudioEffect(effects);
                    this._persist(effects);
                }
                break;
            }
            case "dismissAlert":
                if (this._dismissAlertById(command.alertId, effects, true)) {
                    this._syncAudioEffect(effects);
                    this._persist(effects);
                }
                break;
            case "dismissAllAlerts":
                if (this._state.activeAlerts.length > 0) {
                    for (const id of this._state.activeAlerts.map((a) => a.id))
                        this._dismissAlertById(id, effects, true);
                    this._syncAudioEffect(effects);
                    this._persist(effects);
                }
                break;
            case "handleAlertAction": {
                const alert = this._state.activeAlerts.find((a) => a.id === command.alertId);
                if (alert) {
                    if (command.action === "addMinute" && alert.sourceType === "timer") {
                        addTimerDurationItem(this._state.timers, alert.sourceId, ONE_MINUTE_MS, now);
                        this._dismissAlertById(alert.id, effects, false);
                    }
                    else if (command.action === "snooze" && alert.sourceType === "alarm") {
                        setAlarmSnoozeUntil(this._state.alarms, alert.sourceId, now + this._settings.snoozeDurationMinutes * ONE_MINUTE_MS);
                        this._dismissAlertById(alert.id, effects, false);
                    }
                    else {
                        this._dismissAlertById(alert.id, effects, true);
                    }
                    this._syncAudioEffect(effects);
                    this._persist(effects);
                }
                break;
            }
            case "alertChimeFinished": {
                const alert = this._state.activeAlerts.find((a) => a.id === command.alertId);
                if (alert && alert.ringMode === "chime" && !alert.chimeCompleted) {
                    alert.chimeCompleted = true;
                    this._persist(effects);
                    this._syncAudioEffect(effects);
                }
                break;
            }
            case "setDndState": {
                const nextDnd = command.enabled === true;
                if (nextDnd !== this._dndActive) {
                    this._dndActive = nextDnd;
                    this._syncAudioEffect(effects);
                }
                break;
            }
            case "addWorldClock":
                if (addWorldClockCity(this._state.worldClocks, command.catalogId, command.city)) {
                    this._persist(effects);
                    const ianas = collectUniqueIanas(this._state.worldClocks);
                    if (ianas.length > 0)
                        effects.push({ type: "refreshTimezones", ianas });
                }
                break;
            case "removeWorldClock":
                if (removeWorldClockCity(this._state.worldClocks, command.id))
                    this._persist(effects);
                break;
            case "reorderWorldClock":
                if (reorderWorldClockCities(this._state.worldClocks, command.fromIndex, command.toIndex))
                    this._persist(effects);
                break;
            case "applyTimezoneOffsets":
                if (applyWorldClockOffsets(this._state.worldClocks, command.offsets))
                    this._persist(effects);
                break;
            case "addAlarm": {
                const id = typeof command.id === "string" && command.id.trim() ? command.id.trim() : this._generateId("alarm");
                if (addAlarmItem(this._state.alarms, Object.assign(Object.assign({}, command), { id }), now))
                    this._persist(effects);
                break;
            }
            case "updateAlarm": {
                const res = updateAlarmItem(this._state.alarms, command, now);
                if (res.changed) {
                    if (res.shouldDismissAlert) {
                        this._dismissAlertBySource("alarm", command.id, effects);
                        this._syncAudioEffect(effects);
                    }
                    this._persist(effects);
                }
                break;
            }
            case "toggleAlarm": {
                const res = toggleAlarmItem(this._state.alarms, command.id, now, command.enabled);
                if (res.changed) {
                    if (res.shouldDismissAlert) {
                        this._dismissAlertBySource("alarm", command.id, effects);
                        this._syncAudioEffect(effects);
                    }
                    this._persist(effects);
                }
                break;
            }
            case "deleteAlarm":
                if (deleteAlarmItem(this._state.alarms, command.id)) {
                    this._dismissAlertBySource("alarm", command.id, effects);
                    this._syncAudioEffect(effects);
                    this._persist(effects);
                }
                break;
            case "snoozeAlarm": {
                const alert = findAlertBySource(this._state.activeAlerts, "alarm", command.id);
                if (alert) {
                    const mins = typeof command.durationMinutes === "number" && isFinite(command.durationMinutes) && command.durationMinutes > 0
                        ? Math.round(command.durationMinutes)
                        : this._settings.snoozeDurationMinutes;
                    setAlarmSnoozeUntil(this._state.alarms, command.id, now + mins * ONE_MINUTE_MS);
                    this._dismissAlertById(alert.id, effects, false);
                    this._syncAudioEffect(effects);
                    this._persist(effects);
                }
                break;
            }
            case "cancelAlarmSnooze":
                if (cancelAlarmSnoozeItem(this._state.alarms, command.id))
                    this._persist(effects);
                break;
            case "stopwatchStart":
                this._applyStopwatch(startStopwatch(this._state.stopwatch, now), effects);
                break;
            case "stopwatchPause":
                this._applyStopwatch(pauseStopwatch(this._state.stopwatch, now), effects);
                break;
            case "stopwatchToggle":
                this._applyStopwatch(toggleStopwatch(this._state.stopwatch, now), effects);
                break;
            case "stopwatchLap":
                this._applyStopwatch(recordStopwatchLap(this._state.stopwatch, now), effects);
                break;
            case "stopwatchReset":
                this._applyStopwatch(resetStopwatch(this._state.stopwatch), effects);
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
                this._applyPomodoro(startPomodoro(this._state.pomodoro, this._settings, now), true, false, effects);
                break;
            case "pomodoroPause":
                this._applyPomodoro(pausePomodoro(this._state.pomodoro, now), false, false, effects);
                break;
            case "pomodoroToggle": {
                const wasRunning = this._state.pomodoro.status === "running";
                const res = wasRunning
                    ? pausePomodoro(this._state.pomodoro, now)
                    : startPomodoro(this._state.pomodoro, this._settings, now);
                this._applyPomodoro(res, !wasRunning, false, effects);
                break;
            }
            case "pomodoroReset":
                this._applyPomodoro(resetPomodoro(this._state.pomodoro, this._settings, command.resetCycle === true), true, true, effects);
                break;
            case "pomodoroSkip":
                this._applyPomodoro(skipPomodoroPhase(this._state.pomodoro, this._settings), true, true, effects);
                break;
        }
        return { snapshot: this.getSnapshot(now), effects };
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
