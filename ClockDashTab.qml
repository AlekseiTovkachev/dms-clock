import QtQuick
import QtQuick.Layouts
import qs.Common
import qs.Services
import qs.DCommon.Widgets
import qs.Modules.Plugins
import qs.Modules.DDash
import "./components"

DashTabComponent {
    id: root
    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    property string _fallbackSubTab: "alarm"
    function tr(s) { return I18n.trFor("dmsClock", s) }

    readonly property var _tabCatalog: ({
        alarm: { id: "alarm", icon: "alarm", text: tr("Alarm"), source: Qt.resolvedUrl("./views/AlarmView.qml") },
        worldClock: { id: "worldClock", icon: "public", text: tr("World Clock"), source: Qt.resolvedUrl("./views/WorldClockView.qml") },
        timer: { id: "timer", icon: "hourglass_bottom", text: tr("Timer"), source: Qt.resolvedUrl("./views/TimerView.qml") },
        stopwatch: { id: "stopwatch", icon: "timer", text: tr("Stopwatch"), source: Qt.resolvedUrl("./views/StopwatchView.qml") },
        pomodoro: { id: "pomodoro", icon: "self_improvement", text: tr("Pomodoro"), source: Qt.resolvedUrl("./views/PomodoroView.qml") }
    })

    readonly property var visibleTabIds: daemon?.visibleSubTabs?.length > 0 ? daemon.visibleSubTabs
        : ["alarm", ...(pluginData.showWorldClockTab !== false ? ["worldClock"] : []), "timer", "stopwatch", ...(pluginData.showPomodoroTab !== false ? ["pomodoro"] : [])]
    readonly property var subTabModel: visibleTabIds.map(id => _tabCatalog[id]).filter(Boolean)
    readonly property string currentSubTab: {
        const req = daemon ? daemon.activeSubTab : _fallbackSubTab
        return visibleTabIds.includes(req) ? req : (visibleTabIds[0] ?? "alarm")
    }
    readonly property int currentSubTabIndex: Math.max(0, visibleTabIds.indexOf(currentSubTab))
    readonly property url currentViewSource: _tabCatalog[currentSubTab]?.source ?? Qt.resolvedUrl("./views/AlarmView.qml")

    focusTarget: subTabBar
    implicitHeight: Math.max(DashMetrics.tabMinHeight, mainColumn.implicitHeight + Theme.spacingM * 2)
    onSubTabModelChanged: if (typeof subTabBar?.snapIndicator === "function") subTabBar.snapIndicator()

    function selectSubTabByIndex(index) {
        if (index < 0 || index >= visibleTabIds.length) return
        _fallbackSubTab = visibleTabIds[index]
        daemon?.setActiveSubTab(_fallbackSubTab)
    }
    function handleKeyEvent(event) { return Boolean(typeof viewLoader.item?.handleKeyEvent === "function" && viewLoader.item.handleKeyEvent(event)) }

    // DDash rounds the requested height to whole rows. Give the view the remaining space while keeping its natural height.
    ColumnLayout {
        id: mainColumn
        anchors { fill: parent; margins: Theme.spacingM }
        spacing: Theme.spacingM

        DTabBar { id: subTabBar; Layout.fillWidth: true; model: root.subTabModel; currentIndex: root.currentSubTabIndex; equalWidthTabs: true; showIcons: true; showDivider: true; onTabClicked: index => root.selectSubTabByIndex(index) }
        RingingBanner { id: ringingBanner; Layout.fillWidth: true; daemon: root.daemon }
        Loader { id: viewLoader; Layout.fillWidth: true; Layout.fillHeight: true; Layout.preferredHeight: item?.implicitHeight ?? 0; source: root.currentViewSource }
        Binding { target: viewLoader.item; property: "daemon"; value: root.daemon; when: viewLoader.item !== null }
        Binding { target: viewLoader.item; property: "live"; value: root.live; when: viewLoader.item !== null }
    }
}
