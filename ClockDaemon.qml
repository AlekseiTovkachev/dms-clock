import QtQuick
import Qt.labs.folderlistmodel
import "./components"
import Quickshell
import Quickshell.Io
import qs.Common
import qs.Services
import "./engine/places.mjs" as Places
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
        onChimeFinished: alertId => root.dispatch({ type: "alertChimeFinished", alertId })
    }
    readonly property AudioPlayer preview: AudioPlayer { showToasts: true }
    readonly property bool previewPlaying: preview.playing
    readonly property string previewSoundPath: preview.path
    property var _notifications: null

    readonly property var clockState: snapshot?.state ?? null
    readonly property var stopwatch: clockState?.stopwatch ?? null
    readonly property bool stopwatchRunning: stopwatch?.running === true
    readonly property var pomodoro: clockState?.pomodoro ?? null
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
    readonly property bool _needsSecondTicks: ringingAlerts.some(a => a?.sourceType === "timer" && settings?.timerOvertimeEnabled !== false)
        || stopwatchRunning || pomodoro?.status === "running" || timers.some(t => t?.status === "running")
    readonly property bool ticksSeconds: _needsSecondTicks
    readonly property bool _hasIdleSchedule: worldClocks.length > 0 || hasRingingAlerts
        || alarms.some(a => a?.enabled === true || Number.isFinite(a?.snoozeUntilMs))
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
        void weatherRevision; void SettingsData.useFahrenheit
        if (!SettingsData.weatherEnabled || !worldClockWeather) return ({})
        const out = {}
        for (const [k, entry] of Object.entries(worldClockWeather)) {
            if (!entry || typeof entry.tempC !== "number" || !isFinite(entry.tempC)) continue
            out[k] = {
                icon: typeof WeatherService !== "undefined" ? WeatherService.getWeatherIcon(entry.wCode, entry.isDay) : "cloud",
                temp: typeof WeatherService !== "undefined" ? WeatherService.formatTemp(entry.tempC, true, true) : Math.round(entry.tempC) + "°"
            }
        }
        return out
    }
    property bool _timezoneRefreshBusy: false
    property var _pendingTimezoneIanas: null
    property bool _localTimezoneProbed: false
    property bool _applyingDndEffect: false
    readonly property bool use24HourClock: ClockEngineMod.resolveUse24HourClock(settings ? settings.timeFormatOverride : "system", SettingsData.use24HourClock)

    function tr(s) { return I18n.trFor("dmsClock", s) }
    function _loadPluginData() { root.pluginData = root.pluginService && root.pluginId ? SettingsData.getPluginSettingsForPlugin(root.pluginId) : {} }

    function _ensureEngine() {
        if (_engine) return _engine
        const now = Date.now()
        _engine = ClockEngineMod.createClockEngine({ nowMs: now, rawSettings: root.pluginData })
        _engine.setSystemUse24Hour(SettingsData.use24HourClock !== false)
        snapshot = _engine.dispatch({ type: "setDndState", enabled: SessionData.doNotDisturb === true }, now).snapshot
        stateRevision += 1
        return _engine
    }

    function _hydrateFromStorage() {
        const engine = _ensureEngine()
        if (_hydrated || !root.pluginService || !root.pluginId) return
        _hydrated = true
        _commitResult(engine.hydrateState(root.pluginService.loadPluginState(root.pluginId, "clockState", null), Date.now()))
        if (!_localTimezoneProbed) _scheduleTimezoneRefresh([])
    }

    function _syncSettings() { _commitResult(_ensureEngine().updateSettings(root.pluginData, Date.now())) }
    function _syncDndState() {
        if (_engine && !_applyingDndEffect)
            _commitResult(_engine.dispatch({ type: "setDndState", enabled: SessionData.doNotDisturb === true }, Date.now()))
    }
    function _commitResult(result) {
        if (!result) return
        nowMs = result.snapshot.nowMs; snapshot = result.snapshot; stateRevision += 1
        _applyEffects(result.effects)
        _scheduleNextTick(result.snapshot.nowMs)
    }

    function stopTestSound() { preview.stop() }
    function testSound(modeOrPath) { return preview.playPreview(modeOrPath || "alarm", root.settings) }

    function _dismissSystemNotification(alertId, notifId) {
        if (!notifId || notifId <= 0) return
        const wrapper = NotificationService?.allWrappers?.find(w => w?.notification?.id === notifId)
        if (wrapper) NotificationService.dismissNotification(wrapper)
        else Proc.runCommand("dmsClockDismissNotif-" + alertId, NotificationsMod.buildDmsDismissCommand(Proc.dmsBin || "dms", notifId), null, 0, 5000)
    }

    function _ensureNotifications() {
        if (_notifications) return _notifications
        _notifications = NotificationsMod.createNotificationCoordinator({
            getDmsBin: () => Proc.dmsBin || "dms",
            spawn: (command, handlers) => {
                const proc = _notifyProcessComponent.createObject(root, { command, onLineCb: handlers.onLine, onExitCb: handlers.onExit })
                if (!proc) return null
                proc.running = true
                return { stop: () => { proc.running = false } }
            },
            dismissById: (alertId, notifId) => root._dismissSystemNotification(alertId, notifId),
            onAction: (alertId, action) => root.handleAlertAction(alertId, action)
        })
        return _notifications
    }

    function _applyEffects(effects) {
        for (const effect of (Array.isArray(effects) ? effects : [])) {
            switch (effect?.type) {
            case "persistState":
                if (root.pluginService && root.pluginId) root.pluginService.savePluginState(root.pluginId, "clockState", effect.state)
                break
            case "syncAudio": _alertAudio.sync(effect); break
            case "showNotification": {
                const translateBody = effect.title === "Pomodoro complete" || effect.body === "Alarm ringing" || effect.body === "Countdown reached 00:00"
                _ensureNotifications().show(Object.assign({}, effect, {
                    title: tr(effect.title),
                    // Alarm and timer bodies may be user-provided labels; only translate engine fallbacks.
                    body: translateBody ? tr(effect.body) : effect.body,
                    actions: effect.actions.map(a => ({ id: a.id, label: tr(a.label) }))
                }))
                break
            }
            case "dismissNotification": _notifications?.dismiss(effect.alertId); break
            case "openTab": {
                const service = root.popoutService || PopoutService
                // A newly loaded dashboard has no screen until DMS receives a trigger position.
                const screen = typeof CompositorService !== "undefined" ? CompositorService.getFocusedScreen() : null
                if (typeof service?.openDankDash === "function") {
                    const tabId = "plugin_" + (root.pluginId || "dmsClock")
                    if (screen) service.openDankDash(tabId, screen.width / 2, 0, 0, "center", screen)
                    else service.openDankDash(tabId, 0, 0, 0, "")
                }
                break
            }
            case "toast":
                (effect.level === "error" ? ToastService.showError : effect.level === "warning" ? ToastService.showWarning : ToastService.showInfo)(
                    effect.message, effect.details || "", "", "dmsClock")
                break
            case "refreshTimezones": _scheduleTimezoneRefresh(effect.ianas || []); break
            case "copyClipboard":
                if (effect.text) {
                    Quickshell.execDetached([Proc.dmsBin || "dms", "cl", "copy", "--", effect.text])
                    if (effect.toastMessage) {
                        const m = /^Copied (\d+) laps to clipboard$/.exec(effect.toastMessage)
                        ToastService.showInfo(m ? tr("Copied %1 laps to clipboard").arg(m[1]) : tr(effect.toastMessage), "", "", "dmsClock")
                    }
                }
                break
            case "setDnd":
                if (typeof SessionData.setDoNotDisturb === "function") {
                    _applyingDndEffect = true
                    try { SessionData.setDoNotDisturb(effect.enabled === true, 0, "dmsClock") } finally { _applyingDndEffect = false }
                }
                break
            }
        }
    }

    function dispatch(command, now = Date.now()) { const r = _ensureEngine().dispatch(command, now); _commitResult(r); return r.snapshot }
    function setActiveSubTab(subTab) { return dispatch({ type: "setActiveSubTab", subTab }) }
    function saveAlarm(draft) { return dispatch(Object.assign({}, draft, { type: draft.id ? "updateAlarm" : "addAlarm" })) }
    function toggleAlarm(id, enabled) { return dispatch(enabled !== undefined ? { type: "toggleAlarm", id, enabled: enabled === true } : { type: "toggleAlarm", id }) }
    function deleteAlarm(id) { return dispatch({ type: "deleteAlarm", id }) }
    function startTimer(durationMs, label) { return dispatch({ type: "startTimer", durationMs, label: label || "" }) }
    function resumeTimer(id) { return dispatch({ type: "resumeTimer", id }) }
    function deleteTimer(id) { return dispatch({ type: "deleteTimer", id }) }
    function dismissAllAlerts() { return dispatch({ type: "dismissAllAlerts" }) }
    function handleAlertAction(alertId, action) { return dispatch({ type: "handleAlertAction", alertId, action }) }
    function addWorldClock(catalogId) { return dispatch({ type: "addWorldClock", catalogId }) }
    function removeWorldClock(id) { return dispatch({ type: "removeWorldClock", id }) }

    readonly property Component placeFile: Component { FileView { path: Qt.resolvedUrl("./data/places.tsv"); blockLoading: true } }
    readonly property var places: Places.createPlaceSearch(() => { const f = placeFile.createObject(root), t = f.text(); f.destroy(); return t })

    function _canFetchWeather() {
        return SettingsData.weatherEnabled && typeof DMSService !== "undefined" && Array.isArray(DMSService.capabilities) && DMSService.capabilities.includes("weather")
    }

    function _ensureWeather() {
        if (_weather) return _weather
        _weather = WeatherMod.createWorldClockWeatherCoordinator({
            canFetch: () => root._canFetchWeather(),
            getProviders: () => typeof WeatherService !== "undefined" && Array.isArray(WeatherService.enabledProviders) ? WeatherService.enabledProviders : [],
            sendRequest: (params, onResponse) => DMSService.sendRequest("weather.get", params, onResponse, 20000) ?? null,
            cancelRequest: id => { if (typeof DMSService !== "undefined" && typeof DMSService.cancelRequest === "function") DMSService.cancelRequest(id) }
        }, cache => { root.worldClockWeather = cache; root.weatherRevision += 1 })
        return _weather
    }

    function refreshWorldClockWeather(force) { _ensureWeather().syncCities(root.worldClocks, force === true) }

    // Changing the system zone usually replaces a symlink. Watching the old target misses that.
    readonly property FolderListModel _localtimeWatch: FolderListModel {
        folder: "file:///etc"
        nameFilters: ["localtime"]
        showDirs: false
        property bool initialized: false
        onStatusChanged: {
            if (status !== FolderListModel.Ready || count === 0) return
            if (initialized) root._localtimeChanged.restart()
            initialized = true
        }
    }

    // Coalesce directory notifications. Even zones with identical offsets can have different names.
    readonly property Timer _localtimeChanged: Timer {
        interval: 500
        repeat: false
        onTriggered: {
            if (root.localTimezoneOffsetMinutes !== ClockEngineMod.getLocalOffsetMinutes(Date.now()))
                root._tickNow()
            else if (!root._pendingTimezoneIanas)
                root._scheduleTimezoneRefresh([])
        }
    }

    function _scheduleTimezoneRefresh(ianas) {
        root._localTimezoneProbed = true
        const list = Array.isArray(ianas) ? ianas.slice() : []
        if (root._timezoneRefreshBusy) root._pendingTimezoneIanas = list
        else root._runTimezoneRefresh(list)
    }

    function _runTimezoneRefresh(ianas) {
        root._timezoneRefreshBusy = true
        const proc = _timezoneRefreshProcessComponent.createObject(root, { command: ClockEngineMod.buildBatchedTimezoneCommand(ianas || []) })
        if (proc) proc.running = true; else root._timezoneRefreshBusy = false
    }

    function _handleTimezoneRefreshOutput(stdoutText) {
        const parsed = ClockEngineMod.parseBatchedTimezoneOutput(stdoutText || "")
        const localIana = ClockEngineMod.parseLocalIanaFromTimezoneOutput(stdoutText || "")
        const localInfo = parsed[ClockEngineMod.LOCAL_TIMEZONE_KEY]
        let localChanged = false
        if (localInfo?.abbr && localInfo.abbr !== root.localTimezoneAbbr) { root.localTimezoneAbbr = localInfo.abbr; localChanged = true }
        if (typeof localInfo?.offsetMinutes === "number" && isFinite(localInfo.offsetMinutes) && localInfo.offsetMinutes !== root.localTimezoneOffsetMinutes) {
            root.localTimezoneOffsetMinutes = localInfo.offsetMinutes; localChanged = true
        }
        if (localIana && localIana !== root.localTimezoneIana) { root.localTimezoneIana = localIana; localChanged = true }
        if (localChanged) root.stateRevision += 1

        const cityOffsets = {}
        for (const [key, val] of Object.entries(parsed)) if (key !== ClockEngineMod.LOCAL_TIMEZONE_KEY) cityOffsets[key] = val
        if (Object.keys(cityOffsets).length) dispatch({ type: "applyTimezoneOffsets", offsets: cityOffsets })
    }

    function checkLocalOffset(currentLocalOffset) {
        if (root.localTimezoneOffsetMinutes !== null && currentLocalOffset !== root.localTimezoneOffsetMinutes && !root._timezoneRefreshBusy)
            Qt.callLater(root._tickNow)
    }

    function getSurfaceProjection(now) {
        const effectiveNow = typeof now === "number" && isFinite(now) ? now : root.nowMs
        const currentLocalOffset = ClockEngineMod.getLocalOffsetMinutes(effectiveNow)
        checkLocalOffset(currentLocalOffset)
        const matchingAbbr = root.localTimezoneOffsetMinutes === null || root.localTimezoneOffsetMinutes === currentLocalOffset ? root.localTimezoneAbbr : ""
        return _ensureEngine().getSurfaceProjection(effectiveNow, root.use24HourClock, { localOffsetMinutes: currentLocalOffset, localTimezoneAbbr: matchingAbbr, translate: tr })
    }

    function handleIpc(command, args) {
        const result = _ensureEngine().handleIpc(command, Array.isArray(args) ? args : [], Date.now(), root.use24HourClock)
        if (result?.effects?.length > 0) _commitResult(result)
        return result ? result.response : "ERROR: IPC engine unavailable"
    }

    onPluginServiceChanged: { _loadPluginData(); _hydrateFromStorage() }
    onPluginIdChanged: { _loadPluginData(); _hydrateFromStorage() }
    onPluginDataChanged: _syncSettings()
    on_WorldClockIdsKeyChanged: _ensureWeather().syncCities(root.worldClocks, false)
    Component.onCompleted: { _loadPluginData(); _ensureEngine(); _hydrateFromStorage(); _syncSettings() }

    Component.onDestruction: {
        if (pomodoro?.priorDndState === false && typeof SessionData.setDoNotDisturb === "function") {
            // Release ownership without pausing the saved work session.
            _applyingDndEffect = true
            if (SessionData.doNotDisturb) SessionData.setDoNotDisturb(false, 0, "dmsClock")
            if (pluginService && pluginId) {
                const saved = _engine.serializeState(); saved.pomodoro.priorDndState = null
                pluginService.savePluginState(pluginId, "clockState", saved)
            }
        }
        _alertAudio.stop(); stopTestSound(); _notifications?.cleanupAll(); _weather?.cancel()
    }

    readonly property Connections _weatherServiceConnections: Connections {
        target: typeof WeatherService !== "undefined" ? WeatherService : null; enabled: target !== null
        function onPrimaryProviderChanged() { root._ensureWeather().invalidate(root.worldClocks, root.activeSubTab === "worldClock") }
    }
    readonly property Connections _dmsServiceConnections: Connections {
        target: typeof DMSService !== "undefined" ? DMSService : null; enabled: target !== null
        function onCapabilitiesChanged() { if (root.activeSubTab === "worldClock" && root._canFetchWeather()) root.refreshWorldClockWeather(false) }
    }
    readonly property Connections _pluginServiceConnections: Connections {
        target: root.pluginService; enabled: root.pluginService !== null
        function onPluginDataChanged(changedPluginId) { if (changedPluginId === root.pluginId) root._loadPluginData() }
    }
    readonly property Connections _sessionDataConnections: Connections {
        target: SessionData
        function onDoNotDisturbChanged() { root._syncDndState() }
    }
    readonly property Connections _settingsDataConnections: Connections {
        target: SettingsData
        function onUse24HourClockChanged() { if (root._engine) root._engine.setSystemUse24Hour(SettingsData.use24HourClock !== false) }
    }

    readonly property Component _notifyProcessComponent: Component {
        Process {
            id: notifyProc
            property var onLineCb: null; property var onExitCb: null; running: false
            stdout: SplitParser { splitMarker: "\n"; onRead: data => { if (notifyProc.onLineCb) notifyProc.onLineCb(data) } }
            onExited: { const cb = notifyProc.onExitCb; notifyProc.onLineCb = null; notifyProc.onExitCb = null; notifyProc.destroy(); if (cb) cb() }
        }
    }

    function _nextTickInterval(now) {
        let nextDeadline = Infinity
        for (const t of root.timers) if (t?.status === "running" && Number.isFinite(t.endAtMs)) nextDeadline = Math.min(nextDeadline, t.endAtMs)
        if (root.pomodoro?.status === "running" && Number.isFinite(root.pomodoro.endAtMs)) nextDeadline = Math.min(nextDeadline, root.pomodoro.endAtMs)
        for (const a of root.alarms) if (Number.isFinite(a?.snoozeUntilMs)) nextDeadline = Math.min(nextDeadline, a.snoozeUntilMs)
        for (const al of root.ringingAlerts) if (Number.isFinite(al?.autoStopAtMs)) nextDeadline = Math.min(nextDeadline, al.autoStopAtMs)

        if (root._needsSecondTicks) {
            const toNextSecond = 1000 - (now % 1000)
            const secondDelay = toNextSecond < 50 ? toNextSecond + 1000 : toNextSecond
            return isFinite(nextDeadline) ? Math.min(secondDelay, Math.max(10, Math.ceil(nextDeadline - now))) : secondDelay
        }
        // Wake directly at a pending snooze or non-overtime auto-stop deadline (capped to 30m for 32-bit Timer safety).
        if (isFinite(nextDeadline)) return Math.max(10, Math.min(30 * 60000, Math.ceil(nextDeadline - now)))
        return 0
    }

    function _scheduleNextTick(now) {
        const delay = _nextTickInterval(now)
        if (delay > 0) { _engineTickTimer.interval = delay; _engineTickTimer.restart() }
        else _engineTickTimer.stop()
    }

    function _tickNow(now) {
        const effectiveNow = Number.isFinite(now) ? now : Date.now()
        const result = _ensureEngine().tickIfChanged(effectiveNow)
        if (result) _commitResult(result)
        else {
            if (root._needsSecondTicks) root.nowMs = effectiveNow
            _scheduleNextTick(effectiveNow)
        }
    }

    readonly property SystemClock _idleMinuteClock: SystemClock {
        enabled: !root._needsSecondTicks && root._hasIdleSchedule
        precision: SystemClock.Minutes
        onEnabledChanged: if (enabled) Qt.callLater(root._tickNow)
        onDateChanged: { const ms = date?.getTime(); root._tickNow(Number.isFinite(ms) ? Math.max(Date.now(), ms) : Date.now()) }
    }

    readonly property Timer _engineTickTimer: Timer {
        interval: 1000; repeat: false; running: false
        onTriggered: root._tickNow(Date.now())
    }

    readonly property Component _timezoneRefreshProcessComponent: Component {
        Process {
            running: false
            stdout: StdioCollector { onStreamFinished: root._handleTimezoneRefreshOutput(text) }
            onExited: {
                root._timezoneRefreshBusy = false
                if (root._pendingTimezoneIanas !== null) {
                    const next = root._pendingTimezoneIanas; root._pendingTimezoneIanas = null; root._runTimezoneRefresh(next)
                }
                destroy()
            }
        }
    }

    // Quickshell IpcHandler enforces fixed arity on typed functions; pass "" for optional trailing args.
    readonly property IpcHandler _ipcHandler: IpcHandler {
        target: "dmsClock"
        function openTab(tab: string): string { return root.handleIpc("openTab", [tab]) }
        function timerStart(duration: string, label: string): string { return root.handleIpc("timerStart", [duration, label]) }
        function timerPauseAll(): string { return root.handleIpc("timerPauseAll", []) }
        function stopwatchToggle(): string { return root.handleIpc("stopwatchToggle", []) }
        function stopwatchLap(): string { return root.handleIpc("stopwatchLap", []) }
        function stopwatchReset(): string { return root.handleIpc("stopwatchReset", []) }
        function pomodoroToggle(): string { return root.handleIpc("pomodoroToggle", []) }
        function pomodoroSkip(): string { return root.handleIpc("pomodoroSkip", []) }
        function snooze(): string { return root.handleIpc("snooze", []) }
        function dismiss(): string { return root.handleIpc("dismiss", []) }
        function dismissAll(): string { return root.handleIpc("dismissAll", []) }
        function status(): string { return root.handleIpc("status", []) }
    }
}
