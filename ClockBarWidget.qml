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
    readonly property bool showingPausedItem: !(projection?.isActive) && items.length > 0
    readonly property string pillIconName: showingPausedItem ? "pause" : (projection?.icon ?? "alarm")
    readonly property string pillText: showingPausedItem
        ? (items[0]?.time ?? "")
        : (projection?.compactText ?? I18n.trFor("dmsClock", "Clock"))

    function pausedItemSubTab(item) {
        switch (item?.primary?.type) {
        case "resumeTimer": return "timer";
        case "pomodoroStart": return "pomodoro";
        case "stopwatchStart": return "stopwatch";
        default: return projection?.targetSubTab ?? "alarm";
        }
    }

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
        name: root.pillIconName
        size: root.iconSize
        color: root.projection?.isRinging ? Theme.error : Theme.widgetIconColor
        opacity: root.showingPausedItem ? 0.78 : 1
        SequentialAnimation on opacity {
            running: root.surfaceLive && !!root.projection?.isRinging
            loops: Animation.Infinite
            NumberAnimation { from: 1; to: 0.4; duration: 540 }
            NumberAnimation { from: 0.4; to: 1; duration: 540 }
            onRunningChanged: if (!running) opacity = root.showingPausedItem ? 0.78 : 1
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
                text: root.pillText
                font.pixelSize: root.textSize
                font.features: ({ "tnum": 1 })
                color: root.projection?.isRinging ? Theme.error : Theme.widgetTextColor
                opacity: root.showingPausedItem ? 0.78 : 1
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
                text: root.pillText.replace(/[: ]/g, "\n")
                horizontalAlignment: Text.AlignHCenter
                font.pixelSize: root.textSize
                font.features: ({ "tnum": 1 })
                color: root.projection?.isRinging ? Theme.error : Theme.widgetTextColor
                opacity: root.showingPausedItem ? 0.78 : 1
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
            detailsText: root.items.length ? "" : [root.projection?.title, root.projection?.primaryText].filter(Boolean).join(" · ")

            ListView {
                id: quickList
                visible: count > 0
                width: parent.width
                height: Math.min(288, count * 60)
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                model: root.items.length

                delegate: Item {
                    id: row
                    required property int index
                    readonly property var entry: root.items[index] ?? null
                    readonly property bool isRingingRow: entry?.primary?.type === "dismissAlert"

                    width: ListView.view.width
                    height: 60

                    Column {
                        anchors.left: parent.left
                        anchors.right: actions.left
                        anchors.rightMargin: Theme.spacingS
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 1

                        StyledText {
                            width: parent.width
                            text: row.entry?.time ?? ""
                            font.pixelSize: Theme.fontSizeLarge
                            font.weight: Theme.fontWeightMedium
                            font.features: ({ "tnum": 1 })
                            color: row.isRingingRow ? Theme.error : Theme.surfaceText
                            elide: Text.ElideRight
                        }

                        StyledText {
                            width: parent.width
                            text: row.entry?.title ?? ""
                            textFormat: Text.PlainText
                            font.pixelSize: Theme.fontSizeSmall
                            color: Theme.surfaceVariantText
                            elide: Text.ElideRight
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
                            variant: "text"
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: if (row.entry?.secondary) root.daemon?.dispatch(row.entry.secondary)
                        }

                        DButton {
                            text: root.actionLabel(row.entry?.primary)
                            variant: "filled"
                            danger: row.isRingingRow
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: if (row.entry?.primary) root.daemon?.dispatch(row.entry.primary)
                        }
                    }

                    Rectangle {
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.bottom: parent.bottom
                        height: 1
                        color: Theme.withAlpha(Theme.outlineVariant, 0.45)
                        visible: row.index < quickList.count - 1
                    }
                }
            }

            DButton {
                width: parent.width
                text: I18n.trFor("dmsClock", "Open Clock")
                iconName: "open_in_new"
                variant: "tonal"
                buttonHeight: Theme.buttonHeightS
                onClicked: {
                    root.closePopout()
                    if (root.showingPausedItem)
                        root.daemon?.setActiveSubTab(root.pausedItemSubTab(root.items[0]))
                    else if (root.projection)
                        root.daemon?.setActiveSubTab(root.projection.targetSubTab)
                    root.runPillAction((x, y, w, section, screen) => {
                        const service = root.popoutService || PopoutService
                        service.toggleDankDash("plugin_" + root.pluginId, x, y, w, section, screen)
                    })
                }
            }
        }
    }
}
