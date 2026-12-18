import QtQuick
import qs.Common
import qs.Services
import qs.DCommon.Widgets
import qs.Modules.Plugins

PluginComponent {
    id: root

    property var popoutService: null
    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    readonly property bool shouldShowPill: daemon ? daemon.barVisible : (pluginData.barVisibility === "always")

    function syncPillVisibility() {
        setVisibilityOverride(shouldShowPill);
    }

    onShouldShowPillChanged: syncPillVisibility()
    Component.onCompleted: syncPillVisibility()

    pillClickAction: (x, y, width, section, screen) => {
        const service = root.popoutService || PopoutService;
        if (service && typeof service.toggleDankDash === "function") {
            service.toggleDankDash("plugin_" + (root.pluginId || "dmsClock"), x, y, width, section, screen);
        }
    }

    horizontalBarPill: Component {
        Row {
            spacing: Theme.spacingXS

            DIcon {
                anchors.verticalCenter: parent.verticalCenter
                name: (root.daemon && root.daemon.hasRingingAlerts) ? "notifications_active" : "alarm"
                size: root.iconSize
                color: (root.daemon && root.daemon.hasRingingAlerts) ? Theme.error : Theme.widgetIconColor
            }

            StyledText {
                anchors.verticalCenter: parent.verticalCenter
                text: (root.daemon && root.daemon.hasRingingAlerts)
                    ? I18n.tr("Ringing")
                    : I18n.tr("Clock")
                font.pixelSize: root.textSize
                color: Theme.widgetTextColor
            }
        }
    }

    verticalBarPill: Component {
        Column {
            spacing: Theme.spacingXXS

            DIcon {
                anchors.horizontalCenter: parent.horizontalCenter
                name: (root.daemon && root.daemon.hasRingingAlerts) ? "notifications_active" : "alarm"
                size: root.iconSize
                color: (root.daemon && root.daemon.hasRingingAlerts) ? Theme.error : Theme.widgetIconColor
            }
        }
    }
}
