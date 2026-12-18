import QtQuick
import "./components"
import Quickshell
import Quickshell.Io
import qs.Common
import qs.Services
import "./engine/engine.mjs" as ClockEngineMod

QtObject {
    id: root

    property string pluginId: ""
    property var pluginService: null
    property var popoutService: null
    property var pluginData: ({})

    // Authoritative reactive state projected from ClockEngine
    property var _engine: null
    property bool _hydrated: false
    property var snapshot: null
    property int stateRevision: 0

    // Coordinated single audio stream state
    property bool _audioPlaying: false
    property string _audioMode: "silent"
    property string _audioSound: ""
    property string _audioAlertId: ""
    property bool _audioUsingFallbackPlayer: false
    property bool _audioUsingFallbackSound: false
    property int _audioPlaybackGen: 0
    property var _activeAudioProcess: null

    // Settings sound preview state (isolated from active alert audio stream)
    readonly property SoundPreview preview: SoundPreview {}
    readonly property bool previewPlaying: preview.playing
    readonly property string previewSoundPath: preview.path

    // Permanent notifications outlive the notify process when actions are disabled
    property var _activeNotifications: ({})

    readonly property string _defaultSoundPath: "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga"

    readonly property var clockState: snapshot ? snapshot.state : null
    readonly property var stopwatch: clockState ? clockState.stopwatch : null
    readonly property bool stopwatchRunning: stopwatch ? stopwatch.running === true : false
    readonly property var pomodoro: clockState ? clockState.pomodoro : null
    readonly property var settings: snapshot ? snapshot.settings : ClockEngineMod.createDefaultSettings()
    readonly property var visibleSubTabs: snapshot ? snapshot.visibleSubTabs : ClockEngineMod.ALL_SUB_TABS
    readonly property string activeSubTab: snapshot ? snapshot.activeSubTab : "alarm"
    readonly property var alarms: clockState ? (clockState.alarms || []) : []
    readonly property var timers: clockState ? (clockState.timers || []) : []
    readonly property var timerPresets: clockState ? (clockState.timerPresets || []) : []
    readonly property var worldClocks: clockState ? clockState.worldClocks : []
    readonly property var ringingAlerts: snapshot ? snapshot.ringingAlerts : []
    readonly property bool hasRingingAlerts: ringingAlerts.length > 0
    readonly property bool hasActiveWork: snapshot ? snapshot.hasActiveWork : false
    readonly property bool barVisible: snapshot ? snapshot.barVisible : false
    readonly property real nowMs: snapshot ? snapshot.nowMs : Date.now()
    property string localTimezoneAbbr: ""
    property string localTimezoneIana: ""
    property var worldClockWeather: ({})
    property int weatherRevision: 0
    property var _weatherQueue: []
    property var _weatherRequestId: null
    property int _weatherSerial: 0
    readonly property int _weatherTtlMs: 900000
    property bool _timezoneRefreshBusy: false
    property var _pendingTimezoneIanas: null
    property bool _localTimezoneProbed: false
    property bool _applyingDndEffect: false
    readonly property bool use24HourClock: ClockEngineMod.resolveUse24HourClock(
        settings ? settings.timeFormatOverride : "system",
        SettingsData.use24HourClock
    )

    function _loadPluginData() {
        if (!root.pluginService || !root.pluginId) {
            root.pluginData = {};
            return;
        }
        root.pluginData = SettingsData.getPluginSettingsForPlugin(root.pluginId);
    }

    function _ensureEngine() {
        if (_engine)
            return _engine;
        const now = Date.now();
        _engine = ClockEngineMod.createClockEngine({
            nowMs: now,
            rawSettings: root.pluginData
        });
        const dndInit = _engine.dispatch({
            type: "setDndState",
            enabled: SessionData.doNotDisturb === true
        }, now);
        snapshot = dndInit.snapshot;
        stateRevision += 1;
        return _engine;
    }

    function _hydrateFromStorage() {
        const engine = _ensureEngine();
        if (_hydrated || !root.pluginService || !root.pluginId)
            return;
        _hydrated = true;
        const saved = root.pluginService.loadPluginState(root.pluginId, "clockState", null);
        const result = engine.hydrateState(saved, Date.now());
        _commitResult(result);
        if (!_localTimezoneProbed) {
            _scheduleTimezoneRefresh([]);
        }
    }

    function _syncSettings() {
        const engine = _ensureEngine();
        const result = engine.updateSettings(root.pluginData, Date.now());
        _commitResult(result);
    }

    function _syncDndState() {
        if (!_engine || _applyingDndEffect)
            return;
        const result = _engine.dispatch({
            type: "setDndState",
            enabled: SessionData.doNotDisturb === true
        }, Date.now());
        _commitResult(result);
    }

    function _commitResult(result) {
        if (!result)
            return;
        snapshot = result.snapshot;
        stateRevision += 1;
        _applyEffects(result.effects);
    }

    function _stopAudioImmediate() {
        _audioPlaybackGen += 1;
        _audioPlaying = false;
        _audioMode = "silent";
        _audioSound = "";
        _audioAlertId = "";
        _audioUsingFallbackPlayer = false;
        _audioUsingFallbackSound = false;
        _audioLoopTimer.stop();
        if (_activeAudioProcess) {
            const proc = _activeAudioProcess;
            _activeAudioProcess = null;
            proc.running = false;
        }
    }

    function _launchAudioPlayback() {
        if (!_audioPlaying || !_audioSound)
            return;
        if (_activeAudioProcess) {
            const prev = _activeAudioProcess;
            _activeAudioProcess = null;
            prev.running = false;
        }
        const soundPath = _audioUsingFallbackSound ? _defaultSoundPath : _audioSound;
        const player = _audioUsingFallbackPlayer ? "paplay" : "pw-play";
        _audioPlaybackGen += 1;
        const proc = _audioProcessComponent.createObject(root, {
            playbackGen: _audioPlaybackGen,
            command: [player, soundPath]
        });
        if (!proc)
            return;
        _activeAudioProcess = proc;
        proc.running = true;
    }

    function _handleSyncAudio(effect) {
        if (!effect.playing || effect.mode === "silent" || !effect.sound) {
            _stopAudioImmediate();
            return;
        }
        _audioLoopTimer.stop();
        _audioPlaying = true;
        _audioMode = effect.mode;
        _audioSound = effect.sound;
        _audioAlertId = effect.alertId || "";
        _audioUsingFallbackPlayer = false;
        _audioUsingFallbackSound = false;
        _launchAudioPlayback();
    }

    function stopTestSound() {
        preview.stop();
    }

    function testSound(modeOrPath) {
        return preview.play(modeOrPath || "alarm", root.settings);
    }

    function _resolveNotificationIcon(alertId) {
        for (let i = 0; i < ringingAlerts.length; i++) {
            const alert = ringingAlerts[i];
            if (alert && alert.id === alertId) {
                if (alert.sourceType === "alarm")
                    return "alarm";
                if (alert.sourceType === "pomodoro")
                    return "appointment-soon";
                return "chronometer";
            }
        }
        return "alarm";
    }

    function _dismissSystemNotification(alertId, notifId) {
        if (!notifId || notifId <= 0)
            return;
        // Prefer dismissing directly via NotificationService so popups clear cleanly without flicker
        if (NotificationService && NotificationService.allWrappers) {
            const wrappers = NotificationService.allWrappers;
            for (let i = 0; i < wrappers.length; i++) {
                const wrapper = wrappers[i];
                if (wrapper && wrapper.notification && wrapper.notification.id === notifId) {
                    NotificationService.dismissNotification(wrapper);
                    return;
                }
            }
        }
        // Fallback: replace with 1ms transient notification via dms notify
        const dmsBin = Proc.dmsBin || "dms";
        Proc.runCommand(
            "dmsClockDismissNotif-" + alertId,
            [dmsBin, "notify", "-r", String(notifId), "-t", "1", "-e", "-a", "DMS Clock", "--", "Dismissed", ""],
            null,
            0,
            5000
        );
    }

    function _handleShowNotification(effect) {
        const alertId = effect.alertId;
        if (!alertId)
            return;

        // Clean up any prior notification process for the same alertId
        if (_activeNotifications[alertId]) {
            _handleDismissNotification(alertId);
        }

        const dmsBin = Proc.dmsBin || "dms";
        const actions = Array.isArray(effect.actions) ? effect.actions : [];
        const isTransientNotice = actions.length === 0 && alertId.indexOf("missed-") === 0;
        const cmd = [
            dmsBin,
            "notify",
            "-a", "DMS Clock",
            "-i", _resolveNotificationIcon(alertId),
            "-u", effect.urgency || "normal",
            "-t", isTransientNotice ? "-1" : "0",
            "-p"
        ];
        for (let i = 0; i < actions.length; i++) {
            const act = actions[i];
            if (act && act.id && act.label) {
                cmd.push("-A", act.id + "=" + act.label);
            }
        }
        cmd.push("--", effect.title || "DMS Clock", effect.body || "");

        const proc = _notifyProcessComponent.createObject(root, {
            alertId: alertId,
            command: cmd
        });
        if (!proc)
            return;

        _activeNotifications[alertId] = {
            process: proc,
            notifId: 0,
            transient: isTransientNotice
        };
        proc.running = true;
    }

    function _handleDismissNotification(alertId) {
        const entry = _activeNotifications[alertId];
        if (!entry)
            return;
        delete _activeNotifications[alertId];
        // Let a pending sender report its ID so we can close the notification.
        if (entry.process && entry.notifId > 0) {
            entry.process.running = false;
        }
        if (entry.notifId > 0) {
            _dismissSystemNotification(alertId, entry.notifId);
        }
    }

    function _cleanupAllNotifications() {
        const keys = Object.keys(_activeNotifications);
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            const entry = _activeNotifications[key];
            if (entry) {
                if (entry.notifId > 0)
                    _dismissSystemNotification(key, entry.notifId);
                if (entry.process) {
                    entry.process.running = false;
                    entry.process.destroy();
                }
            }
        }
        _activeNotifications = {};
    }

    function _applyEffects(effects) {
        if (!Array.isArray(effects) || effects.length === 0)
            return;
        for (let i = 0; i < effects.length; i++) {
            const effect = effects[i];
            if (!effect || !effect.type)
                continue;
            switch (effect.type) {
            case "persistState":
                if (root.pluginService && root.pluginId) {
                    root.pluginService.savePluginState(root.pluginId, "clockState", effect.state);
                }
                break;
            case "syncAudio":
                _handleSyncAudio(effect);
                break;
            case "showNotification":
                _handleShowNotification(effect);
                break;
            case "dismissNotification":
                _handleDismissNotification(effect.alertId);
                break;
            case "openTab": {
                const service = root.popoutService || PopoutService;
                if (service && typeof service.openDankDash === "function") {
                    // Pass 5 args (x, y, width, section) so DMS 2.1.2 _storeDankDashPosition
                    // does not assign undefined to double while keeping hasPos = false (< 6 args).
                    service.openDankDash("plugin_" + (root.pluginId || "dmsClock"), 0, 0, 0, "");
                }
                break;
            }
            case "toast":
                if (effect.level === "error") {
                    ToastService.showError(effect.message, effect.details || "", "", "dmsClock");
                } else if (effect.level === "warning") {
                    ToastService.showWarning(effect.message, effect.details || "", "", "dmsClock");
                } else {
                    ToastService.showInfo(effect.message, effect.details || "", "", "dmsClock");
                }
                break;
            case "refreshTimezones":
                _scheduleTimezoneRefresh(effect.ianas || []);
                break;
            case "copyClipboard":
                if (effect.text) {
                    Quickshell.execDetached([Proc.dmsBin || "dms", "cl", "copy", "--", effect.text]);
                    if (effect.toastMessage) {
                        ToastService.showInfo(effect.toastMessage, "", "", "dmsClock");
                    }
                }
                break;
            case "setDnd":
                if (typeof SessionData.setDoNotDisturb === "function") {
                    _applyingDndEffect = true;
                    try {
                        SessionData.setDoNotDisturb(effect.enabled === true, 0, "dmsClock");
                    } finally {
                        _applyingDndEffect = false;
                    }
                }
                break;
            }
        }
    }

    function dispatch(command) {
        const engine = _ensureEngine();
        const result = engine.dispatch(command, Date.now());
        _commitResult(result);
        return result.snapshot;
    }

    function setActiveSubTab(subTab) {
        return dispatch({
            type: "setActiveSubTab",
            subTab: subTab
        });
    }

    function openClockTab(subTab) {
        const cmd = { type: "openTab" };
        if (subTab)
            cmd.subTab = subTab;
        return dispatch(cmd);
    }

    // Alarm commands (#6)
    function saveAlarm(draft) {
        return dispatch(Object.assign({}, draft, { type: draft.id ? "updateAlarm" : "addAlarm" }));
    }

    function toggleAlarm(id, enabled) {
        const cmd = { type: "toggleAlarm", id: id };
        if (enabled !== undefined)
            cmd.enabled = enabled === true;
        return dispatch(cmd);
    }

    function deleteAlarm(id) {
        return dispatch({ type: "deleteAlarm", id: id });
    }

    function snoozeAlarm(id, durationMinutes) {
        const cmd = { type: "snoozeAlarm", id: id };
        if (durationMinutes !== undefined)
            cmd.durationMinutes = durationMinutes;
        return dispatch(cmd);
    }

    function cancelAlarmSnooze(id) {
        return dispatch({ type: "cancelAlarmSnooze", id: id });
    }

    function formatAlarmTime(hour, minute) {
        return ClockEngineMod.formatAlarmTime(hour, minute, root.use24HourClock);
    }

    function formatWeekdaySummary(weekdays) {
        return ClockEngineMod.formatWeekdaySummary(weekdays || []);
    }

    function formatNextRingPreview(alarm, now) {
        const ts = typeof now === "number" && isFinite(now) ? now : root.nowMs;
        return ClockEngineMod.formatNextRingPreview(alarm, ts, root.use24HourClock);
    }

    function getNextUpcomingAlarm(now) {
        const ts = typeof now === "number" && isFinite(now) ? now : root.nowMs;
        return ClockEngineMod.getNextUpcomingAlarm(root.alarms || [], ts);
    }

    // Timer commands (#3)
    function startTimer(durationMs, label) {
        return dispatch({
            type: "startTimer",
            durationMs: durationMs,
            label: label || ""
        });
    }

    function startTimerFromPreset(presetId) {
        return dispatch({
            type: "startTimerFromPreset",
            presetId: presetId
        });
    }

    function pauseTimer(id) {
        return dispatch({ type: "pauseTimer", id: id });
    }

    function resumeTimer(id) {
        return dispatch({ type: "resumeTimer", id: id });
    }

    function addTimerMinute(id, deltaMs) {
        const cmd = { type: "addTimerMinute", id: id };
        if (deltaMs !== undefined)
            cmd.deltaMs = deltaMs;
        return dispatch(cmd);
    }

    function resetTimer(id) {
        return dispatch({ type: "resetTimer", id: id });
    }

    function deleteTimer(id) {
        return dispatch({ type: "deleteTimer", id: id });
    }

    function pauseAllTimers() {
        return dispatch({ type: "pauseAllTimers" });
    }

    function addTimerPreset(label, durationMs) {
        return dispatch({
            type: "addTimerPreset",
            label: label || "",
            durationMs: durationMs
        });
    }

    function updateTimerPreset(id, label, durationMs) {
        const cmd = { type: "updateTimerPreset", id: id };
        if (label !== undefined)
            cmd.label = label;
        if (durationMs !== undefined)
            cmd.durationMs = durationMs;
        return dispatch(cmd);
    }

    function deleteTimerPreset(id) {
        return dispatch({ type: "deleteTimerPreset", id: id });
    }

    // Shared Alert Engine commands (#3)
    function dismissAlert(alertId) {
        return dispatch({ type: "dismissAlert", alertId: alertId });
    }

    function dismissAllAlerts() {
        return dispatch({ type: "dismissAllAlerts" });
    }

    function handleAlertAction(alertId, action) {
        return dispatch({
            type: "handleAlertAction",
            alertId: alertId,
            action: action
        });
    }

    // Pure formatting & projection helpers from compiled ClockEngine module
    function parseTimerDurationMs(spec) {
        return ClockEngineMod.parseTimerDurationMs(spec);
    }

    function formatTimerDuration(ms, forceHours) {
        return ClockEngineMod.formatTimerDuration(ms, forceHours);
    }

    function formatOvertimeDuration(ms) {
        return ClockEngineMod.formatOvertimeDuration(ms);
    }

    function formatPresetDuration(ms) {
        return ClockEngineMod.formatPresetDuration(ms);
    }

    function getTimerRemainingMs(timer, now) {
        return ClockEngineMod.getTimerRemainingMs(timer, now !== undefined ? now : root.nowMs);
    }

    function getTimerOvertimeMs(timer, now) {
        const overtimeEnabled = settings ? settings.timerOvertimeEnabled !== false : true;
        return ClockEngineMod.getTimerOvertimeMs(
            timer,
            now !== undefined ? now : root.nowMs,
            overtimeEnabled
        );
    }

    function getTimerProgress(timer, now) {
        return ClockEngineMod.getTimerProgress(timer, now !== undefined ? now : root.nowMs);
    }

    // World Clock commands (#5)
    function addWorldClock(catalogId) {
        const res = dispatch({
            type: "addWorldClock",
            catalogId: catalogId
        });
        refreshWorldClockWeather(false);
        return res;
    }

    function removeWorldClock(id) {
        const res = dispatch({
            type: "removeWorldClock",
            id: id
        });
        if (id && root.worldClockWeather && root.worldClockWeather[id]) {
            const next = Object.assign({}, root.worldClockWeather);
            delete next[id];
            root.worldClockWeather = next;
            root.weatherRevision += 1;
        }
        return res;
    }

    function reorderWorldClock(fromIndex, toIndex) {
        return dispatch({
            type: "reorderWorldClock",
            fromIndex: fromIndex,
            toIndex: toIndex
        });
    }

    function searchWorldClockCities(query, limit) {
        return ClockEngineMod.searchWorldClockCatalog(query || "", {
            limit: limit || 40
        });
    }

    function getLocalClockDisplay(nowMs) {
        const ts = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now();
        return ClockEngineMod.computeLocalClockDisplay(
            ts,
            ClockEngineMod.getLocalOffsetMinutes(ts),
            root.localTimezoneAbbr,
            root.use24HourClock
        );
    }

    function getWorldClockDisplays(nowMs) {
        const ts = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now();
        const localOffset = ClockEngineMod.getLocalOffsetMinutes(ts);
        const list = root.worldClocks || [];
        const displays = [];
        for (let i = 0; i < list.length; i++) {
            displays.push(ClockEngineMod.computeWorldClockDisplay(list[i], ts, localOffset, root.use24HourClock));
        }
        return displays;
    }

    function getCityWeather(cityId) {
        if (!cityId || !root.worldClockWeather)
            return null;
        return root.worldClockWeather[cityId] || null;
    }

    function cancelCityWeatherFetch() {
        root._weatherSerial += 1;
        root._weatherQueue = [];
        if (root._weatherRequestId !== null) {
            if (typeof DMSService !== "undefined" && typeof DMSService.cancelRequest === "function") {
                DMSService.cancelRequest(root._weatherRequestId);
            }
            root._weatherRequestId = null;
        }
    }

    function refreshWorldClockWeather(force) {
        if (!SettingsData.weatherEnabled)
            return;
        if (typeof DMSService === "undefined" || !Array.isArray(DMSService.capabilities) || !DMSService.capabilities.includes("weather"))
            return;

        const list = root.worldClocks || [];
        const activeIds = {};
        for (let i = 0; i < list.length; i++) {
            if (list[i] && list[i].id)
                activeIds[list[i].id] = true;
        }

        // Prune removed cities
        const existing = root.worldClockWeather || {};
        let pruned = false;
        const cleaned = {};
        const keys = Object.keys(existing);
        for (let i = 0; i < keys.length; i++) {
            if (activeIds[keys[i]]) {
                cleaned[keys[i]] = existing[keys[i]];
            } else {
                pruned = true;
            }
        }
        if (pruned) {
            root.worldClockWeather = cleaned;
            root.weatherRevision += 1;
        }

        const now = Date.now();
        const queued = {};
        const queue = force ? [] : (root._weatherQueue || []).slice();
        if (force) {
            cancelCityWeatherFetch();
        } else {
            for (let i = 0; i < queue.length; i++) {
                queued[queue[i].id] = true;
            }
        }

        for (let i = 0; i < list.length; i++) {
            const city = list[i];
            if (!city || !city.id || queued[city.id])
                continue;
            const cached = cleaned[city.id];
            if (!force && cached && (now - cached.fetchedAtMs) < root._weatherTtlMs)
                continue;
            const coords = ClockEngineMod.findCityCoordinates(city.id, city.iana);
            if (!coords)
                continue;
            queue.push({
                id: city.id,
                lat: coords.lat,
                lon: coords.lon
            });
            queued[city.id] = true;
        }

        root._weatherQueue = queue;
        if (root._weatherRequestId === null && queue.length > 0) {
            _drainWeatherQueue();
        }
    }

    function _drainWeatherQueue() {
        if (!SettingsData.weatherEnabled || typeof DMSService === "undefined" || !DMSService.capabilities.includes("weather")) {
            root._weatherQueue = [];
            root._weatherRequestId = null;
            return;
        }
        const queue = (root._weatherQueue || []).slice();
        if (queue.length === 0) {
            root._weatherRequestId = null;
            return;
        }
        const item = queue.shift();
        root._weatherQueue = queue;
        const token = ++root._weatherSerial;
        const providers = typeof WeatherService !== "undefined" && Array.isArray(WeatherService.enabledProviders)
            ? WeatherService.enabledProviders
            : [];
        root._weatherRequestId = DMSService.sendRequest("weather.get", {
            "latitude": item.lat,
            "longitude": item.lon,
            "providers": providers
        }, response => {
            if (token !== root._weatherSerial)
                return;
            root._weatherRequestId = null;
            const cur = response && !response.error && response.result && response.result.forecast
                ? response.result.forecast.current
                : null;
            if (cur && typeof cur.temperature_2m === "number" && isFinite(cur.temperature_2m)) {
                const next = Object.assign({}, root.worldClockWeather || {});
                next[item.id] = {
                    tempC: Math.round(cur.temperature_2m),
                    wCode: typeof cur.weather_code === "number" ? cur.weather_code : 0,
                    isDay: cur.is_day != null ? Boolean(cur.is_day) : true,
                    fetchedAtMs: Date.now()
                };
                root.worldClockWeather = next;
                root.weatherRevision += 1;
            }
            root._drainWeatherQueue();
        }, 20000) ?? null;

        if (root._weatherRequestId === null && root._weatherQueue.length > 0) {
            root._drainWeatherQueue();
        }
    }

    function _scheduleTimezoneRefresh(ianas) {
        root._localTimezoneProbed = true;
        const list = Array.isArray(ianas) ? ianas.slice() : [];
        if (root._timezoneRefreshBusy) {
            root._pendingTimezoneIanas = list;
            return;
        }
        root._runTimezoneRefresh(list);
    }

    function _runTimezoneRefresh(ianas) {
        root._timezoneRefreshBusy = true;
        const cmd = ClockEngineMod.buildBatchedTimezoneCommand(ianas || []);
        const proc = _timezoneRefreshProcessComponent.createObject(root, {
            command: cmd
        });
        if (!proc) {
            root._timezoneRefreshBusy = false;
            return;
        }
        proc.running = true;
    }

    function _handleTimezoneRefreshOutput(stdoutText) {
        const parsed = ClockEngineMod.parseBatchedTimezoneOutput(stdoutText || "");
        const localIana = ClockEngineMod.parseLocalIanaFromTimezoneOutput(stdoutText || "");
        let localChanged = false;
        const localInfo = parsed[ClockEngineMod.LOCAL_TIMEZONE_KEY];
        if (localInfo && localInfo.abbr && localInfo.abbr !== root.localTimezoneAbbr) {
            root.localTimezoneAbbr = localInfo.abbr;
            localChanged = true;
        }
        if (localIana && localIana !== root.localTimezoneIana) {
            root.localTimezoneIana = localIana;
            localChanged = true;
        }
        if (localChanged) {
            root.stateRevision += 1;
        }
        const cityOffsets = {};
        let hasCityOffsets = false;
        const keys = Object.keys(parsed);
        for (let i = 0; i < keys.length; i++) {
            const key = keys[i];
            if (key !== ClockEngineMod.LOCAL_TIMEZONE_KEY) {
                cityOffsets[key] = parsed[key];
                hasCityOffsets = true;
            }
        }
        if (hasCityOffsets) {
            dispatch({
                type: "applyTimezoneOffsets",
                offsets: cityOffsets
            });
        }
    }

    // Stopwatch commands (#4)
    function stopwatchStart() {
        return dispatch({ type: "stopwatchStart" });
    }

    function stopwatchPause() {
        return dispatch({ type: "stopwatchPause" });
    }

    function stopwatchToggle() {
        return dispatch({ type: "stopwatchToggle" });
    }

    function stopwatchLap() {
        return dispatch({ type: "stopwatchLap" });
    }

    function stopwatchReset() {
        return dispatch({ type: "stopwatchReset" });
    }

    function stopwatchCopyLaps() {
        return dispatch({ type: "stopwatchCopyLaps" });
    }

    function getStopwatchElapsedMs(nowMs) {
        const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now();
        return ClockEngineMod.getStopwatchElapsedMs(root.stopwatch, effectiveNow);
    }

    // Pomodoro commands (#7)
    function pomodoroStart() {
        return dispatch({ type: "pomodoroStart" });
    }

    function pomodoroPause() {
        return dispatch({ type: "pomodoroPause" });
    }

    function pomodoroToggle() {
        return dispatch({ type: "pomodoroToggle" });
    }

    function pomodoroReset(resetCycle) {
        const cmd = { type: "pomodoroReset" };
        if (resetCycle === true)
            cmd.resetCycle = true;
        return dispatch(cmd);
    }

    function pomodoroSkip() {
        return dispatch({ type: "pomodoroSkip" });
    }

    function getPomodoroRemainingMs(now) {
        const effectiveNow = typeof now === "number" && isFinite(now) ? now : root.nowMs;
        return ClockEngineMod.getPomodoroRemainingMs(root.pomodoro, effectiveNow);
    }

    function getPomodoroProgress(now) {
        const effectiveNow = typeof now === "number" && isFinite(now) ? now : root.nowMs;
        return ClockEngineMod.getPomodoroProgress(root.pomodoro, effectiveNow);
    }

    function quickItems(projection, now) {
        return ClockEngineMod.quickItems(clockState, projection, now);
    }

    function getSurfaceProjection(now, pausedTimerId) {
        const engine = _ensureEngine();
        const effectiveNow = typeof now === "number" && isFinite(now) ? now : root.nowMs;
        return engine.getSurfaceProjection(effectiveNow, root.use24HourClock, {
            localTimezoneAbbr: root.localTimezoneAbbr,
            pausedTimerId: pausedTimerId
        });
    }

    function handleIpc(command, args) {
        const engine = _ensureEngine();
        const result = engine.handleIpc(
            command,
            Array.isArray(args) ? args : [],
            Date.now(),
            root.use24HourClock
        );
        if (result && Array.isArray(result.effects) && result.effects.length > 0) {
            _commitResult(result);
        }
        return result ? result.response : "ERROR: IPC engine unavailable";
    }

    function getStatusJson() {
        return handleIpc("status", []);
    }

    onPluginServiceChanged: {
        _loadPluginData();
        _hydrateFromStorage();
    }

    onPluginIdChanged: {
        _loadPluginData();
        _hydrateFromStorage();
    }

    onPluginDataChanged: _syncSettings()

    Component.onCompleted: {
        _loadPluginData();
        _ensureEngine();
        _hydrateFromStorage();
        _syncSettings();
    }

    Component.onDestruction: {
        _stopAudioImmediate();
        stopTestSound();
        _cleanupAllNotifications();
        cancelCityWeatherFetch();
    }

    readonly property Connections _weatherServiceConnections: Connections {
        target: typeof WeatherService !== "undefined" ? WeatherService : null
        enabled: target !== null
        function onPrimaryProviderChanged() {
            root.worldClockWeather = {};
            root.weatherRevision += 1;
            if (root.activeSubTab === "worldClock") {
                root.refreshWorldClockWeather(true);
            }
        }
    }

    readonly property Connections _dmsServiceConnections: Connections {
        target: typeof DMSService !== "undefined" ? DMSService : null
        enabled: target !== null
        function onCapabilitiesChanged() {
            if (root.activeSubTab === "worldClock" && Array.isArray(DMSService.capabilities) && DMSService.capabilities.includes("weather")) {
                root.refreshWorldClockWeather(false);
            }
        }
    }

    readonly property Connections _pluginServiceConnections: Connections {
        target: root.pluginService
        enabled: root.pluginService !== null

        function onPluginDataChanged(changedPluginId) {
            if (changedPluginId === root.pluginId) {
                root._loadPluginData();
            }
        }
    }

    readonly property Connections _sessionDataConnections: Connections {
        target: SessionData

        function onDoNotDisturbChanged() {
            root._syncDndState();
        }
    }

    readonly property Component _audioProcessComponent: Component {
        Process {
            id: audioProc
            property int playbackGen: 0
            running: false

            onExited: (exitCode, exitStatus) => {
                if (root._activeAudioProcess === audioProc) {
                    root._activeAudioProcess = null;
                }
                const isCurrent = audioProc.playbackGen === root._audioPlaybackGen;
                audioProc.destroy();

                if (!isCurrent || !root._audioPlaying)
                    return;

                if (exitCode !== 0) {
                    // Fallback 1: pw-play -> paplay
                    if (!root._audioUsingFallbackPlayer) {
                        root._audioUsingFallbackPlayer = true;
                        root._launchAudioPlayback();
                        return;
                    }
                    // Fallback 2: custom sound failed -> default freedesktop alarm sound
                    if (!root._audioUsingFallbackSound && root._audioSound !== root._defaultSoundPath) {
                        root._audioUsingFallbackPlayer = false;
                        root._audioUsingFallbackSound = true;
                        root._launchAudioPlayback();
                        return;
                    }
                    // Give up cleanly without busy-looping
                    const failedAlertId = root._audioAlertId;
                    const failedMode = root._audioMode;
                    root._audioPlaying = false;
                    if (failedMode === "chime" && failedAlertId) {
                        root.dispatch({ type: "alertChimeFinished", alertId: failedAlertId });
                    }
                    return;
                }

                if (root._audioMode === "loop") {
                    root._audioLoopTimer.restart();
                } else if (root._audioMode === "chime") {
                    const finishedAlertId = root._audioAlertId;
                    root._audioPlaying = false;
                    if (finishedAlertId) {
                        root.dispatch({ type: "alertChimeFinished", alertId: finishedAlertId });
                    }
                }
            }
        }
    }

    readonly property Timer _audioLoopTimer: Timer {
        interval: 250
        repeat: false
        onTriggered: {
            if (root._audioPlaying && root._audioMode === "loop") {
                root._launchAudioPlayback();
            }
        }
    }

    readonly property Component _notifyProcessComponent: Component {
        Process {
            id: notifyProc
            property string alertId: ""
            running: false

            stdout: SplitParser {
                splitMarker: "\n"
                onRead: data => {
                    const line = (data || "").trim();
                    if (!line)
                        return;
                    const entry = root._activeNotifications[notifyProc.alertId];
                    if (!entry || entry.process !== notifyProc) {
                        // Dismissed or replaced while notify was still starting.
                        if (/^\d+$/.test(line)) {
                            root._dismissSystemNotification(notifyProc.alertId, Number(line));
                            notifyProc.running = false;
                        }
                        return;
                    }
                    if (/^\d+$/.test(line) && entry.notifId === 0) {
                        entry.notifId = parseInt(line, 10);
                        return;
                    }
                    if (line === "dismiss" || line === "addMinute" || line === "snooze") {
                        delete root._activeNotifications[notifyProc.alertId];
                        root.handleAlertAction(notifyProc.alertId, line);
                    }
                }
            }

            onExited: (exitCode, exitStatus) => {
                const entry = root._activeNotifications[notifyProc.alertId];
                if (entry && entry.process === notifyProc) {
                    if (entry.transient || !entry.notifId)
                        delete root._activeNotifications[notifyProc.alertId];
                    else
                        entry.process = null;
                }
                notifyProc.destroy();
            }
        }
    }

    readonly property Timer _engineTickTimer: Timer {
        interval: root.hasActiveWork ? 250 : 1000
        repeat: true
        running: true
        onTriggered: {
            const engine = root._ensureEngine();
            const result = engine.tick(Date.now());
            if (result.effects.length > 0 || result.snapshot.hasActiveWork) {
                root._commitResult(result);
            }
        }
    }

    readonly property Component _timezoneRefreshProcessComponent: Component {
        Process {
            running: false

            stdout: StdioCollector {
                onStreamFinished: root._handleTimezoneRefreshOutput(text)
            }

            onExited: (exitCode, exitStatus) => {
                root._timezoneRefreshBusy = false;
                if (root._pendingTimezoneIanas !== null) {
                    const nextIanas = root._pendingTimezoneIanas;
                    root._pendingTimezoneIanas = null;
                    root._runTimezoneRefresh(nextIanas);
                }
                destroy();
            }
        }
    }

    // Quickshell IpcHandler enforces fixed arity on typed functions; pass "" for optional trailing args
    // (e.g. `dms ipc call dmsClock openTab ""` or `dms ipc call dmsClock timerStart 300 ""`).
    readonly property IpcHandler _ipcHandler: IpcHandler {
        target: "dmsClock"

        function openTab(tab: string): string {
            return root.handleIpc("openTab", [tab]);
        }

        function timerStart(duration: string, label: string): string {
            return root.handleIpc("timerStart", [duration, label]);
        }

        function timerPauseAll(): string {
            return root.handleIpc("timerPauseAll", []);
        }

        function stopwatchToggle(): string {
            return root.handleIpc("stopwatchToggle", []);
        }

        function stopwatchLap(): string {
            return root.handleIpc("stopwatchLap", []);
        }

        function stopwatchReset(): string {
            return root.handleIpc("stopwatchReset", []);
        }

        function pomodoroToggle(): string {
            return root.handleIpc("pomodoroToggle", []);
        }

        function pomodoroSkip(): string {
            return root.handleIpc("pomodoroSkip", []);
        }

        function snooze(): string {
            return root.handleIpc("snooze", []);
        }

        function dismiss(): string {
            return root.handleIpc("dismiss", []);
        }

        function dismissAll(): string {
            return root.handleIpc("dismissAll", []);
        }

        function status(): string {
            return root.handleIpc("status", []);
        }
    }
}
