import QtQuick
import qs.Common
import qs.DCommon.Widgets

DCard {
    id: root
    property var daemon: null
    readonly property int _revision: daemon?.stateRevision ?? 0
    readonly property real _nowMs: daemon ? daemon.nowMs : Date.now()
    readonly property var rows: { void _revision; return daemon?.hasRingingAlerts ? (daemon.getSurfaceProjection(_nowMs).ringingRows ?? []) : [] }
    readonly property bool hasAlerts: rows.length > 0

    function tr(s) { return I18n.trFor("dmsClock", s) }

    visible: hasAlerts; width: parent ? parent.width : 0
    implicitHeight: hasAlerts ? mainColumn.implicitHeight + pad * 2 : 0; height: visible ? implicitHeight : 0
    pad: Theme.spacingM; color: Theme.errorContainer; border.color: Theme.error

    Column {
        id: mainColumn; width: parent.width; spacing: Theme.spacingS

        Item {
            width: parent.width; height: Math.max(headerLeft.implicitHeight, dismissAllBtn.visible ? dismissAllBtn.implicitHeight : 0)
            Row {
                id: headerLeft; anchors { left: parent.left; verticalCenter: parent.verticalCenter } spacing: Theme.spacingS
                DIcon { anchors.verticalCenter: parent.verticalCenter; name: "notifications_active"; size: Theme.iconSize; color: Theme.onErrorContainer; filled: true }
                StyledText { anchors.verticalCenter: parent.verticalCenter; text: root.rows.length === 1 ? root.tr("1 alert ringing") : root.tr("%1 alerts ringing").arg(root.rows.length); font.pixelSize: Theme.fontSizeMedium; font.weight: Theme.fontWeightBold; color: Theme.onErrorContainer }
            }
            DButton { id: dismissAllBtn; anchors { right: parent.right; verticalCenter: parent.verticalCenter } visible: root.rows.length > 1; text: root.tr("Dismiss All"); iconName: "notifications_off"; variant: "filled"; danger: true; buttonHeight: Theme.buttonHeightXS; onClicked: root.daemon?.dismissAllAlerts() }
        }

        Repeater {
            model: root.rows.length
            StyledRect {
                id: alertRowCard; required property int index
                readonly property var row: root.rows[index] ?? null
                visible: row !== null; width: mainColumn.width; implicitHeight: rowContainer.implicitHeight + Theme.spacingS * 2
                radius: Theme.cornerRadiusM; color: Theme.withAlpha(Theme.surface, 0.22); border.width: 1; border.color: Theme.withAlpha(Theme.onErrorContainer, 0.18)

                Item {
                    id: rowContainer
                    anchors { left: parent.left; right: parent.right; verticalCenter: parent.verticalCenter; margins: Theme.spacingS }
                    implicitHeight: Math.max(infoRow.implicitHeight, actionsRow.implicitHeight)

                    Row {
                        id: infoRow; anchors { left: parent.left; right: actionsRow.left; rightMargin: Theme.spacingS; verticalCenter: parent.verticalCenter } spacing: Theme.spacingS
                        DIcon { anchors.verticalCenter: parent.verticalCenter; name: alertRowCard.row?.icon ?? "alarm"; size: Theme.iconSizeMedium; color: Theme.onErrorContainer; filled: true }
                        Column {
                            anchors.verticalCenter: parent.verticalCenter; width: Math.max(0, infoRow.width - Theme.iconSizeMedium - Theme.spacingS); spacing: Theme.spacingXXS
                            StyledText { width: parent.width; text: alertRowCard.row?.title ?? root.tr("Alert"); textFormat: Text.PlainText; font.pixelSize: Theme.fontSizeMedium; font.weight: Theme.fontWeightBold; color: Theme.onErrorContainer; elide: Text.ElideRight; maximumLineCount: 1 }
                            StyledText { width: parent.width; text: alertRowCard.row?.subtitle ?? ""; font.pixelSize: Theme.fontSizeSmall; color: Theme.onErrorContainer; opacity: 0.88; elide: Text.ElideRight; maximumLineCount: 1 }
                        }
                    }

                    Row {
                        id: actionsRow; anchors { right: parent.right; verticalCenter: parent.verticalCenter } spacing: Theme.spacingXS
                        DButton { visible: !!alertRowCard.row?.secondary; text: alertRowCard.row?.secondary ? root.tr(alertRowCard.row.secondary.label) : ""; variant: "outlined"; textColor: Theme.onErrorContainer; buttonHeight: Theme.buttonHeightXS; onClicked: if (alertRowCard.row?.secondary) root.daemon?.dispatch(alertRowCard.row.secondary.command) }
                        DButton { text: alertRowCard.row?.primary ? root.tr(alertRowCard.row.primary.label) : ""; variant: "filled"; danger: alertRowCard.row?.primary?.danger === true; buttonHeight: Theme.buttonHeightXS; onClicked: if (alertRowCard.row?.primary) root.daemon?.dispatch(alertRowCard.row.primary.command) }
                    }
                }
            }
        }
    }
}
