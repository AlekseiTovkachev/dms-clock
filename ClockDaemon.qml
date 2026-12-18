import QtQuick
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
    property bool previewPlaying: false
    property string previewSoundPath: ""
    property int _previewPlaybackGen: 0
    property bool _previewUsingFallbackPlayer: false
    property bool _previewUsingFallbackSound: false
    property var _activePreviewProcess: null

    // Active interactive notification processes keyed by alertId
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
        _previewPlaybackGen += 1;
        previewPlaying = false;
        previewSoundPath = "";
        _previewUsingFallbackPlayer = false;
        _previewUsingFallbackSound = false;
        if (_activePreviewProcess) {
            const proc = _activePreviewProcess;
            _activePreviewProcess = null;
            proc.running = false;
        }
    }

    function _launchPreviewPlayback() {
        if (!previewPlaying || !previewSoundPath)
            return;
        if (_activePreviewProcess) {
            const prev = _activePreviewProcess;
            _activePreviewProcess = null;
            prev.running = false;
        }
        const soundPath = _previewUsingFallbackSound ? _defaultSoundPath : previewSoundPath;
        const player = _previewUsingFallbackPlayer ? "paplay" : "pw-play";
        _previewPlaybackGen += 1;
        const proc = _previewAudioProcessComponent.createObject(root, {
            playbackGen: _previewPlaybackGen,
            command: [player, soundPath]
        });
        if (!proc) {
            previewPlaying = false;
            return;
        }
        _activePreviewProcess = proc;
        proc.running = true;
    }

    function testSound(modeOrPath) {
        const resolved = ClockEngineMod.resolveTestSoundPath(
            modeOrPath || "alarm",
            root.settings
        );
        stopTestSound();
        previewPlaying = true;
        previewSoundPath = resolved;
        _previewUsingFallbackPlayer = false;
        _previewUsingFallbackSound = false;
        _launchPreviewPlayback();
        return resolved;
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
            dismissed: false
        };
        proc.running = true;
    }

    function _handleDismissNotification(alertId) {
        const entry = _activeNotifications[alertId];
        if (!entry)
            return;
        entry.dismissed = true;
        delete _activeNotifications[alertId];
        if (entry.process) {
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
                entry.dismissed = true;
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
    function addAlarm(hour, minute, label, weekdays, enabled) {
        const cmd = {
            type: "addAlarm",
            hour: hour,
            minute: minute,
            label: label || "",
            weekdays: Array.isArray(weekdays) ? weekdays : []
        };
        if (enabled !== undefined)
            cmd.enabled = enabled === true;
        return dispatch(cmd);
    }

    function updateAlarm(id, hour, minute, label, weekdays, enabled) {
        const cmd = { type: "updateAlarm", id: id };
        if (hour !== undefined)
            cmd.hour = hour;
        if (minute !== undefined)
            cmd.minute = minute;
        if (label !== undefined)
            cmd.label = label;
        if (weekdays !== undefined)
            cmd.weekdays = weekdays;
        if (enabled !== undefined)
            cmd.enabled = enabled === true;
        return dispatch(cmd);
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
        return dispatch({
            type: "addWorldClock",
            catalogId: catalogId
        });
    }

    function removeWorldClock(id) {
        return dispatch({
            type: "removeWorldClock",
            id: id
        });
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
        const localInfo = parsed[ClockEngineMod.LOCAL_TIMEZONE_KEY];
        if (localInfo && localInfo.abbr && localInfo.abbr !== root.localTimezoneAbbr) {
            root.localTimezoneAbbr = localInfo.abbr;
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

    readonly property Component _previewAudioProcessComponent: Component {
        Process {
            id: previewProc
            property int playbackGen: 0
            running: false

            onExited: (exitCode, exitStatus) => {
                if (root._activePreviewProcess === previewProc) {
                    root._activePreviewProcess = null;
                }
                const isCurrent = previewProc.playbackGen === root._previewPlaybackGen;
                previewProc.destroy();

                if (!isCurrent || !root.previewPlaying)
                    return;

                if (exitCode !== 0) {
                    if (!root._previewUsingFallbackPlayer) {
                        root._previewUsingFallbackPlayer = true;
                        root._launchPreviewPlayback();
                        return;
                    }
                    if (!root._previewUsingFallbackSound && root.previewSoundPath !== root._defaultSoundPath) {
                        root._previewUsingFallbackPlayer = false;
                        root._previewUsingFallbackSound = true;
                        ToastService.showWarning(
                            I18n.trFor("dmsClock", "Could not play selected sound"),
                            I18n.trFor("dmsClock", "Falling back to default alert sound"),
                            "",
                            "dmsClock"
                        );
                        root._launchPreviewPlayback();
                        return;
                    }
                    root.previewPlaying = false;
                    root.previewSoundPath = "";
                    ToastService.showError(
                        I18n.trFor("dmsClock", "Audio preview failed"),
                        I18n.trFor("dmsClock", "Ensure pw-play or paplay is available"),
                        "",
                        "dmsClock"
                    );
                    return;
                }

                root.previewPlaying = false;
                root.previewSoundPath = "";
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
                    if (!entry || entry.dismissed)
                        return;
                    if (/^\d+$/.test(line) && entry.notifId === 0) {
                        entry.notifId = parseInt(line, 10);
                        return;
                    }
                    if (line === "dismiss" || line === "addMinute" || line === "snooze") {
                        entry.dismissed = true;
                        delete root._activeNotifications[notifyProc.alertId];
                        root.handleAlertAction(notifyProc.alertId, line);
                    }
                }
            }

            onExited: (exitCode, exitStatus) => {
                const entry = root._activeNotifications[notifyProc.alertId];
                if (entry && entry.process === notifyProc) {
                    delete root._activeNotifications[notifyProc.alertId];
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
