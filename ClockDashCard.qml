import QtQuick
import Quickshell
import qs.Common
import qs.Services
import qs.DCommon.Common as DC
import qs.DCommon.Widgets
import qs.Modules.Plugins
import "./engine/engine.mjs" as ClockEngineMod

DashCardComponent {
    id: root
    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    property real nowMs: Date.now()
    property real frameTime: Date.now()

    readonly property int _revision: daemon?.stateRevision ?? 0
    readonly property bool _use24Hour: daemon ? daemon.use24HourClock : SettingsData.use24HourClock
    readonly property var projection: { void _revision; void _use24Hour; return daemon ? daemon.getSurfaceProjection(nowMs) : null }

    readonly property string kind: projection?.kind ?? "worldClock"
    readonly property bool isRinging: projection?.isRinging === true
    readonly property bool isActive: projection?.isActive === true
    readonly property bool isPaused: projection?.isPaused === true
    readonly property int ringingCount: projection?.ringingCount ?? 0
    readonly property var primaryAction: projection?.primaryAction ?? null
    readonly property var secondaryAction: projection?.secondaryAction ?? null
    readonly property var worldClockList: Array.isArray(projection?.worldClocks) ? projection.worldClocks : []

    readonly property string displayIcon: projection?.icon || "schedule"
    readonly property string displayTitle: projection?.title || tr("Clock")
    readonly property string displaySubtitle: projection?.subtitle || ""
    readonly property string displayPrimaryText: {
        if (projection) {
            if (kind === "worldClock" && isExpandedHeight && projection.localClock?.displayTime) return projection.localClock.displayTime
            if (projection.primaryText) return projection.primaryText
        }
        const d = new Date(nowMs)
        return ClockEngineMod.formatAlarmTime(d.getHours(), d.getMinutes(), _use24Hour).displayTime
    }
    readonly property string headerMetaText: isRinging && ringingCount > 1 ? tr("+%1 more").arg(ringingCount - 1)
        : kind === "timer" && projection?.runningTimerCount > 1 ? tr("%1 active").arg(projection.runningTimerCount)
        : kind === "pomodoro" && projection ? projection.pomodoroSessionNumber + "/" + projection.pomodoroSessionsPerCycle
        : kind === "alarm" && projection?.alarmIsSnoozed ? tr("Snoozed") : ""

    readonly property real progressValue: {
        if (!projection || typeof projection.progress !== "number" || projection.progress < 0) return -1
        if (!frames.running || !daemon) return projection.progress
        const effectiveNow = Math.max(nowMs, frameTime)
        if (kind === "timer" && projection.timerId) {
            const timer = (daemon.timers || []).find(t => t?.id === projection.timerId)
            if (timer) return ClockEngineMod.getTimerProgress(timer, effectiveNow)
        }
        return kind === "pomodoro" ? ClockEngineMod.getPomodoroProgress(daemon.pomodoro, effectiveNow) : projection.progress
    }

    // Responsive breakpoints matching DDash grid units (preferredColumnWidth ~128, gridRowUnit 96)
    readonly property bool isCompactHeight: height < 140
    readonly property bool isExpandedHeight: height >= 260
    readonly property bool isNarrowWidth: width < 310
    readonly property bool isWideWidth: width >= 460
    readonly property bool useIconOnlyActions: isCompactHeight || isNarrowWidth

    readonly property color fgPrimary: isRinging ? Theme.onErrorContainer : contentColor
    readonly property color fgSecondary: isRinging ? Theme.withAlpha(Theme.onErrorContainer, 0.84) : mutedColor
    readonly property color stateAccent: isRinging ? Theme.onErrorContainer
        : isPaused || (kind === "pomodoro" && projection?.pomodoroPhase === "shortBreak") ? Theme.secondary
        : kind === "pomodoro" && projection?.pomodoroPhase === "longBreak" ? Theme.tertiary : accentColor

    readonly property var visibleWorldClocks: {
        if (isCompactHeight || worldClockList.length === 0) return []
        const rows = Math.max(1, Math.floor(Math.max(0, height - pad * 2 - 80) / 26))
        const cols = isWideWidth && worldClockList.length > 2 ? 2 : 1
        return worldClockList.slice(0, Math.min(worldClockList.length, rows * cols, 8))
    }

    clickable: true; opensTab: true; clipContent: true
    pad: isCompactHeight ? Theme.spacingS : Theme.spacingM
    color: isRinging ? Theme.errorContainer : surfaceColor
    border.color: isRinging ? Theme.error : Theme.outlineVariant

    function tr(s) { return I18n.trFor("dmsClock", s) }
    function runAction(action) { if (action?.command) daemon?.dispatch(action.command) }

    onClicked: if (daemon && projection?.targetSubTab) daemon.setActiveSubTab(projection.targetSubTab)
    onLiveChanged: if (live) { nowMs = Date.now(); frameTime = nowMs }

    readonly property bool _needsSecondTicks: (root.isActive && (root.kind === "timer" || root.kind === "pomodoro" || root.kind === "stopwatch"))
        || (root.isRinging && root.projection?.alertSourceType === "timer" && root.daemon?.settings?.timerOvertimeEnabled !== false)

    // Changing the projection can switch clocks. Finish that binding before updating its time.
    function refreshClock() {
        const boundary = idleClock.enabled ? idleClock.date?.getTime() : undefined
        nowMs = Number.isFinite(boundary) ? Math.max(Date.now(), boundary) : Date.now()
    }

    SystemClock {
        id: idleClock
        enabled: root.live && root.visible && !root._needsSecondTicks
        precision: root.isExpandedHeight && root.kind === "worldClock" ? SystemClock.Seconds : SystemClock.Minutes
        onEnabledChanged: if (enabled) Qt.callLater(root.refreshClock)
        onDateChanged: Qt.callLater(root.refreshClock)
    }

    Timer {
        interval: root.kind === "stopwatch" && root.isActive ? 50 : 1000
        repeat: true; running: root.live && root.visible && root._needsSecondTicks
        triggeredOnStart: true; onTriggered: Qt.callLater(root.refreshClock)
    }

    FrameAnimation {
        id: frames
        running: root.live && root.visible && root.isActive && !root.isPaused && !root.isRinging
                 && (root.kind === "timer" || root.kind === "pomodoro")
                 && !DC.Style.reduceMotion && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None
        onTriggered: root.frameTime = Date.now()
    }

    // Compact 1-row layout (minW: 2, minH: 1 -> ~260x96 px)
    Item {
        anchors.fill: parent; visible: root.isCompactHeight

        Row {
            id: compactInfoRow
            anchors { left: parent.left; right: compactActionsRow.visible ? compactActionsRow.left : parent.right; rightMargin: compactActionsRow.visible ? Theme.spacingS : 0; verticalCenter: parent.verticalCenter }
            spacing: Theme.spacingS

            Item {
                width: 34; height: 34; anchors.verticalCenter: parent.verticalCenter
                DRingGauge {
                    anchors.fill: parent; visible: root.progressValue >= 0 && !root.isRinging; value: root.progressValue; strokeWidth: 3
                    ringColor: root.stateAccent; trackColor: Theme.withAlpha(root.fgPrimary, 0.12); animated: false
                    DIcon { name: root.displayIcon; size: Theme.iconSizeSmall; color: root.stateAccent }
                }
                DIcon { anchors.centerIn: parent; visible: root.progressValue < 0 || root.isRinging; name: root.displayIcon; size: Theme.iconSize; color: root.stateAccent; filled: root.isRinging }
            }

            Column {
                anchors.verticalCenter: parent.verticalCenter; width: Math.max(0, compactInfoRow.width - 34 - Theme.spacingS); spacing: 1
                StyledText { width: parent.width; text: root.displayPrimaryText; font.pixelSize: root.isNarrowWidth ? Theme.fontSizeLarge : Theme.fontSizeXLarge; font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: root.fgPrimary; elide: Text.ElideRight; maximumLineCount: 1 }
                StyledText {
                    width: parent.width; textFormat: Text.PlainText; font.pixelSize: Theme.fontSizeSmall; color: root.fgSecondary; elide: Text.ElideRight; maximumLineCount: 1
                    text: root.kind === "worldClock"
                        ? (root.worldClockList.length > 0 && !root.isNarrowWidth ? root.worldClockList[0].city + " " + root.worldClockList[0].displayTime : root.displaySubtitle || root.displayTitle)
                        : (root.isNarrowWidth || !root.displaySubtitle ? root.displayTitle : root.displayTitle + " · " + root.displaySubtitle)
                }
            }
        }

        Row {
            id: compactActionsRow; anchors { right: parent.right; verticalCenter: parent.verticalCenter } spacing: Theme.spacingXS; visible: root.primaryAction !== null
            DIconButton { visible: root.secondaryAction !== null; enabled: root.interactive; size: "s"; widthMode: "narrow"; variant: root.isRinging ? "outlined" : "standard"; iconName: root.secondaryAction?.icon ?? ""; iconColor: root.isRinging ? Theme.onErrorContainer : root.fgSecondary; tooltipText: root.secondaryAction ? root.tr(root.secondaryAction.label) : ""; onClicked: root.runAction(root.secondaryAction) }
            DIconButton { enabled: root.interactive; size: "s"; widthMode: "narrow"; variant: "filled"; iconName: root.primaryAction?.icon ?? ""; containerColor: root.primaryAction?.danger ? Theme.error : Theme.primary; contentColor: root.primaryAction?.danger ? Theme.onError : Theme.onPrimary; tooltipText: root.primaryAction ? root.tr(root.primaryAction.label) : ""; onClicked: root.runAction(root.primaryAction) }
        }
    }

    // Standard (2+ rows) and Expanded (3+ rows) layout
    Item {
        anchors.fill: parent; visible: !root.isCompactHeight

        Item {
            id: headerBar; anchors { left: parent.left; right: parent.right; top: parent.top } height: Math.max(headerTitleRow.implicitHeight, headerMeta.implicitHeight)
            Row {
                id: headerTitleRow; anchors { left: parent.left; right: headerMeta.visible ? headerMeta.left : parent.right; rightMargin: headerMeta.visible ? Theme.spacingXS : 0; verticalCenter: parent.verticalCenter } spacing: Theme.spacingXS
                DIcon { anchors.verticalCenter: parent.verticalCenter; name: root.displayIcon; size: Theme.iconSizeSmall; color: root.isRinging ? Theme.onErrorContainer : root.stateAccent; filled: root.isRinging }
                StyledText { anchors.verticalCenter: parent.verticalCenter; width: Math.max(0, headerTitleRow.width - Theme.iconSizeSmall - Theme.spacingXS); text: root.displayTitle; textFormat: Text.PlainText; font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium; color: root.fgSecondary; elide: Text.ElideRight; maximumLineCount: 1 }
            }
            StyledText { id: headerMeta; anchors { right: parent.right; verticalCenter: parent.verticalCenter } visible: text !== ""; text: root.headerMetaText; font.pixelSize: Theme.fontSizeXSmall; font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: root.isRinging ? Theme.onErrorContainer : root.stateAccent }
        }

        Item {
            anchors { left: parent.left; right: parent.right; top: headerBar.bottom; topMargin: Theme.spacingXS; bottom: actionBar.visible ? actionBar.top : parent.bottom; bottomMargin: actionBar.visible ? Theme.spacingS : 0 }

            // Active / Paused / Ringing / Alarm Hero Layout
            Item {
                anchors.fill: parent; visible: root.kind !== "worldClock" || root.visibleWorldClocks.length === 0
                Row {
                    anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter } spacing: Theme.spacingM
                    DRingGauge {
                        id: heroRing; visible: !root.isNarrowWidth && root.progressValue >= 0 && !root.isRinging; anchors.verticalCenter: parent.verticalCenter
                        width: root.isExpandedHeight ? 68 : 48; height: width; value: root.progressValue; strokeWidth: root.isExpandedHeight ? 5 : 4
                        ringColor: root.stateAccent; trackColor: Theme.withAlpha(root.fgPrimary, 0.10); animated: false
                    }
                    Column {
                        anchors.verticalCenter: parent.verticalCenter; width: Math.max(0, parent.width - (heroRing.visible ? heroRing.width + Theme.spacingM : 0)); spacing: 2
                        StyledText { width: parent.width; text: root.displayPrimaryText; font.pixelSize: root.isExpandedHeight ? Theme.fontSizeDisplay : (root.isNarrowWidth ? Theme.fontSizeXLarge : Theme.fontSizeXXLarge); font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: root.fgPrimary; elide: Text.ElideRight; maximumLineCount: 1 }
                        StyledText { width: parent.width; visible: text !== ""; text: root.displaySubtitle; textFormat: Text.PlainText; font.pixelSize: Theme.fontSizeSmall; color: root.fgSecondary; elide: Text.ElideRight; maximumLineCount: root.isExpandedHeight ? 2 : 1 }
                    }
                }
            }

            // World Clocks Fallback Layout
            Column {
                anchors.fill: parent; visible: root.kind === "worldClock" && root.visibleWorldClocks.length > 0; spacing: Theme.spacingS
                Row {
                    width: parent.width; spacing: Theme.spacingS
                    StyledText { id: localHeroTime; text: root.displayPrimaryText; font.pixelSize: root.isExpandedHeight ? Theme.fontSizeXXLarge : Theme.fontSizeXLarge; font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: root.fgPrimary }
                    StyledText { anchors.baseline: localHeroTime.baseline; width: Math.max(0, parent.width - localHeroTime.implicitWidth - Theme.spacingS); text: root.displaySubtitle; font.pixelSize: Theme.fontSizeSmall; color: root.fgSecondary; elide: Text.ElideRight; maximumLineCount: 1 }
                }
                Grid {
                    id: worldClockGrid; width: parent.width; columns: root.isWideWidth && root.visibleWorldClocks.length > 2 ? 2 : 1; columnSpacing: Theme.spacingM; rowSpacing: Theme.spacingXS
                    Repeater {
                        model: root.visibleWorldClocks.length
                        Item {
                            id: cityRow; required property int index
                            readonly property var city: root.visibleWorldClocks[index] ?? null
                            readonly property var weather: city ? (root.daemon?.formattedCityWeather?.[city.id] ?? null) : null
                            width: worldClockGrid.columns > 1 ? Math.floor((worldClockGrid.width - worldClockGrid.columnSpacing) / 2) : worldClockGrid.width; height: 22
                            StyledText { anchors { left: parent.left; right: cityTimeRow.left; rightMargin: Theme.spacingXS; verticalCenter: parent.verticalCenter } text: cityRow.city?.city ?? ""; font.pixelSize: Theme.fontSizeSmall; color: root.fgSecondary; elide: Text.ElideRight; maximumLineCount: 1 }
                            Row {
                                id: cityTimeRow; anchors { right: parent.right; verticalCenter: parent.verticalCenter } spacing: Theme.spacingXS
                                Row {
                                    visible: !root.isNarrowWidth && cityRow.weather !== null; anchors.verticalCenter: parent.verticalCenter; spacing: 2
                                    DIcon { anchors.verticalCenter: parent.verticalCenter; name: cityRow.weather?.icon ?? ""; size: Theme.iconSizeSmall; color: root.fgSecondary }
                                    StyledText { anchors.verticalCenter: parent.verticalCenter; text: cityRow.weather?.temp ?? ""; font.pixelSize: Theme.fontSizeXSmall; font.features: ({ "tnum": 1 }); color: root.fgSecondary }
                                }
                                StyledText { anchors.verticalCenter: parent.verticalCenter; text: cityRow.city?.displayTime ?? ""; font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: root.fgPrimary }
                            }
                        }
                    }
                }
            }
        }

        Row {
            id: actionBar; anchors { left: parent.left; right: parent.right; bottom: parent.bottom } spacing: Theme.spacingXS; visible: root.primaryAction !== null
            DButton {
                enabled: root.interactive; text: root.useIconOnlyActions || !root.primaryAction ? "" : root.tr(root.primaryAction.label)
                iconName: root.primaryAction?.icon ?? ""; variant: "filled"; danger: root.primaryAction?.danger === true
                buttonHeight: Theme.buttonHeightXS; minimumWidth: root.useIconOnlyActions ? Theme.buttonHeightXS : 0
                tooltipText: root.primaryAction ? root.tr(root.primaryAction.label) : ""; onClicked: root.runAction(root.primaryAction)
            }
            DButton {
                visible: root.secondaryAction !== null; enabled: root.interactive; text: root.useIconOnlyActions || !root.secondaryAction ? "" : root.tr(root.secondaryAction.label)
                iconName: root.secondaryAction?.icon ?? ""; variant: root.isRinging ? "outlined" : "text"
                textColor: root.isRinging ? Theme.onErrorContainer : root.fgSecondary; buttonHeight: Theme.buttonHeightXS
                minimumWidth: root.useIconOnlyActions ? Theme.buttonHeightXS : 0
                tooltipText: root.secondaryAction ? root.tr(root.secondaryAction.label) : ""; onClicked: root.runAction(root.secondaryAction)
            }
            DButton { visible: root.isRinging && root.ringingCount > 1 && !root.isNarrowWidth; enabled: root.interactive; text: root.tr("Dismiss All"); variant: "text"; danger: true; buttonHeight: Theme.buttonHeightXS; minimumWidth: 0; onClicked: root.daemon?.dismissAllAlerts() }
        }
    }
}
