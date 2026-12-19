import QtQuick
import Quickshell
import qs.Common
import qs.Services
import qs.DCommon.Common as DC
import qs.DCommon.Widgets
import qs.Modules.Plugins

PluginComponent {
    id: root
    property var popoutService: null
    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    readonly property bool shouldShowPill: daemon ? daemon.barVisible : pluginData.barVisibility === "always"
    readonly property int _revision: daemon?.stateRevision ?? 0
    property real idleTime: Date.now()
    readonly property real now: daemon?.ticksSeconds ? daemon.nowMs : idleTime
    readonly property var projection: { void _revision; return daemon?.clockState ? daemon.getSurfaceProjection(now) : null }
    readonly property var items: projection?.quickItems ?? []
    readonly property bool showingPausedItem: projection?.isPaused === true
    readonly property string pillIconName: projection?.icon ?? "alarm"
    readonly property string pillText: projection?.compactText ?? tr("Clock")

    function tr(s) { return I18n.trFor("dmsClock", s) }

    onShouldShowPillChanged: {
        if (!shouldShowPill && interactionActive) closePopout()
        setVisibilityOverride(shouldShowPill)
    }
    onSurfaceLiveChanged: if (surfaceLive) idleTime = Date.now()
    Component.onCompleted: setVisibilityOverride(shouldShowPill)

    SystemClock {
        id: idleClock
        enabled: root.surfaceLive && root.shouldShowPill && !root.daemon?.ticksSeconds
        precision: SystemClock.Minutes
        onEnabledChanged: if (enabled) root.idleTime = Date.now()
        onDateChanged: { const ms = date?.getTime(); if (Number.isFinite(ms)) root.idleTime = ms }
    }

    component PillIcon: DIcon {
        id: pillIcon
        property real _pulseOpacity: 1
        name: root.pillIconName; size: root.iconSize
        color: root.projection?.isRinging ? Theme.error : Theme.widgetIconColor
        opacity: root.projection?.isRinging ? _pulseOpacity : (root.showingPausedItem ? 0.78 : 1)
        SequentialAnimation on _pulseOpacity {
            running: root.surfaceLive && !!root.projection?.isRinging && !DC.Style.reduceMotion && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None
            loops: Animation.Infinite
            NumberAnimation { from: 1; to: 0.4; duration: 540 }
            NumberAnimation { from: 0.4; to: 1; duration: 540 }
            onRunningChanged: if (!running) pillIcon._pulseOpacity = 1
        }
    }

    component PillLabel: StyledText {
        font.pixelSize: root.textSize; font.features: ({ "tnum": 1 })
        color: root.projection?.isRinging ? Theme.error : Theme.widgetTextColor
        opacity: root.showingPausedItem ? 0.78 : 1
    }

    component QuickTap: TapHandler {
        acceptedButtons: Qt.MiddleButton
        onTapped: if (root.projection?.primaryAction) root.daemon?.dispatch(root.projection.primaryAction.command)
    }

    horizontalBarPill: Component {
        Row {
            spacing: Theme.spacingXS
            PillIcon { anchors.verticalCenter: parent.verticalCenter }
            PillLabel { anchors.verticalCenter: parent.verticalCenter; text: root.pillText }
            QuickTap {}
        }
    }

    verticalBarPill: Component {
        Column {
            spacing: Theme.spacingXXS
            PillIcon { anchors.horizontalCenter: parent.horizontalCenter }
            PillLabel { anchors.horizontalCenter: parent.horizontalCenter; text: root.pillText.replace(/[: ]/g, "\n"); horizontalAlignment: Text.AlignHCenter }
            QuickTap {}
        }
    }

    popoutContent: Component {
        PopoutComponent {
            headerText: root.tr("Clock")
            detailsText: root.items.length ? "" : [root.projection?.title, root.projection?.primaryText].filter(Boolean).join(" · ")

            DListView {
                id: quickList
                readonly property real rowHeight: Theme.buttonHeightM + Theme.spacingXS
                visible: count > 0; width: parent.width; height: Math.min(rowHeight * 4.8, count * rowHeight)
                clip: true; boundsBehavior: Flickable.StopAtBounds; model: root.items.length

                delegate: Item {
                    id: row; required property int index
                    readonly property var entry: root.items[index] ?? null
                    readonly property bool isRingingRow: entry?.isRinging === true
                    width: ListView.view.width; height: quickList.rowHeight

                    Column {
                        anchors { left: parent.left; right: actions.left; rightMargin: Theme.spacingS; verticalCenter: parent.verticalCenter } spacing: 1
                        StyledText { width: parent.width; text: row.entry?.time ?? ""; font.pixelSize: Theme.fontSizeLarge; font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: row.isRingingRow ? Theme.error : Theme.surfaceText; elide: Text.ElideRight }
                        StyledText { width: parent.width; text: row.entry?.title ?? ""; textFormat: Text.PlainText; font.pixelSize: Theme.fontSizeSmall; color: Theme.surfaceVariantText; elide: Text.ElideRight }
                    }

                    Row {
                        id: actions; anchors { right: parent.right; verticalCenter: parent.verticalCenter } spacing: Theme.spacingXS
                        DButton { visible: !!row.entry?.secondary; text: row.entry?.secondary ? root.tr(row.entry.secondary.label) : ""; variant: "text"; danger: row.entry?.secondary?.danger === true; buttonHeight: Theme.buttonHeightXS; onClicked: if (row.entry?.secondary) root.daemon?.dispatch(row.entry.secondary.command) }
                        DButton { text: row.entry?.primary ? root.tr(row.entry.primary.label) : ""; variant: row.entry?.isPaused ? "tonal" : "filled"; danger: row.entry?.primary?.danger === true; buttonHeight: Theme.buttonHeightXS; onClicked: if (row.entry?.primary) root.daemon?.dispatch(row.entry.primary.command) }
                    }

                    Rectangle { anchors { left: parent.left; right: parent.right; bottom: parent.bottom } height: 1; color: Theme.withAlpha(Theme.outlineVariant, 0.45); visible: row.index < quickList.count - 1 }
                }
            }

            DButton {
                width: parent.width; text: root.tr("Open Clock"); iconName: "open_in_new"; variant: "tonal"; buttonHeight: Theme.buttonHeightS
                onClicked: {
                    root.closePopout()
                    if (root.projection) root.daemon?.setActiveSubTab(root.projection.targetSubTab)
                    root.runPillAction((x, y, w, section, screen) => (root.popoutService || PopoutService).toggleDankDash("plugin_" + root.pluginId, x, y, w, section, screen))
                }
            }
        }
    }
}
