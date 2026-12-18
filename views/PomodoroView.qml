import QtQuick
import QtQuick.Layouts
import qs.Common
import qs.DCommon.Widgets
import "../engine/engine.mjs" as ClockEngineMod

Item {
    id: root

    property var daemon: null
    property bool live: false

    property real _displayNowMs: Date.now()

    readonly property var settings: {
        const _rev = daemon ? daemon.stateRevision : 0;
        if (daemon && daemon.settings)
            return daemon.settings;
        return ClockEngineMod.createDefaultSettings();
    }

    readonly property var pomodoro: {
        const _rev = daemon ? daemon.stateRevision : 0;
        if (daemon && daemon.pomodoro)
            return daemon.pomodoro;
        const workMs = (settings ? settings.pomodoroWorkMinutes : 25) * 60 * 1000;
        return {
            phase: "work",
            status: "idle",
            completedWorkSessions: 0,
            durationMs: workMs,
            remainingMs: workMs,
            endAtMs: null,
            priorDndState: null
        };
    }

    readonly property string phase: pomodoro.phase || "work"
    readonly property string status: pomodoro.status || "idle"
    readonly property bool isRunning: status === "running"
    readonly property bool isPaused: status === "paused"
    readonly property bool isRinging: status === "ringing"
    readonly property bool isIdle: status === "idle"

    readonly property int sessionsPerCycle: Math.max(1, settings ? settings.pomodoroSessionsPerCycle : 4)
    readonly property int completedWorkSessions: Math.max(0, pomodoro.completedWorkSessions || 0)
    readonly property int currentSessionNumber: ClockEngineMod.getPomodoroSessionNumber(pomodoro, settings)
    readonly property int completedInCycle: ClockEngineMod.getPomodoroCompletedInCycle(pomodoro, settings)

    readonly property real remainingMs: ClockEngineMod.getPomodoroRemainingMs(pomodoro, _displayNowMs)
    readonly property real progressValue: ClockEngineMod.getPomodoroProgress(pomodoro, _displayNowMs)
    readonly property bool canResetPhase: isRunning || isPaused || isRinging || remainingMs < pomodoro.durationMs
    readonly property bool canResetCycle: completedWorkSessions > 0 || phase !== "work" || canResetPhase

    readonly property bool autoAdvanceEnabled: settings ? settings.pomodoroAutoAdvance === true : false
    readonly property bool autoDndEnabled: settings ? settings.pomodoroAutoDnd === true : false
    readonly property bool autoDndHolding: autoDndEnabled && isRunning && phase === "work" && pomodoro.priorDndState !== null

    readonly property string phaseTitle: {
        if (phase === "shortBreak")
            return I18n.trFor("dmsClock", "Short Break");
        if (phase === "longBreak")
            return I18n.trFor("dmsClock", "Long Break");
        return I18n.trFor("dmsClock", "Work");
    }

    readonly property string phaseIcon: {
        if (phase === "shortBreak")
            return "coffee";
        if (phase === "longBreak")
            return "weekend";
        return "self_improvement";
    }

    readonly property color phaseAccentColor: {
        if (isRinging)
            return Theme.error;
        if (phase === "shortBreak")
            return Theme.secondary;
        if (phase === "longBreak")
            return Theme.tertiary;
        return Theme.primary;
    }

    readonly property string statusSubtitle: {
        if (isRinging)
            return I18n.trFor("dmsClock", "Phase complete • Ready for %1").arg(phaseTitle);
        if (isRunning)
            return phase === "work" ? I18n.trFor("dmsClock", "Focus in progress") : I18n.trFor("dmsClock", "Take a breather");
        if (isPaused)
            return I18n.trFor("dmsClock", "Paused");
        return I18n.trFor("dmsClock", "Ready to start");
    }

    readonly property string primaryActionLabel: {
        if (isRunning)
            return I18n.trFor("dmsClock", "Pause");
        if (isPaused)
            return I18n.trFor("dmsClock", "Resume");
        return I18n.trFor("dmsClock", "Start");
    }

    implicitHeight: layoutCol.implicitHeight

    function _refreshDisplayClock() {
        _displayNowMs = Date.now();
    }

    function handleKeyEvent(event) {
        if (!daemon || (event.modifiers & (Qt.ControlModifier | Qt.AltModifier)))
            return false;
        switch (event.key) {
        case Qt.Key_Space:
            daemon.pomodoroToggle();
            _refreshDisplayClock();
            return true;
        case Qt.Key_R:
            if (root.canResetPhase) {
                daemon.pomodoroReset(false);
                _refreshDisplayClock();
                return true;
            }
            return false;
        case Qt.Key_S:
        case Qt.Key_N:
            daemon.pomodoroSkip();
            _refreshDisplayClock();
            return true;
        }
        return false;
    }

    onLiveChanged: {
        if (live)
            _refreshDisplayClock();
    }

    onVisibleChanged: {
        if (visible)
            _refreshDisplayClock();
    }

    onIsRunningChanged: _refreshDisplayClock()

    Connections {
        target: root.daemon
        enabled: root.daemon !== null
        function onStateRevisionChanged() {
            root._refreshDisplayClock();
        }
    }

    Timer {
        id: displayTimer
        interval: 250
        repeat: true
        triggeredOnStart: true
        running: root.live && root.visible && root.isRunning
        onTriggered: root._displayNowMs = Date.now()
    }

    ColumnLayout {
        id: layoutCol
        anchors.fill: parent
        spacing: Theme.spacingM

        // Hero Focus Card
        DCard {
            id: heroCard
            Layout.fillHeight: true
            Layout.fillWidth: true
            implicitHeight: heroCol.implicitHeight + pad * 2
            pad: Theme.spacingL
            border.color: root.isRinging ? Theme.error : Theme.outlineVariant

            Column {
                id: heroCol
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                spacing: Theme.spacingM

                // Top Header: Phase pill + Session counter + Reset Cycle action
                Item {
                    width: parent.width
                    height: Math.max(phaseBadge.implicitHeight, sessionRow.implicitHeight)

                    StyledRect {
                        id: phaseBadge
                        anchors.left: parent.left
                        anchors.verticalCenter: parent.verticalCenter
                        implicitWidth: phaseBadgeRow.implicitWidth + Theme.spacingM * 2
                        implicitHeight: phaseBadgeRow.implicitHeight + Theme.spacingXS * 2
                        radius: Theme.cornerRadiusFull
                        color: Theme.withAlpha(root.phaseAccentColor, 0.14)
                        border.width: 1
                        border.color: Theme.withAlpha(root.phaseAccentColor, 0.32)

                        Row {
                            id: phaseBadgeRow
                            anchors.centerIn: parent
                            spacing: Theme.spacingXS

                            DIcon {
                                anchors.verticalCenter: parent.verticalCenter
                                name: root.phaseIcon
                                size: Theme.iconSizeSmall
                                color: root.phaseAccentColor
                            }

                            StyledText {
                                anchors.verticalCenter: parent.verticalCenter
                                text: root.phaseTitle
                                font.pixelSize: Theme.fontSizeSmall
                                font.weight: Theme.fontWeightBold
                                color: root.phaseAccentColor
                            }
                        }
                    }

                    Row {
                        id: sessionRow
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.spacingS

                        StyledText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: I18n.trFor("dmsClock", "Session %1 of %2").arg(root.currentSessionNumber).arg(root.sessionsPerCycle)
                            font.pixelSize: Theme.fontSizeSmall
                            font.weight: Theme.fontWeightMedium
                            color: heroCard.mutedColor
                        }

                        Row {
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.spacingXXS

                            Repeater {
                                model: root.sessionsPerCycle

                                Rectangle {
                                    required property int index
                                    readonly property bool filled: index < root.completedInCycle
                                    readonly property bool isCurrent: !filled && root.phase === "work" && index === root.completedInCycle

                                    width: 8
                                    height: 8
                                    radius: 4
                                    color: filled
                                        ? root.phaseAccentColor
                                        : (isCurrent ? Theme.withAlpha(root.phaseAccentColor, 0.45) : Theme.withAlpha(Theme.onSurface, 0.16))
                                }
                            }
                        }

                        DIconButton {
                            visible: root.canResetCycle
                            iconName: "replay"
                            size: "s"
                            variant: "standard"
                            tooltipText: I18n.trFor("dmsClock", "Reset full cycle")
                            onClicked: {
                                if (root.daemon) {
                                    root.daemon.pomodoroReset(true);
                                    root._refreshDisplayClock();
                                }
                            }
                        }
                    }
                }

                // Circular Progress Gauge with Countdown Readout
                DRingGauge {
                    id: ringGauge
                    anchors.horizontalCenter: parent.horizontalCenter
                    width: 204
                    height: 204
                    strokeWidth: 10
                    value: root.progressValue
                    ringColor: root.phaseAccentColor
                    trackColor: Theme.withAlpha(Theme.onSurface, 0.12)
                    animated: root.live

                    Column {
                        anchors.centerIn: parent
                        spacing: Theme.spacingXXS

                        NumericText {
                            anchors.horizontalCenter: parent.horizontalCenter
                            isMonospace: false
                            text: ClockEngineMod.formatTimerDuration(root.remainingMs)
                            reserveText: root.pomodoro.durationMs >= 3600000 ? "00:00:00" : "00:00"
                            font.pixelSize: root.pomodoro.durationMs >= 3600000 ? Theme.fontSizeXXLarge : Theme.fontSizeDisplay
                            font.weight: Theme.fontWeightBold
                            color: root.isRinging ? Theme.error : heroCard.contentColor
                        }

                        StyledText {
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: root.statusSubtitle
                            font.pixelSize: Theme.fontSizeXSmall
                            color: root.isRinging ? Theme.error : heroCard.mutedColor
                        }
                    }
                }

                // Primary Controls Row: Reset | Start/Pause/Resume | Skip Phase
                Row {
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingS

                    DButton {
                        text: I18n.trFor("dmsClock", "Reset")
                        iconName: "restart_alt"
                        variant: "tonal"
                        enabled: root.canResetPhase
                        onClicked: {
                            if (root.daemon) {
                                root.daemon.pomodoroReset(false);
                                root._refreshDisplayClock();
                            }
                        }
                    }

                    DButton {
                        id: primaryToggleButton
                        text: root.primaryActionLabel
                        reserveText: I18n.trFor("dmsClock", "Resume")
                        iconName: root.isRunning ? "pause" : "play_arrow"
                        variant: "filled"
                        onClicked: {
                            if (root.daemon) {
                                root.daemon.pomodoroToggle();
                                root._refreshDisplayClock();
                            }
                        }
                    }

                    DButton {
                        text: I18n.trFor("dmsClock", "Skip Phase")
                        iconName: "skip_next"
                        variant: "tonal"
                        onClicked: {
                            if (root.daemon) {
                                root.daemon.pomodoroSkip();
                                root._refreshDisplayClock();
                            }
                        }
                    }
                }
            }
        }

        // Cycle Schedule & Active Options Summary Card
        DCard {
            id: summaryCard
            Layout.fillWidth: true
            implicitHeight: summaryFlow.implicitHeight + pad * 2
            pad: Theme.spacingM

            Flow {
                id: summaryFlow
                width: parent.width
                spacing: Theme.spacingS

                StyledRect {
                    implicitWidth: scheduleRow.implicitWidth + Theme.spacingM * 2
                    implicitHeight: scheduleRow.implicitHeight + Theme.spacingXS * 2
                    radius: Theme.cornerRadiusM
                    color: Theme.chipSurface

                    Row {
                        id: scheduleRow
                        anchors.centerIn: parent
                        spacing: Theme.spacingXS

                        DIcon {
                            anchors.verticalCenter: parent.verticalCenter
                            name: "schedule"
                            size: Theme.iconSizeSmall
                            color: summaryCard.mutedColor
                        }

                        StyledText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: I18n.trFor("dmsClock", "%1m work · %2m short · %3m long · %4/cycle")
                                .arg(root.settings.pomodoroWorkMinutes)
                                .arg(root.settings.pomodoroShortBreakMinutes)
                                .arg(root.settings.pomodoroLongBreakMinutes)
                                .arg(root.sessionsPerCycle)
                            font.pixelSize: Theme.fontSizeSmall
                            color: summaryCard.contentColor
                        }
                    }
                }

                StyledRect {
                    visible: root.completedWorkSessions > 0
                    implicitWidth: completedRow.implicitWidth + Theme.spacingM * 2
                    implicitHeight: completedRow.implicitHeight + Theme.spacingXS * 2
                    radius: Theme.cornerRadiusM
                    color: Theme.chipSurface

                    Row {
                        id: completedRow
                        anchors.centerIn: parent
                        spacing: Theme.spacingXS

                        DIcon {
                            anchors.verticalCenter: parent.verticalCenter
                            name: "check_circle"
                            size: Theme.iconSizeSmall
                            color: Theme.primary
                        }

                        StyledText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: root.completedWorkSessions === 1
                                ? I18n.trFor("dmsClock", "1 session completed")
                                : I18n.trFor("dmsClock", "%1 sessions completed").arg(root.completedWorkSessions)
                            font.pixelSize: Theme.fontSizeSmall
                            color: summaryCard.contentColor
                        }
                    }
                }

                StyledRect {
                    visible: root.autoAdvanceEnabled
                    implicitWidth: autoAdvRow.implicitWidth + Theme.spacingM * 2
                    implicitHeight: autoAdvRow.implicitHeight + Theme.spacingXS * 2
                    radius: Theme.cornerRadiusM
                    color: Theme.withAlpha(Theme.secondary, 0.14)

                    Row {
                        id: autoAdvRow
                        anchors.centerIn: parent
                        spacing: Theme.spacingXS

                        DIcon {
                            anchors.verticalCenter: parent.verticalCenter
                            name: "autorenew"
                            size: Theme.iconSizeSmall
                            color: Theme.secondary
                        }

                        StyledText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: I18n.trFor("dmsClock", "Auto-advance")
                            font.pixelSize: Theme.fontSizeSmall
                            font.weight: Theme.fontWeightMedium
                            color: Theme.secondary
                        }
                    }
                }

                StyledRect {
                    visible: root.autoDndEnabled
                    implicitWidth: dndRow.implicitWidth + Theme.spacingM * 2
                    implicitHeight: dndRow.implicitHeight + Theme.spacingXS * 2
                    radius: Theme.cornerRadiusM
                    color: root.autoDndHolding
                        ? Theme.withAlpha(Theme.primary, 0.18)
                        : Theme.chipSurface

                    Row {
                        id: dndRow
                        anchors.centerIn: parent
                        spacing: Theme.spacingXS

                        DIcon {
                            anchors.verticalCenter: parent.verticalCenter
                            name: "do_not_disturb_on"
                            size: Theme.iconSizeSmall
                            color: root.autoDndHolding ? Theme.primary : summaryCard.mutedColor
                        }

                        StyledText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: root.autoDndHolding ? I18n.trFor("dmsClock", "DND active") : I18n.trFor("dmsClock", "Auto-DND")
                            font.pixelSize: Theme.fontSizeSmall
                            font.weight: root.autoDndHolding ? Theme.fontWeightBold : Theme.fontWeightMedium
                            color: root.autoDndHolding ? Theme.primary : summaryCard.contentColor
                        }
                    }
                }
            }
        }
    }
}
