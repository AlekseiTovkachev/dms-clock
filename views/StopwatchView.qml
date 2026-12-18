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

    readonly property var stopwatch: {
        const _rev = daemon ? daemon.stateRevision : 0;
        if (daemon && daemon.stopwatch)
            return daemon.stopwatch;
        return {
            running: false,
            startedAtMs: null,
            accumulatedMs: 0,
            laps: []
        };
    }
    readonly property bool stopwatchRunning: stopwatch.running === true
    readonly property var laps: Array.isArray(stopwatch.laps) ? stopwatch.laps : []
    readonly property int lapCount: laps.length
    readonly property var reversedLaps: {
        const out = [];
        for (let i = laps.length - 1; i >= 0; i--) {
            out.push(laps[i]);
        }
        return out;
    }
    readonly property real elapsedMs: ClockEngineMod.getStopwatchElapsedMs(stopwatch, _displayNowMs)
    readonly property real currentLapSplitMs: ClockEngineMod.getCurrentLapSplitMs(stopwatch, _displayNowMs)
    readonly property bool hasElapsed: elapsedMs > 0 || stopwatchRunning || lapCount > 0

    implicitHeight: layoutCol.implicitHeight

    function _refreshDisplayClock() {
        _displayNowMs = Date.now();
    }

    function handleKeyEvent(event) {
        if (!daemon || (event.modifiers & (Qt.ControlModifier | Qt.AltModifier)))
            return false;
        switch (event.key) {
        case Qt.Key_Space:
            daemon.stopwatchToggle();
            _refreshDisplayClock();
            return true;
        case Qt.Key_L:
            if (root.stopwatchRunning) {
                daemon.stopwatchLap();
                _refreshDisplayClock();
                return true;
            }
            return false;
        case Qt.Key_R:
            if (root.hasElapsed) {
                daemon.stopwatchReset();
                _refreshDisplayClock();
                return true;
            }
            return false;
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

    onStopwatchRunningChanged: _refreshDisplayClock()

    Connections {
        target: root.daemon
        enabled: root.daemon !== null
        function onStateRevisionChanged() {
            root._refreshDisplayClock();
        }
    }

    // High-frequency (~25fps) display timer gated strictly behind live && visible && stopwatchRunning
    // so hidden DDash / inactive tabs / paused state consume zero repaint CPU.
    Timer {
        id: displayTimer
        interval: 40
        repeat: true
        triggeredOnStart: true
        running: root.live && root.visible && root.stopwatchRunning
        onTriggered: root._displayNowMs = Date.now()
    }

    ColumnLayout {
        id: layoutCol
        anchors.fill: parent
        spacing: Theme.spacingM

        DCard {
            id: heroCard
            Layout.fillHeight: true
            Layout.fillWidth: true
            implicitHeight: heroCol.implicitHeight + pad * 2
            pad: Theme.spacingL

            Column {
                id: heroCol
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                spacing: Theme.spacingM

                NumericText {
                    anchors.horizontalCenter: parent.horizontalCenter
                    isMonospace: false
                    text: ClockEngineMod.formatStopwatchDuration(root.elapsedMs)
                    reserveText: root.elapsedMs >= 3600000 ? "00:00:00.000" : "00:00.000"
                    font.pixelSize: Theme.fontSizeDisplayLarge
                    font.weight: Theme.fontWeightMedium
                    color: root.stopwatchRunning ? Theme.primary : heroCard.contentColor
                }

                Row {
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingS
                    visible: root.lapCount > 0

                    StyledText {
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Current lap")
                        font.pixelSize: Theme.fontSizeSmall
                        color: heroCard.mutedColor
                    }

                    NumericText {
                        anchors.verticalCenter: parent.verticalCenter
                        isMonospace: false
                        text: ClockEngineMod.formatStopwatchDuration(root.currentLapSplitMs)
                        reserveText: "00:00.000"
                        font.pixelSize: Theme.fontSizeSmall
                        font.weight: Theme.fontWeightMedium
                        color: heroCard.contentColor
                    }
                }

                Row {
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingS

                    DButton {
                        text: I18n.trFor("dmsClock", "Reset")
                        iconName: "restart_alt"
                        variant: "tonal"
                        enabled: root.hasElapsed
                        onClicked: {
                            if (root.daemon) {
                                root.daemon.stopwatchReset();
                                root._refreshDisplayClock();
                            }
                        }
                    }

                    DButton {
                        id: primaryToggleButton
                        text: root.stopwatchRunning
                              ? I18n.trFor("dmsClock", "Pause")
                              : (root.hasElapsed ? I18n.trFor("dmsClock", "Resume") : I18n.trFor("dmsClock", "Start"))
                        reserveText: I18n.trFor("dmsClock", "Resume")
                        iconName: root.stopwatchRunning ? "pause" : "play_arrow"
                        variant: "filled"
                        onClicked: {
                            if (root.daemon) {
                                root.daemon.stopwatchToggle();
                                root._refreshDisplayClock();
                            }
                        }
                    }

                    DButton {
                        text: I18n.trFor("dmsClock", "Lap")
                        iconName: "flag"
                        variant: "tonal"
                        enabled: root.stopwatchRunning
                        onClicked: {
                            if (root.daemon) {
                                root.daemon.stopwatchLap();
                                root._refreshDisplayClock();
                            }
                        }
                    }
                }
            }
        }

        DCard {
            id: lapsCard
            Layout.fillWidth: true
            visible: root.lapCount > 0
            implicitHeight: visible ? lapsContainer.implicitHeight + pad * 2 : 0
            pad: Theme.spacingM

            Column {
                id: lapsContainer
                width: parent.width
                spacing: Theme.spacingS

                Item {
                    width: parent.width
                    height: Math.max(lapsHeaderText.implicitHeight, copyLapsButton.implicitHeight)

                    StyledText {
                        id: lapsHeaderText
                        anchors.left: parent.left
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Laps (%1)").arg(root.lapCount)
                        font.pixelSize: Theme.fontSizeMedium
                        font.weight: Theme.fontWeightMedium
                        color: lapsCard.contentColor
                    }

                    DButton {
                        id: copyLapsButton
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Copy Laps")
                        iconName: "content_copy"
                        variant: "tonal"
                        buttonHeight: Theme.buttonHeightXS
                        enabled: root.lapCount > 0
                        onClicked: {
                            if (root.daemon)
                                root.daemon.stopwatchCopyLaps();
                        }
                    }
                }

                Item {
                    width: parent.width
                    height: Theme.fontSizeSmall + Theme.spacingXS

                    StyledText {
                        anchors.left: parent.left
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Lap")
                        font.pixelSize: Theme.fontSizeSmall
                        color: lapsCard.mutedColor
                    }

                    StyledText {
                        anchors.right: totalHeader.left
                        anchors.rightMargin: Theme.spacingXL
                        anchors.verticalCenter: parent.verticalCenter
                        width: 96
                        horizontalAlignment: Text.AlignRight
                        text: I18n.trFor("dmsClock", "Split")
                        font.pixelSize: Theme.fontSizeSmall
                        color: lapsCard.mutedColor
                    }

                    StyledText {
                        id: totalHeader
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        width: 96
                        horizontalAlignment: Text.AlignRight
                        text: I18n.trFor("dmsClock", "Total")
                        font.pixelSize: Theme.fontSizeSmall
                        color: lapsCard.mutedColor
                    }
                }

                Rectangle {
                    width: parent.width
                    height: 1
                    color: Theme.outlineVariant
                }

                Flickable {
                    id: lapsFlickable
                    width: parent.width
                    height: Math.min(lapsListCol.implicitHeight, 240)
                    contentWidth: width
                    contentHeight: lapsListCol.implicitHeight
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds

                    Column {
                        id: lapsListCol
                        width: lapsFlickable.width

                        Repeater {
                            model: root.reversedLaps

                            Item {
                                id: lapRow

                                required property int index
                                required property var modelData

                                width: lapsListCol.width
                                height: Theme.buttonHeightXS

                                StyledText {
                                    anchors.left: parent.left
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: I18n.trFor("dmsClock", "Lap %1").arg(lapRow.modelData.index)
                                    font.pixelSize: Theme.fontSizeMedium
                                    color: lapsCard.mutedColor
                                }

                                NumericText {
                                    anchors.right: totalText.left
                                    anchors.rightMargin: Theme.spacingXL
                                    anchors.verticalCenter: parent.verticalCenter
                                    isMonospace: false
                                    text: "+" + ClockEngineMod.formatStopwatchDuration(lapRow.modelData.splitMs)
                                    reserveText: "+00:00.000"
                                    font.pixelSize: Theme.fontSizeMedium
                                    color: lapsCard.contentColor
                                }

                                NumericText {
                                    id: totalText
                                    anchors.right: parent.right
                                    anchors.verticalCenter: parent.verticalCenter
                                    isMonospace: false
                                    text: ClockEngineMod.formatStopwatchDuration(lapRow.modelData.totalMs)
                                    reserveText: "00:00.000"
                                    font.pixelSize: Theme.fontSizeMedium
                                    color: lapsCard.mutedColor
                                }

                                Rectangle {
                                    anchors.left: parent.left
                                    anchors.right: parent.right
                                    anchors.bottom: parent.bottom
                                    height: 1
                                    color: Theme.withAlpha(Theme.outlineVariant, 0.5)
                                    visible: lapRow.index < root.lapCount - 1
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
