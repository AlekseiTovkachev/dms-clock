import QtQuick
import qs.Common
import qs.Services
import qs.DCommon.Widgets
import qs.Modules.Plugins

DashCardComponent {
    id: root

    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    property real nowMs: Date.now()

    clickable: true
    opensTab: true

    function formatLocalTime(ms) {
        const d = new Date(ms);
        const use24 = daemon ? daemon.use24HourClock : SettingsData.use24HourClock;
        const minutes = String(d.getMinutes()).padStart(2, "0");
        if (use24) {
            return String(d.getHours()).padStart(2, "0") + ":" + minutes;
        }
        const h12 = d.getHours() % 12 || 12;
        const suffix = d.getHours() >= 12 ? "PM" : "AM";
        return h12 + ":" + minutes + " " + suffix;
    }

    Timer {
        interval: 1000
        repeat: true
        running: root.live
        triggeredOnStart: true
        onTriggered: root.nowMs = Date.now()
    }

    Column {
        anchors.centerIn: parent
        spacing: Theme.spacingXS

        Row {
            anchors.horizontalCenter: parent.horizontalCenter
            spacing: Theme.spacingS

            DIcon {
                anchors.verticalCenter: parent.verticalCenter
                name: (root.daemon && root.daemon.hasRingingAlerts) ? "notifications_active" : "alarm"
                size: Theme.iconSize
                color: (root.daemon && root.daemon.hasRingingAlerts) ? Theme.error : root.accentColor
            }

            NumericText {
                anchors.verticalCenter: parent.verticalCenter
                text: root.formatLocalTime(root.nowMs)
                font.pixelSize: Theme.fontSizeXXLarge
                font.weight: Theme.fontWeightMedium
                color: root.contentColor
            }
        }

        StyledText {
            anchors.horizontalCenter: parent.horizontalCenter
            text: {
                if (root.daemon && root.daemon.hasRingingAlerts)
                    return I18n.tr("Alert ringing");
                if (root.daemon && root.daemon.hasActiveWork)
                    return I18n.tr("Active timer or stopwatch");
                return I18n.tr("Clock");
            }
            font.pixelSize: Theme.fontSizeSmall
            color: root.mutedColor
        }
    }
}
