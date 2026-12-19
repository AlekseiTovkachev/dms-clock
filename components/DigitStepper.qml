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

    signal stepped(int delta)
    signal committed(int nextValue)
    signal accepted()

    width: 76

    function focusInput() {
        input.forceActiveFocus();
        input.selectAll();
    }

    function formatValue(v) {
        const clamped = Math.max(minimum, Math.min(maximum, Math.floor(v)));
        return zeroPad && clamped < 10 ? "0" + clamped : String(clamped);
    }

    function applyStep(delta) {
        if (controlled) {
            stepped(delta);
        } else {
            const span = maximum - minimum + 1;
            value = minimum + (((value - minimum + delta) % span) + span) % span;
        }
        input.text = formatValue(value);
        if (input.activeFocus)
            input.selectAll();
    }

    function commitValue(nextValue) {
        if (controlled)
            committed(nextValue);
        else
            value = nextValue;
    }

    onValueChanged: {
        if (!input.activeFocus)
            input.text = formatValue(value);
    }
    onZeroPadChanged: {
        if (!input.activeFocus)
            input.text = formatValue(value);
    }

    DActionButton {
        anchors.horizontalCenter: parent.horizontalCenter
        iconName: "keyboard_arrow_up"
        tooltipText: I18n.trFor("dmsClock", "Increase %1").arg(root.unit)
        onClicked: root.applyStep(1)
    }

    TextInput {
        id: input
        width: parent.width
        text: root.formatValue(root.value)
        horizontalAlignment: TextInput.AlignHCenter
        color: activeFocus ? Theme.primary : Theme.surfaceText
        selectionColor: Theme.secondaryContainer
        selectedTextColor: Theme.onSecondaryContainer
        font.family: Theme.fontFamily
        font.pixelSize: 44
        font.weight: Theme.fontWeightMedium
        font.features: ({ "tnum": 1 })
        maximumLength: 2
        inputMethodHints: Qt.ImhDigitsOnly
        validator: IntValidator { bottom: root.minimum; top: root.maximum }
        Accessible.name: root.unit

        onActiveFocusChanged: {
            if (activeFocus) {
                selectAll();
            } else {
                const parsed = Number(text);
                const clamped = isFinite(parsed)
                    ? Math.max(root.minimum, Math.min(root.maximum, Math.floor(parsed)))
                    : root.value;
                root.commitValue(clamped);
                text = root.formatValue(clamped);
            }
        }
        onTextEdited: {
            const parsed = Number(text);
            if (!isFinite(parsed))
                return;
            if (parsed > root.maximum) {
                text = String(root.maximum);
                root.commitValue(root.maximum);
            } else if (parsed >= root.minimum) {
                root.commitValue(Math.floor(parsed));
            }
        }
        onAccepted: root.accepted()
        Keys.onUpPressed: root.applyStep(1)
        Keys.onDownPressed: root.applyStep(-1)
        TapHandler { onTapped: { input.forceActiveFocus(); input.selectAll(); } }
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
