import QtQuick
import QtQuick.Layouts
import qs.Common
import qs.DCommon.Common as DC
import qs.DCommon.Widgets
import "../components"
import "../engine/engine.mjs" as ClockEngineMod

Item {
    id: root
    property var daemon: null
    property bool live: false

    readonly property var settings: daemon?.settings ?? ClockEngineMod.createDefaultSettings()
    readonly property var pomodoro: daemon?.pomodoro ?? ({
        phase: "work", status: "idle", completedWorkSessions: 0,
        durationMs: (settings ? settings.pomodoroWorkMinutes : 25) * 60000,
        remainingMs: (settings ? settings.pomodoroWorkMinutes : 25) * 60000,
        endAtMs: null, priorDndState: null
    })
    readonly property real nowMs: daemon ? daemon.nowMs : Date.now()
    property real frameTime: Date.now()

    readonly property string phase: pomodoro.phase || "work"
    readonly property string status: pomodoro.status || "idle"
    readonly property bool isRunning: status === "running"
    readonly property bool isPaused: status === "paused"
    readonly property bool isRinging: status === "ringing"
    readonly property int sessionsPerCycle: Math.max(1, settings ? settings.pomodoroSessionsPerCycle : 4)
    readonly property int completedWorkSessions: Math.max(0, pomodoro.completedWorkSessions || 0)
    readonly property int completedInCycle: ClockEngineMod.getPomodoroCompletedInCycle(pomodoro, settings)
    readonly property real remainingMs: ClockEngineMod.getPomodoroRemainingMs(pomodoro, nowMs)
    readonly property real progressValue: ClockEngineMod.getPomodoroProgress(pomodoro, isRunning && frames.running ? Math.max(nowMs, frameTime) : nowMs)
    readonly property bool canResetPhase: isRunning || isPaused || isRinging || remainingMs < pomodoro.durationMs
    readonly property bool canResetCycle: completedWorkSessions > 0 || phase !== "work"
    readonly property bool autoDndHolding: settings?.pomodoroAutoDnd === true && isRunning && phase === "work" && pomodoro.priorDndState !== null
    readonly property string phaseTitle: tr(phase === "shortBreak" ? "Short Break" : phase === "longBreak" ? "Long Break" : "Work")
    readonly property color phaseAccentColor: isRinging ? Theme.error : phase === "shortBreak" ? Theme.secondary : phase === "longBreak" ? Theme.tertiary : Theme.primary
    implicitHeight: layoutCol.implicitHeight

    function tr(s) { return I18n.trFor("dmsClock", s) }

    function handleKeyEvent(event) {
        if (!daemon || (event.modifiers & (Qt.ControlModifier | Qt.AltModifier))) return false
        if (event.key === Qt.Key_Space) { daemon.dispatch({ type: "pomodoroToggle" }); return true }
        if (event.key === Qt.Key_R && canResetPhase) { daemon.dispatch({ type: "pomodoroReset" }); return true }
        if (event.key === Qt.Key_S || event.key === Qt.Key_N) { daemon.dispatch({ type: "pomodoroSkip" }); return true }
        return false
    }

    onLiveChanged: if (live) frameTime = Date.now()
    onVisibleChanged: if (visible) frameTime = Date.now()
    onIsRunningChanged: frameTime = Date.now()

    FrameAnimation {
        id: frames
        running: root.live && root.visible && !DC.Style.reduceMotion
                 && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None && root.isRunning
        onTriggered: root.frameTime = Date.now()
    }

    ColumnLayout {
        id: layoutCol
        anchors.fill: parent; spacing: Theme.spacingM

        DCard {
            id: heroCard
            Layout.fillHeight: true; Layout.fillWidth: true
            implicitHeight: heroCol.implicitHeight + pad * 2; pad: Theme.spacingL
            border.color: root.isRinging ? Theme.error : Theme.outlineVariant

            Column {
                id: heroCol
                anchors.verticalCenter: parent.verticalCenter; width: parent.width; spacing: Theme.spacingL

                CountdownRing {
                    id: ring
                    anchors.horizontalCenter: parent.horizontalCenter
                    width: Math.min(parent.width, 216)
                    value: root.progressValue
                    ringColor: root.isRinging ? Theme.error : root.isPaused ? Theme.secondary : root.phaseAccentColor
                    title: root.phaseTitle
                    titleColor: root.phase === "work" && !root.isRinging ? heroCard.mutedColor : ringColor
                    readout: ClockEngineMod.formatTimerDuration(root.remainingMs, root.pomodoro.durationMs >= 3600000)
                    readoutColor: root.isRinging ? Theme.error : heroCard.contentColor
                    statusText: root.isRinging ? root.tr("Complete") : root.isPaused ? root.tr("Paused") : ""
                }

                Row {
                    visible: root.sessionsPerCycle > 1; anchors.horizontalCenter: parent.horizontalCenter; spacing: Theme.spacingS
                    Repeater {
                        model: root.sessionsPerCycle
                        Rectangle {
                            required property int index
                            readonly property bool filled: index < root.completedInCycle
                            readonly property bool isCurrent: !filled && root.phase === "work" && index === root.completedInCycle
                            width: isCurrent ? 18 : 7; height: 7; radius: 3.5
                            color: filled ? root.phaseAccentColor : isCurrent
                                ? (root.isRunning ? root.phaseAccentColor : Theme.withAlpha(root.phaseAccentColor, 0.50))
                                : Theme.withAlpha(Theme.onSurface, 0.16)
                            Behavior on width {
                                enabled: !DC.Style.reduceMotion && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None
                                DC.DAnim { duration: DC.Style.expressiveDurations.expressiveFastSpatial; easing.bezierCurve: DC.Style.expressiveCurves.expressiveFastSpatial }
                            }
                        }
                    }
                }

                Item {
                    width: parent.width; height: primary.height
                    DActionButton {
                        visible: root.canResetPhase; anchors { right: primary.left; rightMargin: Theme.spacingL; verticalCenter: parent.verticalCenter }
                        iconName: "restart_alt"; tooltipText: root.tr("Reset phase"); buttonSize: primary.height
                        onClicked: root.daemon?.dispatch({ type: "pomodoroReset" })
                    }
                    StyledText { id: primaryLabelMetrics; visible: false; text: root.tr("Resume"); font.pixelSize: primary.labelSize; font.weight: Theme.fontWeightMedium }
                    DButton {
                        id: primary; anchors.horizontalCenter: parent.horizontalCenter
                        text: root.tr(root.isRunning ? "Pause" : root.isPaused ? "Resume" : "Start")
                        minimumWidth: Math.max(Theme.buttonMinWidth, primaryLabelMetrics.implicitWidth + iconSize + horizontalPadding * 2 + Theme.spacingM)
                        iconName: root.isRunning ? "pause" : "play_arrow"; variant: "filled"; danger: root.isRinging; buttonHeight: Theme.buttonHeightS; enabled: !!root.daemon
                        onClicked: root.daemon?.dispatch({ type: "pomodoroToggle" })
                    }
                    DActionButton {
                        anchors { left: primary.right; leftMargin: Theme.spacingL; verticalCenter: parent.verticalCenter }
                        iconName: "skip_next"; tooltipText: root.tr("Skip phase"); buttonSize: primary.height; enabled: !!root.daemon
                        onClicked: root.daemon?.dispatch({ type: "pomodoroSkip" })
                    }
                }
            }

            Row {
                visible: root.autoDndHolding; anchors { left: parent.left; top: parent.top } height: resetCycleBtn.height; spacing: Theme.spacingXS
                DIcon { anchors.verticalCenter: parent.verticalCenter; name: "do_not_disturb_on"; size: Theme.iconSizeSmall; color: heroCard.mutedColor }
                StyledText { anchors.verticalCenter: parent.verticalCenter; text: root.tr("DND"); font.pixelSize: Theme.fontSizeSmall; color: heroCard.mutedColor }
            }

            DActionButton {
                id: resetCycleBtn; visible: root.canResetCycle; anchors { right: parent.right; top: parent.top }
                iconName: "replay"; tooltipText: root.tr("Reset cycle")
                onClicked: root.daemon?.dispatch({ type: "pomodoroReset", resetCycle: true })
            }
        }
    }
}
