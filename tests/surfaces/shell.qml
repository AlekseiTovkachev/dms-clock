//@ pragma UseQApplication
import QtQuick
import QtTest
import Quickshell
import qs.Services
import qs.Clock

ShellRoot {
    ClockDaemon { id: daemon; pluginId: "dmsClock" }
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
        height: 600
        ClockDashCard { id: card; pluginId: "dmsClock"; width: 360; height: 192 }
        ClockBarWidget { id: bar; popoutService: host; pluginId: "dmsClock"; y: 220; parentScreen: Quickshell.screens[0] }
    }
    Component.onCompleted: {
        PluginService.pluginDaemonInstances = { dmsClock: daemon }
        daemon.startTimer(120000, "Tea")
    }
    function findButton(item, label) {
        if (!item?.visible || !item.enabled) return null
        if (item.text === label && item.clicked) return item
        for (const child of (item === card ? card.content : item.children)) {
            const found = findButton(child, label)
            if (found) return found
        }
        return null
    }
    function click(item, button = Qt.LeftButton) {
        if (!item || !input.mouseClick(item, item.width / 2, item.height / 2, button, Qt.NoModifier, 1))
            throw Error("Click failed " + item)
    }
    function check(condition, message) {
        if (!condition) throw Error(message)
    }
    Timer {
        interval: 450
        running: true
        repeat: true
        property int step: 0
        property real endTime
        onTriggered: {
            try {
                const timer = daemon.timers[0]
                const popup = bar.children.find(child => child.pluginContent)?.contentLoader.item
                switch (step++) {
                case 0:
                    check(card.kind === "timer" && bar.effectiveVisible, "Running timer missing")
                    check(daemon.activeSubTab !== "timer", "Expected a different initial tab")
                    click(card)
                    break
                case 1:
                    check(daemon.activeSubTab === "timer", "Card navigation")
                    daemon.setActiveSubTab("alarm")
                    endTime = timer.endAtMs
                    click(findButton(card, "+1 min"))
                    break
                case 2:
                    check(timer.endAtMs === endTime + 60000, "Card add minute")
                    click(findButton(card, "Pause"))
                    break
                case 3:
                    check(timer.status === "paused" && !bar.effectiveVisible, "Card pause and auto-hide")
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
                    console.log("SURFACES PASS")
                    Qt.quit()
                }
            } catch (error) {
                console.error("Step", step - 1, error)
                Qt.quit()
            }
        }
    }
}
