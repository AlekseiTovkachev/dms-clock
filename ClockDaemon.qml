import QtQuick
import "./components"
import Quickshell
import Quickshell.Io
import qs.Common
import qs.Services
import "./engine/engine.mjs" as ClockEngineMod
import "./engine/notifications.mjs" as NotificationsMod
import "./engine/worldClockWeather.mjs" as WeatherMod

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

    readonly property AudioPlayer _alertAudio: AudioPlayer {
        showToasts: true
        onChimeFinished: alertId => root.dispatch({ type: "alertChimeFinished", alertId: alertId })
    }
    readonly property AudioPlayer preview: AudioPlayer { showToasts: true }
    readonly property bool previewPlaying: preview.playing
    readonly property string previewSoundPath: preview.path

    property var _notifications: null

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
    readonly property string _worldClockIdsKey: worldClocks.map(c => c?.id ?? "").sort().join("\n")
    readonly property var ringingAlerts: snapshot?.ringingAlerts ?? []
    readonly property bool hasRingingAlerts: ringingAlerts.length > 0
    readonly property bool hasActiveWork: snapshot?.hasActiveWork === true
    readonly property bool barVisible: snapshot?.barVisible === true
    property real nowMs: Date.now()

    property string localTimezoneAbbr: ""
    property var localTimezoneOffsetMinutes: null
    property string localTimezoneIana: ""
    property var worldClockWeather: ({})
    property int weatherRevision: 0
    property var _weather: null
    readonly property int weatherTtlMs: WeatherMod.WEATHER_TTL_MS
    readonly property var formattedCityWeather: {
        void weatherRevision;
        void SettingsData.useFahrenheit;
        if (!SettingsData.weatherEnabled || !worldClockWeather)
            return ({});
        const out = {};
        for (const [k, entry] of Object.entries(worldClockWeather)) {
            if (!entry || typeof entry.tempC !== "number" || !isFinite(entry.tempC))
                continue;
            out[k] = {
                icon: typeof WeatherService !== "undefined" ? WeatherService.getWeatherIcon(entry.wCode, entry.isDay) : "cloud",
                temp: typeof WeatherService !== "undefined" ? WeatherService.formatTemp(entry.tempC, true, true) : Math.round(entry.tempC) + "°"
            };
        }
        return out;
    }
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
        _engine.setSystemUse24Hour(SettingsData.use24HourClock !== false);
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
        nowMs = result.snapshot.nowMs;
        snapshot = result.snapshot;
        stateRevision += 1;
        _applyEffects(result.effects);
    }

    function stopTestSound() { preview.stop(); }
    function testSound(modeOrPath) { return preview.playPreview(modeOrPath || "alarm", root.settings); }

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
            NotificationsMod.buildDmsDismissCommand(Proc.dmsBin || "dms", notifId),
            null, 0, 5000
        );
    }

    function _ensureNotifications() {
        if (_notifications)
            return _notifications;
        _notifications = NotificationsMod.createNotificationCoordinator({
            getDmsBin: () => Proc.dmsBin || "dms",
            spawn: (command, handlers) => {
                const proc = _notifyProcessComponent.createObject(root, {
                    command: command,
                    onLineCb: handlers.onLine,
                    onExitCb: handlers.onExit
                });
                if (!proc)
                    return null;
                proc.running = true;
                return { stop: () => { proc.running = false; } };
            },
            dismissById: (alertId, notifId) => root._dismissSystemNotification(alertId, notifId),
            onAction: (alertId, action) => root.handleAlertAction(alertId, action)
        });
        return _notifications;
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
                _alertAudio.sync(effect);
                break;
            case "showNotification": {
                const translateBody = effect.title === "Pomodoro complete"
                    || effect.body === "Alarm ringing"
                    || effect.body === "Countdown reached 00:00";
                _ensureNotifications().show(Object.assign({}, effect, {
                    title: I18n.trFor("dmsClock", effect.title),
                    // Alarm and timer bodies may be user-provided labels; only translate engine fallbacks.
                    body: translateBody ? I18n.trFor("dmsClock", effect.body) : effect.body,
                    actions: effect.actions.map(action => ({ id: action.id, label: I18n.trFor("dmsClock", action.label) }))
                }));
                break;
            }
            case "dismissNotification":
                if (_notifications)
                    _notifications.dismiss(effect.alertId);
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
                    if (effect.toastMessage) {
                        const m = /^Copied (\d+) laps to clipboard$/.exec(effect.toastMessage);
                        const msg = m
                            ? I18n.trFor("dmsClock", "Copied %1 laps to clipboard").arg(m[1])
                            : I18n.trFor("dmsClock", effect.toastMessage);
                        ToastService.showInfo(msg, "", "", "dmsClock");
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

    function addWorldClock(catalogId) { return dispatch({ type: "addWorldClock", catalogId: catalogId }); }
    function removeWorldClock(id) { return dispatch({ type: "removeWorldClock", id: id }); }

    function _canFetchWeather() {
        return SettingsData.weatherEnabled
            && typeof DMSService !== "undefined"
            && Array.isArray(DMSService.capabilities)
            && DMSService.capabilities.includes("weather");
    }

    function _ensureWeather() {
        if (_weather)
            return _weather;
        _weather = WeatherMod.createWorldClockWeatherCoordinator({
            canFetch: () => root._canFetchWeather(),
            getProviders: () => (typeof WeatherService !== "undefined" && Array.isArray(WeatherService.enabledProviders))
                ? WeatherService.enabledProviders
                : [],
            sendRequest: (params, onResponse) => DMSService.sendRequest("weather.get", params, onResponse, 20000) ?? null,
            cancelRequest: id => {
                if (typeof DMSService !== "undefined" && typeof DMSService.cancelRequest === "function")
                    DMSService.cancelRequest(id);
            }
        }, cache => {
            root.worldClockWeather = cache;
            root.weatherRevision += 1;
        });
        return _weather;
    }

    function refreshWorldClockWeather(force) {
        _ensureWeather().syncCities(root.worldClocks, force === true);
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
        if (localInfo) {
            if (localInfo.abbr && localInfo.abbr !== root.localTimezoneAbbr) {
                root.localTimezoneAbbr = localInfo.abbr;
                localChanged = true;
            }
            if (typeof localInfo.offsetMinutes === "number" && isFinite(localInfo.offsetMinutes)
                && localInfo.offsetMinutes !== root.localTimezoneOffsetMinutes) {
                root.localTimezoneOffsetMinutes = localInfo.offsetMinutes;
                localChanged = true;
            }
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

    function getSurfaceProjection(now) {
        const effectiveNow = typeof now === "number" && isFinite(now) ? now : root.nowMs;
        const currentLocalOffset = ClockEngineMod.getLocalOffsetMinutes(effectiveNow);
        const matchingAbbr = root.localTimezoneOffsetMinutes === null
            || root.localTimezoneOffsetMinutes === currentLocalOffset
            ? root.localTimezoneAbbr
            : "";
        return _ensureEngine().getSurfaceProjection(effectiveNow, root.use24HourClock, {
            localOffsetMinutes: currentLocalOffset,
            localTimezoneAbbr: matchingAbbr,
            translate: text => I18n.trFor("dmsClock", text)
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
    on_WorldClockIdsKeyChanged: _ensureWeather().syncCities(root.worldClocks, false)

    Component.onCompleted: {
        _loadPluginData();
        _ensureEngine();
        _hydrateFromStorage();
        _syncSettings();
    }

    Component.onDestruction: {
        if (pomodoro?.priorDndState === false && typeof SessionData.setDoNotDisturb === "function") {
            // Release ownership without pausing the saved work session.
            _applyingDndEffect = true;
            if (SessionData.doNotDisturb)
                SessionData.setDoNotDisturb(false, 0, "dmsClock");
            if (pluginService && pluginId) {
                const saved = _engine.serializeState();
                saved.pomodoro.priorDndState = null;
                pluginService.savePluginState(pluginId, "clockState", saved);
            }
        }
        _alertAudio.stop();
        stopTestSound();
        if (_notifications)
            _notifications.cleanupAll();
        if (_weather)
            _weather.cancel();
    }

    readonly property Connections _weatherServiceConnections: Connections {
        target: typeof WeatherService !== "undefined" ? WeatherService : null
        enabled: target !== null
        function onPrimaryProviderChanged() {
            root._ensureWeather().invalidate(root.worldClocks, root.activeSubTab === "worldClock");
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

    readonly property Connections _settingsDataConnections: Connections {
        target: SettingsData
        function onUse24HourClockChanged() {
            if (root._engine)
                root._engine.setSystemUse24Hour(SettingsData.use24HourClock !== false);
        }
    }

    readonly property Component _notifyProcessComponent: Component {
        Process {
            id: notifyProc
            property var onLineCb: null
            property var onExitCb: null
            running: false

            stdout: SplitParser {
                splitMarker: "\n"
                onRead: data => { if (notifyProc.onLineCb) notifyProc.onLineCb(data); }
            }

            onExited: (exitCode, exitStatus) => {
                const cb = notifyProc.onExitCb;
                notifyProc.onLineCb = null;
                notifyProc.onExitCb = null;
                notifyProc.destroy();
                if (cb) cb();
            }
        }
    }

    readonly property Timer _engineTickTimer: Timer {
        interval: root.hasActiveWork ? 250 : 1000
        repeat: true
        running: true
        onTriggered: {
            const now = Date.now();
            const result = root._ensureEngine().tickIfChanged(now);
            if (result)
                root._commitResult(result);
            else if (root.hasActiveWork)
                root.nowMs = now;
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
