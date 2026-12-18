import QtQuick
import qs.Common
import qs.DCommon.Widgets

Item {
    id: root

    property var daemon: null
    property bool live: false

    implicitHeight: card.implicitHeight

    DCard {
        id: card
        width: parent.width
        implicitHeight: contentCol.implicitHeight + pad * 2
        pad: Theme.spacingL

        Column {
            id: contentCol
            width: parent.width
            spacing: Theme.spacingS

            DIcon {
                anchors.horizontalCenter: parent.horizontalCenter
                name: "alarm"
                size: Theme.iconSizeLarge
                color: card.accentColor
            }

            StyledText {
                anchors.horizontalCenter: parent.horizontalCenter
                text: I18n.tr("Alarms")
                font.pixelSize: Theme.fontSizeLarge
                font.weight: Theme.fontWeightMedium
                color: card.contentColor
            }

            StyledText {
                anchors.horizontalCenter: parent.horizontalCenter
                text: I18n.tr("No alarms scheduled yet")
                font.pixelSize: Theme.fontSizeSmall
                color: card.mutedColor
            }
        }
    }
}
