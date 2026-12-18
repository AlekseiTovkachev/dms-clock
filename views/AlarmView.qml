import QtQuick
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

    readonly property var weekdayChipModel: [
        { value: 1, label: I18n.trFor("dmsClock", "Mon") },
        { value: 2, label: I18n.trFor("dmsClock", "Tue") },
        { value: 3, label: I18n.trFor("dmsClock", "Wed") },
        { value: 4, label: I18n.trFor("dmsClock", "Thu") },
        { value: 5, label: I18n.trFor("dmsClock", "Fri") },
        { value: 6, label: I18n.trFor("dmsClock", "Sat") },
        { value: 0, label: I18n.trFor("dmsClock", "Sun") }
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

    readonly property var editorTimeFormatted: ClockEngineMod.formatAlarmTime(
        root.editorHour,
        root.editorMinute,
        root.use24Hour
    )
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
        if (editingAlarmId) {
            daemon.updateAlarm(
                editingAlarmId,
                editorHour,
                editorMinute,
                editorLabelField.text,
                editorWeekdays,
                true
            );
        } else {
            daemon.addAlarm(
                editorHour,
                editorMinute,
                editorLabelField.text,
                editorWeekdays,
                true
            );
        }
        closeEditor();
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

    function setEditorPeriod(pm) {
        const base = root.editorHour % 12;
        root.editorHour = pm ? (base + 12) : base;
    }

    function toggleEditorWeekday(dayValue, selected) {
        const next = [];
        const current = Array.isArray(root.editorWeekdays) ? root.editorWeekdays : [];
        for (let i = 0; i < current.length; i++) {
            if (current[i] !== dayValue)
                next.push(current[i]);
        }
        if (selected)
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

    onLiveChanged: {
        if (live)
            root.nowMs = Date.now();
    }

    Component.onCompleted: {
        root.nowMs = Date.now();
    }

    Timer {
        id: previewRefreshTimer
        interval: 15000
        repeat: true
        running: root.live
        onTriggered: root.nowMs = Date.now()
    }

    Column {
        id: mainColumn
        width: parent.width
        spacing: Theme.spacingM

        // 1. Header / Next Upcoming Alarm Summary Card
        DCard {
            id: headerCard
            width: parent.width
            implicitHeight: headerRow.implicitHeight + pad * 2
            pad: Theme.spacingM

            Item {
                id: headerRow
                width: parent.width
                implicitHeight: Math.max(headerLeftCol.implicitHeight, addAlarmBtn.implicitHeight)

                Column {
                    id: headerLeftCol
                    anchors.left: parent.left
                    anchors.right: addAlarmBtn.left
                    anchors.rightMargin: Theme.spacingM
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.spacingXXS

                    Row {
                        spacing: Theme.spacingXS

                        DIcon {
                            anchors.verticalCenter: parent.verticalCenter
                            name: "alarm"
                            size: Theme.iconSizeSmall
                            color: headerCard.accentColor
                        }

                        StyledText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: I18n.trFor("dmsClock", "Alarms")
                            font.pixelSize: Theme.fontSizeMedium
                            font.weight: Theme.fontWeightBold
                            color: headerCard.contentColor
                        }
                    }

                    StyledText {
                        width: parent.width
                        text: {
                            if (root.nextUpcoming && root.nextUpcomingPreview) {
                                const lbl = root.nextUpcoming.alarm.label;
                                const prefix = lbl ? (lbl + " · ") : "";
                                return I18n.trFor("dmsClock", "Next: %1%2").arg(prefix).arg(root.nextUpcomingPreview.summary);
                            }
                            return root.alarms.length === 0
                                ? I18n.trFor("dmsClock", "No alarms scheduled")
                                : I18n.trFor("dmsClock", "All alarms are off");
                        }
                        font.pixelSize: Theme.fontSizeSmall
                        color: root.nextUpcoming ? headerCard.accentColor : headerCard.mutedColor
                        elide: Text.ElideRight
                        maximumLineCount: 1
                    }
                }

                DButton {
                    id: addAlarmBtn
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    text: root.editorOpen ? I18n.trFor("dmsClock", "Cancel") : I18n.trFor("dmsClock", "Add Alarm")
                    iconName: root.editorOpen ? "close" : "add"
                    variant: root.editorOpen ? "outlined" : "filled"
                    buttonHeight: Theme.buttonHeightS
                    onClicked: {
                        if (root.editorOpen)
                            root.closeEditor();
                        else
                            root.openNewAlarmEditor();
                    }
                }
            }
        }

        // 2. Inline Alarm Creator / Editor Card (with native DTimePicker + exact 1-minute steppers)
        DCard {
            id: editorCard
            visible: root.editorOpen
            width: parent.width
            implicitHeight: visible ? editorCol.implicitHeight + pad * 2 : 0
            pad: Theme.spacingM

            Column {
                id: editorCol
                width: parent.width
                spacing: Theme.spacingM

                Item {
                    width: parent.width
                    height: Math.max(editorHeading.implicitHeight, dialBtn.implicitHeight)

                    StyledText {
                        id: editorHeading
                        anchors.left: parent.left
                        anchors.verticalCenter: parent.verticalCenter
                        text: root.editingAlarmId ? I18n.trFor("dmsClock", "Edit Alarm") : I18n.trFor("dmsClock", "New Alarm")
                        font.pixelSize: Theme.fontSizeMedium
                        font.weight: Theme.fontWeightBold
                        color: editorCard.contentColor
                    }

                    DButton {
                        id: dialBtn
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Clock Picker")
                        iconName: "schedule"
                        variant: "tonal"
                        buttonHeight: Theme.buttonHeightXS
                        onClicked: root.openNativeTimePicker()
                    }
                }

                // Time preview + exact 1-hour / 1-minute steppers (supplements DTimePicker's 5-min dial snap)
                StyledRect {
                    width: parent.width
                    implicitHeight: timeSelectorRow.implicitHeight + Theme.spacingM * 2
                    radius: Theme.cornerRadiusM
                    color: Theme.chipSurface
                    border.width: 1
                    border.color: Theme.outlineVariant

                    Flow {
                        id: timeSelectorRow
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.margins: Theme.spacingM
                        spacing: Theme.spacingM

                        // Clickable time display opens native DTimePicker
                        StyledButton {
                            id: timeDisplayBtn
                            implicitWidth: timeDisplayInner.implicitWidth + Theme.spacingM * 2
                            implicitHeight: Math.max(52, timeDisplayInner.implicitHeight + Theme.spacingS * 2)
                            radius: Theme.cornerRadiusM
                            color: Theme.primaryContainer
                            onClicked: root.openNativeTimePicker()

                            Row {
                                id: timeDisplayInner
                                anchors.centerIn: parent
                                spacing: Theme.spacingXS

                                NumericText {
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: root.editorTimeFormatted.timeDigits
                                    reserveText: "00:00"
                                    font.pixelSize: Theme.fontSizeXXLarge
                                    font.weight: Theme.fontWeightBold
                                    color: Theme.onPrimaryContainer
                                }

                                StyledText {
                                    id: periodTag
                                    visible: !root.use24Hour
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: root.editorTimeFormatted.period
                                    font.pixelSize: Theme.fontSizeMedium
                                    font.weight: Theme.fontWeightBold
                                    color: Theme.onPrimaryContainer
                                }
                            }
                        }

                        // Exact Hour Stepper
                        Column {
                            spacing: Theme.spacingXXS

                            StyledText {
                                anchors.horizontalCenter: parent.horizontalCenter
                                text: I18n.trFor("dmsClock", "Hour")
                                font.pixelSize: Theme.fontSizeXSmall
                                color: editorCard.mutedColor
                            }

                            DNumberStepper {
                                text: root.use24Hour ? root.pad2(root.editorDisplayHour) : String(root.editorDisplayHour)
                                onIncrement: function() { root.stepEditorHour(1); }
                                onDecrement: function() { root.stepEditorHour(-1); }
                            }
                        }

                        // Exact 1-Minute Stepper
                        Column {
                            spacing: Theme.spacingXXS

                            StyledText {
                                anchors.horizontalCenter: parent.horizontalCenter
                                text: I18n.trFor("dmsClock", "Minute (1m)")
                                font.pixelSize: Theme.fontSizeXSmall
                                color: editorCard.mutedColor
                            }

                            DNumberStepper {
                                text: root.pad2(root.editorMinute)
                                onIncrement: function() { root.stepEditorMinute(1); }
                                onDecrement: function() { root.stepEditorMinute(-1); }
                            }
                        }

                        // AM / PM toggle when in 12-hour format
                        Column {
                            visible: !root.use24Hour
                            spacing: Theme.spacingXXS

                            StyledText {
                                anchors.horizontalCenter: parent.horizontalCenter
                                text: I18n.trFor("dmsClock", "Period")
                                font.pixelSize: Theme.fontSizeXSmall
                                color: editorCard.mutedColor
                            }

                            Row {
                                spacing: Theme.spacingXXS

                                DButton {
                                    text: I18n.trFor("dmsClock", "AM")
                                    variant: !root.editorIsPm ? "filled" : "outlined"
                                    buttonHeight: Theme.buttonHeightXS
                                    onClicked: root.setEditorPeriod(false)
                                }

                                DButton {
                                    text: I18n.trFor("dmsClock", "PM")
                                    variant: root.editorIsPm ? "filled" : "outlined"
                                    buttonHeight: Theme.buttonHeightXS
                                    onClicked: root.setEditorPeriod(true)
                                }
                            }
                        }
                    }
                }

                // Optional label
                DTextField {
                    id: editorLabelField
                    width: parent.width
                    placeholderText: I18n.trFor("dmsClock", "Label (optional, e.g. Morning standup)")
                    showClearButton: true
                    onAccepted: root.saveEditor()
                }

                // Weekday repeat chips + quick shortcuts
                Column {
                    width: parent.width
                    spacing: Theme.spacingXS

                    Item {
                        width: parent.width
                        height: Math.max(repeatHeading.implicitHeight, repeatQuickRow.implicitHeight)

                        StyledText {
                            id: repeatHeading
                            anchors.left: parent.left
                            anchors.verticalCenter: parent.verticalCenter
                            text: I18n.trFor("dmsClock", "Repeat: %1").arg(ClockEngineMod.formatWeekdaySummary(root.editorWeekdays))
                            font.pixelSize: Theme.fontSizeSmall
                            font.weight: Theme.fontWeightMedium
                            color: editorCard.contentColor
                        }

                        Row {
                            id: repeatQuickRow
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.spacingXS

                            DButton {
                                text: I18n.trFor("dmsClock", "Once")
                                variant: root.editorWeekdays.length === 0 ? "tonal" : "text"
                                buttonHeight: Theme.buttonHeightXS
                                onClicked: root.editorWeekdays = []
                            }

                            DButton {
                                text: I18n.trFor("dmsClock", "Weekdays")
                                variant: ClockEngineMod.formatWeekdaySummary(root.editorWeekdays) === "Weekdays" ? "tonal" : "text"
                                buttonHeight: Theme.buttonHeightXS
                                onClicked: root.editorWeekdays = [1, 2, 3, 4, 5]
                            }

                            DButton {
                                text: I18n.trFor("dmsClock", "Daily")
                                variant: root.editorWeekdays.length === 7 ? "tonal" : "text"
                                buttonHeight: Theme.buttonHeightXS
                                onClicked: root.editorWeekdays = [0, 1, 2, 3, 4, 5, 6]
                            }
                        }
                    }

                    DFilterChips {
                        id: weekdayChips
                        width: parent.width
                        model: root.weekdayChipModel
                        multiSelect: true
                        selectedValues: root.editorWeekdays
                        showCheck: false
                        onSelectionToggled: (index, selected) => {
                            const entry = root.weekdayChipModel[index];
                            if (entry)
                                root.toggleEditorWeekday(entry.value, selected);
                        }
                    }
                }

                // Editor Save / Cancel footer
                Row {
                    anchors.right: parent.right
                    spacing: Theme.spacingS

                    DButton {
                        text: I18n.trFor("dmsClock", "Cancel")
                        variant: "outlined"
                        buttonHeight: Theme.buttonHeightS
                        onClicked: root.closeEditor()
                    }

                    DButton {
                        text: root.editingAlarmId ? I18n.trFor("dmsClock", "Save Changes") : I18n.trFor("dmsClock", "Create Alarm")
                        iconName: "check"
                        variant: "filled"
                        buttonHeight: Theme.buttonHeightS
                        onClicked: root.saveEditor()
                    }
                }
            }
        }

        // 3. Empty state when no alarms exist
        DCard {
            id: emptyCard
            visible: root.alarms.length === 0 && !root.editorOpen
            width: parent.width
            implicitHeight: visible ? emptyCol.implicitHeight + pad * 2 : 0
            pad: Theme.spacingXL

            Column {
                id: emptyCol
                width: parent.width
                spacing: Theme.spacingS

                DIcon {
                    anchors.horizontalCenter: parent.horizontalCenter
                    name: "alarm_add"
                    size: Theme.iconSizeLarge
                    color: emptyCard.mutedColor
                }

                StyledText {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", "No alarms yet")
                    font.pixelSize: Theme.fontSizeMedium
                    font.weight: Theme.fontWeightMedium
                    color: emptyCard.contentColor
                }

                StyledText {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", "Add an alarm with one-time or weekly schedules, snooze, and DND bypass.")
                    font.pixelSize: Theme.fontSizeSmall
                    color: emptyCard.mutedColor
                    horizontalAlignment: Text.AlignHCenter
                    width: Math.min(parent.width, 420)
                }
            }
        }

        // 4. Saved Alarms List
        Repeater {
            // Qt converts nested repeater data to QVariantList, losing JS array semantics.
            model: root.alarms.length

            DCard {
                id: alarmCard
                readonly property var modelData: root.alarms[index]
                required property int index

                readonly property var formattedTime: root.alarmTimeFormatted(modelData)
                readonly property var preview: root.alarmPreview(modelData, root.revision, root.nowMs, root.use24Hour)
                readonly property bool isRinging: root.isAlarmRinging(modelData.id, root.revision)
                readonly property bool isSnoozed: modelData.snoozeUntilMs !== null && modelData.snoozeUntilMs !== undefined
                readonly property bool isActiveVisual: modelData.enabled || isSnoozed || isRinging

                width: mainColumn.width
                implicitHeight: alarmRowItem.implicitHeight + pad * 2
                pad: Theme.spacingM

                Item {
                    id: alarmRowItem
                    width: parent.width
                    implicitHeight: Math.max(alarmInfoCol.implicitHeight, alarmControlsRow.implicitHeight)

                    Column {
                        id: alarmInfoCol
                        anchors.left: parent.left
                        anchors.right: alarmControlsRow.left
                        anchors.rightMargin: Theme.spacingM
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.spacingXXS

                        Row {
                            spacing: Theme.spacingS

                            Row {
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.spacingXXS
                                opacity: alarmCard.isActiveVisual ? 1.0 : 0.55

                                NumericText {
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: alarmCard.formattedTime.timeDigits
                                    reserveText: "00:00"
                                    font.pixelSize: Theme.fontSizeXXLarge
                                    font.weight: Theme.fontWeightBold
                                    color: alarmCard.contentColor
                                }

                                StyledText {
                                    visible: !root.use24Hour
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: alarmCard.formattedTime.period
                                    font.pixelSize: Theme.fontSizeSmall
                                    font.weight: Theme.fontWeightBold
                                    color: alarmCard.mutedColor
                                }
                            }

                            StyledText {
                                visible: Boolean(alarmCard.modelData.label)
                                anchors.verticalCenter: parent.verticalCenter
                                text: alarmCard.modelData.label || ""
                                font.pixelSize: Theme.fontSizeMedium
                                font.weight: Theme.fontWeightMedium
                                color: alarmCard.contentColor
                                opacity: alarmCard.isActiveVisual ? 1.0 : 0.65
                                elide: Text.ElideRight
                                maximumLineCount: 1
                                width: Math.min(implicitWidth, Math.max(80, alarmInfoCol.width - 150))
                            }

                            StyledRect {
                                visible: alarmCard.isRinging
                                anchors.verticalCenter: parent.verticalCenter
                                radius: Theme.cornerRadiusFull
                                color: Theme.errorContainer
                                implicitWidth: ringingTagText.implicitWidth + Theme.spacingS * 2
                                implicitHeight: ringingTagText.implicitHeight + Theme.spacingXXS * 2

                                StyledText {
                                    id: ringingTagText
                                    anchors.centerIn: parent
                                    text: I18n.trFor("dmsClock", "Ringing")
                                    font.pixelSize: Theme.fontSizeXSmall
                                    font.weight: Theme.fontWeightBold
                                    color: Theme.onErrorContainer
                                }
                            }
                        }

                        Flow {
                            width: parent.width
                            spacing: Theme.spacingS

                            StyledText {
                                text: root.alarmWeekdayText(alarmCard.modelData)
                                font.pixelSize: Theme.fontSizeSmall
                                font.weight: Theme.fontWeightMedium
                                color: alarmCard.mutedColor
                            }

                            StyledText {
                                visible: alarmCard.preview !== null
                                text: alarmCard.preview ? ("·  " + alarmCard.preview.summary) : ""
                                font.pixelSize: Theme.fontSizeSmall
                                font.weight: alarmCard.isSnoozed ? Theme.fontWeightMedium : Theme.fontWeight
                                color: alarmCard.isSnoozed ? Theme.tertiary : alarmCard.accentColor
                            }
                        }
                    }

                    Row {
                        id: alarmControlsRow
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.spacingXS

                        DButton {
                            visible: alarmCard.isSnoozed
                            anchors.verticalCenter: parent.verticalCenter
                            text: I18n.trFor("dmsClock", "Cancel Snooze")
                            variant: "tonal"
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: {
                                if (root.daemon)
                                    root.daemon.cancelAlarmSnooze(alarmCard.modelData.id);
                            }
                        }

                        DActionButton {
                            anchors.verticalCenter: parent.verticalCenter
                            iconName: "edit"
                            iconSize: Theme.iconSizeMedium
                            buttonSize: 34
                            tooltipText: I18n.trFor("dmsClock", "Edit alarm")
                            onClicked: root.openEditAlarmEditor(alarmCard.modelData)
                        }

                        DActionButton {
                            anchors.verticalCenter: parent.verticalCenter
                            iconName: "delete"
                            iconSize: Theme.iconSizeMedium
                            iconColor: Theme.error
                            buttonSize: 34
                            tooltipText: I18n.trFor("dmsClock", "Delete alarm")
                            onClicked: {
                                if (root.daemon)
                                    root.daemon.deleteAlarm(alarmCard.modelData.id);
                            }
                        }

                        DToggle {
                            anchors.verticalCenter: parent.verticalCenter
                            hideText: true
                            checked: alarmCard.modelData.enabled === true
                            onToggled: nextChecked => {
                                if (root.daemon)
                                    root.daemon.toggleAlarm(alarmCard.modelData.id, nextChecked);
                            }
                        }
                    }
                }
            }
        }
    }

    // Native DMS 2.x Material 3 Time Picker modal overlay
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
