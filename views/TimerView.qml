import QtQuick
import qs.Common
import qs.DCommon.Common as DC
import qs.DCommon.Widgets

Item {
    id: root

    property var daemon: null
    property bool live: false

    readonly property var timers: daemon ? (daemon.timers || []) : []
    readonly property var presets: daemon ? (daemon.timerPresets || []) : []
    readonly property int revision: daemon ? daemon.stateRevision : 0
    readonly property real nowMs: daemon ? daemon.nowMs : Date.now()
    readonly property bool overtimeEnabled: daemon && daemon.settings ? daemon.settings.timerOvertimeEnabled !== false : true

    // Custom HH:MM:SS creator state
    property int customHours: 0
    property int customMinutes: 5
    property int customSeconds: 0
    readonly property int customTotalMs: (customHours * 3600 + customMinutes * 60 + customSeconds) * 1000

    // Preset manager / editor state
    property bool managingPresets: false
    property bool presetEditorOpen: false
    property string editingPresetId: ""
    readonly property var parsedPresetDurationMs: daemon ? daemon.parseTimerDurationMs(presetDurationField.text) : null

    implicitHeight: mainColumn.implicitHeight

    function pad2(n) {
        const v = Math.max(0, Math.floor(n));
        return v < 10 ? "0" + v : String(v);
    }

    function openAddPresetEditor() {
        editingPresetId = "";
        presetLabelField.text = "";
        presetDurationField.text = "03:00";
        presetEditorOpen = true;
    }

    function openEditPresetEditor(preset) {
        if (!preset)
            return;
        editingPresetId = preset.id;
        presetLabelField.text = preset.label || "";
        presetDurationField.text = daemon ? daemon.formatTimerDuration(preset.durationMs, preset.durationMs >= 3600000) : "05:00";
        presetEditorOpen = true;
    }

    function savePresetEditor() {
        if (!daemon || !parsedPresetDurationMs)
            return;
        if (editingPresetId) {
            daemon.updateTimerPreset(editingPresetId, presetLabelField.text, parsedPresetDurationMs);
        } else {
            daemon.addTimerPreset(presetLabelField.text, parsedPresetDurationMs);
        }
        presetEditorOpen = false;
        editingPresetId = "";
    }

    function startCustomTimer() {
        if (!daemon || customTotalMs <= 0)
            return;
        daemon.startTimer(customTotalMs, customLabelField.text);
        customLabelField.text = "";
    }

    function timerDisplayText(timer, rev) {
        void rev;
        if (!timer || !daemon)
            return "00:00";
        if (timer.status === "ringing") {
            if (root.overtimeEnabled) {
                return daemon.formatOvertimeDuration(daemon.getTimerOvertimeMs(timer, root.nowMs));
            }
            return "00:00";
        }
        const rem = daemon.getTimerRemainingMs(timer, root.nowMs);
        return daemon.formatTimerDuration(rem, timer.durationMs >= 3600000);
    }

    // Sample the same deadline as the daemon, without easing each tick separately.
    property real frameTime: Date.now()
    FrameAnimation {
        id: frames
        running: root.live && root.visible && !DC.Style.reduceMotion
                 && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None
                 && root.timers.some(timer => timer.status === "running")
        onTriggered: root.frameTime = Date.now()
    }

    function timerProgressValue(timer) {
        if (!timer || !daemon)
            return 0;
        if (timer.status === "ringing")
            return 1;
        const now = timer.status === "running" && frames.running
            ? Math.max(root.nowMs, root.frameTime) : root.nowMs;
        return daemon.getTimerProgress(timer, now);
    }

    function timerStatusLabel(timer) {
        if (!timer)
            return "";
        switch (timer.status) {
        case "running":
            return I18n.trFor("dmsClock", "Running");
        case "paused":
            return I18n.trFor("dmsClock", "Paused");
        case "ringing":
            return I18n.trFor("dmsClock", "Ringing");
        default:
            return I18n.trFor("dmsClock", "Ready");
        }
    }

    Column {
        id: mainColumn
        width: parent.width
        spacing: Theme.spacingM

        // 1. Quick Presets Card
        DCard {
            id: presetsCard
            width: parent.width
            implicitHeight: presetsCol.implicitHeight + pad * 2
            pad: Theme.spacingM

            Column {
                id: presetsCol
                width: parent.width
                spacing: Theme.spacingS

                Item {
                    width: parent.width
                    height: Math.max(presetsHeading.implicitHeight, presetToolbar.implicitHeight)

                    StyledText {
                        id: presetsHeading
                        anchors.left: parent.left
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Quick Presets")
                        font.pixelSize: Theme.fontSizeMedium
                        font.weight: Theme.fontWeightBold
                        color: presetsCard.contentColor
                    }

                    Row {
                        id: presetToolbar
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.spacingXS

                        DButton {
                            text: I18n.trFor("dmsClock", "Add Preset")
                            iconName: "add"
                            variant: "tonal"
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: root.openAddPresetEditor()
                        }

                        DButton {
                            text: root.managingPresets ? I18n.trFor("dmsClock", "Done") : I18n.trFor("dmsClock", "Edit")
                            iconName: root.managingPresets ? "check" : "edit"
                            variant: root.managingPresets ? "filled" : "outlined"
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: {
                                root.managingPresets = !root.managingPresets;
                                if (!root.managingPresets)
                                    root.presetEditorOpen = false;
                            }
                        }
                    }
                }

                Flow {
                    id: presetFlow
                    width: parent.width
                    spacing: Theme.spacingS

                    Repeater {
                        model: root.presets

                        Item {
                            id: presetChipItem
                            required property var modelData
                            required property int index

                            width: root.managingPresets ? manageChipRow.implicitWidth + Theme.spacingS * 2 : presetBtn.implicitWidth
                            height: Theme.buttonHeightS

                            DButton {
                                id: presetBtn
                                visible: !root.managingPresets
                                text: presetChipItem.modelData.label || (root.daemon ? root.daemon.formatPresetDuration(presetChipItem.modelData.durationMs) : "")
                                iconName: "timer"
                                variant: "tonal"
                                buttonHeight: Theme.buttonHeightS
                                onClicked: {
                                    if (root.daemon)
                                        root.daemon.startTimerFromPreset(presetChipItem.modelData.id);
                                }
                            }

                            StyledRect {
                                visible: root.managingPresets
                                anchors.fill: parent
                                radius: Theme.cornerRadiusM
                                color: Theme.chipSurface
                                border.width: 1
                                border.color: Theme.outlineVariant

                                Row {
                                    id: manageChipRow
                                    anchors.centerIn: parent
                                    spacing: Theme.spacingXS

                                    StyledText {
                                        anchors.verticalCenter: parent.verticalCenter
                                        text: presetChipItem.modelData.label || (root.daemon ? root.daemon.formatPresetDuration(presetChipItem.modelData.durationMs) : "")
                                        font.pixelSize: Theme.fontSizeSmall
                                        font.weight: Theme.fontWeightMedium
                                        color: Theme.surfaceText
                                    }

                                    DActionButton {
                                        anchors.verticalCenter: parent.verticalCenter
                                        iconName: "edit"
                                        iconSize: Theme.iconSizeSmall
                                        buttonSize: 26
                                        tooltipText: I18n.trFor("dmsClock", "Edit preset")
                                        onClicked: root.openEditPresetEditor(presetChipItem.modelData)
                                    }

                                    DActionButton {
                                        anchors.verticalCenter: parent.verticalCenter
                                        iconName: "close"
                                        iconSize: Theme.iconSizeSmall
                                        iconColor: Theme.error
                                        buttonSize: 26
                                        tooltipText: I18n.trFor("dmsClock", "Delete preset")
                                        onClicked: {
                                            if (root.daemon)
                                                root.daemon.deleteTimerPreset(presetChipItem.modelData.id);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Inline Add/Edit Preset Editor
                StyledRect {
                    visible: root.presetEditorOpen
                    width: parent.width
                    implicitHeight: editorCol.implicitHeight + Theme.spacingM * 2
                    radius: Theme.cornerRadiusM
                    color: Theme.chipSurface
                    border.width: 1
                    border.color: Theme.outlineVariant

                    Column {
                        id: editorCol
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.margins: Theme.spacingM
                        spacing: Theme.spacingS

                        StyledText {
                            text: root.editingPresetId ? I18n.trFor("dmsClock", "Edit Quick Preset") : I18n.trFor("dmsClock", "New Quick Preset")
                            font.pixelSize: Theme.fontSizeSmall
                            font.weight: Theme.fontWeightBold
                            color: Theme.surfaceText
                        }

                        Row {
                            width: parent.width
                            spacing: Theme.spacingS

                            DTextField {
                                id: presetLabelField
                                width: Math.max(120, (parent.width - Theme.spacingS * 2) * 0.45)
                                placeholderText: I18n.trFor("dmsClock", "Label (optional)")
                                outlined: true
                                onAccepted: root.savePresetEditor()
                            }

                            DTextField {
                                id: presetDurationField
                                width: Math.max(120, (parent.width - Theme.spacingS * 2) * 0.35)
                                text: "05:00"
                                placeholderText: I18n.trFor("dmsClock", "05:00 or 1h30m")
                                outlined: true
                                isError: presetDurationField.text.trim().length > 0 && !root.parsedPresetDurationMs
                                onAccepted: root.savePresetEditor()
                            }

                            DButton {
                                anchors.verticalCenter: parent.verticalCenter
                                text: I18n.trFor("dmsClock", "Save")
                                variant: "filled"
                                buttonHeight: Theme.buttonHeightS
                                enabled: root.parsedPresetDurationMs !== null
                                onClicked: root.savePresetEditor()
                            }

                            DButton {
                                anchors.verticalCenter: parent.verticalCenter
                                text: I18n.trFor("dmsClock", "Cancel")
                                variant: "text"
                                buttonHeight: Theme.buttonHeightS
                                onClicked: {
                                    root.presetEditorOpen = false;
                                    root.editingPresetId = "";
                                }
                            }
                        }
                    }
                }
            }
        }

        // 2. Custom HH:MM:SS Timer Creator Card
        DCard {
            id: creatorCard
            width: parent.width
            implicitHeight: creatorRow.implicitHeight + pad * 2
            pad: Theme.spacingM

            Item {
                id: creatorRow
                width: parent.width
                implicitHeight: Math.max(steppersRow.implicitHeight, creatorInputsCol.implicitHeight)

                Row {
                    id: steppersRow
                    anchors.left: parent.left
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.spacingXS

                    Column {
                        spacing: 2
                        DNumberStepper {
                            text: root.pad2(root.customHours)
                            textSize: Theme.fontSizeXLarge
                            buttonSize: 28
                            horizontalPadding: Theme.spacingS
                            incrementEnabled: root.customHours < 99
                            decrementEnabled: root.customHours > 0
                            onIncrement: () => { root.customHours = Math.min(99, root.customHours + 1); }
                            onDecrement: () => { root.customHours = Math.max(0, root.customHours - 1); }
                        }
                        StyledText {
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: I18n.trFor("dmsClock", "H")
                            font.pixelSize: Theme.fontSizeXSmall
                            color: creatorCard.mutedColor
                        }
                    }

                    StyledText {
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.verticalCenterOffset: -Theme.spacingS
                        text: ":"
                        isMonospace: true
                        font.pixelSize: Theme.fontSizeXLarge
                        font.weight: Theme.fontWeightBold
                        color: creatorCard.mutedColor
                    }

                    Column {
                        spacing: 2
                        DNumberStepper {
                            text: root.pad2(root.customMinutes)
                            textSize: Theme.fontSizeXLarge
                            buttonSize: 28
                            horizontalPadding: Theme.spacingS
                            incrementEnabled: true
                            decrementEnabled: true
                            onIncrement: () => { root.customMinutes = (root.customMinutes + 1) % 60; }
                            onDecrement: () => { root.customMinutes = (root.customMinutes + 59) % 60; }
                        }
                        StyledText {
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: I18n.trFor("dmsClock", "M")
                            font.pixelSize: Theme.fontSizeXSmall
                            color: creatorCard.mutedColor
                        }
                    }

                    StyledText {
                        anchors.verticalCenter: parent.verticalCenter
                        anchors.verticalCenterOffset: -Theme.spacingS
                        text: ":"
                        isMonospace: true
                        font.pixelSize: Theme.fontSizeXLarge
                        font.weight: Theme.fontWeightBold
                        color: creatorCard.mutedColor
                    }

                    Column {
                        spacing: 2
                        DNumberStepper {
                            text: root.pad2(root.customSeconds)
                            textSize: Theme.fontSizeXLarge
                            buttonSize: 28
                            horizontalPadding: Theme.spacingS
                            incrementEnabled: true
                            decrementEnabled: true
                            onIncrement: () => { root.customSeconds = (root.customSeconds + 1) % 60; }
                            onDecrement: () => { root.customSeconds = (root.customSeconds + 59) % 60; }
                        }
                        StyledText {
                            anchors.horizontalCenter: parent.horizontalCenter
                            text: I18n.trFor("dmsClock", "S")
                            font.pixelSize: Theme.fontSizeXSmall
                            color: creatorCard.mutedColor
                        }
                    }
                }

                Column {
                    id: creatorInputsCol
                    anchors.left: steppersRow.right
                    anchors.leftMargin: Theme.spacingL
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.spacingS

                    DTextField {
                        id: customLabelField
                        width: parent.width
                        placeholderText: I18n.trFor("dmsClock", "Timer label (optional)")
                        outlined: true
                        showClearButton: true
                        onAccepted: root.startCustomTimer()
                    }

                    Row {
                        spacing: Theme.spacingS

                        DButton {
                            text: I18n.trFor("dmsClock", "Start Timer")
                            iconName: "play_arrow"
                            variant: "filled"
                            enabled: root.customTotalMs > 0
                            onClicked: root.startCustomTimer()
                        }

                        DButton {
                            text: I18n.trFor("dmsClock", "Reset")
                            variant: "outlined"
                            onClicked: {
                                root.customHours = 0;
                                root.customMinutes = 5;
                                root.customSeconds = 0;
                                customLabelField.text = "";
                            }
                        }
                    }
                }
            }
        }

        // 3. Active Concurrent Timers Grid / Empty State
        DCard {
            visible: root.timers.length === 0
            width: parent.width
            implicitHeight: emptyCol.implicitHeight + pad * 2
            pad: Theme.spacingL

            Column {
                id: emptyCol
                width: parent.width
                spacing: Theme.spacingXS

                DIcon {
                    anchors.horizontalCenter: parent.horizontalCenter
                    name: "hourglass_empty"
                    size: Theme.iconSizeLarge
                    color: Theme.onSurfaceVariant
                }

                StyledText {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", "No active timers")
                    font.pixelSize: Theme.fontSizeMedium
                    font.weight: Theme.fontWeightMedium
                    color: Theme.surfaceText
                }

                StyledText {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", "Pick a quick preset or set a custom duration above to start one or more timers")
                    font.pixelSize: Theme.fontSizeSmall
                    color: Theme.onSurfaceVariant
                }
            }
        }

        Grid {
            id: timersGrid
            visible: root.timers.length > 0
            width: parent.width
            columns: width >= 580 ? 2 : 1
            spacing: Theme.spacingM

            Repeater {
                model: root.timers.length

                DCard {
                    id: timerCard
                    readonly property var modelData: root.timers[index]
                    required property int index

                    readonly property bool isRinging: modelData.status === "ringing"
                    readonly property bool isRunning: modelData.status === "running"
                    readonly property bool isPaused: modelData.status === "paused"

                    width: timersGrid.columns > 1
                        ? Math.floor((timersGrid.width - timersGrid.spacing) / 2)
                        : timersGrid.width
                    implicitHeight: timerCardCol.implicitHeight + pad * 2
                    pad: Theme.spacingM
                    border.color: isRinging ? Theme.error : Theme.outlineVariant

                    Column {
                        id: timerCardCol
                        width: parent.width
                        spacing: Theme.spacingS

                        // Card Header: Label + Status + Delete
                        Item {
                            width: parent.width
                            height: Math.max(titleCol.implicitHeight, deleteTimerBtn.implicitHeight)

                            Column {
                                id: titleCol
                                anchors.left: parent.left
                                anchors.right: deleteTimerBtn.left
                                anchors.rightMargin: Theme.spacingXS
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: 2

                                StyledText {
                                    width: parent.width
                                    text: timerCard.modelData.label || (root.daemon ? root.daemon.formatPresetDuration(timerCard.modelData.durationMs) : I18n.trFor("dmsClock", "Timer"))
                                    font.pixelSize: Theme.fontSizeMedium
                                    font.weight: Theme.fontWeightBold
                                    color: timerCard.isRinging ? Theme.error : timerCard.contentColor
                                    elide: Text.ElideRight
                                    maximumLineCount: 1
                                }

                                StyledText {
                                    width: parent.width
                                    text: root.timerStatusLabel(timerCard.modelData)
                                    font.pixelSize: Theme.fontSizeXSmall
                                    color: timerCard.isRinging ? Theme.error : timerCard.mutedColor
                                }
                            }

                            DIconButton {
                                id: deleteTimerBtn
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                iconName: "delete"
                                variant: "standard"
                                tooltipText: I18n.trFor("dmsClock", "Delete timer")
                                onClicked: {
                                    if (root.daemon)
                                        root.daemon.deleteTimer(timerCard.modelData.id);
                                }
                            }
                        }

                        // Progress Ring & Drift-Free Time Readout
                        DRingGauge {
                            anchors.horizontalCenter: parent.horizontalCenter
                            width: 116
                            height: 116
                            strokeWidth: 7
                            value: root.timerProgressValue(timerCard.modelData)
                            ringColor: timerCard.isRinging
                                ? Theme.error
                                : (timerCard.isPaused ? Theme.secondary : Theme.primary)
                            trackColor: Theme.withAlpha(Theme.onSurface, 0.12)
                            animated: false

                            NumericText {
                                anchors.centerIn: parent
                                text: root.timerDisplayText(timerCard.modelData, root.revision)
                                reserveText: timerCard.modelData.durationMs >= 3600000 ? "-00:00:00" : "-00:00"
                                font.pixelSize: timerCard.modelData.durationMs >= 3600000 ? Theme.fontSizeLarge : Theme.fontSizeXLarge
                                font.weight: Theme.fontWeightBold
                                color: timerCard.isRinging ? Theme.error : timerCard.contentColor
                            }
                        }

                        // Per-Timer Controls Row
                        Row {
                            anchors.horizontalCenter: parent.horizontalCenter
                            spacing: Theme.spacingXS

                            // Primary control: Pause / Resume / Start / Dismiss
                            DButton {
                                visible: timerCard.isRunning
                                text: I18n.trFor("dmsClock", "Pause")
                                iconName: "pause"
                                variant: "tonal"
                                buttonHeight: Theme.buttonHeightXS
                                onClicked: {
                                    if (root.daemon)
                                        root.daemon.pauseTimer(timerCard.modelData.id);
                                }
                            }

                            DButton {
                                visible: !timerCard.isRunning && !timerCard.isRinging
                                text: timerCard.isPaused ? I18n.trFor("dmsClock", "Resume") : I18n.trFor("dmsClock", "Start")
                                iconName: "play_arrow"
                                variant: "filled"
                                buttonHeight: Theme.buttonHeightXS
                                onClicked: {
                                    if (root.daemon)
                                        root.daemon.resumeTimer(timerCard.modelData.id);
                                }
                            }

                            DButton {
                                visible: timerCard.isRinging
                                text: I18n.trFor("dmsClock", "Dismiss")
                                iconName: "notifications_off"
                                variant: "filled"
                                danger: true
                                buttonHeight: Theme.buttonHeightXS
                                onClicked: {
                                    if (root.daemon)
                                        root.daemon.resetTimer(timerCard.modelData.id);
                                }
                            }

                            // +1 min (works in every status; while ringing stops ringing & resumes 1m countdown)
                            DButton {
                                text: I18n.trFor("dmsClock", "+1 min")
                                variant: timerCard.isRinging ? "tonal" : "outlined"
                                buttonHeight: Theme.buttonHeightXS
                                onClicked: {
                                    if (root.daemon)
                                        root.daemon.addTimerMinute(timerCard.modelData.id);
                                }
                            }

                            // Reset (shown when running or paused)
                            DIconButton {
                                visible: timerCard.isRunning || timerCard.isPaused
                                iconName: "restart_alt"
                                variant: "outlined"
                                tooltipText: I18n.trFor("dmsClock", "Reset timer")
                                onClicked: {
                                    if (root.daemon)
                                        root.daemon.resetTimer(timerCard.modelData.id);
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
