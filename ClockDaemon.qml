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

    readonly property var clockState: snapshot ? snapshot.state : null
    readonly property var stopwatch: clockState ? clockState.stopwatch : null
    readonly property bool stopwatchRunning: stopwatch ? stopwatch.running === true : false
    readonly property var settings: snapshot ? snapshot.settings : ClockEngineMod.createDefaultSettings()
    readonly property var visibleSubTabs: snapshot ? snapshot.visibleSubTabs : ClockEngineMod.ALL_SUB_TABS
    readonly property string activeSubTab: snapshot ? snapshot.activeSubTab : "alarm"
    readonly property var worldClocks: clockState ? clockState.worldClocks : []
    readonly property var ringingAlerts: snapshot ? snapshot.ringingAlerts : []
    readonly property bool hasRingingAlerts: ringingAlerts.length > 0
    readonly property bool hasActiveWork: snapshot ? snapshot.hasActiveWork : false
    readonly property bool barVisible: snapshot ? snapshot.barVisible : false
    property string localTimezoneAbbr: ""
    property bool _timezoneRefreshBusy: false
    property var _pendingTimezoneIanas: null
    property bool _localTimezoneProbed: false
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
        snapshot = _engine.getSnapshot(now);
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

    function _commitResult(result) {
        if (!result)
            return;
        snapshot = result.snapshot;
        stateRevision += 1;
        _applyEffects(result.effects);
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
            case "syncAudio":
            case "showNotification":
            case "dismissNotification":
            case "setDnd":
                // Handled by feature slices (#3-#7)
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

    function getStatusJson() {
        const engine = _ensureEngine();
        const snap = engine.getSnapshot(Date.now());
        return JSON.stringify({
            pluginId: root.pluginId || "dmsClock",
            activeSubTab: snap.activeSubTab,
            visibleSubTabs: snap.visibleSubTabs,
            hasActiveWork: snap.hasActiveWork,
            barVisible: snap.barVisible,
            ringingCount: snap.ringingAlerts.length,
            alarmCount: snap.state.alarms.length,
            worldClockCount: snap.state.worldClocks.length,
            timerCount: snap.state.timers.length,
            stopwatchRunning: snap.state.stopwatch.running,
            pomodoroStatus: snap.state.pomodoro.status,
            pomodoroPhase: snap.state.pomodoro.phase
        });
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

    readonly property Connections _pluginServiceConnections: Connections {
        target: root.pluginService
        enabled: root.pluginService !== null

        function onPluginDataChanged(changedPluginId) {
            if (changedPluginId === root.pluginId) {
                root._loadPluginData();
            }
        }
    }

    readonly property Timer _engineTickTimer: Timer {
        interval: 1000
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

    readonly property IpcHandler _ipcHandler: IpcHandler {
        target: "dmsClock"

        function status(): string {
            return root.getStatusJson();
        }

        function openTab(subTab: string): string {
            root.openClockTab(subTab || undefined);
            return "OK";
        }
    }
}
