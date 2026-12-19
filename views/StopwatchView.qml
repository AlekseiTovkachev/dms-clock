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

    readonly property var stopwatch: daemon?.stopwatch ?? null
    readonly property bool stopwatchRunning: stopwatch?.running ?? false
    readonly property var laps: stopwatch?.laps ?? []
    readonly property int lapCount: laps.length
    readonly property string elapsedText: ClockEngineMod.formatStopwatchDuration(elapsedMs)
    readonly property real elapsedMs: ClockEngineMod.getStopwatchElapsedMs(stopwatch, _displayNowMs)
    readonly property real currentLapSplitMs: ClockEngineMod.getCurrentLapSplitMs(stopwatch, _displayNowMs)
    readonly property bool hasElapsed: elapsedMs > 0 || stopwatchRunning || lapCount > 0

    implicitHeight: layoutCol.implicitHeight

    function _refreshDisplayClock() {
        _displayNowMs = Date.now();
    }

    Timer { id: undoReset; interval: 8000 }
    onHasElapsedChanged: if (hasElapsed) undoReset.stop()

    function resetWithUndo() {
        const hadLaps = lapCount > 0;
        daemon.dispatch({ type: "stopwatchReset" });
        if (hadLaps) undoReset.restart();
    }

    function handleKeyEvent(event) {
        if (!daemon || (event.modifiers & (Qt.ControlModifier | Qt.AltModifier)))
            return false;
        switch (event.key) {
        case Qt.Key_Space:
            daemon.dispatch({ type: "stopwatchToggle" });
            _refreshDisplayClock();
            return true;
        case Qt.Key_L:
            if (root.stopwatchRunning) {
                daemon.dispatch({ type: "stopwatchLap" });
                _refreshDisplayClock();
                return true;
            }
            return false;
        case Qt.Key_R:
            if (root.hasElapsed) {
                root.resetWithUndo();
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

    FrameAnimation {
        running: root.live && root.visible && root.stopwatchRunning
        onTriggered: root._refreshDisplayClock()
    }

    component LapTime: StyledText {
        required property real duration
        text: ClockEngineMod.formatStopwatchDuration(duration)
        font.features: ({ "tnum": 1 })
        font.pixelSize: Theme.fontSizeMedium
        horizontalAlignment: Text.AlignRight
        minimumPixelSize: 11
        fontSizeMode: Text.HorizontalFit
    }

    ColumnLayout {
        id: layoutCol
        anchors.fill: parent
        spacing: Theme.spacingM

        DCard {
            id: heroCard
            Layout.fillHeight: !lapsCard.visible
            Layout.fillWidth: true
            implicitHeight: heroCol.implicitHeight + pad * 4
            pad: Theme.spacingL

            Column {
                id: heroCol
                anchors.top: parent.top
                anchors.topMargin: heroCard.pad
                width: parent.width
                spacing: Theme.spacingM

                Item {
                    id: readout
                    width: parent.width
                    implicitHeight: wholeTime.implicitHeight
                    readonly property real digitSize: Math.min(68, width / (root.elapsedMs >= 3600000 ? 6.6 : 4.8))

                    StyledText {
                        id: wholeTime
                        x: (parent.width - width - fraction.width) / 2
                        text: root.elapsedText.slice(0, -4)
                        font.pixelSize: readout.digitSize
                        font.weight: Theme.fontWeightMedium
                        font.features: ({ "tnum": 1 })
                        color: heroCard.contentColor
                    }

                    StyledText {
                        id: fraction
                        anchors.left: wholeTime.right
                        anchors.baseline: wholeTime.baseline
                        text: root.elapsedText.slice(-4)
                        font.pixelSize: readout.digitSize * 0.55
                        font.features: ({ "tnum": 1 })
                        color: heroCard.mutedColor
                    }
                }

                Item {
                    width: parent.width
                    height: primary.height

                    DActionButton {
                        visible: root.hasElapsed
                        anchors.right: primary.left
                        anchors.rightMargin: Theme.spacingL
                        anchors.verticalCenter: parent.verticalCenter
                        tooltipText: I18n.trFor("dmsClock", "Reset stopwatch")
                        iconName: "restart_alt"
                        buttonSize: primary.height
                        onClicked: root.resetWithUndo()
                    }

                    DButton {
                        visible: undoReset.running && !root.hasElapsed
                        anchors.left: primary.right
                        anchors.leftMargin: Theme.spacingS
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Undo")
                        iconName: "undo"
                        variant: "text"
                        onClicked: {
                            root.daemon.dispatch({ type: "undoStopwatchReset" });
                            undoReset.stop();
                        }
                    }

                    StyledText {
                        id: primaryLabelMetrics
                        visible: false
                        text: I18n.trFor("dmsClock", "Resume")
                        font.pixelSize: primary.labelSize
                        font.weight: Theme.fontWeightMedium
                    }

                    DButton {
                        id: primary
                        anchors.horizontalCenter: parent.horizontalCenter
                        text: root.stopwatchRunning ? I18n.trFor("dmsClock", "Pause")
                            : root.hasElapsed ? I18n.trFor("dmsClock", "Resume") : I18n.trFor("dmsClock", "Start")
                        minimumWidth: Math.max(Theme.buttonMinWidth,
                            primaryLabelMetrics.implicitWidth + iconSize + horizontalPadding * 2 + Theme.spacingM)
                        iconName: root.stopwatchRunning ? "pause" : "play_arrow"
                        variant: "filled"
                        buttonHeight: 44
                        enabled: !!root.daemon
                        onClicked: root.daemon?.dispatch({ type: "stopwatchToggle" })
                    }

                    DButton {
                        visible: root.stopwatchRunning
                        anchors.left: primary.right
                        anchors.leftMargin: Theme.spacingS
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Lap")
                        iconName: "flag"
                        variant: "text"
                        buttonHeight: primary.height
                        onClicked: root.daemon?.dispatch({ type: "stopwatchLap" })
                    }
                }
            }
        }

        DCard {
            id: lapsCard
            Layout.fillHeight: true
            Layout.fillWidth: true
            visible: root.lapCount > 0
            implicitHeight: lapsContainer.implicitHeight + pad * 2
            pad: Theme.spacingL

            ColumnLayout {
                id: lapsContainer
                anchors.fill: parent
                spacing: Theme.spacingS

                RowLayout {
                    Layout.fillWidth: true
                    spacing: Theme.spacingS

                    Item {
                        implicitWidth: currentLapLabel.implicitWidth + Theme.spacingS + currentLapValue.implicitWidth
                        implicitHeight: Math.max(currentLapLabel.implicitHeight, currentLapValue.implicitHeight)

                        StyledText {
                            id: currentLapLabel
                            anchors.left: parent.left
                            anchors.baseline: currentLapValue.baseline
                            text: I18n.trFor("dmsClock", "Current lap")
                            color: lapsCard.mutedColor
                            font.pixelSize: Theme.fontSizeSmall
                        }

                        LapTime {
                            id: currentLapValue
                            anchors.left: currentLapLabel.right
                            anchors.leftMargin: Theme.spacingS
                            anchors.verticalCenter: parent.verticalCenter
                            duration: root.currentLapSplitMs
                            font.weight: Theme.fontWeightMedium
                            color: lapsCard.accentColor
                        }
                    }

                    Item { Layout.fillWidth: true }

                    DActionButton {
                        tooltipText: I18n.trFor("dmsClock", "Copy laps")
                        iconName: "content_copy"
                        onClicked: root.daemon?.dispatch({ type: "stopwatchCopyLaps" })
                    }
                }

                Row {
                    Layout.fillWidth: true

                    StyledText {
                        width: parent.width * 0.24
                        text: I18n.trFor("dmsClock", "Lap")
                        font.pixelSize: Theme.fontSizeSmall
                        color: lapsCard.mutedColor
                    }

                    StyledText {
                        width: parent.width * 0.38
                        text: I18n.trFor("dmsClock", "Split")
                        horizontalAlignment: Text.AlignRight
                        font.pixelSize: Theme.fontSizeSmall
                        color: lapsCard.mutedColor
                    }

                    StyledText {
                        width: parent.width * 0.38
                        text: I18n.trFor("dmsClock", "Total")
                        horizontalAlignment: Text.AlignRight
                        font.pixelSize: Theme.fontSizeSmall
                        color: lapsCard.mutedColor
                    }
                }

                Rectangle {
                    Layout.fillWidth: true
                    implicitHeight: 1
                    color: Theme.outlineVariant
                }

                ListView {
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    implicitHeight: Math.min(count * Theme.buttonHeightS, 240)
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    model: root.lapCount
                    onCountChanged: positionViewAtBeginning()

                    delegate: Row {
                        id: lapRow
                        required property int index
                        readonly property var lap: root.laps[root.lapCount - index - 1]
                        width: ListView.view.width
                        height: Math.max(Theme.buttonHeightS, Math.min(Theme.buttonHeightM, ListView.view.height / Math.min(6, Math.max(1, root.lapCount))))

                        StyledText {
                            width: parent.width * 0.24
                            anchors.verticalCenter: parent.verticalCenter
                            text: String(lapRow.lap?.index ?? "").padStart(2, "0")
                            font.pixelSize: Theme.fontSizeMedium
                            color: lapsCard.mutedColor
                        }

                        LapTime {
                            width: parent.width * 0.38
                            anchors.verticalCenter: parent.verticalCenter
                            duration: lapRow.lap?.splitMs ?? 0
                            color: lapsCard.contentColor
                        }

                        LapTime {
                            width: parent.width * 0.38
                            anchors.verticalCenter: parent.verticalCenter
                            duration: lapRow.lap?.totalMs ?? 0
                            color: lapsCard.mutedColor
                        }
                    }
                }
            }
        }
    }
}
