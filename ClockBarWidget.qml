import QtQuick
import qs.Common
import qs.Services
import qs.DCommon.Widgets
import qs.Modules.Plugins

PluginComponent {
    id: root

    property var popoutService: null
    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    readonly property bool shouldShowPill: daemon ? daemon.barVisible : pluginData.barVisibility === "always"
    readonly property real now: daemon?.hasActiveWork ? daemon.nowMs : idleTime
    property real idleTime: Date.now()
    readonly property var projection: daemon?.clockState ? daemon.getSurfaceProjection(now) : null
    readonly property var items: projection ? daemon.quickItems(projection, now) : []

    onShouldShowPillChanged: setVisibilityOverride(shouldShowPill)
    Component.onCompleted: setVisibilityOverride(shouldShowPill)

    Timer {
        running: root.surfaceLive && !root.daemon?.hasActiveWork
        interval: 1000
        repeat: true
        triggeredOnStart: true
        onTriggered: root.idleTime = Date.now()
    }

    component PillIcon: DIcon {
        name: root.projection?.icon ?? "alarm"
        size: root.iconSize
        color: root.projection?.isRinging ? Theme.error : Theme.widgetIconColor
        SequentialAnimation on opacity {
            running: root.surfaceLive && !!root.projection?.isRinging
            loops: Animation.Infinite
            NumberAnimation { from: 1; to: 0.4; duration: 540 }
            NumberAnimation { from: 0.4; to: 1; duration: 540 }
            onRunningChanged: if (!running) opacity = 1
        }
    }

    component QuickTap: TapHandler {
        acceptedButtons: Qt.MiddleButton
        onTapped: if (root.items.length) root.daemon.dispatch(root.items[0].primary)
    }

    horizontalBarPill: Component {
        Row {
            spacing: Theme.spacingXS
            PillIcon { anchors.verticalCenter: parent.verticalCenter }
            StyledText {
                anchors.verticalCenter: parent.verticalCenter
                text: root.projection?.compactText ?? I18n.trFor("dmsClock", "Clock")
                font.pixelSize: root.textSize
                color: Theme.widgetTextColor
            }
            QuickTap {}
        }
    }

    verticalBarPill: Component {
        Column {
            spacing: Theme.spacingXXS
            PillIcon { anchors.horizontalCenter: parent.horizontalCenter }
            StyledText {
                anchors.horizontalCenter: parent.horizontalCenter
                text: (root.projection?.compactText ?? "").replace(/[: ]/g, "\n")
                horizontalAlignment: Text.AlignHCenter
                font.pixelSize: root.textSize
                color: Theme.widgetTextColor
            }
            QuickTap {}
        }
    }

    function actionLabel(command) {
        switch (command?.type) {
        case "dismissAlert": return I18n.trFor("dmsClock", "Dismiss")
        case "handleAlertAction": return command.action === "snooze" ? I18n.trFor("dmsClock", "Snooze") : I18n.trFor("dmsClock", "+1 min")
        case "addTimerMinute": return I18n.trFor("dmsClock", "+1 min")
        case "stopwatchLap": return I18n.trFor("dmsClock", "Lap")
        case "pomodoroSkip": return I18n.trFor("dmsClock", "Skip")
        case "pauseTimer":
        case "stopwatchPause":
        case "pomodoroPause": return I18n.trFor("dmsClock", "Pause")
        default: return I18n.trFor("dmsClock", "Resume")
        }
    }

    popoutContent: Component {
        PopoutComponent {
            headerText: I18n.trFor("dmsClock", "Clock")
            detailsText: root.items.length ? "" : [root.projection?.title, root.projection?.primaryText].join(" · ")
            ListView {
                width: parent.width
                height: Math.min(288, count * 58)
                clip: true
                model: root.items.length
                delegate: Item {
                    id: row
                    required property int index
                    readonly property var entry: root.items[index]
                    width: ListView.view.width
                    height: 58
                    Column {
                        anchors.left: parent.left
                        anchors.right: actions.left
                        anchors.rightMargin: Theme.spacingS
                        anchors.verticalCenter: parent.verticalCenter
                        StyledText {
                            width: parent.width
                            text: row.entry?.title ?? ""
                            textFormat: Text.PlainText
                            elide: Text.ElideRight
                            color: Theme.surfaceText
                        }
                        StyledText {
                            text: row.entry?.time ?? ""
                            color: Theme.surfaceVariantText
                        }
                    }
                    Row {
                        id: actions
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.spacingXS
                        DButton {
                            visible: !!row.entry?.secondary
                            text: root.actionLabel(row.entry?.secondary)
                            variant: "tonal"
                            onClicked: root.daemon.dispatch(row.entry.secondary)
                        }
                        DButton {
                            text: root.actionLabel(row.entry?.primary)
                            danger: row.entry?.primary.type === "dismissAlert"
                            onClicked: root.daemon.dispatch(row.entry.primary)
                        }
                    }
                }
            }
            DButton {
                width: parent.width
                text: I18n.trFor("dmsClock", "Open Clock")
                iconName: "open_in_new"
                onClicked: {
                    root.closePopout()
                    if (root.projection) root.daemon.setActiveSubTab(root.projection.targetSubTab)
                    root.runPillAction((x, y, w, section, screen) => {
                        const service = root.popoutService || PopoutService
                        service.toggleDankDash("plugin_" + root.pluginId, x, y, w, section, screen)
                    })
                }
            }
        }
    }
}
