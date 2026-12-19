import QtQuick
import QtQuick.Layouts
import Quickshell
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
    readonly property var alarms: { void revision; return daemon?.alarms ?? [] }
    readonly property var ringingAlerts: { void revision; return daemon?.ringingAlerts ?? [] }
    readonly property int firstDay: Qt.locale().firstDayOfWeek % 7
    readonly property var weekdayPillsModel: Array.from({ length: 7 }, (_, i) => {
        const value = (firstDay + i) % 7, locale = Qt.locale()
        return { value, shortLabel: locale.dayName(value, Locale.NarrowFormat), fullLabel: locale.dayName(value, Locale.LongFormat) }
    })
    readonly property var nextUpcoming: { void revision; return ClockEngineMod.getNextUpcomingAlarm(alarms, nowMs) }
    readonly property var nextUpcomingPreview: nextUpcoming?.alarm
        ? ClockEngineMod.formatNextRingPreview(nextUpcoming.alarm, nowMs, use24Hour, translate) : null
    readonly property bool editorIsPm: _inputView.isPm
    readonly property int editorDisplayHour: use24Hour ? editorHour : ((editorHour % 12) || 12)
    implicitHeight: Math.max(mainColumn.implicitHeight, timePicker.opened ? 580 : 0)

    function tr(s) { return I18n.trFor("dmsClock", s) }
    function translate(term) {
        const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(term)
        return day < 0 ? tr(term) : Qt.locale().dayName(day, Locale.ShortFormat)
    }

    onUse24HourChanged: _applyTimeInput(TimeInputMod.setAlarmInputFormat(_timeInput, use24Hour), false)
    onEditorHourChanged: if (!_syncingTimeInput) _timeInput = TimeInputMod.createAlarmInputState(editorHour, editorMinute, use24Hour)
    onEditorMinuteChanged: if (!_syncingTimeInput) _timeInput = TimeInputMod.createAlarmInputState(editorHour, editorMinute, use24Hour)

    function _applyTimeInput(nextState, syncFocus) {
        const prevField = _timeInput?.focusedField ?? "hour"
        _timeInput = nextState
        const view = TimeInputMod.getAlarmInputView(nextState)
        _syncingTimeInput = true
        try {
            if (editorHour !== view.hour24) editorHour = view.hour24
            if (editorMinute !== view.minute) editorMinute = view.minute
        } finally { _syncingTimeInput = false }
        if (syncFocus && nextState.focusedField !== prevField)
            (nextState.focusedField === "minute" ? editorMinuteStepper : editorHourStepper).focusInput(false)
    }

    function _handleAlarmStepperKey(key) {
        const res = TimeInputMod.handleAlarmKey(_timeInput, key)
        _applyTimeInput(res.state, true)
        if (res.accepted) saveEditor()
    }

    function isAlarmRinging(alarmId, rev) { void rev; return ringingAlerts.some(a => a?.sourceType === "alarm" && a.sourceId === alarmId) }

    function _openEditor(id, hour, minute, weekdays, label) {
        editingAlarmId = id
        _applyTimeInput(TimeInputMod.createAlarmInputState(hour, minute, use24Hour), false)
        editorWeekdays = weekdays; editorLabelField.text = label; editorOpen = true
        Qt.callLater(() => { if (root.editorOpen) editorHourStepper.focusInput(false) })
    }
    function openNewAlarmEditor() { _openEditor("", new Date(Date.now() + 3600000).getHours(), 0, [], "") }
    function openEditAlarmEditor(alarm) {
        if (alarm) _openEditor(alarm.id, alarm.hour, alarm.minute, Array.isArray(alarm.weekdays) ? alarm.weekdays.slice() : [], alarm.label || "")
    }
    function closeEditor() { if (timePicker.opened) timePicker.close(); editorOpen = false; editingAlarmId = "" }

    function saveEditor() {
        if (!daemon) return
        const view = TimeInputMod.getAlarmInputView(_timeInput)
        if (!view.valid) { _applyTimeInput(Object.assign({}, _timeInput, { submitAttempted: true }), false); return }
        daemon.saveAlarm({ id: editingAlarmId, hour: view.hour24, minute: view.minute, label: editorLabelField.text, weekdays: editorWeekdays, enabled: editingAlarmId ? undefined : true })
        closeEditor()
    }

    function deleteEditingAlarm() {
        if (!daemon || !editingAlarmId) return
        const targetId = editingAlarmId
        closeEditor(); daemon.deleteAlarm(targetId)
        undoDelete.alarmId = targetId; undoDelete.restart()
    }

    function toggleEditorWeekday(dayValue) {
        const current = Array.isArray(editorWeekdays) ? editorWeekdays : []
        editorWeekdays = current.includes(dayValue) ? current.filter(d => d !== dayValue) : current.concat([dayValue]).sort((a, b) => a - b)
    }

    function handleKeyEvent(event) {
        if (event.key !== Qt.Key_Escape) return false
        if (timePicker.opened) timePicker.close()
        else if (editorOpen) closeEditor()
        else return false
        event.accepted = true; return true
    }

    onLiveChanged: if (live) nowMs = Date.now()
    Component.onCompleted: nowMs = Date.now()
    SystemClock {
        enabled: root.live && root.visible
        precision: SystemClock.Minutes
        onEnabledChanged: if (enabled) root.nowMs = Date.now()
        onDateChanged: { const ms = date?.getTime(); if (Number.isFinite(ms)) root.nowMs = ms }
    }
    Timer { id: undoDelete; interval: 8000; property string alarmId }

    component AlarmStepper: DigitStepper {
        required property string field
        externalMode: true
        onStepped: delta => root._applyTimeInput(TimeInputMod.stepAlarmField(root._timeInput, field, delta), false)
        onKeyTriggered: key => root._handleAlarmStepperKey(key)
        onFieldFocused: if (root._timeInput.focusedField !== field) root._applyTimeInput(TimeInputMod.focusAlarmField(root._timeInput, field), false)
    }

    ColumnLayout {
        id: mainColumn
        anchors.fill: parent; spacing: Theme.spacingM

        DButton {
            visible: undoDelete.running && !root.editorOpen; Layout.alignment: Qt.AlignHCenter
            text: root.tr("Undo alarm deletion"); iconName: "undo"; variant: "text"
            onClicked: { root.daemon.dispatch({ type: "undoAlarmDelete", id: undoDelete.alarmId }); undoDelete.stop() }
        }

        // Inline Alarm Creator / Editor Card
        DCard {
            id: editorCard
            visible: root.editorOpen; Layout.fillWidth: true; Layout.fillHeight: !alarmsCard.visible
            implicitHeight: visible ? editorCol.implicitHeight + pad * 2 : 0; pad: Theme.spacingL

            Column {
                id: editorCol
                anchors.verticalCenter: parent.verticalCenter; width: parent.width; spacing: Theme.spacingL

                Row {
                    anchors.horizontalCenter: parent.horizontalCenter; spacing: Theme.spacingXS
                    AlarmStepper { id: editorHourStepper; field: "hour"; unit: root.tr("Hour"); externalText: root._inputView.hourText; externalInvalid: root._inputView.showHourError }
                    StyledText { text: ":"; anchors { verticalCenter: parent.verticalCenter; verticalCenterOffset: -implicitHeight / 4 } color: Theme.surfaceVariantText; font.pixelSize: Theme.fontSizeXXLarge }
                    AlarmStepper { id: editorMinuteStepper; field: "minute"; unit: root.tr("Minute"); externalText: root._inputView.minuteText; externalInvalid: root._inputView.showMinuteError }

                    Column {
                        visible: !root.use24Hour; anchors { verticalCenter: parent.verticalCenter; verticalCenterOffset: -Theme.spacingS }
                        leftPadding: Theme.spacingS; spacing: Theme.spacingXS
                        DButton { text: root.tr("AM"); variant: !root.editorIsPm ? "tonal" : "text"; buttonHeight: Theme.buttonHeightXS; onClicked: root._applyTimeInput(TimeInputMod.setAlarmInputPm(root._timeInput, false), false) }
                        DButton { text: root.tr("PM"); variant: root.editorIsPm ? "tonal" : "text"; buttonHeight: Theme.buttonHeightXS; onClicked: root._applyTimeInput(TimeInputMod.setAlarmInputPm(root._timeInput, true), false) }
                    }
                }

                StyledText { visible: root._inputView.errorMessage !== ""; anchors.horizontalCenter: parent.horizontalCenter; text: root.tr(root._inputView.errorMessage); font.pixelSize: Theme.fontSizeSmall; color: Theme.error }

                Row {
                    anchors.horizontalCenter: parent.horizontalCenter; spacing: Theme.spacingS
                    Repeater {
                        model: root.weekdayPillsModel
                        delegate: StyledButton {
                            id: dayPill; required property var modelData
                            readonly property bool selected: Array.isArray(root.editorWeekdays) && root.editorWeekdays.includes(modelData.value)
                            width: Theme.buttonHeightXS; height: Theme.buttonHeightXS; radius: Theme.cornerRadiusFull; color: selected ? Theme.primary : Theme.withAlpha(Theme.onSurface, 0.08)
                            Accessible.name: modelData.fullLabel; onClicked: root.toggleEditorWeekday(modelData.value)
                            StyledText { anchors.centerIn: parent; text: dayPill.modelData.shortLabel; font.pixelSize: Theme.fontSizeSmall; font.weight: dayPill.selected ? Theme.fontWeightBold : Theme.fontWeightMedium; color: dayPill.selected ? Theme.onPrimary : Theme.surfaceText }
                        }
                    }
                }

                Row {
                    width: Math.min(360, parent.width); anchors.horizontalCenter: parent.horizontalCenter; spacing: Theme.spacingS
                    DTextField { id: editorLabelField; width: parent.width - saveAlarmBtn.width - parent.spacing; placeholderText: root.tr("Label (optional)"); onAccepted: root.saveEditor() }
                    DButton { id: saveAlarmBtn; anchors.verticalCenter: parent.verticalCenter; text: root.tr("Save"); iconName: "check"; variant: "filled"; enabled: root._inputView.valid; onClicked: root.saveEditor() }
                }

                Row {
                    anchors.horizontalCenter: parent.horizontalCenter; spacing: Theme.spacingM
                    DButton { text: root.tr("Cancel"); variant: "text"; buttonHeight: Theme.buttonHeightS; onClicked: root.closeEditor() }
                    DButton { visible: root.editingAlarmId !== ""; text: root.tr("Delete"); variant: "text"; danger: true; buttonHeight: Theme.buttonHeightS; onClicked: root.deleteEditingAlarm() }
                }
            }

            DActionButton {
                anchors { right: parent.right; top: parent.top } iconName: "schedule"; tooltipText: root.tr("Clock dial")
                onClicked: { timePicker.hour = root.editorHour; timePicker.minute = root.editorMinute; timePicker.open() }
            }
        }

        // Empty State
        DCard {
            id: emptyCard
            visible: root.alarms.length === 0 && !root.editorOpen; Layout.fillWidth: true; Layout.fillHeight: true
            implicitHeight: visible ? emptyCol.implicitHeight + pad * 2 : 0; pad: Theme.spacingXL
            Column {
                id: emptyCol; anchors.verticalCenter: parent.verticalCenter; width: parent.width; spacing: Theme.spacingM
                DIcon { anchors.horizontalCenter: parent.horizontalCenter; name: "alarm"; size: Theme.iconSizeLarge; color: Theme.withAlpha(emptyCard.mutedColor, 0.7) }
                StyledText { anchors.horizontalCenter: parent.horizontalCenter; text: root.tr("No alarms"); font.pixelSize: Theme.fontSizeMedium; color: emptyCard.mutedColor }
                DButton { anchors.horizontalCenter: parent.horizontalCenter; text: root.tr("Add alarm"); iconName: "add"; variant: "filled"; buttonHeight: Theme.buttonHeightS; onClicked: root.openNewAlarmEditor() }
            }
        }

        // Saved Alarms Card
        DCard {
            id: alarmsCard
            visible: root.alarms.length > 0 && !root.editorOpen; Layout.fillWidth: true; Layout.fillHeight: true
            implicitHeight: visible ? alarmsContainer.implicitHeight + pad * 2 : 0; pad: Theme.spacingL

            ColumnLayout {
                id: alarmsContainer; anchors.fill: parent; spacing: Theme.spacingS

                RowLayout {
                    Layout.fillWidth: true; spacing: Theme.spacingS
                    StyledText {
                        Layout.fillWidth: true; textFormat: Text.PlainText; elide: Text.ElideRight; font.pixelSize: Theme.fontSizeSmall
                        text: root.nextUpcoming && root.nextUpcomingPreview
                            ? root.tr("Next: %1%2").arg(root.nextUpcoming.alarm.label ? root.nextUpcoming.alarm.label + "  ·  " : "").arg(root.nextUpcomingPreview.summary)
                            : root.tr("All alarms off")
                        font.weight: root.nextUpcoming ? Theme.fontWeightMedium : Theme.fontWeight
                        color: root.nextUpcoming ? alarmsCard.accentColor : alarmsCard.mutedColor
                    }
                    DButton { text: root.tr("Add alarm"); iconName: "add"; variant: "tonal"; buttonHeight: Theme.buttonHeightS; onClicked: root.openNewAlarmEditor() }
                }

                Rectangle { Layout.fillWidth: true; implicitHeight: 1; color: Theme.withAlpha(Theme.outlineVariant, 0.5) }

                DListView {
                    id: alarmsList
                    readonly property real rowHeight: Theme.buttonHeightM + Theme.spacingS
                    Layout.fillWidth: true; Layout.fillHeight: true; Layout.leftMargin: -Theme.spacingS; Layout.rightMargin: -Theme.spacingS
                    implicitHeight: Math.min(count * rowHeight, rowHeight * 5); clip: true; boundsBehavior: Flickable.StopAtBounds; model: root.alarms.length

                    delegate: Item {
                        id: alarmRow; required property int index
                        readonly property var alarm: root.alarms[index] ?? null
                        readonly property var formattedTime: alarm ? ClockEngineMod.formatAlarmTime(alarm.hour, alarm.minute, root.use24Hour) : ({ timeDigits: "00:00", period: "", displayTime: "00:00" })
                        readonly property var preview: { void root.revision; return alarm ? ClockEngineMod.formatNextRingPreview(alarm, root.nowMs, root.use24Hour, root.translate) : null }
                        readonly property bool isRinging: alarm ? root.isAlarmRinging(alarm.id, root.revision) : false
                        readonly property bool isSnoozed: alarm !== null && alarm.snoozeUntilMs != null
                        readonly property bool isActiveVisual: alarm !== null && (alarm.enabled || isSnoozed || isRinging)
                        width: ListView.view.width; height: alarmsList.rowHeight

                        Rectangle {
                            anchors { fill: parent; topMargin: 2; bottomMargin: 2 } radius: Theme.cornerRadiusS
                            border.width: rowClickArea.activeFocus ? 2 : 0; border.color: Theme.primary
                            color: rowClickArea.containsMouse || rowClickArea.activeFocus ? Theme.withAlpha(Theme.primary, 0.08) : "transparent"
                        }

                        MouseArea {
                            id: rowClickArea
                            anchors { left: parent.left; top: parent.top; bottom: parent.bottom; right: rowControls.left }
                            hoverEnabled: true; cursorShape: Qt.PointingHandCursor; activeFocusOnTab: true
                            Accessible.role: Accessible.Button
                            Accessible.name: root.tr("Edit alarm %1").arg(alarmRow.formattedTime.displayTime + " " + (alarmRow.alarm?.label ?? ""))
                            function editAlarm() { if (alarmRow.alarm) root.openEditAlarmEditor(alarmRow.alarm) }
                            Accessible.onPressAction: editAlarm(); Keys.onReturnPressed: editAlarm(); Keys.onEnterPressed: editAlarm(); Keys.onSpacePressed: editAlarm(); onClicked: editAlarm()
                            DIcon { visible: rowClickArea.containsMouse || rowClickArea.activeFocus; anchors { right: parent.right; verticalCenter: parent.verticalCenter } name: "edit"; color: Theme.primary; size: Theme.iconSizeSmall }
                        }

                        Column {
                            anchors { left: parent.left; leftMargin: Theme.spacingS; right: rowControls.left; rightMargin: Theme.spacingM + 16; verticalCenter: parent.verticalCenter }
                            spacing: 2

                            Row {
                                width: parent.width; spacing: 0
                                StyledText {
                                    id: alarmTimeDigits; text: alarmRow.formattedTime.timeDigits; font.pixelSize: Theme.fontSizeXXLarge; font.weight: Theme.fontWeightMedium
                                    font.features: ({ "tnum": 1 }); color: alarmRow.isRinging ? Theme.error : alarmsCard.contentColor; opacity: alarmRow.isActiveVisual ? 1.0 : 0.48
                                }
                                StyledText {
                                    id: alarmTimePeriod; visible: !root.use24Hour && alarmRow.formattedTime.period !== ""; anchors.baseline: alarmTimeDigits.baseline; leftPadding: 3
                                    text: alarmRow.formattedTime.period; font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium; color: alarmsCard.mutedColor; opacity: alarmRow.isActiveVisual ? 1.0 : 0.48
                                }
                                StyledText {
                                    visible: !!alarmRow.alarm?.label; anchors.baseline: alarmTimeDigits.baseline; leftPadding: Theme.spacingS
                                    width: Math.max(0, Math.min(implicitWidth, parent.width - alarmTimeDigits.implicitWidth - (alarmTimePeriod.visible ? alarmTimePeriod.implicitWidth : 0)))
                                    text: alarmRow.alarm?.label ?? ""; textFormat: Text.PlainText; font.pixelSize: Theme.fontSizeMedium; color: alarmsCard.mutedColor; opacity: alarmRow.isActiveVisual ? 1.0 : 0.65; elide: Text.ElideRight
                                }
                            }

                            Row {
                                width: parent.width; spacing: Theme.spacingXS
                                StyledText { text: alarmRow.alarm ? ClockEngineMod.formatWeekdaySummary(alarmRow.alarm.weekdays || [], root.translate, root.firstDay) : ""; font.pixelSize: Theme.fontSizeSmall; color: alarmsCard.mutedColor }
                                StyledText { visible: alarmRow.isRinging; text: "·  " + root.tr("Ringing"); font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium; color: Theme.error }
                                StyledText {
                                    visible: !alarmRow.isRinging && alarmRow.preview !== null; font.pixelSize: Theme.fontSizeSmall; elide: Text.ElideRight
                                    text: alarmRow.preview ? "·  " + (alarmRow.preview.isSnoozed ? alarmRow.preview.summary : alarmRow.preview.relativeLabel) : ""
                                    color: alarmRow.isSnoozed ? Theme.tertiary : alarmsCard.accentColor
                                }
                            }
                        }

                        Row {
                            id: rowControls; anchors { right: parent.right; rightMargin: Theme.spacingS; verticalCenter: parent.verticalCenter } spacing: Theme.spacingS
                            DButton {
                                visible: alarmRow.isSnoozed; anchors.verticalCenter: parent.verticalCenter; text: root.tr("Cancel snooze"); variant: "text"; buttonHeight: Theme.buttonHeightXS
                                onClicked: if (alarmRow.alarm) root.daemon?.dispatch({ type: "cancelAlarmSnooze", id: alarmRow.alarm.id })
                            }
                            DToggle {
                                Accessible.name: root.tr("Enable alarm %1").arg(alarmRow.formattedTime.displayTime)
                                anchors.verticalCenter: parent.verticalCenter; hideText: true; checked: alarmRow.alarm?.enabled === true
                                onToggled: nextChecked => { if (alarmRow.alarm) root.daemon?.toggleAlarm(alarmRow.alarm.id, nextChecked) }
                            }
                        }

                        Rectangle {
                            anchors { left: parent.left; leftMargin: Theme.spacingS; right: parent.right; rightMargin: Theme.spacingS; bottom: parent.bottom }
                            height: 1; color: Theme.withAlpha(Theme.outlineVariant, 0.45); visible: alarmRow.index < alarmsList.count - 1
                        }
                    }
                }
            }
        }
    }

    DTimePicker {
        id: timePicker; is24Hour: root.use24Hour
        title: root.tr(root.editingAlarmId ? "Edit alarm time" : "Set alarm time")
        onAccepted: (hour, minute) => root._applyTimeInput(TimeInputMod.createAlarmInputState(hour, minute, root.use24Hour), false)
    }
}
