import QtQuick
import qs.Common
import qs.DCommon.Widgets
import "../engine/timeInput.mjs" as TimeInputMod

Column {
    id: root

    required property string unit
    property int value: 0
    property int minimum: 0
    property int maximum: 59
    property bool zeroPad: true
    property bool controlled: false
    property var nextStepper: null
    property var previousStepper: null

    // External controller mode (used by AlarmView for shared HMM/HHMM stream state)
    property bool externalMode: false
    property string externalText: ""
    property bool externalInvalid: false

    signal stepped(int delta)
    signal committed(int nextValue)
    signal accepted()
    signal keyTriggered(string key)
    signal fieldFocused()

    property var _seg: TimeInputMod.createSegmentState({
        value: value,
        minimum: minimum,
        maximum: maximum,
        zeroPad: zeroPad
    })
    property bool _updatingFromSeg: false

    readonly property bool invalid: externalMode ? externalInvalid : (_seg?.invalid === true)
    readonly property string displayText: externalMode
        ? externalText
        : TimeInputMod.getSegmentDisplayText(_seg)

    width: 76

    function _syncSegBounds() {
        if (externalMode || _updatingFromSeg)
            return;
        _seg = TimeInputMod.createSegmentState({
            value: value,
            minimum: minimum,
            maximum: maximum,
            zeroPad: zeroPad
        });
    }

    onValueChanged: {
        if (!externalMode && !_updatingFromSeg && _seg.value !== value)
            _syncSegBounds();
    }
    onMinimumChanged: _syncSegBounds()
    onMaximumChanged: _syncSegBounds()
    onZeroPadChanged: _syncSegBounds()

    function focusInput(autoAdvanced) {
        if (!externalMode)
            _seg = TimeInputMod.focusSegment(_seg, autoAdvanced === true);
        field.forceActiveFocus();
    }

    function resetError() {
        if (!externalMode)
            _syncSegBounds();
    }

    function _applySegResult(res, isDigitKey) {
        _seg = res.state;
        if (res.committedValue !== null) {
            _updatingFromSeg = true;
            try {
                if (controlled)
                    committed(res.committedValue);
                else
                    value = res.committedValue;
            } finally {
                _updatingFromSeg = false;
            }
        }
        if (res.move === "next" && nextStepper && typeof nextStepper.focusInput === "function")
            nextStepper.focusInput(isDigitKey === true);
        else if (res.move === "previous" && previousStepper && typeof previousStepper.focusInput === "function")
            previousStepper.focusInput(false);
        if (res.accepted)
            accepted();
    }

    function applyStep(delta) {
        if (externalMode) {
            stepped(delta);
            return;
        }
        const res = TimeInputMod.stepSegment(_seg, delta);
        _applySegResult(res, false);
    }

    function _mapKey(event) {
        if (event.text.length === 1 && event.text >= "0" && event.text <= "9")
            return event.text;
        if (event.key >= Qt.Key_0 && event.key <= Qt.Key_9)
            return String(event.key - Qt.Key_0);
        switch (event.key) {
        case Qt.Key_Colon: return ":";
        case Qt.Key_Right: return "Right";
        case Qt.Key_Left: return "Left";
        case Qt.Key_Backspace: return "Backspace";
        case Qt.Key_Delete: return "Delete";
        case Qt.Key_Return:
        case Qt.Key_Enter: return "Enter";
        default: return "";
        }
    }

    DActionButton {
        anchors.horizontalCenter: parent.horizontalCenter
        iconName: "keyboard_arrow_up"
        tooltipText: I18n.trFor("dmsClock", "Increase %1").arg(root.unit)
        onClicked: root.applyStep(1)
    }

    Rectangle {
        id: field
        width: parent.width
        height: digitText.implicitHeight + Theme.spacingXS
        radius: Theme.cornerRadiusM
        color: root.invalid
            ? Theme.withAlpha(Theme.error, 0.14)
            : activeFocus
                ? Theme.withAlpha(Theme.primary, 0.14)
                : hoverArea.containsMouse ? Theme.withAlpha(Theme.onSurface, 0.06) : "transparent"
        border.width: root.invalid || activeFocus ? 1.5 : 0
        border.color: root.invalid ? Theme.error : Theme.primary

        focus: true
        activeFocusOnTab: true
        Accessible.role: Accessible.SpinBox
        Accessible.name: root.unit
        Accessible.description: root.displayText

        onActiveFocusChanged: {
            if (activeFocus) {
                if (root.externalMode)
                    root.fieldFocused();
            } else if (!root.externalMode) {
                root._applySegResult(TimeInputMod.blurSegment(root._seg), false);
            }
        }

        StyledText {
            id: digitText
            anchors.centerIn: parent
            text: root.displayText
            color: root.invalid ? Theme.error : (field.activeFocus ? Theme.primary : Theme.surfaceText)
            font.family: Theme.fontFamily
            font.pixelSize: 44
            font.weight: Theme.fontWeightMedium
            font.features: ({ "tnum": 1 })
        }

        MouseArea {
            id: hoverArea
            anchors.fill: parent
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: root.focusInput(false)
        }

        WheelHandler {
            acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
            onWheel: event => {
                if (event.angleDelta.y > 0)
                    root.applyStep(1);
                else if (event.angleDelta.y < 0)
                    root.applyStep(-1);
                event.accepted = true;
            }
        }

        Keys.onPressed: event => {
            if (event.modifiers & (Qt.ControlModifier | Qt.AltModifier | Qt.MetaModifier))
                return;

            if (event.key === Qt.Key_Up) {
                root.applyStep(1);
                event.accepted = true;
                return;
            }
            if (event.key === Qt.Key_Down) {
                root.applyStep(-1);
                event.accepted = true;
                return;
            }

            const mapped = root._mapKey(event);
            if (!mapped)
                return;

            if (root.externalMode) {
                root.keyTriggered(mapped);
                event.accepted = true;
                return;
            }

            const isDigit = mapped.length === 1 && mapped >= "0" && mapped <= "9";
            const res = TimeInputMod.handleSegmentKey(
                root._seg,
                mapped,
                Boolean(root.nextStepper),
                Boolean(root.previousStepper)
            );
            root._applySegResult(res, isDigit);
            event.accepted = true;
        }
    }

    DActionButton {
        anchors.horizontalCenter: parent.horizontalCenter
        iconName: "keyboard_arrow_down"
        tooltipText: I18n.trFor("dmsClock", "Decrease %1").arg(root.unit)
        onClicked: root.applyStep(-1)
    }

    StyledText {
        anchors.horizontalCenter: parent.horizontalCenter
        text: root.unit
        color: Theme.surfaceVariantText
        font.pixelSize: Theme.fontSizeSmall
    }
}
