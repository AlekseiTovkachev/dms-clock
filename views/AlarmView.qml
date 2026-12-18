import QtQuick
import QtQuick.Layouts
import qs.Common
import qs.DCommon.Widgets
import "../engine/engine.mjs" as ClockEngineMod

Item {
    id: root

    property var daemon: null
    property bool live: false

    property real nowMs: Date.now()
    property bool editorOpen: false
    property string editingAlarmId: ""
    property int editorHour: 7
    property int editorMinute: 0
    property var editorWeekdays: []

    readonly property int revision: daemon ? daemon.stateRevision : 0
    readonly property bool use24Hour: daemon ? daemon.use24HourClock : SettingsData.use24HourClock
    readonly property var alarms: {
        const _rev = revision;
        return daemon && Array.isArray(daemon.alarms) ? daemon.alarms : [];
    }
    readonly property var ringingAlerts: {
        const _rev = revision;
        return daemon && Array.isArray(daemon.ringingAlerts) ? daemon.ringingAlerts : [];
    }

    readonly property var weekdayPillsModel: [
        { value: 1, shortLabel: I18n.trFor("dmsClock", "M"), fullLabel: I18n.trFor("dmsClock", "Monday") },
        { value: 2, shortLabel: I18n.trFor("dmsClock", "T"), fullLabel: I18n.trFor("dmsClock", "Tuesday") },
        { value: 3, shortLabel: I18n.trFor("dmsClock", "W"), fullLabel: I18n.trFor("dmsClock", "Wednesday") },
        { value: 4, shortLabel: I18n.trFor("dmsClock", "T"), fullLabel: I18n.trFor("dmsClock", "Thursday") },
        { value: 5, shortLabel: I18n.trFor("dmsClock", "F"), fullLabel: I18n.trFor("dmsClock", "Friday") },
        { value: 6, shortLabel: I18n.trFor("dmsClock", "S"), fullLabel: I18n.trFor("dmsClock", "Saturday") },
        { value: 0, shortLabel: I18n.trFor("dmsClock", "S"), fullLabel: I18n.trFor("dmsClock", "Sunday") }
    ]

    readonly property var nextUpcoming: {
        const _rev = revision;
        const ts = root.nowMs;
        if (daemon && typeof daemon.getNextUpcomingAlarm === "function")
            return daemon.getNextUpcomingAlarm(ts);
        return ClockEngineMod.getNextUpcomingAlarm(root.alarms, ts);
    }

    readonly property var nextUpcomingPreview: {
        const _rev = revision;
        const _24h = root.use24Hour;
        const ts = root.nowMs;
        if (!nextUpcoming || !nextUpcoming.alarm)
            return null;
        return ClockEngineMod.formatNextRingPreview(nextUpcoming.alarm, ts, _24h);
    }

    readonly property bool editorIsPm: root.editorHour >= 12
    readonly property int editorDisplayHour: root.use24Hour
        ? root.editorHour
        : ((root.editorHour % 12) === 0 ? 12 : (root.editorHour % 12))

    implicitHeight: Math.max(mainColumn.implicitHeight, timePicker.opened ? 580 : 0)

    function pad2(n) {
        const v = Math.max(0, Math.floor(n));
        return v < 10 ? "0" + v : String(v);
    }

    function isAlarmRinging(alarmId, rev) {
        void rev;
        const list = root.ringingAlerts;
        for (let i = 0; i < list.length; i++) {
            const alert = list[i];
            if (alert && alert.sourceType === "alarm" && alert.sourceId === alarmId)
                return true;
        }
        return false;
    }

    function alarmTimeFormatted(alarm) {
        if (!alarm)
            return { timeDigits: "00:00", period: "", displayTime: "00:00" };
        return ClockEngineMod.formatAlarmTime(alarm.hour, alarm.minute, root.use24Hour);
    }

    function alarmPreview(alarm, rev, ts, is24h) {
        void rev;
        if (!alarm)
            return null;
        return ClockEngineMod.formatNextRingPreview(alarm, ts, is24h);
    }

    function alarmWeekdayText(alarm) {
        if (!alarm)
            return "";
        return ClockEngineMod.formatWeekdaySummary(alarm.weekdays || []);
    }

    function hasWeekday(dayValue) {
        const current = Array.isArray(root.editorWeekdays) ? root.editorWeekdays : [];
        return current.indexOf(dayValue) !== -1;
    }

    function openNewAlarmEditor() {
        const nextDefault = new Date(Date.now() + 60 * 60 * 1000);
        editingAlarmId = "";
        editorHour = nextDefault.getHours();
        editorMinute = 0;
        editorWeekdays = [];
        editorLabelField.text = "";
        editorOpen = true;
    }

    function openEditAlarmEditor(alarm) {
        if (!alarm)
            return;
        editingAlarmId = alarm.id;
        editorHour = alarm.hour;
        editorMinute = alarm.minute;
        editorWeekdays = Array.isArray(alarm.weekdays) ? alarm.weekdays.slice() : [];
        editorLabelField.text = alarm.label || "";
        editorOpen = true;
    }

    function closeEditor() {
        if (timePicker.opened)
            timePicker.close();
        editorOpen = false;
        editingAlarmId = "";
    }

    function saveEditor() {
        if (!daemon)
            return;
        daemon.saveAlarm({
            id: editingAlarmId,
            hour: editorHour,
            minute: editorMinute,
            label: editorLabelField.text,
            weekdays: editorWeekdays,
            enabled: true
        });
        closeEditor();
    }

    function deleteEditingAlarm() {
        if (!daemon || !editingAlarmId)
            return;
        const targetId = editingAlarmId;
        closeEditor();
        daemon.deleteAlarm(targetId);
    }

    function openNativeTimePicker() {
        timePicker.hour = root.editorHour;
        timePicker.minute = root.editorMinute;
        timePicker.open();
    }

    function stepEditorHour(delta) {
        root.editorHour = (root.editorHour + delta + 24) % 24;
    }

    function stepEditorMinute(delta) {
        root.editorMinute = (root.editorMinute + delta + 60) % 60;
    }

    function setEditorHourFromDisplay(displayVal) {
        if (root.use24Hour) {
            root.editorHour = Math.max(0, Math.min(23, displayVal));
        } else {
            const clamped = Math.max(1, Math.min(12, displayVal));
            const base = clamped % 12;
            root.editorHour = root.editorIsPm ? (base + 12) : base;
        }
    }

    function setEditorPeriod(pm) {
        const base = root.editorHour % 12;
        root.editorHour = pm ? (base + 12) : base;
    }

    function toggleEditorWeekday(dayValue) {
        const current = Array.isArray(root.editorWeekdays) ? root.editorWeekdays : [];
        const exists = current.indexOf(dayValue) !== -1;
        const next = [];
        for (let i = 0; i < current.length; i++) {
            if (current[i] !== dayValue)
                next.push(current[i]);
        }
        if (!exists)
            next.push(dayValue);
        next.sort((a, b) => a - b);
        root.editorWeekdays = next;
    }

    function handleKeyEvent(event) {
        if (timePicker.opened && event.key === Qt.Key_Escape) {
            timePicker.close();
            event.accepted = true;
            return true;
        }
        if (root.editorOpen && event.key === Qt.Key_Escape) {
            root.closeEditor();
            event.accepted = true;
            return true;
        }
        return false;
    }

    onLiveChanged: if (live) root.nowMs = Date.now()
    Component.onCompleted: root.nowMs = Date.now()

    Timer {
        interval: 15000
        repeat: true
        running: root.live && root.visible
        onTriggered: root.nowMs = Date.now()
    }

    component TimePart: Column {
        id: part
        required property string unit
        required property int value
        property int minimum: 0
        property int maximum: 59
        property bool zeroPad: true
        signal stepped(int delta)
        signal committed(int val)

        width: 76

        DActionButton {
            anchors.horizontalCenter: parent.horizontalCenter
            iconName: "keyboard_arrow_up"
            tooltipText: I18n.trFor("dmsClock", "Increase %1").arg(part.unit)
            onClicked: part.stepped(1)
        }

        TextInput {
            id: input
            width: parent.width
            text: part.zeroPad ? root.pad2(part.value) : String(part.value)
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
            validator: IntValidator { bottom: part.minimum; top: part.maximum }
            Accessible.name: part.unit

            Connections {
                target: part
                function onValueChanged() {
                    if (!input.activeFocus) {
                        input.text = part.zeroPad ? root.pad2(part.value) : String(part.value);
                    }
                }
            }

            onActiveFocusChanged: {
                if (activeFocus) {
                    selectAll();
                } else {
                    const parsed = Number(text);
                    const clamped = isFinite(parsed) ? Math.max(part.minimum, Math.min(part.maximum, Math.floor(parsed))) : part.value;
                    part.committed(clamped);
                    text = part.zeroPad ? root.pad2(clamped) : String(clamped);
                }
            }
            onTextEdited: {
                const parsed = Number(text);
                if (isFinite(parsed) && parsed >= part.minimum && parsed <= part.maximum) {
                    part.committed(Math.floor(parsed));
                }
            }
            onAccepted: root.saveEditor()
            Keys.onUpPressed: part.stepped(1)
            Keys.onDownPressed: part.stepped(-1)
            TapHandler { onTapped: { input.forceActiveFocus(); input.selectAll(); } }
        }

        DActionButton {
            anchors.horizontalCenter: parent.horizontalCenter
            iconName: "keyboard_arrow_down"
            tooltipText: I18n.trFor("dmsClock", "Decrease %1").arg(part.unit)
            onClicked: part.stepped(-1)
        }

        StyledText {
            anchors.horizontalCenter: parent.horizontalCenter
            text: part.unit
            color: Theme.surfaceVariantText
            font.pixelSize: Theme.fontSizeSmall
        }
    }

    ColumnLayout {
        id: mainColumn
        anchors.fill: parent
        spacing: Theme.spacingM

        // Inline Alarm Creator / Editor Card (matches TimerView's clean numeric picker)
        DCard {
            id: editorCard
            visible: root.editorOpen
            Layout.fillWidth: true
            Layout.fillHeight: !alarmsCard.visible
            implicitHeight: visible ? editorCol.implicitHeight + pad * 2 : 0
            pad: Theme.spacingL

            Column {
                id: editorCol
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                spacing: Theme.spacingL

                Row {
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingXS

                    TimePart {
                        unit: I18n.trFor("dmsClock", "Hour")
                        value: root.editorDisplayHour
                        minimum: root.use24Hour ? 0 : 1
                        maximum: root.use24Hour ? 23 : 12
                        zeroPad: root.use24Hour
                        onStepped: delta => root.stepEditorHour(delta)
                        onCommitted: val => root.setEditorHourFromDisplay(val)
                    }

                    StyledText {
                        text: ":"
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.verticalCenterOffset: -implicitHeight / 4
                        color: Theme.surfaceVariantText
                        font.pixelSize: 32
                    }

                    TimePart {
                        unit: I18n.trFor("dmsClock", "Minute")
                        value: root.editorMinute
                        minimum: 0
                        maximum: 59
                        zeroPad: true
                        onStepped: delta => root.stepEditorMinute(delta)
                        onCommitted: val => { root.editorMinute = val; }
                    }

                    Column {
                        visible: !root.use24Hour
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.verticalCenterOffset: -Theme.spacingS
                        leftPadding: Theme.spacingS
                        spacing: Theme.spacingXS

                        DButton {
                            text: I18n.trFor("dmsClock", "AM")
                            variant: !root.editorIsPm ? "tonal" : "text"
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: root.setEditorPeriod(false)
                        }

                        DButton {
                            text: I18n.trFor("dmsClock", "PM")
                            variant: root.editorIsPm ? "tonal" : "text"
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: root.setEditorPeriod(true)
                        }
                    }
                }

                // Compact circular weekday repeat toggles
                Row {
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingS

                    Repeater {
                        model: root.weekdayPillsModel

                        delegate: StyledButton {
                            id: dayPill
                            required property var modelData
                            readonly property bool selected: root.hasWeekday(modelData.value)

                            width: 34
                            height: 34
                            radius: 17
                            color: selected ? Theme.primary : Theme.withAlpha(Theme.onSurface, 0.08)
                            Accessible.name: modelData.fullLabel
                            onClicked: root.toggleEditorWeekday(modelData.value)

                            StyledText {
                                anchors.centerIn: parent
                                text: dayPill.modelData.shortLabel
                                font.pixelSize: Theme.fontSizeSmall
                                font.weight: dayPill.selected ? Theme.fontWeightBold : Theme.fontWeightMedium
                                color: dayPill.selected ? Theme.onPrimary : Theme.surfaceText
                            }
                        }
                    }
                }

                Row {
                    width: Math.min(360, parent.width)
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingS

                    DTextField {
                        id: editorLabelField
                        width: parent.width - saveAlarmBtn.width - parent.spacing
                        placeholderText: I18n.trFor("dmsClock", "Label (optional)")
                        onAccepted: root.saveEditor()
                    }

                    DButton {
                        id: saveAlarmBtn
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Save")
                        iconName: "check"
                        variant: "filled"
                        onClicked: root.saveEditor()
                    }
                }

                Row {
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingM

                    DButton {
                        text: I18n.trFor("dmsClock", "Cancel")
                        variant: "text"
                        buttonHeight: Theme.buttonHeightS
                        onClicked: root.closeEditor()
                    }

                    DButton {
                        visible: root.editingAlarmId !== ""
                        text: I18n.trFor("dmsClock", "Delete")
                        variant: "text"
                        danger: true
                        buttonHeight: Theme.buttonHeightS
                        onClicked: root.deleteEditingAlarm()
                    }
                }
            }

            DActionButton {
                anchors.right: parent.right
                anchors.top: parent.top
                iconName: "schedule"
                tooltipText: I18n.trFor("dmsClock", "Clock dial")
                onClicked: root.openNativeTimePicker()
            }
        }

        // Calm Empty State when no alarms exist and editor is closed
        DCard {
            id: emptyCard
            visible: root.alarms.length === 0 && !root.editorOpen
            Layout.fillWidth: true
            Layout.fillHeight: true
            implicitHeight: visible ? emptyCol.implicitHeight + pad * 2 : 0
            pad: Theme.spacingXL

            Column {
                id: emptyCol
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                spacing: Theme.spacingM

                DIcon {
                    anchors.horizontalCenter: parent.horizontalCenter
                    name: "alarm"
                    size: 40
                    color: Theme.withAlpha(emptyCard.mutedColor, 0.7)
                }

                StyledText {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", "No alarms")
                    font.pixelSize: Theme.fontSizeMedium
                    color: emptyCard.mutedColor
                }

                DButton {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", "Add alarm")
                    iconName: "add"
                    variant: "filled"
                    buttonHeight: 44
                    onClicked: root.openNewAlarmEditor()
                }
            }
        }

        // Unified Saved Alarms Card (click any row to edit/delete; only toggle lives on the row)
        DCard {
            id: alarmsCard
            visible: root.alarms.length > 0 && !root.editorOpen
            Layout.fillWidth: true
            Layout.fillHeight: true
            implicitHeight: visible ? alarmsContainer.implicitHeight + pad * 2 : 0
            pad: Theme.spacingL

            ColumnLayout {
                id: alarmsContainer
                anchors.fill: parent
                spacing: Theme.spacingS

                RowLayout {
                    Layout.fillWidth: true
                    spacing: Theme.spacingS

                    StyledText {
                        Layout.fillWidth: true
                        text: {
                            if (root.nextUpcoming && root.nextUpcomingPreview) {
                                const lbl = root.nextUpcoming.alarm.label;
                                const prefix = lbl ? (lbl + "  ·  ") : "";
                                return I18n.trFor("dmsClock", "Next: %1%2").arg(prefix).arg(root.nextUpcomingPreview.summary);
                            }
                            return I18n.trFor("dmsClock", "All alarms off");
                        }
                        font.pixelSize: Theme.fontSizeSmall
                        font.weight: root.nextUpcoming ? Theme.fontWeightMedium : Theme.fontWeight
                        color: root.nextUpcoming ? alarmsCard.accentColor : alarmsCard.mutedColor
                        elide: Text.ElideRight
                    }

                    DButton {
                        text: I18n.trFor("dmsClock", "Add alarm")
                        iconName: "add"
                        variant: "tonal"
                        buttonHeight: Theme.buttonHeightS
                        onClicked: root.openNewAlarmEditor()
                    }
                }

                Rectangle {
                    Layout.fillWidth: true
                    implicitHeight: 1
                    color: Theme.withAlpha(Theme.outlineVariant, 0.5)
                }

                ListView {
                    id: alarmsList
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    Layout.leftMargin: -Theme.spacingS
                    Layout.rightMargin: -Theme.spacingS
                    implicitHeight: Math.min(count * 64, 320)
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    model: root.alarms.length

                    delegate: Item {
                        id: alarmRow
                        required property int index
                        readonly property var alarm: root.alarms[index] ?? null
                        readonly property var formattedTime: root.alarmTimeFormatted(alarm)
                        readonly property var preview: root.alarmPreview(alarm, root.revision, root.nowMs, root.use24Hour)
                        readonly property bool isRinging: alarm ? root.isAlarmRinging(alarm.id, root.revision) : false
                        readonly property bool isSnoozed: alarm !== null && alarm.snoozeUntilMs !== null && alarm.snoozeUntilMs !== undefined
                        readonly property bool isActiveVisual: alarm !== null && (alarm.enabled || isSnoozed || isRinging)

                        width: ListView.view.width
                        height: 64

                        Rectangle {
                            anchors.fill: parent
                            anchors.topMargin: 2
                            anchors.bottomMargin: 2
                            radius: Theme.cornerRadiusS
                            color: rowClickArea.containsMouse ? Theme.withAlpha(Theme.primary, 0.08) : "transparent"
                        }

                        MouseArea {
                            id: rowClickArea
                            anchors.left: parent.left
                            anchors.top: parent.top
                            anchors.bottom: parent.bottom
                            anchors.right: rowControls.left
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: if (alarmRow.alarm) root.openEditAlarmEditor(alarmRow.alarm)
                        }

                        Column {
                            anchors.left: parent.left
                            anchors.leftMargin: Theme.spacingS
                            anchors.right: rowControls.left
                            anchors.rightMargin: Theme.spacingM
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: 2

                            Row {
                                width: parent.width
                                spacing: 0

                                StyledText {
                                    id: alarmTimeDigits
                                    text: alarmRow.formattedTime.timeDigits
                                    font.pixelSize: 26
                                    font.weight: Theme.fontWeightMedium
                                    font.features: ({ "tnum": 1 })
                                    color: alarmRow.isRinging ? Theme.error : alarmsCard.contentColor
                                    opacity: alarmRow.isActiveVisual ? 1.0 : 0.48
                                }

                                StyledText {
                                    visible: !root.use24Hour && alarmRow.formattedTime.period !== ""
                                    anchors.baseline: alarmTimeDigits.baseline
                                    leftPadding: 3
                                    text: alarmRow.formattedTime.period
                                    font.pixelSize: Theme.fontSizeSmall
                                    font.weight: Theme.fontWeightMedium
                                    color: alarmsCard.mutedColor
                                    opacity: alarmRow.isActiveVisual ? 1.0 : 0.48
                                }

                                StyledText {
                                    visible: alarmRow.alarm && Boolean(alarmRow.alarm.label)
                                    anchors.baseline: alarmTimeDigits.baseline
                                    leftPadding: Theme.spacingS
                                    width: Math.min(implicitWidth, Math.max(60, parent.width - alarmTimeDigits.implicitWidth - 40))
                                    text: alarmRow.alarm ? (alarmRow.alarm.label || "") : ""
                                    font.pixelSize: Theme.fontSizeMedium
                                    color: alarmsCard.mutedColor
                                    opacity: alarmRow.isActiveVisual ? 1.0 : 0.65
                                    elide: Text.ElideRight
                                }
                            }

                            Row {
                                width: parent.width
                                spacing: Theme.spacingXS

                                StyledText {
                                    text: root.alarmWeekdayText(alarmRow.alarm)
                                    font.pixelSize: Theme.fontSizeSmall
                                    color: alarmsCard.mutedColor
                                }

                                StyledText {
                                    visible: alarmRow.isRinging
                                    text: "·  " + I18n.trFor("dmsClock", "Ringing")
                                    font.pixelSize: Theme.fontSizeSmall
                                    font.weight: Theme.fontWeightMedium
                                    color: Theme.error
                                }

                                StyledText {
                                    visible: !alarmRow.isRinging && alarmRow.preview !== null
                                    text: alarmRow.preview
                                        ? ("·  " + (alarmRow.preview.isSnoozed ? alarmRow.preview.summary : alarmRow.preview.relativeLabel))
                                        : ""
                                    font.pixelSize: Theme.fontSizeSmall
                                    color: alarmRow.isSnoozed ? Theme.tertiary : alarmsCard.accentColor
                                    elide: Text.ElideRight
                                }
                            }
                        }

                        Row {
                            id: rowControls
                            anchors.right: parent.right
                            anchors.rightMargin: Theme.spacingS
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.spacingS

                            DButton {
                                visible: alarmRow.isSnoozed
                                anchors.verticalCenter: parent.verticalCenter
                                text: I18n.trFor("dmsClock", "Cancel snooze")
                                variant: "text"
                                buttonHeight: Theme.buttonHeightXS
                                onClicked: if (alarmRow.alarm) root.daemon?.cancelAlarmSnooze(alarmRow.alarm.id)
                            }

                            DToggle {
                                anchors.verticalCenter: parent.verticalCenter
                                hideText: true
                                checked: alarmRow.alarm !== null && alarmRow.alarm.enabled === true
                                onToggled: nextChecked => {
                                    if (alarmRow.alarm)
                                        root.daemon?.toggleAlarm(alarmRow.alarm.id, nextChecked);
                                }
                            }
                        }

                        Rectangle {
                            anchors.left: parent.left
                            anchors.leftMargin: Theme.spacingS
                            anchors.right: parent.right
                            anchors.rightMargin: Theme.spacingS
                            anchors.bottom: parent.bottom
                            height: 1
                            color: Theme.withAlpha(Theme.outlineVariant, 0.45)
                            visible: alarmRow.index < alarmsList.count - 1
                        }
                    }
                }
            }
        }
    }

    // Native DMS 2.x Material 3 Time Picker modal overlay (optional dial button in editor)
    DTimePicker {
        id: timePicker
        is24Hour: root.use24Hour
        title: root.editingAlarmId ? I18n.trFor("dmsClock", "Edit alarm time") : I18n.trFor("dmsClock", "Set alarm time")
        onAccepted: (hour, minute) => {
            root.editorHour = hour;
            root.editorMinute = minute;
        }
    }
}
