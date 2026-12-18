import QtQuick
import Quickshell.Io
import qs.Common
import qs.Services
import qs.DCommon.Widgets
import qs.Modules.Plugins
import "./engine/settings.mjs" as SettingsMod

PluginSettings {
    id: root

    pluginId: "dmsClock"

    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    readonly property var liveData: SettingsData.pluginSettings[root.pluginId] ?? ({})
    property var discoveredSounds: []
    property int sectionIndex: 0
    readonly property string selectedSection: sectionTabs[sectionIndex] ? sectionTabs[sectionIndex].value : "all"

    // Local preview tracking (used for per-mode button state and when daemon is not loaded)
    property string activePreviewMode: ""
    property bool _localPreviewPlaying: false
    property string _localPreviewPath: ""
    property int _localPreviewGen: 0
    property bool _localPreviewFallbackPlayer: false
    property bool _localPreviewFallbackSound: false
    property var _localPreviewProc: null

    readonly property bool isPreviewPlaying: {
        if (daemon && daemon.previewPlaying !== undefined)
            return daemon.previewPlaying === true;
        return _localPreviewPlaying;
    }

    readonly property var sectionTabs: [
        { value: "all", label: I18n.tr("All"), icon: "tune" },
        { value: "general", label: I18n.tr("General"), icon: "widgets" },
        { value: "alarm", label: I18n.tr("Alarms"), icon: "alarm" },
        { value: "timer", label: I18n.tr("Timers"), icon: "hourglass_bottom" },
        { value: "pomodoro", label: I18n.tr("Pomodoro"), icon: "self_improvement" }
    ]

    readonly property var ringModeOptions: [
        { label: I18n.tr("Loop until dismissed"), value: "loop" },
        { label: I18n.tr("Single chime"), value: "chime" },
        { label: I18n.tr("Notification only (silent)"), value: "silent" }
    ]

    readonly property var urgencyOptions: [
        { label: I18n.tr("Low"), value: "low" },
        { label: I18n.tr("Normal"), value: "normal" },
        { label: I18n.tr("Critical"), value: "critical" }
    ]

    onIsPreviewPlayingChanged: {
        if (!isPreviewPlaying)
            activePreviewMode = "";
    }

    function reloadChildrenRecursive(container) {
        if (!container || !container.children)
            return;
        for (let i = 0; i < container.children.length; i++) {
            const child = container.children[i];
            if (!child)
                continue;
            if (typeof child.loadValue === "function") {
                child.loadValue();
            } else if (child.children && child.children.length > 0) {
                reloadChildrenRecursive(child);
            }
        }
    }

    function stopSoundPreview() {
        activePreviewMode = "";
        if (daemon && typeof daemon.stopTestSound === "function") {
            daemon.stopTestSound();
        }
        _stopLocalPreview();
    }

    function _stopLocalPreview() {
        _localPreviewGen += 1;
        _localPreviewPlaying = false;
        _localPreviewPath = "";
        _localPreviewFallbackPlayer = false;
        _localPreviewFallbackSound = false;
        if (_localPreviewProc) {
            const proc = _localPreviewProc;
            _localPreviewProc = null;
            proc.running = false;
        }
    }

    function _launchLocalPreview() {
        if (!_localPreviewPlaying || !_localPreviewPath)
            return;
        if (_localPreviewProc) {
            const prev = _localPreviewProc;
            _localPreviewProc = null;
            prev.running = false;
        }
        const defaultPath = SettingsMod.getDefaultSoundPath("alarm");
        const soundPath = _localPreviewFallbackSound ? defaultPath : _localPreviewPath;
        const player = _localPreviewFallbackPlayer ? "paplay" : "pw-play";
        _localPreviewGen += 1;
        const proc = localPreviewProcessComponent.createObject(root, {
            playbackGen: _localPreviewGen,
            command: [player, soundPath]
        });
        if (!proc) {
            _localPreviewPlaying = false;
            return;
        }
        _localPreviewProc = proc;
        proc.running = true;
    }

    function playSoundPreview(modeKey, resolvedPath) {
        const target = resolvedPath || modeKey || "alarm";
        activePreviewMode = modeKey || "";
        if (daemon && typeof daemon.testSound === "function") {
            daemon.testSound(target);
            return;
        }
        _stopLocalPreview();
        _localPreviewPlaying = true;
        _localPreviewPath = SettingsMod.resolveTestSoundPath(target, null);
        _localPreviewFallbackPlayer = false;
        _localPreviewFallbackSound = false;
        _launchLocalPreview();
    }

    Component.onCompleted: {
        soundDiscoveryProcess.running = true;
    }

    Component.onDestruction: {
        _stopLocalPreview();
    }

    Process {
        id: soundDiscoveryProcess
        command: ["ls", "-1", SettingsMod.FREEDESKTOP_SOUND_DIR]
        running: false

        stdout: StdioCollector {
            onStreamFinished: {
                const parsed = SettingsMod.parseDiscoveredSoundsOutput(
                    text || "",
                    SettingsMod.FREEDESKTOP_SOUND_DIR
                );
                if (parsed.length > 0) {
                    root.discoveredSounds = parsed;
                }
            }
        }
    }

    Component {
        id: localPreviewProcessComponent

        Process {
            id: previewProc
            property int playbackGen: 0
            running: false

            onExited: (exitCode, exitStatus) => {
                if (root._localPreviewProc === previewProc) {
                    root._localPreviewProc = null;
                }
                const isCurrent = previewProc.playbackGen === root._localPreviewGen;
                previewProc.destroy();

                if (!isCurrent || !root._localPreviewPlaying)
                    return;

                const defaultPath = SettingsMod.getDefaultSoundPath("alarm");
                if (exitCode !== 0) {
                    if (!root._localPreviewFallbackPlayer) {
                        root._localPreviewFallbackPlayer = true;
                        root._launchLocalPreview();
                        return;
                    }
                    if (!root._localPreviewFallbackSound && root._localPreviewPath !== defaultPath) {
                        root._localPreviewFallbackPlayer = false;
                        root._localPreviewFallbackSound = true;
                        ToastService.showWarning(
                            I18n.tr("Could not play selected sound"),
                            I18n.tr("Falling back to default alert sound"),
                            "",
                            "dmsClock"
                        );
                        root._launchLocalPreview();
                        return;
                    }
                    root._localPreviewPlaying = false;
                    root._localPreviewPath = "";
                    root.activePreviewMode = "";
                    ToastService.showError(
                        I18n.tr("Audio preview failed"),
                        I18n.tr("Ensure pw-play or paplay is available"),
                        "",
                        "dmsClock"
                    );
                    return;
                }

                root._localPreviewPlaying = false;
                root._localPreviewPath = "";
                root.activePreviewMode = "";
            }
        }
    }

    component SectionHeader: Row {
        id: headerRow
        required property string iconName
        required property string title
        property string subtitle: ""

        width: parent.width
        spacing: Theme.spacingM

        Rectangle {
            width: 36
            height: 36
            radius: Theme.cornerRadiusM
            color: Theme.withAlpha(Theme.primary, 0.14)
            anchors.verticalCenter: parent.verticalCenter

            DIcon {
                anchors.centerIn: parent
                name: headerRow.iconName
                size: Theme.iconSizeMedium
                color: Theme.primary
            }
        }

        Column {
            width: parent.width - 36 - Theme.spacingM
            spacing: 2
            anchors.verticalCenter: parent.verticalCenter

            StyledText {
                width: parent.width
                text: headerRow.title
                font.pixelSize: Theme.fontSizeLarge
                font.weight: Theme.fontWeightBold
                color: Theme.surfaceText
                elide: Text.ElideRight
            }

            StyledText {
                width: parent.width
                visible: headerRow.subtitle !== ""
                text: headerRow.subtitle
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.surfaceVariantText
                wrapMode: Text.WordWrap
            }
        }
    }

    component SectionDivider: Rectangle {
        width: parent.width
        height: 1
        color: Theme.outlineVariant
        opacity: 0.6
    }

    component SubSectionLabel: StyledText {
        width: parent.width
        font.pixelSize: Theme.fontSizeSmall
        font.weight: Theme.fontWeightBold
        color: Theme.primary
    }

    component AlertModeControls: Column {
        id: modeGroup

        required property string modeKey
        required property string defaultRingMode
        required property string defaultSound
        required property string defaultUrgency
        required property bool defaultBypassDnd
        required property string interactiveDescription

        width: parent.width
        spacing: Theme.spacingM

        readonly property string savedSoundValue: {
            const val = root.liveData[modeGroup.modeKey + "Sound"];
            return typeof val === "string" && val.length > 0 ? val : modeGroup.defaultSound;
        }

        readonly property var resolvedSoundOptions: SettingsMod.buildSoundOptions(
            root.discoveredSounds,
            savedSoundValue
        )

        readonly property var soundResolution: SettingsMod.inspectSoundResolution(
            {
                sound: soundSetting.value,
                customSoundPath: customSoundSetting.value
            },
            modeGroup.modeKey
        )

        readonly property bool isModePreviewPlaying: root.isPreviewPlaying && root.activePreviewMode === modeGroup.modeKey

        function loadValue() {
            ringModeSetting.loadValue();
            soundSetting.loadValue();
            customSoundSetting.loadValue();
            urgencySetting.loadValue();
            interactiveSetting.loadValue();
            bypassDndSetting.loadValue();
        }

        SelectionSetting {
            id: ringModeSetting
            settingKey: modeGroup.modeKey + "RingMode"
            label: I18n.tr("Ring Mode")
            description: I18n.tr("Choose whether audio loops until dismissed, chimes once, or stays silent")
            defaultValue: modeGroup.defaultRingMode
            options: root.ringModeOptions
        }

        SelectionSetting {
            id: soundSetting
            settingKey: modeGroup.modeKey + "Sound"
            label: I18n.tr("System Sound")
            description: I18n.tr("Discovered freedesktop audio cues from /usr/share/sounds/freedesktop/stereo")
            defaultValue: modeGroup.defaultSound
            options: modeGroup.resolvedSoundOptions
        }

        StringSetting {
            id: customSoundSetting
            settingKey: modeGroup.modeKey + "CustomSoundPath"
            label: I18n.tr("Custom Audio File (Optional)")
            description: I18n.tr("Absolute path to a local audio file (.oga, .ogg, .wav, .mp3, .flac). Overrides the system sound when valid; leave blank to use the system sound.")
            placeholder: I18n.tr("/home/user/Sounds/alert.oga")
            defaultValue: ""
        }

        Rectangle {
            width: parent.width
            implicitHeight: previewRow.implicitHeight + Theme.spacingS * 2
            radius: Theme.cornerRadiusM
            color: modeGroup.soundResolution.customPathInvalid
                ? Theme.withAlpha(Theme.warning, 0.14)
                : Theme.chipSurface
            border.width: 1
            border.color: modeGroup.soundResolution.customPathInvalid
                ? Theme.withAlpha(Theme.warning, 0.5)
                : Theme.outlineVariant

            Row {
                id: previewRow
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                anchors.margins: Theme.spacingM
                spacing: Theme.spacingS

                DIcon {
                    name: modeGroup.soundResolution.customPathInvalid
                        ? "warning"
                        : (ringModeSetting.value === "silent" ? "notifications_off" : "volume_up")
                    size: Theme.iconSizeSmall
                    color: modeGroup.soundResolution.customPathInvalid
                        ? Theme.warning
                        : Theme.primary
                    anchors.verticalCenter: parent.verticalCenter
                }

                Column {
                    width: Math.max(
                        80,
                        parent.width
                            - Theme.iconSizeSmall
                            - testBtn.width
                            - (clearCustomBtn.visible ? clearCustomBtn.width + Theme.spacingS : 0)
                            - Theme.spacingS * 2
                    )
                    spacing: 2
                    anchors.verticalCenter: parent.verticalCenter

                    StyledText {
                        width: parent.width
                        font.pixelSize: Theme.fontSizeSmall
                        font.weight: Theme.fontWeightMedium
                        color: modeGroup.soundResolution.customPathInvalid
                            ? Theme.warning
                            : Theme.surfaceText
                        elide: Text.ElideMiddle
                        text: {
                            const label = SettingsMod.formatSoundPresetLabel(modeGroup.soundResolution.path);
                            if (modeGroup.soundResolution.customPathInvalid)
                                return I18n.tr("Invalid custom path — falling back to %1").arg(label);
                            if (modeGroup.soundResolution.source === "custom")
                                return I18n.tr("Custom sound: %1").arg(modeGroup.soundResolution.path);
                            if (ringModeSetting.value === "silent")
                                return I18n.tr("Silent mode (preview: %1)").arg(label);
                            return I18n.tr("Active sound: %1").arg(label);
                        }
                    }
                }

                DButton {
                    id: clearCustomBtn
                    visible: (customSoundSetting.value || "").trim().length > 0
                    text: I18n.tr("Clear")
                    variant: "text"
                    buttonHeight: Theme.buttonHeightXS
                    anchors.verticalCenter: parent.verticalCenter
                    onClicked: {
                        root.saveValue(modeGroup.modeKey + "CustomSoundPath", "");
                        customSoundSetting.loadValue();
                    }
                }

                DButton {
                    id: testBtn
                    text: modeGroup.isModePreviewPlaying ? I18n.tr("Stop") : I18n.tr("Test Sound")
                    iconName: modeGroup.isModePreviewPlaying ? "stop" : "play_arrow"
                    variant: modeGroup.isModePreviewPlaying ? "filled" : "tonal"
                    buttonHeight: Theme.buttonHeightXS
                    anchors.verticalCenter: parent.verticalCenter
                    onClicked: {
                        if (modeGroup.isModePreviewPlaying) {
                            root.stopSoundPreview();
                            return;
                        }
                        if (typeof customSoundSetting.commit === "function") {
                            customSoundSetting.commit();
                        }
                        const latest = SettingsMod.inspectSoundResolution(
                            {
                                sound: soundSetting.value,
                                customSoundPath: customSoundSetting.value
                            },
                            modeGroup.modeKey
                        );
                        root.playSoundPreview(modeGroup.modeKey, latest.path);
                    }
                }
            }
        }

        SelectionSetting {
            id: urgencySetting
            settingKey: modeGroup.modeKey + "Urgency"
            label: I18n.tr("Notification Urgency")
            description: I18n.tr("Desktop notification priority level when this alert fires")
            defaultValue: modeGroup.defaultUrgency
            options: root.urgencyOptions
        }

        ToggleSetting {
            id: interactiveSetting
            settingKey: modeGroup.modeKey + "InteractiveActions"
            label: I18n.tr("Interactive Notification Actions")
            description: modeGroup.interactiveDescription
            defaultValue: true
        }

        ToggleSetting {
            id: bypassDndSetting
            settingKey: modeGroup.modeKey + "BypassDnd"
            label: I18n.tr("Bypass Do Not Disturb")
            description: I18n.tr("Play alert sound and elevate notification urgency even while Do Not Disturb is active")
            defaultValue: modeGroup.defaultBypassDnd
        }
    }

    // Header
    Column {
        width: parent.width
        spacing: Theme.spacingXS

        StyledText {
            width: parent.width
            text: I18n.tr("DMS Clock Settings")
            font.pixelSize: Theme.fontSizeXLarge
            font.weight: Theme.fontWeightBold
            color: Theme.surfaceText
        }

        StyledText {
            width: parent.width
            text: I18n.tr("Configure alerts, sounds, timing behavior, and shell surfaces. Changes apply immediately.")
            font.pixelSize: Theme.fontSizeSmall
            color: Theme.surfaceVariantText
            wrapMode: Text.WordWrap
        }
    }

    DFilterChips {
        id: sectionFilter
        width: parent.width
        model: root.sectionTabs
        currentIndex: root.sectionIndex
        showCheck: false
        onSelectionChanged: index => {
            root.sectionIndex = index;
        }
    }

    // 1. General & Surfaces
    DCard {
        id: generalCard
        width: parent.width
        pad: Theme.spacingL
        visible: root.selectedSection === "all" || root.selectedSection === "general"
        implicitHeight: visible ? generalColumn.implicitHeight + pad * 2 : 0

        function loadValue() {
            root.reloadChildrenRecursive(generalColumn);
        }

        Column {
            id: generalColumn
            width: parent.width
            spacing: Theme.spacingM

            SectionHeader {
                iconName: "widgets"
                title: I18n.tr("General & Surfaces")
                subtitle: I18n.tr("Clock display format, DankBar pill visibility, and optional Clock sub-tabs")
            }

            SectionDivider {}

            SelectionSetting {
                settingKey: "timeFormatOverride"
                label: I18n.tr("Time Format")
                description: I18n.tr("Follow DMS system clock format or force 12-hour / 24-hour display")
                defaultValue: "system"
                options: [
                    { label: I18n.tr("Follow DMS"), value: "system" },
                    { label: I18n.tr("12-hour"), value: "12h" },
                    { label: I18n.tr("24-hour"), value: "24h" }
                ]
            }

            SelectionSetting {
                settingKey: "barVisibility"
                label: I18n.tr("DankBar Pill Visibility")
                description: I18n.tr("Control when the Clock pill appears in DankBar")
                defaultValue: "auto"
                options: [
                    { label: I18n.tr("Auto when active / ringing"), value: "auto" },
                    { label: I18n.tr("Always"), value: "always" },
                    { label: I18n.tr("Hidden"), value: "hidden" }
                ]
            }

            ToggleSetting {
                settingKey: "showWorldClockTab"
                label: I18n.tr("Show World Clock Tab")
                description: I18n.tr("Display the World Clock sub-tab inside the DDash Clock tab")
                defaultValue: true
            }

            ToggleSetting {
                settingKey: "showPomodoroTab"
                label: I18n.tr("Show Pomodoro Tab")
                description: I18n.tr("Display the Pomodoro focus sub-tab inside the DDash Clock tab")
                defaultValue: true
            }
        }
    }

    // 2. Alarms
    DCard {
        id: alarmCard
        width: parent.width
        pad: Theme.spacingL
        visible: root.selectedSection === "all" || root.selectedSection === "alarm"
        implicitHeight: visible ? alarmColumn.implicitHeight + pad * 2 : 0

        function loadValue() {
            root.reloadChildrenRecursive(alarmColumn);
        }

        Column {
            id: alarmColumn
            width: parent.width
            spacing: Theme.spacingM

            SectionHeader {
                iconName: "alarm"
                title: I18n.tr("Alarms")
                subtitle: I18n.tr("Alert ring behavior, sound selection, snooze duration, and wake-from-sleep grace")
            }

            SectionDivider {}

            SubSectionLabel {
                text: I18n.tr("ALARM ALERTS & SOUND")
            }

            AlertModeControls {
                modeKey: "alarm"
                defaultRingMode: "loop"
                defaultSound: "alarm-clock-elapsed"
                defaultUrgency: "critical"
                defaultBypassDnd: true
                interactiveDescription: I18n.tr("Include Snooze and Dismiss action buttons on alarm notifications")
            }

            SectionDivider {}

            SubSectionLabel {
                text: I18n.tr("TIMING & WAKE RECOVERY")
            }

            SliderSetting {
                settingKey: "snoozeDurationMinutes"
                label: I18n.tr("Snooze Duration")
                description: I18n.tr("Minutes to delay an alarm when snoozed")
                defaultValue: 10
                minimum: 1
                maximum: 60
                unit: " min"
            }

            SliderSetting {
                settingKey: "alarmAutoStopMinutes"
                label: I18n.tr("Safety Auto-Stop Timeout")
                description: I18n.tr("Automatically silence an unattended ringing alarm after this duration")
                defaultValue: 5
                minimum: 1
                maximum: 60
                unit: " min"
            }

            SliderSetting {
                settingKey: "missedAlarmGraceMinutes"
                label: I18n.tr("Missed-Alarm Grace Window")
                description: I18n.tr("Ring immediately if the system wakes within this window after a scheduled alarm; older alarms show a Missed Alarm notice (0 disables grace ringing)")
                defaultValue: 5
                minimum: 0
                maximum: 60
                unit: " min"
            }
        }
    }

    // 3. Timers
    DCard {
        id: timerCard
        width: parent.width
        pad: Theme.spacingL
        visible: root.selectedSection === "all" || root.selectedSection === "timer"
        implicitHeight: visible ? timerColumn.implicitHeight + pad * 2 : 0

        function loadValue() {
            root.reloadChildrenRecursive(timerColumn);
        }

        Column {
            id: timerColumn
            width: parent.width
            spacing: Theme.spacingM

            SectionHeader {
                iconName: "hourglass_bottom"
                title: I18n.tr("Timers")
                subtitle: I18n.tr("Countdown completion alerts, sound preview, safety timeout, and negative overtime")
            }

            SectionDivider {}

            SubSectionLabel {
                text: I18n.tr("TIMER ALERTS & SOUND")
            }

            AlertModeControls {
                modeKey: "timer"
                defaultRingMode: "loop"
                defaultSound: "alarm-clock-elapsed"
                defaultUrgency: "normal"
                defaultBypassDnd: false
                interactiveDescription: I18n.tr("Include +1 min and Dismiss action buttons on timer notifications")
            }

            SectionDivider {}

            SubSectionLabel {
                text: I18n.tr("TIMER BEHAVIOR")
            }

            SliderSetting {
                settingKey: "timerAutoStopMinutes"
                label: I18n.tr("Safety Auto-Stop Timeout")
                description: I18n.tr("Automatically stop unattended ringing timer and Pomodoro alerts after this duration")
                defaultValue: 5
                minimum: 1
                maximum: 60
                unit: " min"
            }

            ToggleSetting {
                settingKey: "timerOvertimeEnabled"
                label: I18n.tr("Count Negative Overtime")
                description: I18n.tr("Show elapsed overtime (e.g. -00:15) while a completed timer is ringing")
                defaultValue: true
            }
        }
    }

    // 4. Pomodoro
    DCard {
        id: pomodoroCard
        width: parent.width
        pad: Theme.spacingL
        visible: root.selectedSection === "all" || root.selectedSection === "pomodoro"
        implicitHeight: visible ? pomodoroColumn.implicitHeight + pad * 2 : 0

        function loadValue() {
            root.reloadChildrenRecursive(pomodoroColumn);
        }

        Column {
            id: pomodoroColumn
            width: parent.width
            spacing: Theme.spacingM

            SectionHeader {
                iconName: "self_improvement"
                title: I18n.tr("Pomodoro")
                subtitle: I18n.tr("Focus and break intervals, cycle automation, auto Do Not Disturb, and completion alerts")
            }

            SectionDivider {}

            SubSectionLabel {
                text: I18n.tr("FOCUS & BREAK CYCLE")
            }

            SliderSetting {
                settingKey: "pomodoroWorkMinutes"
                label: I18n.tr("Work Duration")
                description: I18n.tr("Length of each focused Work session")
                defaultValue: 25
                minimum: 1
                maximum: 180
                unit: " min"
            }

            SliderSetting {
                settingKey: "pomodoroShortBreakMinutes"
                label: I18n.tr("Short Break Duration")
                description: I18n.tr("Length of Short Breaks between Work sessions")
                defaultValue: 5
                minimum: 1
                maximum: 60
                unit: " min"
            }

            SliderSetting {
                settingKey: "pomodoroLongBreakMinutes"
                label: I18n.tr("Long Break Duration")
                description: I18n.tr("Length of the Long Break after completing a full Work cycle")
                defaultValue: 15
                minimum: 1
                maximum: 90
                unit: " min"
            }

            SliderSetting {
                settingKey: "pomodoroSessionsPerCycle"
                label: I18n.tr("Sessions per Cycle")
                description: I18n.tr("Completed Work sessions required before triggering a Long Break")
                defaultValue: 4
                minimum: 1
                maximum: 12
                unit: ""
            }

            ToggleSetting {
                settingKey: "pomodoroAutoAdvance"
                label: I18n.tr("Auto-Advance Phases")
                description: I18n.tr("Automatically start the next Work or Break phase as soon as the current phase completes")
                defaultValue: false
            }

            ToggleSetting {
                settingKey: "pomodoroAutoDnd"
                label: I18n.tr("Auto Do Not Disturb During Work")
                description: I18n.tr("Enable DMS Do Not Disturb during active Work sessions and restore your prior DND state on pause, reset, or break")
                defaultValue: false
            }

            SectionDivider {}

            SubSectionLabel {
                text: I18n.tr("POMODORO ALERTS & SOUND")
            }

            AlertModeControls {
                modeKey: "pomodoro"
                defaultRingMode: "chime"
                defaultSound: "complete"
                defaultUrgency: "normal"
                defaultBypassDnd: false
                interactiveDescription: I18n.tr("Include a Dismiss action button on Pomodoro phase completion notifications")
            }
        }
    }
}
