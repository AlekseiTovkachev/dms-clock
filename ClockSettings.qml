import QtQuick
import "./components"
import Quickshell.Io
import qs.Common
import qs.Services
import qs.DCommon.Widgets
import qs.Modules.Plugins
import "./engine/settings.mjs" as SettingsMod
import "./engine/launcherOrder.mjs" as LauncherOrder

PluginSettings {
    id: root
    pluginId: "dmsClock"

    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    readonly property var liveData: SettingsData.pluginSettings[root.pluginId] ?? ({})
    property var discoveredSounds: []
    property int sectionIndex: 0
    readonly property string selectedSection: sectionTabs[sectionIndex]?.value ?? "all"

    property string activePreviewMode: ""
    readonly property AudioPlayer localPreview: AudioPlayer { showToasts: true }
    readonly property bool isPreviewPlaying: daemon ? daemon.previewPlaying : localPreview.playing

    function tr(s) { return I18n.trFor("dmsClock", s) }

    readonly property var sectionTabs: [
        { value: "all", label: tr("All"), icon: "tune" },
        { value: "general", label: tr("General"), icon: "widgets" },
        { value: "alarm", label: tr("Alarms"), icon: "alarm" },
        { value: "timer", label: tr("Timers"), icon: "hourglass_bottom" },
        { value: "pomodoro", label: tr("Pomodoro"), icon: "self_improvement" }
    ]
    readonly property var ringModeOptions: [
        { label: tr("Loop until dismissed"), value: "loop" },
        { label: tr("Single chime"), value: "chime" },
        { label: tr("Notification only (silent)"), value: "silent" }
    ]
    readonly property var urgencyOptions: [
        { label: tr("Low"), value: "low" },
        { label: tr("Normal"), value: "normal" },
        { label: tr("Critical"), value: "critical" }
    ]

    onIsPreviewPlayingChanged: if (!isPreviewPlaying) activePreviewMode = ""

    function reloadChildrenRecursive(container) {
        for (const child of (container?.children ?? [])) {
            if (!child) continue
            if (typeof child.loadValue === "function") child.loadValue()
            else if (child.children?.length > 0) reloadChildrenRecursive(child)
        }
    }

    function stopSoundPreview() { activePreviewMode = ""; daemon?.stopTestSound(); localPreview.stop() }
    function playSoundPreview(modeKey, resolvedPath) {
        const target = resolvedPath || modeKey || "alarm"
        if (daemon) daemon.testSound(target); else localPreview.playPreview(target, null)
        activePreviewMode = modeKey || ""
    }

    Component.onCompleted: soundDiscoveryProcess.running = true
    Component.onDestruction: localPreview.stop()

    Process {
        id: soundDiscoveryProcess
        command: ["ls", "-1", SettingsMod.FREEDESKTOP_SOUND_DIR]
        running: false
        stdout: StdioCollector {
            onStreamFinished: {
                const parsed = SettingsMod.parseDiscoveredSoundsOutput(text || "", SettingsMod.FREEDESKTOP_SOUND_DIR)
                if (parsed.length > 0) root.discoveredSounds = parsed
            }
        }
    }

    component SectionDivider: Rectangle { width: parent.width; height: 1; color: Theme.withAlpha(Theme.outlineVariant, 0.45) }
    component SubSectionLabel: StyledText { width: parent.width; font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium; color: Theme.surfaceVariantText }
    component MinSlider: SliderSetting { minimum: 1; maximum: 60; unit: " min" }

    component SettingsCard: DCard {
        id: card
        required property string sectionId
        required property string iconName
        required property string title
        property string subtitle: ""
        default property alias body: cardBody.data

        width: parent.width; pad: Theme.spacingL
        visible: root.selectedSection === "all" || root.selectedSection === card.sectionId
        implicitHeight: visible ? cardColumn.implicitHeight + pad * 2 : 0
        function loadValue() { root.reloadChildrenRecursive(cardBody) }

        Column {
            id: cardColumn; width: parent.width; spacing: Theme.spacingM
            Row {
                width: parent.width; spacing: Theme.spacingS
                DIcon { anchors.verticalCenter: parent.verticalCenter; name: card.iconName; size: Theme.iconSizeMedium; color: Theme.primary }
                Column {
                    width: parent.width - Theme.iconSizeMedium - Theme.spacingS; spacing: 1; anchors.verticalCenter: parent.verticalCenter
                    StyledText { width: parent.width; text: card.title; font.pixelSize: Theme.fontSizeLarge; font.weight: Theme.fontWeightMedium; color: Theme.surfaceText; elide: Text.ElideRight }
                    StyledText { width: parent.width; visible: card.subtitle !== ""; text: card.subtitle; font.pixelSize: Theme.fontSizeSmall; color: Theme.surfaceVariantText; wrapMode: Text.WordWrap }
                }
            }
            SectionDivider {}
            Column { id: cardBody; width: parent.width; spacing: Theme.spacingM }
        }
    }

    component AlertModeControls: Column {
        id: modeGroup
        required property string modeKey
        required property string defaultRingMode
        required property string defaultSound
        required property string defaultUrgency
        required property bool defaultBypassDnd
        required property string interactiveDescription

        width: parent.width; spacing: Theme.spacingM
        readonly property string savedSoundValue: typeof root.liveData[modeKey + "Sound"] === "string" && root.liveData[modeKey + "Sound"].length > 0 ? root.liveData[modeKey + "Sound"] : defaultSound
        readonly property var resolvedSoundOptions: SettingsMod.buildSoundOptions(root.discoveredSounds, savedSoundValue)
        readonly property var soundResolution: SettingsMod.inspectSoundResolution({ sound: soundSetting.value, customSoundPath: customSoundSetting.value }, modeKey)
        readonly property bool isModePreviewPlaying: root.isPreviewPlaying && root.activePreviewMode === modeKey

        function loadValue() { for (const s of [ringModeSetting, soundSetting, customSoundSetting, urgencySetting, interactiveSetting, bypassDndSetting]) s.loadValue() }

        SelectionSetting { id: ringModeSetting; settingKey: modeGroup.modeKey + "RingMode"; label: root.tr("Ring Mode"); description: root.tr("Choose whether audio loops until dismissed, chimes once, or stays silent"); defaultValue: modeGroup.defaultRingMode; options: root.ringModeOptions }
        SelectionSetting { id: soundSetting; settingKey: modeGroup.modeKey + "Sound"; label: root.tr("System Sound"); description: root.tr("Discovered freedesktop audio cues from /usr/share/sounds/freedesktop/stereo"); defaultValue: modeGroup.defaultSound; options: modeGroup.resolvedSoundOptions }
        StringSetting { id: customSoundSetting; settingKey: modeGroup.modeKey + "CustomSoundPath"; label: root.tr("Custom Audio File (Optional)"); description: root.tr("Absolute path to a local audio file (.oga, .ogg, .wav, .mp3, .flac, .opus). Overrides the system sound when valid; leave blank to use the system sound."); placeholder: root.tr("/home/user/Sounds/alert.oga"); defaultValue: "" }

        Rectangle {
            width: parent.width; implicitHeight: previewRow.implicitHeight + Theme.spacingS * 2; radius: Theme.cornerRadiusM
            color: modeGroup.soundResolution.customPathInvalid ? Theme.withAlpha(Theme.warning, 0.12) : Theme.withAlpha(Theme.onSurface, 0.04)
            border.width: modeGroup.soundResolution.customPathInvalid ? 1 : 0; border.color: Theme.withAlpha(Theme.warning, 0.45)

            Row {
                id: previewRow
                anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: Theme.spacingM } spacing: Theme.spacingS
                DIcon { name: modeGroup.soundResolution.customPathInvalid ? "warning" : ringModeSetting.value === "silent" ? "notifications_off" : "volume_up"; size: Theme.iconSizeSmall; color: modeGroup.soundResolution.customPathInvalid ? Theme.warning : Theme.primary; anchors.verticalCenter: parent.verticalCenter }
                StyledText {
                    width: Math.max(80, parent.width - Theme.iconSizeSmall - testBtn.width - (clearCustomBtn.visible ? clearCustomBtn.width + Theme.spacingS : 0) - Theme.spacingS * 2)
                    anchors.verticalCenter: parent.verticalCenter; font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium
                    color: modeGroup.soundResolution.customPathInvalid ? Theme.warning : Theme.surfaceText; textFormat: Text.PlainText; elide: Text.ElideMiddle
                    text: {
                        const label = SettingsMod.formatSoundPresetLabel(modeGroup.soundResolution.path)
                        if (modeGroup.soundResolution.customPathInvalid) return root.tr("Invalid custom path — falling back to %1").arg(label)
                        if (modeGroup.soundResolution.source === "custom") return root.tr("Custom sound: %1").arg(modeGroup.soundResolution.path)
                        return root.tr(ringModeSetting.value === "silent" ? "Silent mode (preview: %1)" : "Active sound: %1").arg(label)
                    }
                }
                DButton { id: clearCustomBtn; visible: (customSoundSetting.value || "").trim().length > 0; text: root.tr("Clear"); variant: "text"; buttonHeight: Theme.buttonHeightXS; anchors.verticalCenter: parent.verticalCenter; onClicked: { root.saveValue(modeGroup.modeKey + "CustomSoundPath", ""); customSoundSetting.loadValue() } }
                DButton {
                    id: testBtn; text: root.tr(modeGroup.isModePreviewPlaying ? "Stop" : "Test Sound"); iconName: modeGroup.isModePreviewPlaying ? "stop" : "play_arrow"
                    variant: modeGroup.isModePreviewPlaying ? "filled" : "tonal"; buttonHeight: Theme.buttonHeightXS; anchors.verticalCenter: parent.verticalCenter
                    onClicked: {
                        if (modeGroup.isModePreviewPlaying) { root.stopSoundPreview(); return }
                        if (typeof customSoundSetting.commit === "function") customSoundSetting.commit()
                        root.playSoundPreview(modeGroup.modeKey, SettingsMod.inspectSoundResolution({ sound: soundSetting.value, customSoundPath: customSoundSetting.value }, modeGroup.modeKey).path)
                    }
                }
            }
        }

        SelectionSetting { id: urgencySetting; settingKey: modeGroup.modeKey + "Urgency"; label: root.tr("Notification Urgency"); description: root.tr("Desktop notification priority level when this alert fires"); defaultValue: modeGroup.defaultUrgency; options: root.urgencyOptions }
        ToggleSetting { id: interactiveSetting; settingKey: modeGroup.modeKey + "InteractiveActions"; label: root.tr("Interactive Notification Actions"); description: modeGroup.interactiveDescription; defaultValue: true }
        ToggleSetting { id: bypassDndSetting; settingKey: modeGroup.modeKey + "BypassDnd"; label: root.tr("Bypass Do Not Disturb"); description: root.tr("Play alert sound and elevate notification urgency even while Do Not Disturb is active"); defaultValue: modeGroup.defaultBypassDnd }
    }

    Column {
        width: parent.width; spacing: Theme.spacingXS
        StyledText { width: parent.width; text: root.tr("DMS Clock Settings"); font.pixelSize: Theme.fontSizeXLarge; font.weight: Theme.fontWeightBold; color: Theme.surfaceText }
        StyledText { width: parent.width; text: root.tr("Configure alerts, sounds, timing behavior, and shell surfaces. Changes apply immediately."); font.pixelSize: Theme.fontSizeSmall; color: Theme.surfaceVariantText; wrapMode: Text.WordWrap }
    }

    DFilterChips { width: parent.width; model: root.sectionTabs; currentIndex: root.sectionIndex; showCheck: false; onSelectionChanged: index => { root.sectionIndex = index } }

    SettingsCard {
        sectionId: "general"; iconName: "widgets"; title: root.tr("General & Surfaces"); subtitle: root.tr("Clock display format, DankBar pill visibility, and optional Clock sub-tabs")

        SelectionSetting {
            settingKey: "timeFormatOverride"; label: root.tr("Time Format"); description: root.tr("Follow DMS system clock format or force 12-hour / 24-hour display"); defaultValue: "system"
            options: [{ label: root.tr("Follow DMS"), value: "system" }, { label: root.tr("12-hour"), value: "12h" }, { label: root.tr("24-hour"), value: "24h" }]
        }
        StringSetting { settingKey: "trigger"; label: root.tr("Launcher Trigger"); description: root.tr("Use this prefix for dedicated Clock searches. In All mode you can also type timer 20m Pizza."); defaultValue: "clock" }

        DToggle {
            id: priority
            text: root.tr("Prioritize Clock")
            visible: typeof SettingsData.setLauncherPluginOrder === "function"
            readonly property bool managed: visible && (SettingsData.isManaged?.("launcherPluginOrder") ?? false)
            readonly property bool shownInAll: visible && typeof SettingsData.getPluginAllowWithoutTrigger === "function" && SettingsData.getPluginAllowWithoutTrigger(root.pluginId)
            readonly property var current: visible ? (SettingsData.launcherPluginOrder ?? []) : []
            readonly property var plugins: visible && typeof PluginService.getLauncherPlugins === "function" ? Object.keys(PluginService.getLauncherPlugins() ?? {}) : []
            readonly property var builtIns: visible && typeof AppSearchService.getBuiltInLauncherPlugins === "function" ? (AppSearchService.getBuiltInLauncherPlugins() ?? ({})) : ({})
            readonly property bool ready: visible && typeof LauncherOrder.restoreClockOrder === "function"
            readonly property var proposed: ready ? LauncherOrder.prioritizeClock(current, plugins, builtIns) : []
            checked: ready && current[0] === root.pluginId && LauncherOrder.sameOrder(current, proposed)
            enabled: ready && !managed && (shownInAll || checked)
            description: !ready ? root.tr("Restart DMS to load launcher ordering.")
                : managed ? root.tr("Your administrator manages launcher order.")
                : !shownInAll ? root.tr("Enable Clock in DMS Settings → Launcher → Plugin visibility first.")
                : root.tr("Show Clock above Settings and other plugins in All mode. Applications still appear first. Turn off to restore the previous order.")
            onToggled: turnOn => {
                if (!enabled || turnOn === checked) return
                if (turnOn) {
                    const applied = proposed.slice()
                    root.saveValue("launcherOrderBackup", { previous: current.slice(), applied })
                    SettingsData.setLauncherPluginOrder(applied)
                } else {
                    const defaults = LauncherOrder.prioritizeClock([], plugins, builtIns)
                    SettingsData.setLauncherPluginOrder(LauncherOrder.restoreClockOrder(current, root.liveData.launcherOrderBackup, defaults))
                    root.saveValue("launcherOrderBackup", null)
                }
            }
        }

        SelectionSetting {
            settingKey: "barVisibility"; label: root.tr("DankBar Pill Visibility"); description: root.tr("Control when the Clock pill appears in DankBar"); defaultValue: "auto"
            options: [{ label: root.tr("Auto when active / ringing"), value: "auto" }, { label: root.tr("Always"), value: "always" }, { label: root.tr("Hidden"), value: "hidden" }]
        }
        ToggleSetting { settingKey: "showWorldClockTab"; label: root.tr("Show World Clock Tab"); description: root.tr("Display the World Clock sub-tab inside the DDash Clock tab"); defaultValue: true }
        ToggleSetting { settingKey: "showPomodoroTab"; label: root.tr("Show Pomodoro Tab"); description: root.tr("Display the Pomodoro focus sub-tab inside the DDash Clock tab"); defaultValue: true }
    }

    SettingsCard {
        sectionId: "alarm"; iconName: "alarm"; title: root.tr("Alarms"); subtitle: root.tr("Alert ring behavior, sound selection, snooze duration, and wake-from-sleep grace")
        SubSectionLabel { text: root.tr("Alerts & sound") }
        AlertModeControls { modeKey: "alarm"; defaultRingMode: "loop"; defaultSound: "alarm-clock-elapsed"; defaultUrgency: "critical"; defaultBypassDnd: true; interactiveDescription: root.tr("Include Snooze and Dismiss action buttons on alarm notifications") }
        SectionDivider {}
        SubSectionLabel { text: root.tr("Timing & wake recovery") }
        MinSlider { settingKey: "snoozeDurationMinutes"; label: root.tr("Snooze Duration"); description: root.tr("Minutes to delay an alarm when snoozed"); defaultValue: 10 }
        MinSlider { settingKey: "alarmAutoStopMinutes"; label: root.tr("Safety Auto-Stop Timeout"); description: root.tr("Automatically silence an unattended ringing alarm after this duration"); defaultValue: 5 }
        MinSlider { settingKey: "missedAlarmGraceMinutes"; label: root.tr("Missed-Alarm Grace Window"); description: root.tr("Ring immediately if the system wakes within this window after a scheduled alarm; older alarms show a Missed Alarm notice (0 disables grace ringing)"); defaultValue: 5; minimum: 0 }
    }

    SettingsCard {
        sectionId: "timer"; iconName: "hourglass_bottom"; title: root.tr("Timers"); subtitle: root.tr("Countdown completion alerts, sound preview, safety timeout, and negative overtime")
        SubSectionLabel { text: root.tr("Alerts & sound") }
        AlertModeControls { modeKey: "timer"; defaultRingMode: "loop"; defaultSound: "alarm-clock-elapsed"; defaultUrgency: "normal"; defaultBypassDnd: false; interactiveDescription: root.tr("Include +1 min and Dismiss action buttons on timer notifications") }
        SectionDivider {}
        SubSectionLabel { text: root.tr("Behavior") }
        MinSlider { settingKey: "timerAutoStopMinutes"; label: root.tr("Safety Auto-Stop Timeout"); description: root.tr("Automatically stop unattended ringing timer and Pomodoro alerts after this duration"); defaultValue: 5 }
        ToggleSetting { settingKey: "timerOvertimeEnabled"; label: root.tr("Count Negative Overtime"); description: root.tr("Show elapsed overtime (e.g. -00:15) while a completed timer is ringing"); defaultValue: true }
    }

    SettingsCard {
        sectionId: "pomodoro"; iconName: "self_improvement"; title: root.tr("Pomodoro"); subtitle: root.tr("Focus and break intervals, cycle automation, auto Do Not Disturb, and completion alerts")
        SubSectionLabel { text: root.tr("Focus & break cycle") }
        MinSlider { settingKey: "pomodoroWorkMinutes"; label: root.tr("Work Duration"); description: root.tr("Length of each focused Work session"); defaultValue: 25; maximum: 180 }
        MinSlider { settingKey: "pomodoroShortBreakMinutes"; label: root.tr("Short Break Duration"); description: root.tr("Length of Short Breaks between Work sessions"); defaultValue: 5 }
        MinSlider { settingKey: "pomodoroLongBreakMinutes"; label: root.tr("Long Break Duration"); description: root.tr("Length of the Long Break after completing a full Work cycle"); defaultValue: 15; maximum: 90 }
        SliderSetting { settingKey: "pomodoroSessionsPerCycle"; label: root.tr("Sessions per Cycle"); description: root.tr("Completed Work sessions required before triggering a Long Break"); defaultValue: 4; minimum: 1; maximum: 12; unit: "" }
        ToggleSetting { settingKey: "pomodoroAutoAdvance"; label: root.tr("Auto-Advance Phases"); description: root.tr("Automatically start the next Work or Break phase as soon as the current phase completes"); defaultValue: false }
        ToggleSetting { settingKey: "pomodoroAutoDnd"; label: root.tr("Auto Do Not Disturb During Work"); description: root.tr("Enable DMS Do Not Disturb during active Work sessions and restore your prior DND state on pause, reset, or break"); defaultValue: false }
        SectionDivider {}
        SubSectionLabel { text: root.tr("Alerts & sound") }
        AlertModeControls { modeKey: "pomodoro"; defaultRingMode: "chime"; defaultSound: "complete"; defaultUrgency: "normal"; defaultBypassDnd: false; interactiveDescription: root.tr("Include a Dismiss action button on Pomodoro phase completion notifications") }
    }
}
