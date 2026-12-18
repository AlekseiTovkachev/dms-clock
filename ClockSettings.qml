import QtQuick
import qs.Common
import qs.DCommon.Widgets
import qs.Modules.Plugins

PluginSettings {
    id: root

    pluginId: "dmsClock"

    StyledText {
        width: parent.width
        text: I18n.tr("DMS Clock")
        font.pixelSize: Theme.fontSizeLarge
        font.weight: Theme.fontWeightBold
        color: Theme.surfaceText
    }

    SelectionSetting {
        settingKey: "barVisibility"
        label: I18n.tr("DankBar Pill Visibility")
        description: I18n.tr("Show the DankBar pill automatically when active or ringing, always, or keep it hidden")
        defaultValue: "auto"
        options: [
            { label: I18n.tr("Auto (Active / Ringing)"), value: "auto" },
            { label: I18n.tr("Always"), value: "always" },
            { label: I18n.tr("Hidden"), value: "hidden" }
        ]
    }

    SelectionSetting {
        settingKey: "timeFormatOverride"
        label: I18n.tr("Time Format")
        description: I18n.tr("Follow DMS system clock format or force 24-hour / 12-hour display")
        defaultValue: "system"
        options: [
            { label: I18n.tr("System default"), value: "system" },
            { label: I18n.tr("24-hour"), value: "24h" },
            { label: I18n.tr("12-hour"), value: "12h" }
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
        description: I18n.tr("Display the Pomodoro sub-tab inside the DDash Clock tab")
        defaultValue: true
    }
}
