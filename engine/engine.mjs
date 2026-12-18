import { getVisibleSubTabs, normalizeSettings, resolveVisibleSubTab, } from "./settings.mjs";
import { clonePersistedState, createDefaultState, hydratePersistedState, } from "./state.mjs";
import { addWorldClockCity, applyWorldClockOffsets, collectUniqueIanas, getTimezoneRefreshBucket, removeWorldClockCity, reorderWorldClockCities, } from "./worldClock.mjs";
import { formatStopwatchLapsForClipboard, pauseStopwatch, recordStopwatchLap, resetStopwatch, startStopwatch, toggleStopwatch, } from "./stopwatch.mjs";
export { ALL_SUB_TABS, DEFAULT_SOUND_PRESETS, createDefaultSettings, getVisibleSubTabs, normalizeSettings, resolveSoundPath, resolveVisibleSubTab, } from "./settings.mjs";
export { STATE_SCHEMA_VERSION, createDefaultState, createDefaultTimerPresets, hydratePersistedState, } from "./state.mjs";
export { LOCAL_TIMEZONE_KEY, WORLD_CLOCK_CATALOG, buildBatchedTimezoneCommand, computeLocalClockDisplay, computeWorldClockDisplay, findCatalogCityById, formatDayDelta, formatRelativeOffset, formatUtcOffset, getLocalOffsetMinutes, isValidIanaTimezone, parseBatchedTimezoneOutput, parseUtcOffsetString, resolveUse24HourClock, searchWorldClockCatalog, } from "./worldClock.mjs";
export { formatStopwatchDuration, formatStopwatchLapsForClipboard, getCurrentLapSplitMs, getStopwatchElapsedMs, } from "./stopwatch.mjs";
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
        this._lastTimezoneBucket = getTimezoneRefreshBucket(this._nowMs);
        this._settings = normalizeSettings(opts.rawSettings);
        this._state =
            opts.rawState !== undefined
                ? hydratePersistedState(opts.rawState, this._settings)
                : createDefaultState(this._settings);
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
        this._state = hydratePersistedState(rawState, this._settings);
        const effects = [];
        const ianas = collectUniqueIanas(this._state.worldClocks);
        if (ianas.length > 0) {
            effects.push({ type: "refreshTimezones", ianas: ianas });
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
        const resolvedTab = resolveVisibleSubTab(this._state.activeSubTab, this._settings);
        if (resolvedTab !== this._state.activeSubTab) {
            this._state.activeSubTab = resolvedTab;
            effects.push({ type: "persistState", state: this.serializeState() });
        }
        if (this._state.pomodoro.status === "idle" && this._state.pomodoro.phase === "work") {
            const nextWorkMs = this._settings.pomodoroWorkMinutes * 60 * 1000;
            if (this._state.pomodoro.durationMs !== nextWorkMs) {
                this._state.pomodoro.durationMs = nextWorkMs;
                this._state.pomodoro.remainingMs = nextWorkMs;
            }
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
        const effects = [];
        const currentBucket = getTimezoneRefreshBucket(this._nowMs);
        if (currentBucket !== this._lastTimezoneBucket) {
            this._lastTimezoneBucket = currentBucket;
            const ianas = collectUniqueIanas(this._state.worldClocks);
            if (ianas.length > 0) {
                effects.push({ type: "refreshTimezones", ianas: ianas });
            }
        }
        return {
            snapshot: this.getSnapshot(this._nowMs),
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
        }
        return {
            snapshot: this.getSnapshot(effectiveNow),
            effects: effects,
        };
    }
}
export function createClockEngine(options) {
    return new ClockEngine(options);
}
