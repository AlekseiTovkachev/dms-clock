import QtQuick
import QtQuick.Layouts
import qs.Common
import qs.DCommon.Common as DC
import qs.DCommon.Widgets
import "../components"
import "../engine/engine.mjs" as ClockEngineMod

Item {
    id: root
    property var daemon: null
    property bool live: false

    readonly property var timers: daemon?.timers ?? []
    readonly property var presets: daemon?.timerPresets ?? []
    readonly property int revision: daemon?.stateRevision ?? 0
    readonly property real nowMs: daemon ? daemon.nowMs : Date.now()
    readonly property bool overtimeEnabled: daemon?.settings?.timerOvertimeEnabled !== false

    property bool addingTimer: false
    readonly property bool showCreator: timers.length === 0 || addingTimer
    readonly property int customTotalMs: (hours.value * 3600 + minutes.value * 60 + seconds.value) * 1000
    readonly property bool hasInvalidInput: hours.invalid || minutes.invalid || seconds.invalid

    property bool managingPresets: false
    property bool presetEditorOpen: false
    property string editingPresetId: ""
    readonly property var parsedPresetDurationMs: ClockEngineMod.parseTimerDurationMs(presetDurationField.text)
    property real frameTime: Date.now()
    implicitHeight: mainColumn.implicitHeight

    function tr(s) { return I18n.trFor("dmsClock", s) }

    function closeCreator() {
        addingTimer = false; managingPresets = false; presetEditorOpen = false
        editingPresetId = ""; customLabelField.text = ""
        hours.resetError(); minutes.resetError(); seconds.resetError()
    }

    function handleKeyEvent(event) {
        if (event.key !== Qt.Key_Escape) return false
        if (presetEditorOpen) { presetEditorOpen = false; editingPresetId = "" }
        else if (managingPresets) managingPresets = false
        else if (addingTimer) closeCreator()
        else return false
        event.accepted = true; return true
    }

    function openPresetEditor(preset) {
        editingPresetId = preset?.id ?? ""
        presetLabelField.text = preset?.label ?? ""
        presetDurationField.text = preset ? ClockEngineMod.formatTimerDuration(preset.durationMs, preset.durationMs >= 3600000) : "03:00"
        presetEditorOpen = true
    }

    function savePresetEditor() {
        if (!daemon || !parsedPresetDurationMs) return
        daemon.dispatch(editingPresetId
            ? { type: "updateTimerPreset", id: editingPresetId, label: presetLabelField.text, durationMs: parsedPresetDurationMs }
            : { type: "addTimerPreset", label: presetLabelField.text, durationMs: parsedPresetDurationMs })
        presetEditorOpen = false; editingPresetId = ""
    }

    function startCustomTimer() {
        if (!daemon || customTotalMs <= 0 || hasInvalidInput) return
        daemon.startTimer(customTotalMs, customLabelField.text); closeCreator()
    }

    function timerDisplayText(timer, rev) {
        void rev
        if (!timer) return "00:00"
        if (timer.status === "ringing")
            return overtimeEnabled ? ClockEngineMod.formatOvertimeDuration(ClockEngineMod.getTimerOvertimeMs(timer, nowMs, true)) : "00:00"
        return ClockEngineMod.formatTimerDuration(ClockEngineMod.getTimerRemainingMs(timer, nowMs), timer.durationMs >= 3600000)
    }

    // Sample the same deadline as the daemon, without easing each tick separately.
    FrameAnimation {
        id: frames
        running: root.live && root.visible && !DC.Style.reduceMotion
                 && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None
                 && root.timers.some(t => t.status === "running")
        onTriggered: root.frameTime = Date.now()
    }

    function timerProgressValue(timer) {
        if (!timer) return 0
        if (timer.status === "ringing") return 1
        return ClockEngineMod.getTimerProgress(timer, timer.status === "running" && frames.running ? Math.max(nowMs, frameTime) : nowMs)
    }

    component Separator: StyledText {
        text: ":"; anchors.verticalCenter: parent.verticalCenter; anchors.verticalCenterOffset: -implicitHeight / 4
        color: Theme.surfaceVariantText; font.pixelSize: Theme.fontSizeXXLarge
    }

    ColumnLayout {
        id: mainColumn
        anchors.fill: parent
        spacing: Theme.spacingM

        DCard {
            id: creatorCard
            Layout.fillHeight: true; Layout.fillWidth: true
            visible: root.showCreator
            implicitHeight: creator.implicitHeight + pad * 2
            pad: Theme.spacingL

            Column {
                id: creator
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width; spacing: Theme.spacingL

                Row {
                    visible: !root.managingPresets; anchors.horizontalCenter: parent.horizontalCenter
                    DigitStepper { id: hours; unit: root.tr("Hours"); maximum: 99; nextStepper: minutes; onAccepted: root.startCustomTimer() }
                    Separator {}
                    DigitStepper { id: minutes; unit: root.tr("Minutes"); value: 5; previousStepper: hours; nextStepper: seconds; onAccepted: root.startCustomTimer() }
                    Separator {}
                    DigitStepper { id: seconds; unit: root.tr("Seconds"); previousStepper: minutes; onAccepted: root.startCustomTimer() }
                }

                StyledText {
                    visible: !root.managingPresets && root.hasInvalidInput; anchors.horizontalCenter: parent.horizontalCenter
                    text: root.tr("Minutes and seconds must be 00–59"); font.pixelSize: Theme.fontSizeSmall; color: Theme.error
                }

                Row {
                    visible: !root.managingPresets; width: Math.min(360, parent.width); anchors.horizontalCenter: parent.horizontalCenter; spacing: Theme.spacingS
                    DTextField { id: customLabelField; width: parent.width - startButton.width - parent.spacing; placeholderText: root.tr("Label (optional)"); onAccepted: root.startCustomTimer() }
                    DButton { id: startButton; anchors.verticalCenter: parent.verticalCenter; text: root.tr("Start"); iconName: "play_arrow"; variant: "filled"; enabled: root.customTotalMs > 0 && !root.hasInvalidInput; onClicked: root.startCustomTimer() }
                }

                Row {
                    visible: root.managingPresets; anchors.horizontalCenter: parent.horizontalCenter; spacing: Theme.spacingM
                    DButton { text: root.tr("Add preset"); iconName: "add"; variant: "tonal"; enabled: !root.presetEditorOpen; onClicked: root.openPresetEditor(null) }
                    DButton { text: root.tr("Done"); variant: "text"; onClicked: { root.managingPresets = false; root.presetEditorOpen = false } }
                }

                Flow {
                    anchors.horizontalCenter: parent.horizontalCenter
                    width: {
                        let total = root.managingPresets ? 0 : manageButton.width
                        for (let i = 0; i < chips.count; i++) { const c = chips.itemAt(i); if (c) total += c.width + (total ? spacing : 0) }
                        return Math.min(parent.width, Math.ceil(total))
                    }
                    spacing: Theme.spacingS

                    Repeater {
                        id: chips
                        model: root.presets.length
                        Item {
                            id: presetChipItem
                            required property int index
                            readonly property var modelData: root.presets[index]
                            readonly property string chipLabel: modelData.label || ClockEngineMod.formatPresetDuration(modelData.durationMs)
                            width: root.managingPresets ? manageChipRow.implicitWidth + Theme.spacingS * 2 : Math.min(220, presetBtn.implicitWidth)
                            height: Theme.buttonHeightS

                            DButton {
                                id: presetBtn; width: parent.width; visible: !root.managingPresets; text: presetChipItem.chipLabel; variant: "tonal"; buttonHeight: Theme.buttonHeightS
                                onClicked: if (root.daemon) { root.daemon.dispatch({ type: "startTimerFromPreset", presetId: presetChipItem.modelData.id }); root.closeCreator() }
                            }

                            StyledRect {
                                visible: root.managingPresets; anchors.fill: parent; radius: Theme.cornerRadiusM; color: Theme.chipSurface; border.width: 1; border.color: Theme.outlineVariant
                                Row {
                                    id: manageChipRow; anchors.centerIn: parent; spacing: Theme.spacingXS
                                    StyledText {
                                        anchors.verticalCenter: parent.verticalCenter; width: Math.min(150, implicitWidth); elide: Text.ElideRight; textFormat: Text.PlainText
                                        text: presetChipItem.chipLabel; font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium; color: Theme.surfaceText
                                    }
                                    DActionButton { anchors.verticalCenter: parent.verticalCenter; iconName: "edit"; iconSize: Theme.iconSizeSmall; buttonSize: Theme.buttonHeightXXS; tooltipText: root.tr("Edit preset"); onClicked: root.openPresetEditor(presetChipItem.modelData) }
                                    DActionButton { anchors.verticalCenter: parent.verticalCenter; iconName: "close"; iconSize: Theme.iconSizeSmall; iconColor: Theme.error; buttonSize: Theme.buttonHeightXXS; tooltipText: root.tr("Delete preset"); onClicked: root.daemon?.dispatch({ type: "deleteTimerPreset", id: presetChipItem.modelData.id }) }
                                }
                            }
                        }
                    }

                    DActionButton { id: manageButton; visible: !root.managingPresets; iconName: "tune"; buttonSize: Theme.buttonHeightS; tooltipText: root.tr("Manage presets"); onClicked: root.managingPresets = true }
                }

                // Inline Add/Edit Preset Editor
                StyledRect {
                    visible: root.presetEditorOpen; width: parent.width; implicitHeight: editorCol.implicitHeight + Theme.spacingM * 2
                    radius: Theme.cornerRadiusM; color: Theme.chipSurface; border.width: 1; border.color: Theme.outlineVariant

                    Column {
                        id: editorCol
                        anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: Theme.spacingM }
                        spacing: Theme.spacingS
                        StyledText { text: root.tr(root.editingPresetId ? "Edit Quick Preset" : "New Quick Preset"); font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightBold; color: Theme.surfaceText }
                        Flow {
                            width: parent.width; spacing: Theme.spacingS
                            DTextField { id: presetLabelField; width: Math.max(100, (parent.width - (parent.width > 440 ? 180 : parent.spacing)) / 2); placeholderText: root.tr("Label (optional)"); outlined: true; onAccepted: root.savePresetEditor() }
                            DTextField { id: presetDurationField; width: presetLabelField.width; text: "05:00"; placeholderText: root.tr("05:00 or 1h30m"); outlined: true; isError: text.trim().length > 0 && !root.parsedPresetDurationMs; onAccepted: root.savePresetEditor() }
                            DButton { text: root.tr("Save"); variant: "filled"; buttonHeight: Theme.buttonHeightS; enabled: root.parsedPresetDurationMs !== null; onClicked: root.savePresetEditor() }
                            DButton { text: root.tr("Cancel"); variant: "text"; buttonHeight: Theme.buttonHeightS; onClicked: { root.presetEditorOpen = false; root.editingPresetId = "" } }
                        }
                    }
                }
            }
        }

        DButton {
            visible: root.timers.length > 0 && root.addingTimer && !root.managingPresets; Layout.alignment: Qt.AlignHCenter
            text: root.tr("Cancel"); variant: "text"; buttonHeight: Theme.buttonHeightS; onClicked: root.closeCreator()
        }

        GridLayout {
            id: timersGrid
            Layout.fillHeight: true; Layout.fillWidth: true; visible: root.timers.length > 0
            columns: root.timers.length > 1 && width >= 580 ? 2 : 1; columnSpacing: Theme.spacingM; rowSpacing: Theme.spacingM

            Repeater {
                model: root.timers.length
                DCard {
                    id: timerCard
                    required property int index
                    readonly property var modelData: root.timers[index]
                    readonly property bool isRinging: modelData.status === "ringing"
                    readonly property bool isRunning: modelData.status === "running"
                    readonly property bool isPaused: modelData.status === "paused"

                    Layout.fillWidth: true; Layout.fillHeight: true; Layout.preferredWidth: 1
                    implicitHeight: timerCardCol.implicitHeight + pad * 2; pad: Theme.spacingL
                    border.color: isRinging ? Theme.error : Theme.outlineVariant

                    Column {
                        id: timerCardCol
                        anchors.verticalCenter: parent.verticalCenter; width: parent.width; spacing: Theme.spacingL

                        CountdownRing {
                            anchors.horizontalCenter: parent.horizontalCenter
                            width: Math.min(parent.width, root.timers.length === 1 ? 216 : 166)
                            value: root.timerProgressValue(timerCard.modelData)
                            ringColor: timerCard.isRinging ? Theme.error : timerCard.isPaused ? Theme.secondary : Theme.primary
                            title: timerCard.modelData.label || ClockEngineMod.formatPresetDuration(timerCard.modelData.durationMs)
                            titleColor: timerCard.mutedColor
                            readout: root.timerDisplayText(timerCard.modelData, root.revision)
                            readoutColor: timerCard.isRinging ? Theme.error : timerCard.contentColor
                            statusText: timerCard.isPaused ? root.tr("Paused") : timerCard.isRinging ? root.tr("Ringing") : ""
                        }

                        Item {
                            width: parent.width; height: primary.height
                            DActionButton {
                                anchors { verticalCenter: parent.verticalCenter; right: primary.left; rightMargin: Theme.spacingM }
                                iconName: "restart_alt"; tooltipText: root.tr("Reset timer"); buttonSize: Theme.buttonHeightS
                                enabled: timerCard.isRunning || timerCard.isPaused
                                onClicked: root.daemon?.dispatch({ type: "resetTimer", id: timerCard.modelData.id })
                            }
                            DButton {
                                id: primary; anchors.horizontalCenter: parent.horizontalCenter
                                text: root.tr(timerCard.isRinging ? "Dismiss" : timerCard.isRunning ? "Pause" : timerCard.isPaused ? "Resume" : "Start")
                                iconName: timerCard.isRinging ? "notifications_off" : timerCard.isRunning ? "pause" : "play_arrow"
                                variant: "filled"; danger: timerCard.isRinging; buttonHeight: Theme.buttonHeightS
                                onClicked: root.daemon?.dispatch({ type: timerCard.isRinging ? "resetTimer" : timerCard.isRunning ? "pauseTimer" : "resumeTimer", id: timerCard.modelData.id })
                            }
                            DButton {
                                anchors { verticalCenter: parent.verticalCenter; left: primary.right; leftMargin: Theme.spacingS }
                                text: root.tr("+1 min"); variant: "text"; buttonHeight: Theme.buttonHeightS
                                onClicked: root.daemon?.dispatch({ type: "addTimerMinute", id: timerCard.modelData.id })
                            }
                        }
                    }

                    DActionButton {
                        anchors { right: parent.right; top: parent.top }
                        iconName: "close"; tooltipText: root.tr("Delete timer")
                        onClicked: root.daemon?.deleteTimer(timerCard.modelData.id)
                    }
                }
            }
        }

        DButton {
            visible: !root.showCreator; Layout.alignment: Qt.AlignHCenter
            text: root.tr("Add timer"); iconName: "add"; variant: "text"; buttonHeight: Theme.buttonHeightS
            onClicked: root.addingTimer = true
        }
    }
}
