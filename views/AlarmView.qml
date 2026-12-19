import QtQuick
import QtQuick.Layouts
import qs.Common
import qs.DCommon.Widgets
import "../components"
import "../engine/engine.mjs" as ClockEngineMod
import "../engine/timeInput.mjs" as TimeInputMod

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
    property var _timeInput: TimeInputMod.createAlarmInputState(7, 0, true)
    property bool _syncingTimeInput: false
    readonly property var _inputView: TimeInputMod.getAlarmInputView(_timeInput)

    readonly property int revision: daemon?.stateRevision ?? 0
    readonly property bool use24Hour: daemon ? daemon.use24HourClock : SettingsData.use24HourClock
    readonly property var alarms: {
        void revision;
        return daemon?.alarms ?? [];
    }
    readonly property var ringingAlerts: {
        void revision;
        return daemon?.ringingAlerts ?? [];
    }

    readonly property int firstDay: Qt.locale().firstDayOfWeek % 7
    readonly property var weekdayPillsModel: Array.from({ length: 7 }, (_, i) => {
        const value = (firstDay + i) % 7;
        const locale = Qt.locale();
        return { value, shortLabel: locale.dayName(value, Locale.NarrowFormat),
            fullLabel: locale.dayName(value, Locale.LongFormat) };
    })

    function translate(term) {
        const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(term);
        return day < 0 ? I18n.trFor("dmsClock", term) : Qt.locale().dayName(day, Locale.ShortFormat);
    }

    readonly property var nextUpcoming: {
        void revision;
        return ClockEngineMod.getNextUpcomingAlarm(root.alarms, root.nowMs);
    }

    readonly property var nextUpcomingPreview: nextUpcoming?.alarm
        ? ClockEngineMod.formatNextRingPreview(nextUpcoming.alarm, root.nowMs, root.use24Hour, root.translate)
        : null

    readonly property bool editorIsPm: root._inputView.isPm
    readonly property int editorDisplayHour: root.use24Hour
        ? root.editorHour
        : ((root.editorHour % 12) || 12)

    onUse24HourChanged: {
        _applyTimeInput(TimeInputMod.setAlarmInputFormat(root._timeInput, root.use24Hour), false);
    }
    onEditorHourChanged: {
        if (!_syncingTimeInput)
            _resetTimeInput(editorHour, editorMinute);
    }
    onEditorMinuteChanged: {
        if (!_syncingTimeInput)
            _resetTimeInput(editorHour, editorMinute);
    }

    function _resetTimeInput(hour24, minute) {
        const next = TimeInputMod.createAlarmInputState(hour24, minute, root.use24Hour);
        _timeInput = next;
    }

    function _applyTimeInput(nextState, syncFocus) {
        const prevField = root._timeInput?.focusedField ?? "hour";
        root._timeInput = nextState;
        const view = TimeInputMod.getAlarmInputView(nextState);
        root._syncingTimeInput = true;
        try {
            if (root.editorHour !== view.hour24)
                root.editorHour = view.hour24;
            if (root.editorMinute !== view.minute)
                root.editorMinute = view.minute;
        } finally {
            root._syncingTimeInput = false;
        }
        if (syncFocus && nextState.focusedField !== prevField) {
            if (nextState.focusedField === "minute")
                editorMinuteStepper.focusInput(false);
            else
                editorHourStepper.focusInput(false);
        }
    }

    function _handleAlarmStepperKey(key) {
        const res = TimeInputMod.handleAlarmKey(root._timeInput, key);
        _applyTimeInput(res.state, true);
        if (res.accepted)
            saveEditor();
    }

    implicitHeight: Math.max(mainColumn.implicitHeight, timePicker.opened ? 580 : 0)

    function isAlarmRinging(alarmId, rev) {
        void rev;
        return root.ringingAlerts.some(a => a && a.sourceType === "alarm" && a.sourceId === alarmId);
    }

    function openNewAlarmEditor() {
        editingAlarmId = "";
        const nextHour = new Date(Date.now() + 3600000).getHours();
        _applyTimeInput(TimeInputMod.createAlarmInputState(nextHour, 0, root.use24Hour), false);
        editorWeekdays = [];
        editorLabelField.text = "";
        editorOpen = true;
        Qt.callLater(() => { if (root.editorOpen) editorHourStepper.focusInput(false); });
    }

    function openEditAlarmEditor(alarm) {
        if (!alarm)
            return;
        editingAlarmId = alarm.id;
        _applyTimeInput(TimeInputMod.createAlarmInputState(alarm.hour, alarm.minute, root.use24Hour), false);
        editorWeekdays = Array.isArray(alarm.weekdays) ? alarm.weekdays.slice() : [];
        editorLabelField.text = alarm.label || "";
        editorOpen = true;
        Qt.callLater(() => { if (root.editorOpen) editorHourStepper.focusInput(false); });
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
        const view = TimeInputMod.getAlarmInputView(root._timeInput);
        if (!view.valid) {
            _applyTimeInput(Object.assign({}, root._timeInput, { submitAttempted: true }), false);
            return;
        }
        daemon.saveAlarm({
            id: editingAlarmId,
            hour: view.hour24,
            minute: view.minute,
            label: editorLabelField.text,
            weekdays: editorWeekdays,
            enabled: editingAlarmId ? undefined : true
        });
        closeEditor();
    }

    function deleteEditingAlarm() {
        if (!daemon || !editingAlarmId)
            return;
        const targetId = editingAlarmId;
        closeEditor();
        daemon.deleteAlarm(targetId);
        undoDelete.alarmId = targetId;
        undoDelete.restart();
    }

    function toggleEditorWeekday(dayValue) {
        const current = Array.isArray(root.editorWeekdays) ? root.editorWeekdays : [];
        const next = current.includes(dayValue)
            ? current.filter(d => d !== dayValue)
            : current.concat([dayValue]).sort((a, b) => a - b);
        root.editorWeekdays = next;
    }

    function handleKeyEvent(event) {
        if (event.key !== Qt.Key_Escape)
            return false;
        if (timePicker.opened) {
            timePicker.close();
            event.accepted = true;
            return true;
        }
        if (root.editorOpen) {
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

    Timer { id: undoDelete; interval: 8000; property string alarmId }

    ColumnLayout {
        id: mainColumn
        anchors.fill: parent
        spacing: Theme.spacingM

        DButton {
            visible: undoDelete.running && !root.editorOpen
            Layout.alignment: Qt.AlignHCenter
            text: I18n.trFor("dmsClock", "Undo alarm deletion")
            iconName: "undo"
            variant: "text"
            onClicked: {
                root.daemon.dispatch({ type: "undoAlarmDelete", id: undoDelete.alarmId });
                undoDelete.stop();
            }
        }

        // Inline Alarm Creator / Editor Card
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

                    DigitStepper {
                        id: editorHourStepper
                        unit: I18n.trFor("dmsClock", "Hour")
                        externalMode: true
                        externalText: root._inputView.hourText
                        externalInvalid: root._inputView.showHourError
                        onStepped: delta => root._applyTimeInput(TimeInputMod.stepAlarmField(root._timeInput, "hour", delta), false)
                        onKeyTriggered: key => root._handleAlarmStepperKey(key)
                        onFieldFocused: {
                            if (root._timeInput.focusedField !== "hour")
                                root._applyTimeInput(TimeInputMod.focusAlarmField(root._timeInput, "hour"), false);
                        }
                    }

                    StyledText {
                        text: ":"
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.verticalCenterOffset: -implicitHeight / 4
                        color: Theme.surfaceVariantText
                        font.pixelSize: 32
                    }

                    DigitStepper {
                        id: editorMinuteStepper
                        unit: I18n.trFor("dmsClock", "Minute")
                        externalMode: true
                        externalText: root._inputView.minuteText
                        externalInvalid: root._inputView.showMinuteError
                        onStepped: delta => root._applyTimeInput(TimeInputMod.stepAlarmField(root._timeInput, "minute", delta), false)
                        onKeyTriggered: key => root._handleAlarmStepperKey(key)
                        onFieldFocused: {
                            if (root._timeInput.focusedField !== "minute")
                                root._applyTimeInput(TimeInputMod.focusAlarmField(root._timeInput, "minute"), false);
                        }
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
                            onClicked: root._applyTimeInput(TimeInputMod.setAlarmInputPm(root._timeInput, false), false)
                        }

                        DButton {
                            text: I18n.trFor("dmsClock", "PM")
                            variant: root.editorIsPm ? "tonal" : "text"
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: root._applyTimeInput(TimeInputMod.setAlarmInputPm(root._timeInput, true), false)
                        }
                    }
                }

                StyledText {
                    visible: root._inputView.errorMessage !== ""
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", root._inputView.errorMessage)
                    font.pixelSize: Theme.fontSizeSmall
                    color: Theme.error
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
                            readonly property bool selected: Array.isArray(root.editorWeekdays) && root.editorWeekdays.includes(modelData.value)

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
                        enabled: root._inputView.valid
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
                onClicked: {
                    timePicker.hour = root.editorHour;
                    timePicker.minute = root.editorMinute;
                    timePicker.open();
                }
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

        // Unified Saved Alarms Card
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
                        textFormat: Text.PlainText
                        text: {
                            if (root.nextUpcoming && root.nextUpcomingPreview) {
                                const lbl = root.nextUpcoming.alarm.label;
                                return I18n.trFor("dmsClock", "Next: %1%2")
                                    .arg(lbl ? lbl + "  ·  " : "")
                                    .arg(root.nextUpcomingPreview.summary);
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
                        readonly property var formattedTime: alarm
                            ? ClockEngineMod.formatAlarmTime(alarm.hour, alarm.minute, root.use24Hour)
                            : ({ timeDigits: "00:00", period: "", displayTime: "00:00" })
                        readonly property var preview: {
                            void root.revision;
                            return alarm ? ClockEngineMod.formatNextRingPreview(alarm, root.nowMs, root.use24Hour, root.translate) : null;
                        }
                        readonly property bool isRinging: alarm ? root.isAlarmRinging(alarm.id, root.revision) : false
                        readonly property bool isSnoozed: alarm !== null && alarm.snoozeUntilMs != null
                        readonly property bool isActiveVisual: alarm !== null && (alarm.enabled || isSnoozed || isRinging)

                        width: ListView.view.width
                        height: 64

                        Rectangle {
                            anchors.fill: parent
                            anchors.topMargin: 2
                            anchors.bottomMargin: 2
                            radius: Theme.cornerRadiusS
                            border.width: rowClickArea.activeFocus ? 2 : 0
                            border.color: Theme.primary
                            color: rowClickArea.containsMouse || rowClickArea.activeFocus ? Theme.withAlpha(Theme.primary, 0.08) : "transparent"
                        }

                        MouseArea {
                            id: rowClickArea
                            anchors.left: parent.left
                            anchors.top: parent.top
                            anchors.bottom: parent.bottom
                            anchors.right: rowControls.left
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            activeFocusOnTab: true
                            Accessible.role: Accessible.Button
                            Accessible.name: I18n.trFor("dmsClock", "Edit alarm %1").arg(alarmRow.formattedTime.displayTime + " " + (alarmRow.alarm?.label ?? ""))
                            function editAlarm() { if (alarmRow.alarm) root.openEditAlarmEditor(alarmRow.alarm); }
                            Accessible.onPressAction: editAlarm()
                            Keys.onReturnPressed: editAlarm()
                            Keys.onEnterPressed: editAlarm()
                            Keys.onSpacePressed: editAlarm()
                            onClicked: editAlarm()
                            DIcon {
                                visible: rowClickArea.containsMouse || rowClickArea.activeFocus
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                name: "edit"
                                color: Theme.primary
                                size: 16
                            }
                        }

                        Column {
                            anchors.left: parent.left
                            anchors.leftMargin: Theme.spacingS
                            anchors.right: rowControls.left
                            anchors.rightMargin: Theme.spacingM + 16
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
                                    id: alarmTimePeriod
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
                                    visible: !!alarmRow.alarm?.label
                                    anchors.baseline: alarmTimeDigits.baseline
                                    leftPadding: Theme.spacingS
                                    width: Math.max(0, Math.min(implicitWidth, parent.width - alarmTimeDigits.implicitWidth - (alarmTimePeriod.visible ? alarmTimePeriod.implicitWidth : 0)))
                                    text: alarmRow.alarm?.label ?? ""
                                    textFormat: Text.PlainText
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
                                    text: alarmRow.alarm ? ClockEngineMod.formatWeekdaySummary(alarmRow.alarm.weekdays || [], root.translate, root.firstDay) : ""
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
                                        ? "·  " + (alarmRow.preview.isSnoozed ? alarmRow.preview.summary : alarmRow.preview.relativeLabel)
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
                                onClicked: if (alarmRow.alarm) root.daemon?.dispatch({ type: "cancelAlarmSnooze", id: alarmRow.alarm.id })
                            }

                            DToggle {
                                Accessible.name: I18n.trFor("dmsClock", "Enable alarm %1").arg(alarmRow.formattedTime.displayTime)
                                anchors.verticalCenter: parent.verticalCenter
                                hideText: true
                                checked: alarmRow.alarm?.enabled === true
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

    DTimePicker {
        id: timePicker
        is24Hour: root.use24Hour
        title: root.editingAlarmId ? I18n.trFor("dmsClock", "Edit alarm time") : I18n.trFor("dmsClock", "Set alarm time")
        onAccepted: (hour, minute) => {
            root._applyTimeInput(TimeInputMod.createAlarmInputState(hour, minute, root.use24Hour), false);
        }
    }
}
