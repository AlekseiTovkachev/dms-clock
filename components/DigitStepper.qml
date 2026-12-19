import QtQuick
import qs.Common
import qs.DCommon.Widgets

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

    signal stepped(int delta)
    signal committed(int nextValue)
    signal accepted()

    property string _buffer: ""
    readonly property string displayText: _buffer.length > 0
        ? (zeroPad ? "0" + _buffer : _buffer)
        : formatValue(value)

    width: 76

    function focusInput() {
        _buffer = "";
        field.forceActiveFocus();
    }

    function formatValue(v) {
        const clamped = Math.max(minimum, Math.min(maximum, Math.floor(v)));
        return zeroPad && clamped < 10 ? "0" + clamped : String(clamped);
    }

    function applyStep(delta) {
        _buffer = "";
        if (controlled) {
            stepped(delta);
        } else {
            const span = maximum - minimum + 1;
            value = minimum + (((value - minimum + delta) % span) + span) % span;
        }
    }

    function commitValue(nextValue) {
        const clamped = Math.max(minimum, Math.min(maximum, Math.floor(nextValue)));
        if (controlled)
            committed(clamped);
        else
            value = clamped;
    }

    function flushBuffer() {
        if (_buffer.length === 0)
            return;
        const parsed = parseInt(_buffer, 10);
        _buffer = "";
        if (isFinite(parsed))
            commitValue(parsed);
    }

    function handleDigit(digitChar) {
        const d = parseInt(digitChar, 10);
        if (!isFinite(d))
            return;

        if (_buffer.length === 0) {
            if (d * 10 > maximum) {
                _buffer = "";
                commitValue(d);
                if (nextStepper && typeof nextStepper.focusInput === "function")
                    nextStepper.focusInput();
            } else {
                _buffer = digitChar;
                if (d >= minimum)
                    commitValue(d);
            }
            return;
        }

        const combined = parseInt(_buffer + digitChar, 10);
        _buffer = "";
        commitValue(combined);
        if (nextStepper && typeof nextStepper.focusInput === "function")
            nextStepper.focusInput();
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
        color: activeFocus
            ? Theme.withAlpha(Theme.primary, 0.14)
            : hoverArea.containsMouse ? Theme.withAlpha(Theme.onSurface, 0.06) : "transparent"
        border.width: activeFocus ? 1.5 : 0
        border.color: Theme.primary

        focus: true
        activeFocusOnTab: true
        Accessible.role: Accessible.SpinBox
        Accessible.name: root.unit
        Accessible.description: root.displayText

        onActiveFocusChanged: {
            if (activeFocus)
                root._buffer = "";
            else
                root.flushBuffer();
        }

        StyledText {
            id: digitText
            anchors.centerIn: parent
            text: root.displayText
            color: field.activeFocus ? Theme.primary : Theme.surfaceText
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
            onClicked: root.focusInput()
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

            if (event.text.length === 1 && event.text >= "0" && event.text <= "9") {
                root.handleDigit(event.text);
                event.accepted = true;
                return;
            }

            switch (event.key) {
            case Qt.Key_Up:
                root.applyStep(1);
                event.accepted = true;
                return;
            case Qt.Key_Down:
                root.applyStep(-1);
                event.accepted = true;
                return;
            case Qt.Key_Right:
            case Qt.Key_Colon:
                if (root.nextStepper && typeof root.nextStepper.focusInput === "function") {
                    root.flushBuffer();
                    root.nextStepper.focusInput();
                    event.accepted = true;
                }
                return;
            case Qt.Key_Left:
                if (root.previousStepper && typeof root.previousStepper.focusInput === "function") {
                    root.flushBuffer();
                    root.previousStepper.focusInput();
                    event.accepted = true;
                }
                return;
            case Qt.Key_Backspace:
            case Qt.Key_Delete:
                if (root._buffer.length > 0) {
                    root._buffer = "";
                    root.commitValue(root.minimum);
                } else if (root.value !== root.minimum) {
                    root.commitValue(root.minimum);
                } else if (root.previousStepper && typeof root.previousStepper.focusInput === "function") {
                    root.previousStepper.focusInput();
                }
                event.accepted = true;
                return;
            case Qt.Key_Return:
            case Qt.Key_Enter:
                root.flushBuffer();
                root.accepted();
                event.accepted = true;
                return;
            }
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
