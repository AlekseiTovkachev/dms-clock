//@ pragma UseQApplication
import QtQuick
import QtTest
import Quickshell
import qs.Services
import qs.Common
import qs.Modules.DDash
import qs.Modules.Settings.Widgets
import qs.Clock
import qs.Modals.DLauncherV2 as DLauncher
import qs.Clock.views

ShellRoot {
    DLauncher.Controller { id: launcher }
    Component { id: clockLauncher; ClockLauncher {} }

    // Mirror DMS's lazy dashboard so a tab request alone cannot pass the click test.
    DLauncher.DLauncherV2ModalHost { id: modal; connected: false }
    Component { id: dashComponent; ClockDashTab {} }
    Loader {
        id: dashboard
        active: false
        sourceComponent: DDashPopout {}
        onLoaded: {
            PopoutService.dankDashPopout = item
            PopoutService._onDankDashPopoutLoaded()
        }
    }

    function searchAll(query) {
        launcher.searchQuery = query
        launcher.performSearch()
    }
    function searchClock(query) {
        searchAll(query)
        const item = launcher.selectedItem
        check(item?.pluginId === "dmsClock", "No ranked Clock result for " + query)
        return item
    }
    function clockItems(ctrl = launcher) {
        return ctrl.flatModel.map(row => row.item).filter(item => item?.pluginId === "dmsClock")
    }
    function pickRow(match, msg, ctrl = launcher) {
        const idx = ctrl.flatModel.findIndex(row => match(row.item))
        check(idx >= 0, msg)
        ctrl.selectIndex(idx)
        return ctrl.selectedItem
    }
    function clearTimers() { for (const t of daemon.timers.slice()) daemon.deleteTimer(t.id) }
    function clearAlarms() { for (const a of daemon.alarms.slice()) daemon.deleteAlarm(a.id) }
    function sendKey(key) { input.keyClick(key, Qt.NoModifier, 1) }
    function openKb(query, typeChars = false) {
        const kb = kbLauncherLoader.item
        launcherModalStub.spotlightOpen = true
        kb.controller.openSession(typeChars ? "" : query, !typeChars && !!query, "all", true)
        kb.searchField.text = typeChars ? "" : query
        kb.focusSearchField()
        if (typeChars) {
            for (const ch of query) input.keyClickChar(ch, Qt.NoModifier, 1)
        }
    }

    function checkLauncherPriority() {
        const order = () => launcher.buildDynamicSectionDefs([{section: "plugin_dmsClock"}]).map(def => def.id)
        const original = SettingsData.launcherPluginOrder
        check(original.length === 0 && order().indexOf("settings") < order().indexOf("plugin_dmsClock"),
            "Loading Clock settings changed default ranking")
        const toggle = () => findItem(settingsHost, item => item.text === "Prioritize Clock" && item.toggled)
        check(toggle() && !toggle().checked, "Missing or unexpectedly enabled priority toggle")
        toggle().handleClick()
        const ranked = order()
        check(ranked.indexOf("apps") < ranked.indexOf("plugin_dmsClock")
            && ranked.indexOf("plugin_dmsClock") < ranked.indexOf("settings")
            && ranked.indexOf("plugin_dmsClock") < ranked.indexOf("clipboard"), "Clock ranking not applied")
        check(toggle().checked, "Missing ranking feedback")
        settingsHost.active = false
        settingsHost.active = true
        check(toggle().checked, "Priority lost when reopening Clock settings")
        toggle().handleClick()
        check(!toggle().checked && SettingsData.launcherPluginOrder.length === 0, "Default ranking not restored")
        const custom = ["notes", "dms_settings_search", "dmsClock", "__files"]
        SettingsData.setLauncherPluginOrder(custom)
        toggle().handleClick()
        check(toggle().checked, "Custom ranking not prioritized")
        toggle().handleClick()
        check(SettingsData.launcherPluginOrder.join() === custom.join(), "Custom ranking not restored")
        toggle().handleClick()
        SettingsData.setLauncherPluginOrder(original)
        check(!toggle().checked, "Manual reordering did not reset toggle")
        toggle().handleClick()
        settingsHost.active = false
    }

    function checkLauncher() {
        checkLauncherPriority()
        PluginService.availablePlugins = { dmsClock: { id: "dmsClock", name: "DMS Clock", loaded: true, trigger: "clock" } }
        PluginService.pluginLauncherComponents = { dmsClock: clockLauncher }
        for (const query of ["1Password", "7zip", "firefox", "timerapp", "alarms app", "time tracker", "stopwatch app", "pomodoros"]) {
            check(AppSearchService.getPluginItemsForPlugin("dmsClock", query).length === 0, "Unexpected Clock result for " + query)
        }
        searchClock("clock")
        check(launcher.flatModel.some(row => row.item?.subtitle.includes("timer 20m Pizza")), "Missing launcher example")
        for (const query of ["0", "1h30", "00:01:68", "100:00:00", "360000"]) {
            check(searchClock("clock " + query).name.includes("99:59:59"), "Missing hint for " + query)
            launcher.executeSelected()
        }
        searchClock("clock 20m Pizza")
        searchClock("clock 20m Pizza")
        launcher.selectNext()
        launcher.selectPrevious()
        launcher.reset()
        check(daemon.timers.length === 0, "Preview or hint created a timer")
        for (const [query, duration] of [
            ["120s", 120000], ["2m", 120000], ["1m30s", 90000],
            ["1", 1000], ["07:30", 450000], ["1h30m", 5400000], ["99:59:59", 359999000]]) {
            searchClock("clock " + query)
            launcher.executeSelected()
            check(daemon.timers.length === 1 && daemon.timers[0].durationMs === duration, "Wrong countdown for " + query)
            daemon.deleteTimer(daemon.timers[0].id)
        }
        PluginService.savePluginData("dmsClock", "trigger", "tick")
        SettingsData.setPluginAllowWithoutTrigger("dmsClock", false)
        check(!launcher.getAllVisiblePluginsOrdered().some(p => p.id === "dmsClock"),
            "Hidden Clock still participates in All mode")
        check(searchClock("tick 5m").name.includes("00:05:00"), "Hiding All results disabled the dedicated trigger")
        SettingsData.setPluginAllowWithoutTrigger("dmsClock", true)
        check(launcher.getAllVisiblePluginsOrdered().some(p => p.id === "dmsClock"),
            "Restoring visibility did not restore Clock")
        const plugins = PluginService.availablePlugins
        const components = PluginService.pluginLauncherComponents
        PluginService.availablePlugins = Object.assign({}, plugins, {
            other: {id: "other", loaded: true, trigger: "timer"}
        })
        PluginService.pluginLauncherComponents = Object.assign({}, components, {other: clockLauncher})
        check(launcher.detectTrigger("timer 5m").pluginId === "other", "Competing trigger was ignored")
        check(searchClock("tick timer 5m").name.includes("00:05:00"), "Competing trigger broke dedicated fallback")
        PluginService.pluginLauncherComponents = components
        PluginService.availablePlugins = plugins
        const label = "Green  Tea <b>Hot</b>"
        const preview = searchClock("tick 20m " + label)
        check(preview.name.includes("00:20:00") && preview.subtitle === label, "Wrong timer preview")
        launcher.executeSelected()
        check(daemon.timers.length === 1 && daemon.timers[0].label === label && daemon.timers[0].durationMs === 1200000,
            "Custom trigger failed to start one named timer")
        check(findItem(countdown, item => item.text === label && item.textFormat === Text.PlainText), "Missing plain-text countdown")
        daemon.deleteTimer(daemon.timers[0].id)
        PluginService.savePluginData("dmsClock", "trigger", "clock")
        searchClock("clock 5m")
        PluginService.pluginDaemonInstances = {}
        launcher.executeSelected()
        check(searchClock("clock 5m").name.includes("unavailable"), "Missing daemon hint")
        PluginService.pluginDaemonInstances = { dmsClock: daemon }
        check(daemon.timers.length === 0, "Unavailable daemon queued a timer")
    }

    function checkClockHome() {
        const home = () => (searchClock("tick"), clockItems())
        const select = item => AppSearchService.executePluginItem(item.data, "dmsClock")
        PluginService.savePluginData("dmsClock", "trigger", "tick")
        daemon.pluginData = { alarmRingMode: "silent", pomodoroAutoDnd: false }
        daemon.dispatch({type: "pomodoroReset", resetCycle: true})
        const idle = home()
        check(idle.length === 5 && ["timer 20m Pizza", "alarm 7:30 am", "time in New York"].every(
            example => idle.some(item => item.subtitle.includes(example))), "Missing idle examples")
        const world = idle.find(item => item.name === "Open World Clock")
        select(world)
        check(daemon.activeSubTab === "worldClock" && !daemon.hasActiveWork, "Home shortcut started work")
        daemon.pluginData = { showWorldClockTab: false, showPomodoroTab: false, alarmRingMode: "silent" }
        daemon.setActiveSubTab("timer")
        select(world)
        check(daemon.activeSubTab === "timer" && home().length === 3, "Hidden shortcut remained active")
        daemon.dispatch({type: "addAlarm", id: "wake", hour: 8, minute: 0, label: "Wake"})
        daemon.dispatch({type: "addAlarm", id: "later", hour: 9, minute: 0, label: "Meeting"})
        daemon.dispatch({type: "enqueueAlert", sourceType: "alarm", sourceId: "wake", label: "Wake"})
        daemon.startTimer(120000, "Long")
        daemon.startTimer(60000, "Short")
        daemon.dispatch({type: "stopwatchStart"})
        const ringing = home()
        check(ringing[0].name === "Dismiss · Wake" && ringing[1].name === "Pause · Short", "Wrong home priority")
        daemon.dispatch({type: "snoozeAlarm", id: "wake"})
        select(ringing[0])
        const mixed = home()
        check(mixed[0].name === "Pause · Short" && mixed.some(item => item.subtitle.includes("Meeting")),
            "Missing active timer or next alarm")
        select(mixed[0])
        select(mixed[0])
        const paused = home()
        check(paused.slice(0, 4).map(item => item.name).join("|") ===
            "Pause · Long|Pause stopwatch|Cancel Snooze · Wake|Resume · Short", "Mixed home ordering or stale pause")
        select(paused[2])
        check(!daemon.alarms.some(a => a.snoozeUntilMs), "Home failed to cancel snooze")
        const target = daemon.timers.find(t => t.label === "Short" && t.status === "paused").id
        const otherTimers = () => JSON.stringify(daemon.timers.filter(t => t.id !== target))
        const unchanged = otherTimers()
        select(paused[3])
        check(daemon.timers.find(t => t.id === target)?.status === "running" && otherTimers() === unchanged,
            "Home resume did not affect exactly the selected timer")
        PluginService.savePluginData("dmsClock", "trigger", "")
        check(!AppSearchService.getPluginItemsForPlugin("dmsClock", "").length, "Overview leaked into global search")
    }

    function checkTimerControls() {
        const query = () => AppSearchService.getPluginItemsForPlugin("dmsClock", "timer")
        const activate = item => AppSearchService.executePluginItem(item, "dmsClock")
        const pauses = query().filter(item => item.name.startsWith("Pause"))
        check(pauses.length === 2 && pauses[0].name !== pauses[1].name, "Duplicate timer labels merged")
        const target = daemon.timers[1].id
        activate(pauses[1])
        activate(pauses[1])
        check(countdown.timers[1].status === "paused" && countdown.timers[0].status === "running",
            "Stale Pause changed the wrong timer")
        const resume = query().find(item => item.name.startsWith("Resume"))
        activate(resume)
        check(countdown.timers[1].status === "running", "Launcher resume missing in DDash")
        daemon.deleteTimer(target)
        activate(pauses[1])
        check(daemon.timers.length === 1 && daemon.timers[0].status === "running", "Deleted timer redirected")
        daemon.deleteTimer(daemon.timers[0].id)

        daemon.dispatch({type: "addTimerPreset", label: "Coffee", durationMs: 75000, id: "coffee"})
        searchClock("clock timer")
        const index = launcher.flatModel.findIndex(row => row.item?.name.includes("Coffee"))
        check(index >= 0, "Missing preset in dedicated search")
        launcher.selectIndex(index)
        const preset = launcher.selectedItem.data
        check(launcher.selectedItem.subtitle === "00:01:15", "Missing preset duration")
        launcher.executeSelected()
        daemon.dispatch({type: "updateTimerPreset", id: "coffee", durationMs: 90000})
        activate(preset)
        daemon.dispatch({type: "deleteTimerPreset", id: "coffee"})
        activate(preset)
        check(daemon.timers.length === 1 && daemon.timers[0].durationMs === 75000 && daemon.timers[0].label === "Coffee",
            "Preset activation or stale preset failed")
        daemon.deleteTimer(daemon.timers[0].id)
        check(query().some(item => item.comment.includes("timer 1m30s Tea")), "No idle example")

        daemon.pluginData = { timerRingMode: "silent" }
        daemon.startTimer(10, "First")
        daemon.startTimer(10, "Second")
    }

    property alias clockDaemon: daemon
    ClockDaemon { id: daemon; pluginId: "dmsClock" }
    PluginSettingsHost {
        id: settingsHost
        width: 720
        settingsPath: Quickshell.env("CLOCK_TEST_DIR") + "/ClockSettings.qml"
    }
    property int progressChanges: 0
    Connections {
        target: steps.firstRing ?? null
        ignoreUnknownSignals: true
        function onValueChanged() { progressChanges++ }
    }
    Window {
        id: dashWindow
        width: 800
        height: 860
        ClockDashTab {
            id: tab
            pluginId: "dmsClock"
            width: parent.width
            height: DashMetrics.heightForRows(DashMetrics.rowsForHeight(implicitHeight))
        }
        Loader {
            id: kbLauncherLoader
            active: false
            visible: active
            anchors.fill: parent
            z: 100
            sourceComponent: DLauncher.LauncherContent {
                parentModal: launcherModalStub
            }
        }
    }

    function checkBottomGap() {
        const loader = findItem(tab, item => item.item?.daemon === daemon && item.source !== undefined)
        check(loader, "Missing Clock view")
        const layout = loader.item.children[0]
        const bottom = Math.max(...Array.from(layout.children)
            .filter(child => child.visible && child.height > 0)
            .map(child => child.mapToItem(tab, 0, child.height).y))
        const gap = tab.height - bottom
        check(Math.abs(gap - Theme.spacingM) <= 1, tab.currentSubTab + " bottom gap " + gap)
    }

    TestEvent { id: input }
    // Capture the request at the host boundary without launching a dashboard.
    QtObject {
        id: host
        property string requestedTab: ""
        function openDankDash(tab) { requestedTab = tab }
        function toggleDankDash(tab, x, y, width, section, screen) {
            requestedTab = tab
        }
    }
    QtObject {
        id: launcherModalStub
        property bool spotlightOpen: false
        property bool contentVisible: spotlightOpen
        property bool isClosing: false
        function hide() { spotlightOpen = false }
    }
    Window {
        visible: true
        width: 800
        height: 860
        TimerView { id: countdown; daemon: clockDaemon; live: true; width: 350; y: 300 }
        AlarmView { id: alarms; daemon: clockDaemon; x: 370; width: 425 }
        ClockDashCard { id: card; pluginId: "dmsClock"; width: 360; height: 192 }
        ClockBarWidget { id: bar; popoutService: host; pluginId: "dmsClock"; y: 220; parentScreen: Quickshell.screens[0] }
    }
    Component.onCompleted: {
        PluginService.pluginDaemonInstances = { dmsClock: daemon }
        daemon.dispatch({type: "addAlarm", hour: 8, minute: 25, weekdays: [1, 3], enabled: false})
        daemon.startTimer(120000, "Tea")
    }
    function findButton(item, label) {
        return findItem(item, child => child.text === label && child.clicked)
    }
    function findItem(item, matches) {
        if (!item?.visible || !item.enabled) return null
        if (matches(item)) return item
        for (const child of (item === card ? card.content : item.children)) {
            const found = findItem(child, matches)
            if (found) return found
        }
        return null
    }
    function click(item, button = Qt.LeftButton) {
        if (!item || !input.mouseClick(item, item.width / 2, item.height / 2, button, Qt.NoModifier, 1))
            throw Error("Click failed " + item)
    }
    function typeKeys(seq) {
        const keyMap = {
            "0": Qt.Key_0, "1": Qt.Key_1, "2": Qt.Key_2, "3": Qt.Key_3, "4": Qt.Key_4,
            "5": Qt.Key_5, "6": Qt.Key_6, "7": Qt.Key_7, "8": Qt.Key_8, "9": Qt.Key_9,
            ":": Qt.Key_Colon, "Right": Qt.Key_Right, "Left": Qt.Key_Left,
            "Backspace": Qt.Key_Backspace, "Enter": Qt.Key_Return
        }
        for (const k of seq) {
            const code = keyMap[k]
            if (code === undefined) throw Error("Unknown key token " + k)
            sendKey(code)
        }
    }
    function check(condition, message) {
        if (!condition) throw Error(message)
    }
    Timer {
        id: steps
        interval: 450
        running: true
        repeat: true
        property var firstRing
        property int step: 0
        property int pendingSearchTicks: 0
        property real endTime
        property real lapButtonY
        property real emptyStopwatchHeight
        property real pausedValue
        property real pomoProgress
        property string expandedTime
        property int expandedChanges: 0
        onTriggered: {
            try {
                const timer = daemon.timers[0]
                const popup = bar.children.find(child => child.pluginContent)?.contentLoader.item
                // All mode publishes application matches before the plugin phase finishes.
                const modalSearching = kbLauncherLoader.item?.controller?.isSearching === true
                if (step >= 56 && ((launcher.active && launcher.isSearching) || modalSearching) && pendingSearchTicks++ < 4)
                    return
                pendingSearchTicks = 0
                switch (step++) {
                case 0:
                    check(settingsHost.loaded, "DMS settings failed to load")
                    firstRing = findItem(countdown, item => item.sweep !== undefined && item.strokeWidth === 7)
                    check(firstRing, "Timer ring missing")
                    progressChanges = 0
                    check(findItem(alarms, item => item.text === "Mon, Wed"), "Repeat schedule missing")
                    check(!findItem(alarms, item => item.iconName === "edit") && !findItem(alarms, item => item.iconName === "delete"), "Row edit/delete icons should be hidden")
                    click(findItem(alarms, item => item.text === "Mon, Wed"))
                    check(alarms.editorWeekdays.join(",") === "1,3", "Editor lost repeat schedule")
                    alarms.editorMinute = 26
                    alarms.saveEditor()
                    check(daemon.alarms.length === 1 && daemon.alarms[0].minute === 26 && daemon.alarms[0].weekdays.join(",") === "1,3", "Saving lost the alarm draft")
                    check(!daemon.alarms[0].enabled, "Editing enabled a disabled alarm")
                    check(card.kind === "timer" && bar.effectiveVisible, "Running timer missing")
                    check(daemon.activeSubTab !== "timer", "Expected a different initial tab")
                    click(card)
                    break
                case 1:
                    check(firstRing && firstRing === findItem(countdown, item => item.sweep !== undefined && item.strokeWidth === 7), "Timer ring recreated on tick")
                    check(progressChanges > 7, "Too few progress updates in 450ms: " + progressChanges)
                    check(daemon.activeSubTab === "timer", "Card navigation")
                    daemon.setActiveSubTab("alarm")
                    endTime = timer.endAtMs
                    click(findButton(card, "+1 min"))
                    break
                case 2:
                    check(timer.endAtMs === endTime + 60000, "Card add minute")
                    click(findButton(card, "Pause"))
                    check(firstRing, "Timer ring recreated on pause")
                    pausedValue = firstRing.value
                    break
                case 3:
                    check(firstRing.value === pausedValue, "Timer ring moved while paused")
                    check(timer.status === "paused" && bar.effectiveVisible && bar.showingPausedItem, "Card pause keeps pill visible")
                    click(findButton(card, "Resume"))
                    break
                case 4:
                    daemon.pluginData = { barVisibility: "always" }
                    check(timer.status === "running", "Card resume")
                    click(bar, Qt.MiddleButton)
                    break
                case 5:
                    check(timer.status === "paused" && bar.effectiveVisible, "Middle click and always-visible pill")
                    click(bar, Qt.MiddleButton)
                    break
                case 6:
                    check(timer.status === "running", "Middle resume")
                    click(bar)
                    break
                case 7:
                    check(bar.interactionActive && popup, "Open popout")
                    endTime = timer.endAtMs
                    click(findButton(popup, "+1 min"))
                    break
                case 8:
                    check(timer.endAtMs === endTime + 60000, "Add minute")
                    click(findButton(popup, "Pause"))
                    break
                case 9:
                    check(timer.status === "paused", "Popout pause")
                    click(findButton(popup, "Resume"))
                    break
                case 10:
                    check(timer.status === "running", "Popout resume")
                    click(findButton(popup, "Open Clock"))
                    break
                case 11:
                    check(!bar.interactionActive && daemon.activeSubTab === "timer", "Open Clock")
                    check(host.requestedTab === "plugin_dmsClock", "Dashboard target")
                    bar.axis = { isVertical: true }
                    break
                case 12:
                    check(bar.height > bar.width && bar.width > 0, "Vertical pill geometry")
                    click(bar, Qt.MiddleButton)
                    break
                case 13:
                    check(timer.status === "paused", "Vertical pill middle click")
                    daemon.pluginData = { barVisibility: "hidden" }
                    daemon.resumeTimer(timer.id)
                    break
                case 14:
                    check(timer.status === "running" && !bar.effectiveVisible, "Hidden while running")
                    daemon.deleteTimer(timer.id)
                    break
                case 15:
                    daemon.pluginData = { barVisibility: "auto" }
                    check(!bar.effectiveVisible, "Auto hides pill once idle")
                    check(!findItem(countdown, item => item.sweep !== undefined), "Deleted ring still visible")
                    check(!findItem(countdown, item => item.iconName === "edit"), "Preset edits should be hidden")
                    click(findItem(countdown, item => item.iconName === "tune"))
                    break
                case 16:
                    check(findButton(countdown, "Add preset"), "Preset management missing")
                    click(findButton(countdown, "Done"))
                    break
                case 17:
                    click(findButton(countdown, "Start"))
                    break
                case 18:
                    check(timer.durationMs === 300000 && !countdown.showCreator, "Starting should collapse the picker")
                    click(findButton(countdown, "Add timer"))
                    break
                case 19:
                    click(findButton(countdown, "1 min"))
                    break
                case 20:
                    check(daemon.timers.length === 2 && daemon.timers[1].durationMs === 60000, "Concurrent preset timer")
                    check(!countdown.showCreator, "Preset should collapse the picker")
                    daemon.deleteTimer(timer.id)
                    daemon.deleteTimer(daemon.timers[0].id)
                    daemon.deleteAlarm(daemon.alarms[0].id)
                    dashWindow.visible = true
                    tab.selectSubTabByIndex(0)
                    break
                case 21:
                case 22:
                case 23:
                case 24:
                case 25:
                    check(tab.currentSubTabIndex === step - 22, "Wrong sub-tab")
                    checkBottomGap()
                    if (tab.currentSubTab === "stopwatch")
                        emptyStopwatchHeight = tab.height
                    if (step < 26) {
                        tab.selectSubTabByIndex(step - 21)
                        break
                    }
                    daemon.setActiveSubTab("stopwatch")
                    break
                case 26: {
                    const swReadout = findItem(tab, item => item.digitSize !== undefined)
                    check(swReadout && swReadout.digitSize > 12, "Stopwatch digit size did not scale: " + swReadout?.digitSize)
                    const prevW = swReadout.width
                    swReadout.width = 0
                    check(swReadout.digitSize >= 12, "Zero-width Stopwatch digitSize unclamped: " + swReadout.digitSize)
                    swReadout.width = Qt.binding(() => swReadout.parent.width)
                    check(swReadout.width === prevW, "Failed to restore Stopwatch readout width")
                    check(!findButton(tab, "Lap") && !findItem(tab, item => item.iconName === "restart_alt"), "Idle controls")
                    click(findButton(tab, "Start"))
                    break
                }
                case 27:
                    check(daemon.stopwatchRunning, "Start stopwatch")
                    lapButtonY = findButton(tab, "Lap").mapToItem(tab, 0, 0).y
                    click(findButton(tab, "Lap"))
                    break
                case 28:
                    check(tab.height > emptyStopwatchHeight, "Laps did not expand the panel")
                    checkBottomGap()
                    check(daemon.stopwatch.laps.length === 1, "Lap missing")
                    check(findButton(tab, "Lap").mapToItem(tab, 0, 0).y === lapButtonY, "Lap button moved")
                    click(findButton(tab, "Lap"))
                    break
                case 29:
                    check(daemon.stopwatch.laps.length === 2, "Second lap missing")
                    click(findButton(tab, "Pause"))
                    break
                case 30:
                    check(!daemon.stopwatchRunning && !findButton(tab, "Lap"), "Paused controls")
                    click(findButton(tab, "Resume"))
                    break
                case 31:
                    check(daemon.stopwatchRunning, "Resume stopwatch")
                    click(findItem(tab, item => item.iconName === "restart_alt"))
                    break
                case 32:
                    check(tab.height === emptyStopwatchHeight, "Panel did not shrink after reset")
                    checkBottomGap()
                    click(findButton(tab, "Undo"))
                    check(daemon.stopwatch.laps.length === 2 && !daemon.stopwatchRunning, "Undo lost laps")
                    daemon.dispatch({type:"stopwatchReset"})
                    daemon.setActiveSubTab("pomodoro")
                    break
                case 33:
                    check(!findItem(tab, item => item.iconName === "restart_alt"), "Idle pomodoro phase reset hidden")
                    check(!findItem(tab, item => item.iconName === "replay"), "Idle pomodoro cycle reset hidden")
                    checkBottomGap()
                    click(findButton(tab, "Start"))
                    break
                case 34:
                    check(daemon.pomodoro.status === "running", "Start pomodoro")
                    check(findItem(tab, item => item.iconName === "restart_alt"), "Running pomodoro phase reset visible")
                    check(!findItem(tab, item => item.iconName === "replay"), "Session 1 work hides cycle reset")
                    pomoProgress = findItem(tab, item => item.ringColor !== undefined).value
                    break
                case 35:
                    check(findItem(tab, item => item.ringColor !== undefined).value < pomoProgress, "Pomodoro ring did not animate")
                    click(findButton(tab, "Pause"))
                    break
                case 36:
                    check(daemon.pomodoro.status === "paused" && findButton(tab, "Resume"), "Pause pomodoro")
                    click(findItem(tab, item => item.iconName === "skip_next"))
                    break
                case 37:
                    check(daemon.pomodoro.phase === "shortBreak", "Skip to short break")
                    check(findItem(tab, item => item.iconName === "replay"), "Short break shows cycle reset")
                    checkBottomGap()
                    click(findItem(tab, item => item.iconName === "replay"))
                    break
                case 38:
                    check(daemon.pomodoro.phase === "work" && daemon.pomodoro.status === "idle" && daemon.pomodoro.completedWorkSessions === 0, "Reset cycle")
                    check(!findItem(tab, item => item.iconName === "replay") && !findItem(tab, item => item.iconName === "restart_alt"), "Reset cycle hides reset buttons")
                    checkBottomGap()
                    daemon.setActiveSubTab("worldClock")
                    break
                case 39:
                    check(!findItem(tab, item => item.iconName === "tune"), "Empty world clock hides manage button")
                    check(findItem(tab, item => item._landDots !== undefined && item._landDots.length > 1000), "World map did not decode land dots")
                    checkBottomGap()
                    click(findButton(tab, "Add city"))
                    break
                case 40: {
                    check(findButton(tab, "Done"), "City picker did not open")
                    const view = findItem(tab, item => item.searchResults !== undefined && item.pickerOpen)
                    view.searchQuery = "Haifa"
                    check(view.searchResults[0]?.iana === "Asia/Jerusalem", "Haifa missing from offline picker")
                    view.searchQuery = "lhr"
                    check(view.searchResults[0]?.id === "iata-LHR", "Airport missing from picker")
                    break
                }
                case 41:
                    click(findItem(tab, item => item.tooltipText?.startsWith("Add LHR")))
                    check(daemon.worldClocks[0]?.id === "iata-LHR" && daemon.worldClocks[0].lat > 51, "Airport save failed")
                    daemon.removeWorldClock("iata-LHR")
                    for (const id of ["new-york", "london", "tokyo", "sydney"]) daemon.addWorldClock(id)
                    daemon.worldClockWeather = {
                        "new-york": { tempC: 8, wCode: 2, isDay: true, fetchedAtMs: Date.now() },
                        "london": { tempC: 6, wCode: 61, isDay: false, fetchedAtMs: Date.now() },
                        "tokyo": { tempC: 11, wCode: 0, isDay: true, fetchedAtMs: Date.now() },
                        "sydney": { tempC: 23, wCode: 1, isDay: true, fetchedAtMs: Date.now() }
                    }
                    daemon.weatherRevision += 1
                    WeatherService.weather = Object.assign({}, WeatherService.weather, {
                        available: true, loading: false, temp: 16, tempF: 61, wCode: 0, isDay: false
                    })
                    click(findButton(tab, "Done"))
                    break
                case 42: {
                    const map = findItem(tab, item => item._pinCities !== undefined)
                    check(map && map._pinCities.length === 4, "World map pins missing")
                    check(findItem(tab, item => item.iconName === "tune"), "Manage cities button missing")
                    checkBottomGap()
                    map.cityHoverChanged("tokyo")
                    break
                }
                case 43: {
                    const map = findItem(tab, item => item._pinCities !== undefined)
                    const worldView = findItem(tab, item => item.cityDisplays !== undefined)
                    check(map && map._activeTooltip && map._activeTooltip.label === "Tokyo" && map._activeTooltip.weatherTemp === "11°", "Hovered pin weather tooltip missing")
                    map.cityHoverChanged("")
                    check(worldView, "World clock view missing")
                    worldView.hoveredCityId = "london"
                    check(map._activeTooltip && map._activeTooltip.label === "London", "Map hover binding broke after pin hover")
                    worldView.hoveredCityId = ""
                    click(findItem(tab, item => item.iconName === "tune"))
                    break
                }
                case 44:
                    check(findItem(tab, item => item.iconName === "keyboard_arrow_up"), "Manage mode reorder controls missing")
                    click(findButton(tab, "Done"))
                    break
                case 45:
                    check(!findItem(tab, item => item.iconName === "keyboard_arrow_up"), "Manage mode did not close")
                    for (const c of daemon.worldClocks.slice()) daemon.removeWorldClock(c.id)
                    break
                case 46:
                    check(daemon.worldClocks.length === 0, "Cities did not clear")
                    checkBottomGap()
                    daemon.setActiveSubTab("alarm")
                    break
                case 47:
                    check(findButton(tab, "Add alarm"), "Empty alarm CTA missing")
                    checkBottomGap()
                    click(findButton(tab, "Add alarm"))
                    break
                case 48: {
                    check(findButton(tab, "Save") && !findButton(tab, "Delete"), "New alarm editor controls wrong")
                    const alarmView = findItem(tab, item => item.editorHour !== undefined)
                    check(alarmView, "Alarm view missing")
                    // Type 4 digits seamlessly across Hour -> Minute, then overtype Minute directly.
                    typeKeys([..."1435"])
                    check(alarmView.editorHour === 14 && alarmView.editorMinute === 35, "4-digit entry failed: " + alarmView.editorHour + ":" + alarmView.editorMinute)
                    typeKeys([..."07"])
                    check(alarmView.editorHour === 14 && alarmView.editorMinute === 7, "Direct overtype failed: " + alarmView.editorHour + ":" + alarmView.editorMinute)
                    click(findItem(tab, item => item.Accessible?.name === "Monday"))
                    click(findItem(tab, item => item.Accessible?.name === "Wednesday"))
                    click(findButton(tab, "Save"))
                    break
                }
                case 49:
                    check(daemon.alarms.length === 1 && daemon.alarms[0].enabled && daemon.alarms[0].hour === 14 && daemon.alarms[0].minute === 7 && daemon.alarms[0].weekdays.join(",") === "1,3", "Saved alarm schedule wrong")
                    check(!findItem(tab, item => item.iconName === "edit") && !findItem(tab, item => item.iconName === "delete"), "Alarm list should hide edit/delete icons")
                    daemon.saveAlarm({ hour: 9, minute: 30, label: "Standup", weekdays: [1, 2, 3, 4, 5], enabled: false })
                    checkBottomGap()
                    break
                case 50:
                    check(daemon.alarms.length === 2, "Second alarm missing")
                    const editRow = findItem(tab, item => item.editAlarm && item.activeFocusOnTab)
                    check(editRow && editRow.Accessible.name.includes("Edit alarm"), "Missing accessible alarm editor")
                    editRow.forceActiveFocus()
                    input.keyClick(Qt.Key_Return, Qt.NoModifier, 1)
                    break
                case 51:
                    check(findButton(tab, "Delete"), "Edit alarm missing Delete button")
                    click(findButton(tab, "Delete"))
                    break
                case 52:
                    check(daemon.alarms.length === 1, "Alarm delete failed")
                    click(findButton(tab, "Undo alarm deletion"))
                    check(daemon.alarms.length === 2, "Undo lost alarm")
                    daemon.deleteAlarm(daemon.alarms[0].id)
                    daemon.deleteAlarm(daemon.alarms[0].id)
                    break
                case 53: {
                    check(daemon.alarms.length === 0 && findButton(tab, "Add alarm"), "Alarm empty state did not return")
                    checkBottomGap()
                    // #32 regression matrix: Timer colon, Right Arrow, continuous digits, invalid rejection, Backspace
                    daemon.setActiveSubTab("timer")
                    break
                }
                case 54: {
                    const timerView = findItem(tab, item => item.customTotalMs !== undefined)
                    check(timerView, "Timer view missing for #32 checks")
                    const [hoursStepper, minutesStepper, secondsStepper] = ["Hours", "Minutes", "Seconds"].map(u => findItem(timerView, item => item.unit === u))
                    check(hoursStepper && minutesStepper && secondsStepper, "Timer steppers missing")

                    for (const [keys, expectedMs, label] of [
                        [[..."00:01:30"], 90000, "00:01:30"],
                        [["0","0","Right","0","1","Right","3","0"], 90000, "00 Right 01 Right 30"],
                        [[..."00:10:00"], 600000, "00:10:00"], [[..."00:45:00"], 2700000, "00:45:00"],
                        [[..."00:00:15"], 15000, "00:00:15"], [[..."000130"], 90000, "000130"]
                    ]) {
                        hoursStepper.value = 0; minutesStepper.value = 5; secondsStepper.value = 0
                        hoursStepper.focusInput(false); typeKeys(keys); click(findButton(timerView, "Start"))
                        check(daemon.timers.length === 1 && daemon.timers[0].durationMs === expectedMs, "Timer " + label + " failed")
                        clearTimers()
                    }
                    hoursStepper.value = 0; minutesStepper.value = 5; secondsStepper.value = 0
                    hoursStepper.focusInput(false); typeKeys([...("00:01:68"), "Enter"])
                    check(timerView.hasInvalidInput && daemon.timers.length === 0, "Invalid timer 00:01:68 should be rejected")
                    typeKeys(["Backspace","Backspace","3","0","Enter"])
                    check(!timerView.hasInvalidInput && daemon.timers.length === 1 && daemon.timers[0].durationMs === 90000, "Backspace timer recovery failed")
                    clearTimers(); daemon.setActiveSubTab("alarm")
                    break
                }
                case 55: {
                    const alarmView = findItem(tab, item => item.editorHour !== undefined)
                    check(alarmView, "Alarm view missing for #32 checks")
                    const runAlarmCase = (use24, initHour, keys, viaSave = false) => {
                        daemon.pluginData = { timeFormatOverride: use24 ? "24h" : "12h" }
                        alarmView.openNewAlarmEditor(); alarmView.editorHour = initHour; alarmView.editorMinute = 0
                        findItem(alarmView, item => item.unit === "Hour").focusInput(false)
                        typeKeys(keys)
                        if (viaSave) click(findButton(alarmView, "Save")); else typeKeys(["Enter"])
                    }
                    for (const [use24, initH, keys, h, m, viaSave, name] of [
                        [true, 15, [..."245"], 2, 45, true, "24h 245 Save"],
                        [true, 15, [..."130"], 1, 30, false, "24h 130"], [true, 15, [..."230"], 2, 30, false, "24h 230"],
                        [true, 15, [..."145"], 1, 45, false, "24h 145"], [true, 15, [..."730"], 7, 30, false, "24h 730"],
                        [true, 15, [..."0730"], 7, 30, false, "24h 0730"], [true, 15, [..."07:30"], 7, 30, false, "24h 07:30"],
                        [true, 15, ["2","4","5","Backspace","0"], 2, 40, false, "24h 245 Backspace 0"],
                        [false, 8, [..."130"], 1, 30, false, "12h AM 130"], [false, 8, [..."145"], 1, 45, false, "12h AM 145"],
                        [false, 15, [..."130"], 13, 30, false, "12h PM 130"]
                    ]) {
                        runAlarmCase(use24, initH, keys, viaSave)
                        check(daemon.alarms.length === 1 && daemon.alarms[0].hour === h && daemon.alarms[0].minute === m, name + " failed")
                        clearAlarms()
                    }
                    runAlarmCase(true, 15, [..."07:68"], false)
                    check(daemon.alarms.length === 0 && !alarmView._inputView.valid && alarmView._inputView.showMinuteError, "Invalid alarm 07:68 should be rejected")
                    typeKeys(["Backspace","Backspace","3","0","Enter"])
                    check(daemon.alarms.length === 1 && daemon.alarms[0].hour === 7 && daemon.alarms[0].minute === 30, "Alarm Backspace recovery failed")
                    clearAlarms(); daemon.pluginData = { timeFormatOverride: "system" }

                    checkLauncher()
                    launcher.reset(); launcher.active = true; launcher.searchMode = "all"
                    searchAll("timer 20 minutes Green  Tea")
                    break
                }
                case 56: {
                    // Global plugin results arrive after the initial application search.
                    const item = pickRow(i => i?.pluginId === "dmsClock", "No timer in global launcher results")
                    check(item.name.includes("00:20:00") && item.subtitle === "Green  Tea", "Global timer preview lost duration or label")
                    check(daemon.timers.length === 0, "Global search started a timer before activation")
                    launcher.executeSelected()
                    check(daemon.timers.length === 1 && daemon.timers[0].durationMs === 1200000 && daemon.timers[0].label === "Green  Tea",
                        "Global timer activation failed")
                    clearTimers()
                    bar.axis = { isVertical: false }; daemon.pluginData = { barVisibility: "auto" }
                    daemon.startTimer(60000, "Tea"); daemon.startTimer(120000, "Tea")
                    daemon.dispatch({type: "addTimerPreset", label: "Coffee", durationMs: 75000, id: "coffee"})
                    searchAll("timer ")
                    break
                }
                case 57: {
                    const sections = launcher.sections.map(s => s.id)
                    check(sections.includes("settings") && sections.includes("plugin_dmsClock")
                        && sections.indexOf("plugin_dmsClock") < sections.indexOf("settings"), "Wrong All-mode ranking: " + sections)
                    check(JSON.parse(SettingsData.getCurrentSettingsJson()).launcherPluginOrder[0] === "dmsClock", "Priority missing from saved settings")
                    const clock = clockItems()
                    check(clock.filter(i => i.name.startsWith("Pause")).length === 2 && clock.some(i => i.name.includes("Coffee")),
                        "Missing All-mode timers or preset")
                    daemon.dispatch({type: "deleteTimerPreset", id: "coffee"})
                    launcher.active = false; click(bar)
                    break
                }
                case 58:
                    check(!findButton(popup, "Delete"), "Running timer offered Delete")
                    click(findButton(popup, "Pause"))
                    break
                case 59: {
                    const remove = findButton(popup, "Delete")
                    check(bar.interactionActive && remove?.danger && findButton(popup, "Resume"), "Paused row missing Delete or Resume")
                    check(bar.items[0].isPaused && !bar.items[1].isPaused, "Pause reordered the popup")
                    check(findButton(popup, "Resume").variant === "tonal" && findButton(popup, "Pause").variant === "filled", "Running/paused controls look the same")
                    check(bar.projection.timerId === daemon.timers.find(t => t.durationMs === 120000).id, "Second timer did not take priority")
                    click(remove)
                    break
                }
                case 60:
                    check(daemon.timers.length === 1 && timer.durationMs === 120000 && timer.status === "running", "Deleted the wrong Tea timer")
                    check(countdown.timers.length === 1 && bar.effectiveVisible, "Remaining countdown missing")
                    click(findButton(popup, "Pause"))
                    break
                case 61:
                    click(findButton(popup, "Delete"))
                    break
                case 62:
                    check(!daemon.timers.length && countdown.showCreator, "Deleted countdown still in DDash")
                    check(!bar.effectiveVisible && !bar.interactionActive, "Auto pill or popout still visible after last deletion")
                    launcher.active = true; daemon.startTimer(120000, "Tea"); daemon.startTimer(120000, "Tea")
                    searchAll("timer")
                    break
                case 63:
                    check(clockItems().filter(i => i.name.startsWith("Pause")).length === 2, "Missing timers in All mode")
                    checkTimerControls()
                    break
                case 64: {
                    check(daemon.ringingAlerts.length === 2, "Expected two simultaneous timer alerts")
                    searchClock("clock timer")
                    pickRow(i => i?.name === "Dismiss · Second", "Missing individual Dismiss result")
                    launcher.executeSelected()
                    check(daemon.ringingAlerts.length === 1 && daemon.ringingAlerts[0].label === "First", "Wrong timer dismissed")
                    daemon.dismissAllAlerts(); daemon.popoutService = host; daemon.pluginData = { timeFormatOverride: "24h" }
                    daemon.worldClockWeather = { "new-york": { tempC: 8, wCode: 2, isDay: true, fetchedAtMs: Date.now() } }
                    daemon.weatherRevision++; searchAll("time in NYC")
                    break
                }
                case 65: {
                    const city = clockItems()[0]
                    check(city?.name.includes("New York, United States") && city.subtitle.includes("8°"), "Global city or weather missing")
                    check(daemon.worldClocks.length === 0, "Lookup saved a city")
                    SettingsData.weatherEnabled = false
                    check(!AppSearchService.getPluginItemsForPlugin("dmsClock", "time in NYC")[0].comment?.includes("°"), "Disabled weather leaked temp")
                    searchClock("clock London"); searchClock("clock Tokyo")
                    break
                }
                case 66: {
                    const city = launcher.selectedItem
                    check(city?.name.includes("Tokyo, Japan") && !city.subtitle.includes("°"), "Stale city or missing timezone " + city?.name)
                    host.requestedTab = ""; launcher.executeSelected()
                    check(daemon.activeSubTab === "worldClock" && host.requestedTab === "plugin_dmsClock" && !daemon.worldClocks.length,
                        "City activation did not open World Clock cleanly")
                    searchClock("clock time difference New York Kathmandu")
                    break
                }
                case 67:
                    check(launcher.selectedItem?.name.includes("New York → Kathmandu") && launcher.selectedItem.subtitle.includes("Kathmandu"), "Missing comparison")
                    searchClock("clock time in Haifa")
                    break
                case 68:
                    check(launcher.selectedItem?.name.includes("Haifa, Israel"), "Missing expanded city time")
                    searchClock("clock time difference TLV JFK")
                    break
                case 69:
                    check(launcher.selectedItem?.name.includes("TLV") && launcher.selectedItem.name.includes("JFK") && !daemon.worldClocks.length, "Missing airport comparison")
                    searchAll("time difference haifa brest")
                    break
                case 70: {
                    const matches = clockItems()
                    check(matches.length === 2 && matches.some(i => i.name.includes("Belarus")) && matches.some(i => i.name.includes("France"))
                        && matches.every(i => i.subtitle.includes("Haifa") && i.subtitle.includes("Brest")), "Expected both Brest comparisons")
                    daemon.pluginData = { showWorldClockTab: false }
                    check(!AppSearchService.getPluginItemsForPlugin("dmsClock", "time in NYC").length, "Hidden tab offered cities")
                    daemon.pluginData = { pomodoroAutoDnd: false }; searchAll("stopwatch")
                    break
                }
                case 71:
                    pickRow(i => i?.name === "Start stopwatch", "No global stopwatch start")
                    launcher.executeSelected()
                    check(daemon.stopwatchRunning, "Stopwatch did not start")
                    break
                case 72:
                    click(bar)
                    break
                case 73: {
                    click(findButton(popup, "Lap"))
                    check(findItem(popup, item => item.text === "Stopwatch · 1 lap"), "Missing lap feedback in capsule")
                    const pause = searchClock("clock stopwatch")
                    check(pause.name === "Pause stopwatch" && pause.subtitle !== "00:00.000", "Missing elapsed time")
                    launcher.executeSelected()
                    const elapsed = daemon.stopwatch.accumulatedMs
                    AppSearchService.executePluginItem(pause.data, "dmsClock")
                    check(!daemon.stopwatchRunning && elapsed > 0, "Stale stopwatch Pause resumed")
                    check(searchClock("clock stopwatch").name === "Resume stopwatch", "Missing stopwatch resume")
                    launcher.executeSelected()
                    check(daemon.stopwatchRunning && daemon.stopwatch.accumulatedMs === elapsed && daemon.stopwatch.laps.length === 1, "Resume lost stopwatch progress")
                    click(findButton(popup, "Pause"))
                    check(findButton(popup, "Reset")?.danger && findButton(popup, "Resume")?.variant === "tonal", "Paused stopwatch missing Reset or Resume in capsule")
                    click(findButton(popup, "Reset"))
                    check(!daemon.stopwatchRunning && daemon.stopwatch.accumulatedMs === 0 && !daemon.stopwatch.laps.length
                        && !bar.effectiveVisible && !bar.interactionActive, "Capsule stopwatch Reset failed")
                    searchAll("pomodoro")
                    break
                }
                case 74:
                    check(pickRow(i => i?.name === "Start Pomodoro", "No global Pomodoro start").subtitle === "Work · 25:00", "Missing phase duration")
                    launcher.executeSelected()
                    break
                case 75:
                    click(bar)
                    break
                case 76: {
                    const pause = searchClock("clock pomodoro")
                    check(pause.name === "Pause Pomodoro", "Missing Pomodoro pause")
                    launcher.executeSelected()
                    const remaining = daemon.pomodoro.remainingMs
                    check(daemon.pomodoro.status === "paused" && remaining < daemon.pomodoro.durationMs, "Progress lost")
                    check(findButton(popup, "Reset")?.danger && findButton(popup, "Resume")?.variant === "tonal", "Paused Pomodoro missing Reset or Resume in capsule")
                    check(searchClock("clock pomodoro").name === "Resume Pomodoro", "Missing Pomodoro resume")
                    launcher.executeSelected()
                    check(daemon.pomodoro.status === "running" && daemon.pomodoro.remainingMs === remaining, "Restarted work")
                    click(findButton(popup, "Pause"))
                    click(findButton(popup, "Reset"))
                    check(daemon.pomodoro.status === "idle" && daemon.pomodoro.remainingMs === daemon.pomodoro.durationMs
                        && !bar.effectiveVisible && !bar.interactionActive, "Capsule Pomodoro Reset failed")
                    daemon.dispatch({type: "pomodoroSkip"})
                    AppSearchService.executePluginItem(pause.data, "dmsClock")
                    const next = searchClock("clock pomodoro")
                    check(next.subtitle.includes("Short Break") && daemon.pomodoro.status === "idle", "Stale pause advanced phase")
                    daemon.pluginData = { showPomodoroTab: false }
                    AppSearchService.executePluginItem(next.data, "dmsClock")
                    check(!AppSearchService.getPluginItemsForPlugin("dmsClock", "pomodoro").length && daemon.pomodoro.status === "idle", "Hidden Pomodoro activated")
                    daemon.pluginData = { timeFormatOverride: "12h" }
                    const timersBefore = JSON.stringify(daemon.timers)
                    check(searchClock("clock alarm").name === "Open alarms", "Missing empty alarm list action")
                    launcher.executeSelected()
                    check(daemon.activeSubTab === "alarm", "Alarm navigation failed")
                    for (const bad of ["07:68", "13:00 PM", "7:"]) {
                        check(searchClock("clock alarm " + bad).name.includes("valid alarm"), "Missing alarm hint")
                        launcher.executeSelected()
                    }
                    const clearToasts = () => { ToastService.toastQueue = []; ToastService.hideToast() }
                    clearToasts()
                    const preview = searchClock("clock alarm 19:30")
                    check(preview.name.includes("7:30 PM") && preview.subtitle.includes("One-time"), "Invalid 12h preview")
                    launcher.reset()
                    check(!daemon.alarms.length && JSON.stringify(daemon.timers) === timersBefore && !ToastService.toastVisible, "Cancelled or invalid input changed state")
                    AppSearchService.executePluginItem(Object.assign({}, preview.data, { nextRingMs: preview.data.nextRingMs - 86400000 }), "dmsClock")
                    check(!daemon.alarms.length && ToastService.toastVisible && ToastService.currentLevel === ToastService.levelWarn && !ToastService.currentMessage.includes("Alarm set"), "Stale preview created an alarm or wrong toast")
                    clearToasts()
                    searchClock("clock alarm 19:30"); launcher.executeSelected()
                    check(daemon.alarms.length === 1 && daemon.alarms[0].hour === 19 && daemon.alarms[0].minute === 30, "Dedicated query saved wrong time")
                    check(ToastService.toastVisible && ToastService.currentLevel === ToastService.levelInfo && ToastService.currentMessage.includes("Alarm set")
                        && ToastService.currentMessage.includes("7:30 PM") && ToastService.currentDetails.length > 0, "Missing 12h alarm confirmation toast: " + ToastService.currentMessage)
                    clearToasts()
                    daemon.pluginData = { timeFormatOverride: "24h" }
                    check(searchClock("clock alarm 7:30 am").name.includes("07:30"), "Missing AM preview")
                    searchAll("alarm 0730")
                    break
                }
                case 77: {
                    pickRow(i => i?.pluginId === "dmsClock" && i.name.includes("07:30"), "Missing global alarm preview")
                    check(daemon.alarms.length === 1, "Alarm count mismatch")
                    launcher.executeSelected()
                    check(daemon.alarms.length === 2 && daemon.alarms.every(a => a.enabled && !a.weekdays.length)
                        && daemon.alarms.some(a => a.hour === 7 && a.minute === 30), "Global one-time alarm not saved")
                    check(ToastService.toastVisible && ToastService.currentLevel === ToastService.levelInfo && ToastService.currentMessage.includes("Alarm set")
                        && ToastService.currentMessage.includes("07:30") && ToastService.currentDetails.length > 0, "Missing 24h alarm confirmation toast: " + ToastService.currentMessage)
                    searchClock("clock alarm")
                    check(clockItems().length === 3, "Missing upcoming alarms")
                    clearAlarms()
                    daemon.pluginData = { alarmRingMode: "silent", timerRingMode: "silent", snoozeDurationMinutes: 7 }
                    for (const id of ["a", "b"]) {
                        daemon.dispatch({type: "addAlarm", id, hour: 9, minute: 0, label: "Wake"})
                        daemon.dispatch({type: "enqueueAlert", sourceType: "alarm", sourceId: id, label: "Wake"})
                    }
                    daemon.dispatch({type: "enqueueAlert", sourceType: "timer", sourceId: "other", label: "Tea"})
                    searchClock("clock alarm")
                    const names = clockItems().map(i => i.name)
                    check(names[0].startsWith("Snooze") && names[4] === "Open alarms", "Ringing controls should come first: " + names)
                    searchAll("alarm snooze")
                    break
                }
                case 78: {
                    const items = clockItems()
                    check(items.length === 2 && items[0].name !== items[1].name && items.every(i => i.subtitle.includes("7 min")), "Wrong alarm snooze choices")
                    const choice = items[1]
                    const target = daemon.ringingAlerts.find(a => a.id === choice.data.alertId).sourceId
                    // A setting change must not silently change the duration previewed for this alert.
                    daemon.pluginData = { alarmRingMode: "silent", timerRingMode: "silent", snoozeDurationMinutes: 12 }
                    pickRow(i => i === choice, "Snooze choice missing")
                    const before = Date.now(); launcher.executeSelected()
                    const until = daemon.alarms.find(a => a.id === target).snoozeUntilMs
                    check(until >= before + 420000 && until <= Date.now() + 420000, "Wrong snooze target or duration")
                    AppSearchService.executePluginItem(choice.data, "dmsClock")
                    check(daemon.ringingAlerts.length === 2, "Stale snooze affected another alert")
                    check(searchClock("clock alarm dismiss").name === "Dismiss · Wake", "Wrong dismissal target")
                    launcher.executeSelected()
                    check(daemon.ringingAlerts.length === 1 && daemon.ringingAlerts[0].sourceType === "timer", "Dismiss changed unrelated alert")
                    for (const verb of ["snooze", "dismiss"]) {
                        check(searchClock("clock alarm " + verb).name === "No alarms ringing", "Missing idle alarm hint")
                        launcher.executeSelected()
                    }
                    check(daemon.ringingAlerts.length === 1 && daemon.alarms.length === 2, "Idle hint changed Clock")
                    daemon.dismissAllAlerts(); clearAlarms()
                    daemon.dispatch({type: "pomodoroReset", resetCycle: true})
                    daemon.setActiveSubTab("timer"); daemon.popoutService = null
                    PluginService.loadedPlugins = { dmsClock: { id: "dmsClock", name: "Clock", surfaces: ["dash"] } }
                    PluginService.pluginDashComponents = { dmsClock: dashComponent }
                    PopoutService.dankDashPopoutLoader = dashboard
                    modal.showWithQuery("clock")
                    break
                }
                case 79:
                    check(modal.spotlightContent?.controller.selectedItem?.name === "Open alarms", "Unexpected first Clock result")
                    click(findItem(modal.spotlightContent, item => item.item?.name === "Open alarms" && item.clicked))
                    break
                case 80:
                    check(!modal.spotlightOpen && daemon.activeSubTab === "alarm", "First click did not select alarms")
                    check(dashboard.item?.activeTabId === "plugin_dmsClock" && dashboard.item.shouldBeVisible, "Cold dashboard stayed hidden")
                    PopoutService.closeDankDash(); daemon.popoutService = host; clearTimers()
                    kbLauncherLoader.active = true; launcherModalStub.spotlightOpen = true
                    break
                case 81:
                    check(kbLauncherLoader.item, "Keyboard launcher content failed to load")
                    openKb("clock")
                    break
                case 82: {
                    const kb = kbLauncherLoader.item
                    check(kb.controller.selectedItem?.name === "Open alarms", "Unexpected initial keyboard launcher result")
                    kb.focusSearchField()
                    for (const [key, expected] of [
                        [Qt.Key_Down, "Open World Clock"], [Qt.Key_Down, "Open Timer"],
                        [Qt.Key_Up, "Open World Clock"], [Qt.Key_Up, "Open alarms"]
                    ]) {
                        sendKey(key)
                        check(kb.controller.selectedItem?.name === expected, "Arrow nav expected " + expected + ", got " + kb.controller.selectedItem?.name)
                    }
                    kb.searchField.text = "clock 5m Tea"
                    break
                }
                case 83: {
                    const kb = kbLauncherLoader.item
                    check(launcherModalStub.spotlightOpen && kb.controller.selectedItem?.name === "Start timer · 00:05:00", "Timer preview missing before Escape")
                    kb.focusSearchField(); sendKey(Qt.Key_Escape)
                    check(!launcherModalStub.spotlightOpen && daemon.timers.length === 0, "Escape failed to cancel cleanly")
                    openKb("clock 5m Pasta", true)
                    break
                }
                case 84: {
                    const kb = kbLauncherLoader.item, sel = kb.controller.selectedItem
                    check(launcherModalStub.spotlightOpen && sel?.name === "Start timer · 00:05:00" && sel?.subtitle === "Pasta", "Typed timer preview missing")
                    kb.focusSearchField(); sendKey(Qt.Key_Return)
                    check(!launcherModalStub.spotlightOpen && daemon.timers.length === 1
                        && daemon.timers[0].durationMs === 300000 && daemon.timers[0].label === "Pasta", "Return did not create exactly one named timer")
                    openKb("timer 2m Ramen", true)
                    break
                }
                case 85: {
                    const kb = kbLauncherLoader.item
                    pickRow(i => i?.pluginId === "dmsClock" && i.name === "Start timer · 00:02:00" && i.subtitle === "Ramen",
                        "All-mode typed timer preview missing", kb.controller)
                    kb.focusSearchField(); sendKey(Qt.Key_Enter)
                    check(!launcherModalStub.spotlightOpen && daemon.timers.length === 2
                        && daemon.timers[1].durationMs === 120000 && daemon.timers[1].label === "Ramen", "Keypad Enter did not create exactly one All-mode timer")
                    clearTimers(); kbLauncherLoader.active = false
                    checkClockHome()
                    clearTimers(); clearAlarms()
                    for (const c of daemon.worldClocks.slice()) daemon.removeWorldClock(c.id)
                    daemon.dispatch({type: "stopwatchReset"})
                    daemon.dispatch({type: "pomodoroReset", resetCycle: true})
                    check(!daemon._engineTickTimer.running && !daemon._idleMinuteClock.enabled,
                        "Idle daemon kept background timer running")
                    card.height = 300
                    check(card.live && card.isExpandedHeight && card.kind === "worldClock", "Expected expanded local clock")
                    expandedTime = card.displayPrimaryText
                    endTime = Date.now() + 4000
                    break
                }
                case 86: {
                    // Two changes rule out a single minute rollover during the test.
                    if (card.displayPrimaryText !== expandedTime) {
                        expandedTime = card.displayPrimaryText
                        expandedChanges++
                    }
                    if (expandedChanges < 2) {
                        check(Date.now() < endTime, "Expanded local clock stopped at " + expandedTime)
                        step--
                        break
                    }
                    check(!daemon._engineTickTimer.running && !daemon._idleMinuteClock.enabled,
                        "Expanded card started a background daemon clock")
                    console.log("SURFACES PASS")
                    Qt.quit()
                    break
                }
                }
            } catch (error) {
                console.error("Step", step - 1, error)
                Qt.quit()
            }
        }
    }
}
