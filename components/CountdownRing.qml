import QtQuick
import qs.Common
import qs.DCommon.Widgets

DRingGauge {
    id: root
    required property string title
    required property string readout
    property string statusText: ""
    property color titleColor: Theme.surfaceVariantText
    property color readoutColor: Theme.surfaceText

    height: width
    strokeWidth: 7
    trackColor: Theme.withAlpha(Theme.onSurface, 0.10)
    animated: false

    Column {
        anchors.centerIn: parent
        width: root.width * 0.78
        spacing: Theme.spacingXS

        StyledText {
            width: parent.width; text: root.title; textFormat: Text.PlainText
            horizontalAlignment: Text.AlignHCenter; color: root.titleColor
            font.pixelSize: Theme.fontSizeSmall; elide: Text.ElideRight; maximumLineCount: 1
        }
        StyledText {
            width: parent.width; text: root.readout
            horizontalAlignment: Text.AlignHCenter; font.features: ({ "tnum": 1 })
            font.pixelSize: Math.max(Theme.fontSizeMedium, Math.round(root.width * 0.21)); minimumPixelSize: Theme.fontSizeMedium; fontSizeMode: Text.HorizontalFit
            font.weight: Theme.fontWeightMedium; color: root.readoutColor
        }
        StyledText {
            visible: root.statusText !== ""; anchors.horizontalCenter: parent.horizontalCenter
            text: root.statusText; color: root.ringColor; font.pixelSize: Theme.fontSizeSmall
        }
    }
}
