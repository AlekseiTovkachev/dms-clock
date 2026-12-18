import QtQuick
import QtQuick.Layouts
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

    property bool addingTimer: false
    readonly property bool showCreator: timers.length === 0 || addingTimer
    readonly property int customTotalMs: (hours.value * 3600 + minutes.value * 60 + seconds.value) * 1000

    function closeCreator() {
        addingTimer = false;
        managingPresets = false;
        presetEditorOpen = false;
        customLabelField.text = "";
    }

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
        closeCreator();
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

    component DurationPart: Column {
        id: part
        required property string unit
        property int maximum: 59
        property int initial: 0
        readonly property int value: Number(input.text)
        width: 76

        function step(delta) {
            input.text = root.pad2((value + delta + maximum + 1) % (maximum + 1));
            if (input.activeFocus)
                input.selectAll();
        }

        DActionButton {
            anchors.horizontalCenter: parent.horizontalCenter
            iconName: "keyboard_arrow_up"
            tooltipText: I18n.trFor("dmsClock", "Increase %1").arg(part.unit)
            onClicked: part.step(1)
        }

        TextInput {
            id: input
            width: parent.width
            text: root.pad2(part.initial)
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
            validator: IntValidator { bottom: 0; top: part.maximum }
            Accessible.name: part.unit
            onActiveFocusChanged: {
                if (activeFocus) selectAll();
                else text = root.pad2(Math.min(part.maximum, Number(text) || 0));
            }
            onTextEdited: if (Number(text) > part.maximum) text = String(part.maximum)
            onAccepted: root.startCustomTimer()
            Keys.onUpPressed: part.step(1)
            Keys.onDownPressed: part.step(-1)
            TapHandler { onTapped: { input.forceActiveFocus(); input.selectAll(); } }
        }

        DActionButton {
            anchors.horizontalCenter: parent.horizontalCenter
            iconName: "keyboard_arrow_down"
            tooltipText: I18n.trFor("dmsClock", "Decrease %1").arg(part.unit)
            onClicked: part.step(-1)
        }

        StyledText {
            anchors.horizontalCenter: parent.horizontalCenter
            text: part.unit
            color: Theme.surfaceVariantText
            font.pixelSize: Theme.fontSizeSmall
        }
    }

    component Separator: StyledText {
        text: ":"
        anchors.verticalCenter: parent.verticalCenter
        anchors.verticalCenterOffset: -implicitHeight / 4
        color: Theme.surfaceVariantText
        font.pixelSize: 32
    }

    ColumnLayout {
        id: mainColumn
        anchors.fill: parent
        spacing: Theme.spacingM

        DCard {
            id: creatorCard
            Layout.fillHeight: true
            visible: root.showCreator
            Layout.fillWidth: true
            implicitHeight: creator.implicitHeight + pad * 2
            pad: Theme.spacingL

            Column {
                id: creator
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                spacing: Theme.spacingL

                Row {
                    visible: !root.managingPresets
                    anchors.horizontalCenter: parent.horizontalCenter
                    DurationPart { id: hours; unit: I18n.trFor("dmsClock", "Hours"); maximum: 99 }
                    Separator {}
                    DurationPart { id: minutes; unit: I18n.trFor("dmsClock", "Minutes"); initial: 5 }
                    Separator {}
                    DurationPart { id: seconds; unit: I18n.trFor("dmsClock", "Seconds") }
                }

                Row {
                    visible: !root.managingPresets
                    width: Math.min(360, parent.width)
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingS

                    DTextField {
                        id: customLabelField
                        width: parent.width - startButton.width - parent.spacing
                        placeholderText: I18n.trFor("dmsClock", "Label (optional)")
                        onAccepted: root.startCustomTimer()
                    }

                    DButton {
                        id: startButton
                        anchors.verticalCenter: parent.verticalCenter
                        text: I18n.trFor("dmsClock", "Start")
                        iconName: "play_arrow"
                        variant: "filled"
                        enabled: root.customTotalMs > 0
                        onClicked: root.startCustomTimer()
                    }
                }

                Row {
                    visible: root.managingPresets
                    anchors.horizontalCenter: parent.horizontalCenter
                    spacing: Theme.spacingM

                    DButton {
                        text: I18n.trFor("dmsClock", "Add preset")
                        iconName: "add"
                        variant: "tonal"
                        enabled: !root.presetEditorOpen
                        onClicked: root.openAddPresetEditor()
                    }

                    DButton {
                        text: I18n.trFor("dmsClock", "Done")
                        variant: "text"
                        onClicked: {
                            root.managingPresets = false;
                            root.presetEditorOpen = false;
                        }
                    }
                }

                Flow {
                    anchors.horizontalCenter: parent.horizontalCenter
                    width: {
                        let total = root.managingPresets ? 0 : manageButton.width;
                        for (let i = 0; i < chips.count; i++) {
                            const chip = chips.itemAt(i);
                            if (chip) total += chip.width + (total ? spacing : 0);
                        }
                        return Math.min(parent.width, Math.ceil(total));
                    }
                    spacing: Theme.spacingS

                    Repeater {
                        id: chips
                        model: root.presets.length

                        Item {
                            id: presetChipItem
                            readonly property var modelData: root.presets[index]
                            required property int index

                            width: root.managingPresets ? manageChipRow.implicitWidth + Theme.spacingS * 2 : Math.min(220, presetBtn.implicitWidth)
                            height: Theme.buttonHeightS

                            DButton {
                                id: presetBtn
                                width: parent.width
                                visible: !root.managingPresets
                                text: presetChipItem.modelData.label || (root.daemon ? root.daemon.formatPresetDuration(presetChipItem.modelData.durationMs) : "")
                                variant: "tonal"
                                buttonHeight: Theme.buttonHeightS
                                onClicked: {
                                    if (root.daemon) {
                                        root.daemon.startTimerFromPreset(presetChipItem.modelData.id);
                                        root.closeCreator();
                                    }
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
                                        width: Math.min(150, implicitWidth)
                                        elide: Text.ElideRight
                                        textFormat: Text.PlainText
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

                    DActionButton {
                        id: manageButton
                        visible: !root.managingPresets
                        iconName: "tune"
                        buttonSize: Theme.buttonHeightS
                        tooltipText: I18n.trFor("dmsClock", "Manage presets")
                        onClicked: root.managingPresets = true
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

                        Flow {
                            width: parent.width
                            spacing: Theme.spacingS

                            DTextField {
                                id: presetLabelField
                                width: Math.max(100, (parent.width - (parent.width > 440 ? 180 : parent.spacing)) / 2)
                                placeholderText: I18n.trFor("dmsClock", "Label (optional)")
                                outlined: true
                                onAccepted: root.savePresetEditor()
                            }

                            DTextField {
                                id: presetDurationField
                                width: presetLabelField.width
                                text: "05:00"
                                placeholderText: I18n.trFor("dmsClock", "05:00 or 1h30m")
                                outlined: true
                                isError: presetDurationField.text.trim().length > 0 && !root.parsedPresetDurationMs
                                onAccepted: root.savePresetEditor()
                            }

                            DButton {
                                text: I18n.trFor("dmsClock", "Save")
                                variant: "filled"
                                buttonHeight: Theme.buttonHeightS
                                enabled: root.parsedPresetDurationMs !== null
                                onClicked: root.savePresetEditor()
                            }

                            DButton {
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

        DButton {
            visible: root.timers.length > 0 && root.addingTimer && !root.managingPresets
            Layout.alignment: Qt.AlignHCenter
            text: I18n.trFor("dmsClock", "Cancel")
            variant: "text"
            buttonHeight: Theme.buttonHeightS
            onClicked: root.closeCreator()
        }

        GridLayout {
            id: timersGrid
            Layout.fillHeight: true
            visible: root.timers.length > 0
            Layout.fillWidth: true
            columns: root.timers.length > 1 && width >= 580 ? 2 : 1
            columnSpacing: Theme.spacingM
            rowSpacing: Theme.spacingM

            Repeater {
                model: root.timers.length

                DCard {
                    id: timerCard
                    readonly property var modelData: root.timers[index]
                    required property int index

                    readonly property bool isRinging: modelData.status === "ringing"
                    readonly property bool isRunning: modelData.status === "running"
                    readonly property bool isPaused: modelData.status === "paused"

                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    Layout.preferredWidth: 1
                    implicitHeight: timerCardCol.implicitHeight + pad * 2
                    pad: Theme.spacingL
                    border.color: isRinging ? Theme.error : Theme.outlineVariant

                    Column {
                        id: timerCardCol
                        anchors.verticalCenter: parent.verticalCenter
                        width: parent.width
                        spacing: Theme.spacingL

                        DRingGauge {
                            id: ring
                            anchors.horizontalCenter: parent.horizontalCenter
                            width: Math.min(parent.width, root.timers.length === 1 ? 216 : 166)
                            height: width
                            strokeWidth: 7
                            value: root.timerProgressValue(timerCard.modelData)
                            ringColor: timerCard.isRinging ? Theme.error
                                : timerCard.isPaused ? Theme.secondary : Theme.primary
                            trackColor: Theme.withAlpha(Theme.onSurface, 0.10)
                            animated: false

                            Column {
                                anchors.centerIn: parent
                                width: ring.width * 0.78
                                spacing: Theme.spacingXS

                                StyledText {
                                    width: parent.width
                                    text: timerCard.modelData.label || root.daemon.formatPresetDuration(timerCard.modelData.durationMs)
                                    textFormat: Text.PlainText
                                    horizontalAlignment: Text.AlignHCenter
                                    color: timerCard.mutedColor
                                    font.pixelSize: Theme.fontSizeSmall
                                    elide: Text.ElideRight
                                    maximumLineCount: 1
                                }

                                StyledText {
                                    width: parent.width
                                    text: root.timerDisplayText(timerCard.modelData, root.revision)
                                    horizontalAlignment: Text.AlignHCenter
                                    font.features: ({ "tnum": 1 })
                                    font.pixelSize: ring.width * 0.21
                                    minimumPixelSize: 16
                                    fontSizeMode: Text.HorizontalFit
                                    font.weight: Theme.fontWeightMedium
                                    color: timerCard.isRinging ? Theme.error : timerCard.contentColor
                                }

                                StyledText {
                                    visible: timerCard.isPaused || timerCard.isRinging
                                    anchors.horizontalCenter: parent.horizontalCenter
                                    text: timerCard.isPaused ? I18n.trFor("dmsClock", "Paused") : I18n.trFor("dmsClock", "Ringing")
                                    color: ring.ringColor
                                    font.pixelSize: Theme.fontSizeSmall
                                }
                            }
                        }

                        Item {
                            width: parent.width
                            height: primary.height


                            DActionButton {
                                anchors.verticalCenter: parent.verticalCenter
                                anchors.horizontalCenter: primary.left
                                anchors.horizontalCenterOffset: -44
                                iconName: "restart_alt"
                                tooltipText: I18n.trFor("dmsClock", "Reset timer")
                                buttonSize: 44
                                enabled: timerCard.isRunning || timerCard.isPaused
                                onClicked: root.daemon.resetTimer(timerCard.modelData.id)
                            }

                            DButton {
                                id: primary
                                anchors.horizontalCenter: parent.horizontalCenter
                                text: timerCard.isRinging ? I18n.trFor("dmsClock", "Dismiss")
                                    : timerCard.isRunning ? I18n.trFor("dmsClock", "Pause")
                                    : timerCard.isPaused ? I18n.trFor("dmsClock", "Resume") : I18n.trFor("dmsClock", "Start")
                                iconName: timerCard.isRinging ? "notifications_off" : timerCard.isRunning ? "pause" : "play_arrow"
                                variant: "filled"
                                danger: timerCard.isRinging
                                buttonHeight: 44
                                onClicked: {
                                    const id = timerCard.modelData.id;
                                    if (timerCard.isRinging) root.daemon.resetTimer(id);
                                    else if (timerCard.isRunning) root.daemon.pauseTimer(id);
                                    else root.daemon.resumeTimer(id);
                                }
                            }

                            DButton {
                                anchors.horizontalCenter: primary.right
                                anchors.horizontalCenterOffset: 44
                                text: I18n.trFor("dmsClock", "+1 min")
                                variant: "text"
                                buttonHeight: 44
                                onClicked: root.daemon.addTimerMinute(timerCard.modelData.id)
                            }
                        }
                    }

                    DActionButton {
                        anchors.right: parent.right
                        anchors.top: parent.top
                        iconName: "close"
                        tooltipText: I18n.trFor("dmsClock", "Delete timer")
                        onClicked: root.daemon.deleteTimer(timerCard.modelData.id)
                    }
                }
            }
        }

        DButton {
            visible: !root.showCreator
            Layout.alignment: Qt.AlignHCenter
            text: I18n.trFor("dmsClock", "Add timer")
            iconName: "add"
            variant: "text"
            buttonHeight: Theme.buttonHeightS
            onClicked: root.addingTimer = true
        }
    }
}
