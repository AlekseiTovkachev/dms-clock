//@ pragma UseQApplication
import QtQuick
import QtTest
import Quickshell
import qs.Services
import qs.Common
import qs.Modules.DDash
import qs.Modules.Settings.Widgets
import qs.Clock
import qs.Clock.views

ShellRoot {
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
        function toggleDankDash(tab, x, y, width, section, screen) {
            requestedTab = tab
        }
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
        for (const token of seq) {
            const k = keyMap[token]
            if (k === undefined) throw Error("Unknown key token " + token)
            input.keyClick(k, Qt.NoModifier, 1)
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
        property real endTime
        property real lapButtonY
        property real emptyStopwatchHeight
        property real pausedValue
        property real pomoProgress
        onTriggered: {
            try {
                const timer = daemon.timers[0]
                const popup = bar.children.find(child => child.pluginContent)?.contentLoader.item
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
                case 26:
                    check(!findButton(tab, "Lap") && !findItem(tab, item => item.iconName === "restart_alt"), "Idle controls")
                    click(findButton(tab, "Start"))
                    break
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
                case 40:
                    check(findButton(tab, "Done"), "City picker did not open")
                    daemon.addWorldClock("new-york")
                    daemon.addWorldClock("london")
                    daemon.addWorldClock("tokyo")
                    daemon.addWorldClock("sydney")
                    daemon.worldClockWeather = {
                        "new-york": { tempC: 8, wCode: 2, isDay: true, fetchedAtMs: Date.now() },
                        "london": { tempC: 6, wCode: 61, isDay: false, fetchedAtMs: Date.now() },
                        "tokyo": { tempC: 11, wCode: 0, isDay: true, fetchedAtMs: Date.now() },
                        "sydney": { tempC: 23, wCode: 1, isDay: true, fetchedAtMs: Date.now() }
                    }
                    daemon.weatherRevision += 1
                    WeatherService.weather = Object.assign({}, WeatherService.weather, {
                        available: true,
                        loading: false,
                        temp: 16,
                        tempF: 61,
                        wCode: 0,
                        isDay: false
                    })
                    click(findButton(tab, "Done"))
                    break
                case 41: {
                    const map = findItem(tab, item => item._pinCities !== undefined)
                    check(map && map._pinCities.length === 4, "World map pins missing")
                    check(findItem(tab, item => item.iconName === "tune"), "Manage cities button missing")
                    checkBottomGap()
                    map.cityHoverChanged("tokyo")
                    break
                }
                case 42: {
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
                case 43:
                    check(findItem(tab, item => item.iconName === "keyboard_arrow_up"), "Manage mode reorder controls missing")
                    click(findButton(tab, "Done"))
                    break
                case 44:
                    check(!findItem(tab, item => item.iconName === "keyboard_arrow_up"), "Manage mode did not close")
                    daemon.removeWorldClock("new-york")
                    daemon.removeWorldClock("london")
                    daemon.removeWorldClock("tokyo")
                    daemon.removeWorldClock("sydney")
                    break
                case 45:
                    check(daemon.worldClocks.length === 0, "Cities did not clear")
                    checkBottomGap()
                    daemon.setActiveSubTab("alarm")
                    break
                case 46:
                    check(findButton(tab, "Add alarm"), "Empty alarm CTA missing")
                    checkBottomGap()
                    click(findButton(tab, "Add alarm"))
                    break
                case 47: {
                    check(findButton(tab, "Save") && !findButton(tab, "Delete"), "New alarm editor controls wrong")
                    const alarmView = findItem(tab, item => item.editorHour !== undefined)
                    check(alarmView, "Alarm view missing")
                    // Type 4 digits seamlessly across Hour -> Minute without tabbing or deleting
                    input.keyClick(Qt.Key_1, Qt.NoModifier, 1)
                    input.keyClick(Qt.Key_4, Qt.NoModifier, 1)
                    input.keyClick(Qt.Key_3, Qt.NoModifier, 1)
                    input.keyClick(Qt.Key_5, Qt.NoModifier, 1)
                    check(alarmView.editorHour === 14 && alarmView.editorMinute === 35, "4-digit entry failed: " + alarmView.editorHour + ":" + alarmView.editorMinute)
                    // Overtype Minute directly without deleting existing digits
                    input.keyClick(Qt.Key_0, Qt.NoModifier, 1)
                    input.keyClick(Qt.Key_7, Qt.NoModifier, 1)
                    check(alarmView.editorHour === 14 && alarmView.editorMinute === 7, "Direct overtype failed: " + alarmView.editorHour + ":" + alarmView.editorMinute)
                    click(findItem(tab, item => item.Accessible && item.Accessible.name === "Monday"))
                    click(findItem(tab, item => item.Accessible && item.Accessible.name === "Wednesday"))
                    click(findButton(tab, "Save"))
                    break
                }
                case 48:
                    check(daemon.alarms.length === 1 && daemon.alarms[0].enabled && daemon.alarms[0].hour === 14 && daemon.alarms[0].minute === 7 && daemon.alarms[0].weekdays.join(",") === "1,3", "Saved alarm schedule wrong")
                    check(!findItem(tab, item => item.iconName === "edit") && !findItem(tab, item => item.iconName === "delete"), "Alarm list should hide edit/delete icons")
                    daemon.saveAlarm({ hour: 9, minute: 30, label: "Standup", weekdays: [1, 2, 3, 4, 5], enabled: false })
                    checkBottomGap()
                    break
                case 49:
                    check(daemon.alarms.length === 2, "Second alarm missing")
                    const editRow = findItem(tab, item => item.editAlarm && item.activeFocusOnTab)
                    check(editRow && editRow.Accessible.name.includes("Edit alarm"), "Missing accessible alarm editor")
                    editRow.forceActiveFocus()
                    input.keyClick(Qt.Key_Return, Qt.NoModifier, 1)
                    break
                case 50:
                    check(findButton(tab, "Delete"), "Edit alarm missing Delete button")
                    click(findButton(tab, "Delete"))
                    break
                case 51:
                    check(daemon.alarms.length === 1, "Alarm delete failed")
                    click(findButton(tab, "Undo alarm deletion"))
                    check(daemon.alarms.length === 2, "Undo lost alarm")
                    daemon.deleteAlarm(daemon.alarms[0].id)
                    daemon.deleteAlarm(daemon.alarms[0].id)
                    break
                case 52: {
                    check(daemon.alarms.length === 0 && findButton(tab, "Add alarm"), "Alarm empty state did not return")
                    checkBottomGap()
                    // #32 regression matrix: Timer colon, Right Arrow, continuous digits, invalid rejection, Backspace
                    daemon.setActiveSubTab("timer")
                    break
                }
                case 53: {
                    const timerView = findItem(tab, item => item.customTotalMs !== undefined)
                    check(timerView, "Timer view missing for #32 checks")
                    const hoursStepper = findItem(timerView, item => item.unit === "Hours")
                    const minutesStepper = findItem(timerView, item => item.unit === "Minutes")
                    const secondsStepper = findItem(timerView, item => item.unit === "Seconds")
                    check(hoursStepper && minutesStepper && secondsStepper, "Timer steppers missing")

                    const timerCases = [
                        { keys: ["0","0",":","0","1",":","3","0"], expectedMs: 90000, label: "00:01:30" },
                        { keys: ["0","0","Right","0","1","Right","3","0"], expectedMs: 90000, label: "00 Right 01 Right 30" },
                        { keys: ["0","0",":","1","0",":","0","0"], expectedMs: 600000, label: "00:10:00" },
                        { keys: ["0","0",":","4","5",":","0","0"], expectedMs: 2700000, label: "00:45:00" },
                        { keys: ["0","0",":","0","0",":","1","5"], expectedMs: 15000, label: "00:00:15" },
                        { keys: ["0","0","0","1","3","0"], expectedMs: 90000, label: "000130" }
                    ]
                    for (const tc of timerCases) {
                        hoursStepper.value = 0; minutesStepper.value = 5; secondsStepper.value = 0
                        hoursStepper.focusInput(false)
                        typeKeys(tc.keys)
                        click(findButton(timerView, "Start"))
                        check(daemon.timers.length === 1 && daemon.timers[0].durationMs === tc.expectedMs,
                            "Timer " + tc.label + " got " + (daemon.timers[0]?.durationMs ?? -1) + " expected " + tc.expectedMs)
                        daemon.deleteTimer(daemon.timers[0].id)
                    }

                    // Invalid timer seconds (00:01:68) blocks Start and recovers with Backspace
                    hoursStepper.value = 0; minutesStepper.value = 5; secondsStepper.value = 0
                    hoursStepper.focusInput(false)
                    typeKeys(["0","0",":","0","1",":","6","8","Enter"])
                    check(timerView.hasInvalidInput && daemon.timers.length === 0, "Invalid timer 00:01:68 should be rejected")
                    typeKeys(["Backspace","Backspace","3","0","Enter"])
                    check(!timerView.hasInvalidInput && daemon.timers.length === 1 && daemon.timers[0].durationMs === 90000,
                        "Backspace timer recovery failed: " + (daemon.timers[0]?.durationMs ?? -1))
                    daemon.deleteTimer(daemon.timers[0].id)

                    daemon.setActiveSubTab("alarm")
                    break
                }
                case 54: {
                    const alarmView = findItem(tab, item => item.editorHour !== undefined)
                    check(alarmView, "Alarm view missing for #32 checks")

                    const runAlarmCase = (opts) => {
                        daemon.pluginData = { timeFormatOverride: opts.use24 ? "24h" : "12h" }
                        alarmView.openNewAlarmEditor()
                        alarmView.editorHour = opts.initHour
                        alarmView.editorMinute = 0
                        const hourStepper = findItem(alarmView, item => item.unit === "Hour")
                        check(hourStepper, "Alarm Hour stepper missing")
                        hourStepper.focusInput(false)
                        typeKeys(opts.keys)
                        if (opts.viaSave) {
                            const saveBtn = findButton(alarmView, "Save")
                            if (saveBtn) click(saveBtn)
                        } else {
                            typeKeys(["Enter"])
                        }
                    }

                    // 24-hour alarm HMM, HHMM, colons, Backspace
                    const cases24 = [
                        { keys: ["2","4","5"], h: 2, m: 45, viaSave: true, name: "24h 245 Save" },
                        { keys: ["1","3","0"], h: 1, m: 30, viaSave: false, name: "24h 130 Enter" },
                        { keys: ["2","3","0"], h: 2, m: 30, viaSave: false, name: "24h 230 Enter" },
                        { keys: ["1","4","5"], h: 1, m: 45, viaSave: false, name: "24h 145 Enter" },
                        { keys: ["7","3","0"], h: 7, m: 30, viaSave: false, name: "24h 730 Enter" },
                        { keys: ["0","7","3","0"], h: 7, m: 30, viaSave: false, name: "24h 0730 Enter" },
                        { keys: ["0","7",":","3","0"], h: 7, m: 30, viaSave: false, name: "24h 07:30 Enter" },
                        { keys: ["2","4","5","Backspace","0"], h: 2, m: 40, viaSave: false, name: "24h 245 Backspace 0" }
                    ]
                    for (const ac of cases24) {
                        runAlarmCase({ use24: true, initHour: 15, keys: ac.keys, viaSave: ac.viaSave })
                        check(daemon.alarms.length === 1 && daemon.alarms[0].hour === ac.h && daemon.alarms[0].minute === ac.m,
                            ac.name + " saved " + daemon.alarms[0]?.hour + ":" + daemon.alarms[0]?.minute)
                        daemon.deleteAlarm(daemon.alarms[0].id)
                    }

                    // 12-hour alarm HMM preserving AM and PM
                    const cases12 = [
                        { initHour: 8, keys: ["1","3","0"], h: 1, m: 30, name: "12h AM 130" },
                        { initHour: 8, keys: ["1","4","5"], h: 1, m: 45, name: "12h AM 145" },
                        { initHour: 15, keys: ["1","3","0"], h: 13, m: 30, name: "12h PM 130" }
                    ]
                    for (const ac of cases12) {
                        runAlarmCase({ use24: false, initHour: ac.initHour, keys: ac.keys, viaSave: false })
                        check(daemon.alarms.length === 1 && daemon.alarms[0].hour === ac.h && daemon.alarms[0].minute === ac.m,
                            ac.name + " saved " + daemon.alarms[0]?.hour + ":" + daemon.alarms[0]?.minute)
                        daemon.deleteAlarm(daemon.alarms[0].id)
                    }

                    // Invalid alarm minutes (07:68) blocks Save/Enter and recovers via Backspace
                    runAlarmCase({ use24: true, initHour: 15, keys: ["0","7",":","6","8"], viaSave: false })
                    check(daemon.alarms.length === 0 && !alarmView._inputView.valid && alarmView._inputView.showMinuteError,
                        "Invalid alarm 07:68 should be rejected without saving")
                    typeKeys(["Backspace","Backspace","3","0","Enter"])
                    check(daemon.alarms.length === 1 && daemon.alarms[0].hour === 7 && daemon.alarms[0].minute === 30,
                        "Alarm Backspace recovery failed: " + daemon.alarms[0]?.hour + ":" + daemon.alarms[0]?.minute)
                    daemon.deleteAlarm(daemon.alarms[0].id)
                    daemon.pluginData = { timeFormatOverride: "system" }

                    console.log("SURFACES PASS")
                    Qt.quit()
                }
                }
            } catch (error) {
                console.error("Step", step - 1, error)
                Qt.quit()
            }
        }
    }
}
