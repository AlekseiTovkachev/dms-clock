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

    readonly property SoundPreview preview: SoundPreview {}
    readonly property bool previewPlaying: preview.playing
    readonly property string previewSoundPath: preview.path

    property var _activeNotifications: ({})
    readonly property string _defaultSoundPath: "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga"

    readonly property var clockState: snapshot ? snapshot.state : null
    readonly property var stopwatch: clockState ? clockState.stopwatch : null
    readonly property bool stopwatchRunning: stopwatch?.running === true
    readonly property var pomodoro: clockState ? clockState.pomodoro : null
    readonly property var settings: snapshot ? snapshot.settings : ClockEngineMod.createDefaultSettings()
    readonly property var visibleSubTabs: snapshot ? snapshot.visibleSubTabs : ClockEngineMod.ALL_SUB_TABS
    readonly property string activeSubTab: snapshot ? snapshot.activeSubTab : "alarm"
    readonly property var alarms: clockState?.alarms ?? []
    readonly property var timers: clockState?.timers ?? []
    readonly property var timerPresets: clockState?.timerPresets ?? []
    readonly property var worldClocks: clockState?.worldClocks ?? []
    readonly property var ringingAlerts: snapshot?.ringingAlerts ?? []
    readonly property bool hasRingingAlerts: ringingAlerts.length > 0
    readonly property bool hasActiveWork: snapshot?.hasActiveWork === true
    readonly property bool barVisible: snapshot?.barVisible === true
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
        root.pluginData = (root.pluginService && root.pluginId)
            ? SettingsData.getPluginSettingsForPlugin(root.pluginId)
            : {};
    }

    function _ensureEngine() {
        if (_engine)
            return _engine;
        const now = Date.now();
        _engine = ClockEngineMod.createClockEngine({ nowMs: now, rawSettings: root.pluginData });
        snapshot = _engine.dispatch({ type: "setDndState", enabled: SessionData.doNotDisturb === true }, now).snapshot;
        stateRevision += 1;
        return _engine;
    }

    function _hydrateFromStorage() {
        const engine = _ensureEngine();
        if (_hydrated || !root.pluginService || !root.pluginId)
            return;
        _hydrated = true;
        const saved = root.pluginService.loadPluginState(root.pluginId, "clockState", null);
        _commitResult(engine.hydrateState(saved, Date.now()));
        if (!_localTimezoneProbed)
            _scheduleTimezoneRefresh([]);
    }

    function _syncSettings() {
        _commitResult(_ensureEngine().updateSettings(root.pluginData, Date.now()));
    }

    function _syncDndState() {
        if (!_engine || _applyingDndEffect)
            return;
        _commitResult(_engine.dispatch({ type: "setDndState", enabled: SessionData.doNotDisturb === true }, Date.now()));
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

    function stopTestSound() { preview.stop(); }
    function testSound(modeOrPath) { return preview.play(modeOrPath || "alarm", root.settings); }

    function _resolveNotificationIcon(alertId) {
        const alert = ringingAlerts.find(a => a && a.id === alertId);
        if (!alert || alert.sourceType === "alarm")
            return "alarm";
        return alert.sourceType === "pomodoro" ? "appointment-soon" : "chronometer";
    }

    function _dismissSystemNotification(alertId, notifId) {
        if (!notifId || notifId <= 0)
            return;
        const wrapper = NotificationService?.allWrappers?.find(w => w?.notification?.id === notifId);
        if (wrapper) {
            NotificationService.dismissNotification(wrapper);
            return;
        }
        Proc.runCommand(
            "dmsClockDismissNotif-" + alertId,
            [Proc.dmsBin || "dms", "notify", "-r", String(notifId), "-t", "1", "-e", "-a", "DMS Clock", "--", "Dismissed", ""],
            null, 0, 5000
        );
    }

    function _handleShowNotification(effect) {
        const alertId = effect.alertId;
        if (!alertId)
            return;
        if (_activeNotifications[alertId])
            _handleDismissNotification(alertId);

        const actions = Array.isArray(effect.actions) ? effect.actions : [];
        const isTransient = actions.length === 0 && alertId.startsWith("missed-");
        const cmd = [
            Proc.dmsBin || "dms", "notify",
            "-a", "DMS Clock",
            "-i", _resolveNotificationIcon(alertId),
            "-u", effect.urgency || "normal",
            "-t", isTransient ? "-1" : "0",
            "-p"
        ];
        for (const act of actions) {
            if (act?.id && act?.label)
                cmd.push("-A", act.id + "=" + act.label);
        }
        cmd.push("--", effect.title || "DMS Clock", effect.body || "");

        const proc = _notifyProcessComponent.createObject(root, { alertId: alertId, command: cmd });
        if (!proc)
            return;
        _activeNotifications[alertId] = { process: proc, notifId: 0, transient: isTransient };
        proc.running = true;
    }

    function _handleDismissNotification(alertId) {
        const entry = _activeNotifications[alertId];
        if (!entry)
            return;
        delete _activeNotifications[alertId];
        // Let a pending sender report its ID so we can close the notification.
        if (entry.notifId > 0) {
            if (entry.process)
                entry.process.running = false;
            _dismissSystemNotification(alertId, entry.notifId);
        }
    }

    function _cleanupAllNotifications() {
        for (const [key, entry] of Object.entries(_activeNotifications)) {
            if (!entry)
                continue;
            if (entry.notifId > 0)
                _dismissSystemNotification(key, entry.notifId);
            if (entry.process) {
                entry.process.running = false;
                entry.process.destroy();
            }
        }
        _activeNotifications = {};
    }

    function _applyEffects(effects) {
        if (!Array.isArray(effects) || effects.length === 0)
            return;
        for (const effect of effects) {
            if (!effect?.type)
                continue;
            switch (effect.type) {
            case "persistState":
                if (root.pluginService && root.pluginId)
                    root.pluginService.savePluginState(root.pluginId, "clockState", effect.state);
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
                if (service && typeof service.openDankDash === "function")
                    // 5 args avoid assigning undefined to double in DMS 2.1.2 while keeping hasPos = false.
                    service.openDankDash("plugin_" + (root.pluginId || "dmsClock"), 0, 0, 0, "");
                break;
            }
            case "toast":
                if (effect.level === "error")
                    ToastService.showError(effect.message, effect.details || "", "", "dmsClock");
                else if (effect.level === "warning")
                    ToastService.showWarning(effect.message, effect.details || "", "", "dmsClock");
                else
                    ToastService.showInfo(effect.message, effect.details || "", "", "dmsClock");
                break;
            case "refreshTimezones":
                _scheduleTimezoneRefresh(effect.ianas || []);
                break;
            case "copyClipboard":
                if (effect.text) {
                    Quickshell.execDetached([Proc.dmsBin || "dms", "cl", "copy", "--", effect.text]);
                    if (effect.toastMessage)
                        ToastService.showInfo(effect.toastMessage, "", "", "dmsClock");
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
        const result = _ensureEngine().dispatch(command, Date.now());
        _commitResult(result);
        return result.snapshot;
    }

    function setActiveSubTab(subTab) { return dispatch({ type: "setActiveSubTab", subTab: subTab }); }
    function saveAlarm(draft) { return dispatch(Object.assign({}, draft, { type: draft.id ? "updateAlarm" : "addAlarm" })); }
    function toggleAlarm(id, enabled) {
        const cmd = { type: "toggleAlarm", id: id };
        if (enabled !== undefined)
            cmd.enabled = enabled === true;
        return dispatch(cmd);
    }
    function deleteAlarm(id) { return dispatch({ type: "deleteAlarm", id: id }); }
    function startTimer(durationMs, label) { return dispatch({ type: "startTimer", durationMs: durationMs, label: label || "" }); }
    function resumeTimer(id) { return dispatch({ type: "resumeTimer", id: id }); }
    function deleteTimer(id) { return dispatch({ type: "deleteTimer", id: id }); }
    function dismissAllAlerts() { return dispatch({ type: "dismissAllAlerts" }); }
    function handleAlertAction(alertId, action) { return dispatch({ type: "handleAlertAction", alertId: alertId, action: action }); }

    function addWorldClock(catalogId) {
        const res = dispatch({ type: "addWorldClock", catalogId: catalogId });
        refreshWorldClockWeather(false);
        return res;
    }

    function removeWorldClock(id) {
        const res = dispatch({ type: "removeWorldClock", id: id });
        if (id && root.worldClockWeather?.[id]) {
            const next = Object.assign({}, root.worldClockWeather);
            delete next[id];
            root.worldClockWeather = next;
            root.weatherRevision += 1;
        }
        return res;
    }

    function _canFetchWeather() {
        return SettingsData.weatherEnabled
            && typeof DMSService !== "undefined"
            && Array.isArray(DMSService.capabilities)
            && DMSService.capabilities.includes("weather");
    }

    function cancelCityWeatherFetch() {
        root._weatherSerial += 1;
        root._weatherQueue = [];
        if (root._weatherRequestId !== null) {
            if (typeof DMSService !== "undefined" && typeof DMSService.cancelRequest === "function")
                DMSService.cancelRequest(root._weatherRequestId);
            root._weatherRequestId = null;
        }
    }

    function refreshWorldClockWeather(force) {
        if (!_canFetchWeather())
            return;

        const list = root.worldClocks || [];
        const activeIds = new Set(list.map(c => c?.id).filter(Boolean));
        const existing = root.worldClockWeather || {};
        const cleaned = {};
        let pruned = false;
        for (const [k, v] of Object.entries(existing)) {
            if (activeIds.has(k))
                cleaned[k] = v;
            else
                pruned = true;
        }
        if (pruned) {
            root.worldClockWeather = cleaned;
            root.weatherRevision += 1;
        }

        const now = Date.now();
        if (force)
            cancelCityWeatherFetch();
        const queue = force ? [] : (root._weatherQueue || []).slice();
        const queued = new Set(queue.map(item => item.id));

        for (const city of list) {
            if (!city?.id || queued.has(city.id))
                continue;
            const cached = cleaned[city.id];
            if (!force && cached && (now - cached.fetchedAtMs) < root._weatherTtlMs)
                continue;
            const coords = ClockEngineMod.findCityCoordinates(city.id, city.iana);
            if (!coords)
                continue;
            queue.push({ id: city.id, lat: coords.lat, lon: coords.lon });
            queued.add(city.id);
        }

        root._weatherQueue = queue;
        if (root._weatherRequestId === null && queue.length > 0)
            _drainWeatherQueue();
    }

    function _drainWeatherQueue() {
        if (!_canFetchWeather()) {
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
            latitude: item.lat,
            longitude: item.lon,
            providers: providers
        }, response => {
            if (token !== root._weatherSerial)
                return;
            root._weatherRequestId = null;
            const cur = response && !response.error ? response.result?.forecast?.current : null;
            if (cur && typeof cur.temperature_2m === "number" && isFinite(cur.temperature_2m)) {
                root.worldClockWeather = Object.assign({}, root.worldClockWeather || {}, {
                    [item.id]: {
                        tempC: Math.round(cur.temperature_2m),
                        wCode: typeof cur.weather_code === "number" ? cur.weather_code : 0,
                        isDay: cur.is_day != null ? Boolean(cur.is_day) : true,
                        fetchedAtMs: Date.now()
                    }
                });
                root.weatherRevision += 1;
            }
            root._drainWeatherQueue();
        }, 20000) ?? null;

        if (root._weatherRequestId === null && root._weatherQueue.length > 0)
            root._drainWeatherQueue();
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
        const proc = _timezoneRefreshProcessComponent.createObject(root, {
            command: ClockEngineMod.buildBatchedTimezoneCommand(ianas || [])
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
        if (localInfo?.abbr && localInfo.abbr !== root.localTimezoneAbbr) {
            root.localTimezoneAbbr = localInfo.abbr;
            localChanged = true;
        }
        if (localIana && localIana !== root.localTimezoneIana) {
            root.localTimezoneIana = localIana;
            localChanged = true;
        }
        if (localChanged)
            root.stateRevision += 1;

        const cityOffsets = {};
        let hasCityOffsets = false;
        for (const [key, val] of Object.entries(parsed)) {
            if (key !== ClockEngineMod.LOCAL_TIMEZONE_KEY) {
                cityOffsets[key] = val;
                hasCityOffsets = true;
            }
        }
        if (hasCityOffsets)
            dispatch({ type: "applyTimezoneOffsets", offsets: cityOffsets });
    }

    function quickItems(projection, now) {
        return ClockEngineMod.quickItems(clockState, projection, now);
    }

    function getSurfaceProjection(now, pausedTimerId) {
        const effectiveNow = typeof now === "number" && isFinite(now) ? now : root.nowMs;
        return _ensureEngine().getSurfaceProjection(effectiveNow, root.use24HourClock, {
            localTimezoneAbbr: root.localTimezoneAbbr,
            pausedTimerId: pausedTimerId
        });
    }

    function handleIpc(command, args) {
        const result = _ensureEngine().handleIpc(
            command,
            Array.isArray(args) ? args : [],
            Date.now(),
            root.use24HourClock
        );
        if (result?.effects?.length > 0)
            _commitResult(result);
        return result ? result.response : "ERROR: IPC engine unavailable";
    }

    onPluginServiceChanged: { _loadPluginData(); _hydrateFromStorage(); }
    onPluginIdChanged: { _loadPluginData(); _hydrateFromStorage(); }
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
            if (root.activeSubTab === "worldClock")
                root.refreshWorldClockWeather(true);
        }
    }

    readonly property Connections _dmsServiceConnections: Connections {
        target: typeof DMSService !== "undefined" ? DMSService : null
        enabled: target !== null
        function onCapabilitiesChanged() {
            if (root.activeSubTab === "worldClock" && root._canFetchWeather())
                root.refreshWorldClockWeather(false);
        }
    }

    readonly property Connections _pluginServiceConnections: Connections {
        target: root.pluginService
        enabled: root.pluginService !== null
        function onPluginDataChanged(changedPluginId) {
            if (changedPluginId === root.pluginId)
                root._loadPluginData();
        }
    }

    readonly property Connections _sessionDataConnections: Connections {
        target: SessionData
        function onDoNotDisturbChanged() { root._syncDndState(); }
    }

    readonly property Component _audioProcessComponent: Component {
        Process {
            id: audioProc
            property int playbackGen: 0
            running: false

            onExited: (exitCode, exitStatus) => {
                if (root._activeAudioProcess === audioProc)
                    root._activeAudioProcess = null;
                const isCurrent = audioProc.playbackGen === root._audioPlaybackGen;
                audioProc.destroy();

                if (!isCurrent || !root._audioPlaying)
                    return;

                if (exitCode !== 0) {
                    if (!root._audioUsingFallbackPlayer) {
                        root._audioUsingFallbackPlayer = true;
                        root._launchAudioPlayback();
                        return;
                    }
                    if (!root._audioUsingFallbackSound && root._audioSound !== root._defaultSoundPath) {
                        root._audioUsingFallbackPlayer = false;
                        root._audioUsingFallbackSound = true;
                        root._launchAudioPlayback();
                        return;
                    }
                    const failedAlertId = root._audioAlertId;
                    const failedMode = root._audioMode;
                    root._audioPlaying = false;
                    if (failedMode === "chime" && failedAlertId)
                        root.dispatch({ type: "alertChimeFinished", alertId: failedAlertId });
                    return;
                }

                if (root._audioMode === "loop") {
                    root._audioLoopTimer.restart();
                } else if (root._audioMode === "chime") {
                    const finishedAlertId = root._audioAlertId;
                    root._audioPlaying = false;
                    if (finishedAlertId)
                        root.dispatch({ type: "alertChimeFinished", alertId: finishedAlertId });
                }
            }
        }
    }

    readonly property Timer _audioLoopTimer: Timer {
        interval: 250
        repeat: false
        onTriggered: if (root._audioPlaying && root._audioMode === "loop") root._launchAudioPlayback()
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
            const result = root._ensureEngine().tick(Date.now());
            if (result.effects.length > 0 || result.snapshot.hasActiveWork)
                root._commitResult(result);
        }
    }

    readonly property Component _timezoneRefreshProcessComponent: Component {
        Process {
            running: false
            stdout: StdioCollector { onStreamFinished: root._handleTimezoneRefreshOutput(text) }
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

    // Quickshell IpcHandler enforces fixed arity on typed functions; pass "" for optional trailing args.
    readonly property IpcHandler _ipcHandler: IpcHandler {
        target: "dmsClock"

        function openTab(tab: string): string { return root.handleIpc("openTab", [tab]); }
        function timerStart(duration: string, label: string): string { return root.handleIpc("timerStart", [duration, label]); }
        function timerPauseAll(): string { return root.handleIpc("timerPauseAll", []); }
        function stopwatchToggle(): string { return root.handleIpc("stopwatchToggle", []); }
        function stopwatchLap(): string { return root.handleIpc("stopwatchLap", []); }
        function stopwatchReset(): string { return root.handleIpc("stopwatchReset", []); }
        function pomodoroToggle(): string { return root.handleIpc("pomodoroToggle", []); }
        function pomodoroSkip(): string { return root.handleIpc("pomodoroSkip", []); }
        function snooze(): string { return root.handleIpc("snooze", []); }
        function dismiss(): string { return root.handleIpc("dismiss", []); }
        function dismissAll(): string { return root.handleIpc("dismissAll", []); }
        function status(): string { return root.handleIpc("status", []); }
    }
}
