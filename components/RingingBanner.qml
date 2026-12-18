import QtQuick
import qs.Common
import qs.DCommon.Widgets

DCard {
    id: root

    property var daemon: null

    readonly property var alerts: daemon ? (daemon.ringingAlerts || []) : []
    readonly property bool hasAlerts: alerts.length > 0

    visible: hasAlerts
    width: parent ? parent.width : 0
    implicitHeight: hasAlerts ? bannerRow.implicitHeight + pad * 2 : 0
    height: visible ? implicitHeight : 0
    pad: Theme.spacingM
    color: Theme.errorContainer
    border.color: Theme.error

    Row {
        id: bannerRow
        width: parent.width
        spacing: Theme.spacingM

        DIcon {
            anchors.verticalCenter: parent.verticalCenter
            name: "notifications_active"
            size: Theme.iconSize
            color: Theme.onErrorContainer
            filled: true
        }

        Column {
            anchors.verticalCenter: parent.verticalCenter
            width: parent.width - Theme.iconSize - Theme.spacingM
            spacing: Theme.spacingXXS

            StyledText {
                width: parent.width
                text: root.alerts.length === 1
                    ? (root.alerts[0].label || I18n.tr("Alert ringing"))
                    : I18n.tr("%1 alerts ringing").arg(root.alerts.length)
                font.pixelSize: Theme.fontSizeMedium
                font.weight: Theme.fontWeightBold
                color: Theme.onErrorContainer
            }

            StyledText {
                width: parent.width
                text: I18n.tr("Active alert queue synced from Clock daemon")
                font.pixelSize: Theme.fontSizeSmall
                color: Theme.onErrorContainer
                opacity: 0.85
            }
        }
    }
}
