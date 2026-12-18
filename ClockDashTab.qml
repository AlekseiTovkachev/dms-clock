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

    readonly property var _tabCatalog: ({
        alarm: {
            id: "alarm",
            icon: "alarm",
            text: I18n.trFor("dmsClock", "Alarm"),
            source: Qt.resolvedUrl("./views/AlarmView.qml")
        },
        worldClock: {
            id: "worldClock",
            icon: "public",
            text: I18n.trFor("dmsClock", "World Clock"),
            source: Qt.resolvedUrl("./views/WorldClockView.qml")
        },
        timer: {
            id: "timer",
            icon: "hourglass_bottom",
            text: I18n.trFor("dmsClock", "Timer"),
            source: Qt.resolvedUrl("./views/TimerView.qml")
        },
        stopwatch: {
            id: "stopwatch",
            icon: "timer",
            text: I18n.trFor("dmsClock", "Stopwatch"),
            source: Qt.resolvedUrl("./views/StopwatchView.qml")
        },
        pomodoro: {
            id: "pomodoro",
            icon: "self_improvement",
            text: I18n.trFor("dmsClock", "Pomodoro"),
            source: Qt.resolvedUrl("./views/PomodoroView.qml")
        }
    })

    readonly property var visibleTabIds: {
        if (daemon && Array.isArray(daemon.visibleSubTabs) && daemon.visibleSubTabs.length > 0)
            return daemon.visibleSubTabs;
        const tabs = ["alarm"];
        if (pluginData.showWorldClockTab !== false)
            tabs.push("worldClock");
        tabs.push("timer", "stopwatch");
        if (pluginData.showPomodoroTab !== false)
            tabs.push("pomodoro");
        return tabs;
    }

    readonly property var subTabModel: {
        const list = [];
        for (let i = 0; i < visibleTabIds.length; i++) {
            const def = _tabCatalog[visibleTabIds[i]];
            if (def)
                list.push(def);
        }
        return list;
    }

    readonly property string currentSubTab: {
        const requested = daemon ? daemon.activeSubTab : _fallbackSubTab;
        if (visibleTabIds.indexOf(requested) !== -1)
            return requested;
        return visibleTabIds.length > 0 ? visibleTabIds[0] : "alarm";
    }

    readonly property int currentSubTabIndex: {
        const idx = visibleTabIds.indexOf(currentSubTab);
        return idx >= 0 ? idx : 0;
    }

    readonly property url currentViewSource: {
        const def = _tabCatalog[currentSubTab];
        return def ? def.source : Qt.resolvedUrl("./views/AlarmView.qml");
    }

    focusTarget: subTabBar
    implicitHeight: Math.max(DashMetrics.tabMinHeight, mainColumn.implicitHeight + Theme.spacingM * 2)

    onSubTabModelChanged: {
        if (subTabBar && typeof subTabBar.snapIndicator === "function") {
            subTabBar.snapIndicator();
        }
    }

    function selectSubTabByIndex(index) {
        if (index < 0 || index >= visibleTabIds.length)
            return;
        const nextId = visibleTabIds[index];
        _fallbackSubTab = nextId;
        if (daemon) {
            daemon.setActiveSubTab(nextId);
        }
    }

    function handleKeyEvent(event) {
        if (viewLoader.item && typeof viewLoader.item.handleKeyEvent === "function") {
            if (viewLoader.item.handleKeyEvent(event))
                return true;
        }
        return false;
    }

    // DDash rounds the requested height to whole rows. Give the view the
    // remaining space while keeping its natural height for the next resize.
    ColumnLayout {
        id: mainColumn
        anchors.fill: parent
        anchors.margins: Theme.spacingM
        spacing: Theme.spacingM

        DTabBar {
            id: subTabBar
            Layout.fillWidth: true
            model: root.subTabModel
            currentIndex: root.currentSubTabIndex
            equalWidthTabs: true
            showIcons: true
            showDivider: true
            onTabClicked: index => root.selectSubTabByIndex(index)
        }

        RingingBanner {
            id: ringingBanner
            Layout.fillWidth: true
            daemon: root.daemon
        }

        Loader {
            id: viewLoader
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.preferredHeight: item?.implicitHeight ?? 0
            source: root.currentViewSource
        }

        Binding {
            target: viewLoader.item
            property: "daemon"
            value: root.daemon
            when: viewLoader.item !== null
        }

        Binding {
            target: viewLoader.item
            property: "live"
            value: root.live
            when: viewLoader.item !== null
        }
    }
}
