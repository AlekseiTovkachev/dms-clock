import QtQuick
import qs.Common
import qs.DCommon.Widgets

DCard {
    id: root

    property var daemon: null

    readonly property var alerts: daemon ? (daemon.ringingAlerts || []) : []
    readonly property bool hasAlerts: alerts.length > 0
    readonly property int revision: daemon ? daemon.stateRevision : 0
    readonly property real nowMs: daemon ? daemon.nowMs : Date.now()
    readonly property bool overtimeEnabled: daemon && daemon.settings ? daemon.settings.timerOvertimeEnabled !== false : true

    visible: hasAlerts
    width: parent ? parent.width : 0
    implicitHeight: hasAlerts ? mainColumn.implicitHeight + pad * 2 : 0
    height: visible ? implicitHeight : 0
    pad: Theme.spacingM
    color: Theme.errorContainer
    border.color: Theme.error

    function iconForSource(sourceType) {
        if (sourceType === "alarm")
            return "alarm";
        if (sourceType === "pomodoro")
            return "self_improvement";
        return "hourglass_bottom";
    }

    function subtitleForAlert(alert, rev) {
        void rev;
        if (!alert)
            return "";
        if (alert.sourceType === "timer") {
            if (root.overtimeEnabled && typeof alert.startedAtMs === "number" && root.daemon) {
                const elapsed = Math.max(0, root.nowMs - alert.startedAtMs);
                return I18n.trFor("dmsClock", "Timer • %1").arg(root.daemon.formatOvertimeDuration(elapsed));
            }
            return I18n.trFor("dmsClock", "Timer finished");
        }
        if (alert.sourceType === "alarm")
            return I18n.trFor("dmsClock", "Alarm ringing");
        if (alert.sourceType === "pomodoro")
            return I18n.trFor("dmsClock", "Pomodoro complete");
        return I18n.trFor("dmsClock", "Alert ringing");
    }

    Column {
        id: mainColumn
        width: parent.width
        spacing: Theme.spacingS

        // Banner Header
        Item {
            width: parent.width
            height: Math.max(headerLeft.implicitHeight, dismissAllBtn.visible ? dismissAllBtn.implicitHeight : 0)

            Row {
                id: headerLeft
                anchors.left: parent.left
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.spacingS

                DIcon {
                    anchors.verticalCenter: parent.verticalCenter
                    name: "notifications_active"
                    size: Theme.iconSize
                    color: Theme.onErrorContainer
                    filled: true
                }

                StyledText {
                    anchors.verticalCenter: parent.verticalCenter
                    text: root.alerts.length === 1
                        ? I18n.trFor("dmsClock", "1 alert ringing")
                        : I18n.trFor("dmsClock", "%1 alerts ringing").arg(root.alerts.length)
                    font.pixelSize: Theme.fontSizeMedium
                    font.weight: Theme.fontWeightBold
                    color: Theme.onErrorContainer
                }
            }

            DButton {
                id: dismissAllBtn
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                visible: root.alerts.length > 1
                text: I18n.trFor("dmsClock", "Dismiss All")
                iconName: "notifications_off"
                variant: "filled"
                danger: true
                buttonHeight: Theme.buttonHeightXS
                onClicked: {
                    if (root.daemon)
                        root.daemon.dismissAllAlerts();
                }
            }
        }

        // Individual ringing alert rows
        Repeater {
            model: root.alerts

            StyledRect {
                id: alertRowCard
                required property var modelData
                required property int index

                width: mainColumn.width
                implicitHeight: rowContainer.implicitHeight + Theme.spacingS * 2
                radius: Theme.cornerRadiusM
                color: Theme.withAlpha(Theme.surface, 0.22)
                border.width: 1
                border.color: Theme.withAlpha(Theme.onErrorContainer, 0.18)

                Item {
                    id: rowContainer
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    anchors.margins: Theme.spacingS
                    implicitHeight: Math.max(infoRow.implicitHeight, actionsRow.implicitHeight)

                    Row {
                        id: infoRow
                        anchors.left: parent.left
                        anchors.right: actionsRow.left
                        anchors.rightMargin: Theme.spacingS
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.spacingS

                        DIcon {
                            anchors.verticalCenter: parent.verticalCenter
                            name: root.iconForSource(alertRowCard.modelData.sourceType)
                            size: Theme.iconSizeMedium
                            color: Theme.onErrorContainer
                            filled: true
                        }

                        Column {
                            anchors.verticalCenter: parent.verticalCenter
                            width: Math.max(0, infoRow.width - Theme.iconSizeMedium - Theme.spacingS)
                            spacing: Theme.spacingXXS

                            StyledText {
                                width: parent.width
                                text: alertRowCard.modelData.label || I18n.trFor("dmsClock", "Alert")
                                font.pixelSize: Theme.fontSizeMedium
                                font.weight: Theme.fontWeightBold
                                color: Theme.onErrorContainer
                                elide: Text.ElideRight
                                maximumLineCount: 1
                            }

                            StyledText {
                                width: parent.width
                                text: root.subtitleForAlert(alertRowCard.modelData, root.revision)
                                font.pixelSize: Theme.fontSizeSmall
                                color: Theme.onErrorContainer
                                opacity: 0.88
                                elide: Text.ElideRight
                                maximumLineCount: 1
                            }
                        }
                    }

                    Row {
                        id: actionsRow
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.spacingXS

                        DButton {
                            visible: alertRowCard.modelData.sourceType === "timer"
                            text: I18n.trFor("dmsClock", "+1 min")
                            variant: "outlined"
                            textColor: Theme.onErrorContainer
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: {
                                if (root.daemon)
                                    root.daemon.handleAlertAction(alertRowCard.modelData.id, "addMinute");
                            }
                        }

                        DButton {
                            visible: alertRowCard.modelData.sourceType === "alarm"
                            text: I18n.trFor("dmsClock", "Snooze")
                            variant: "outlined"
                            textColor: Theme.onErrorContainer
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: {
                                if (root.daemon)
                                    root.daemon.handleAlertAction(alertRowCard.modelData.id, "snooze");
                            }
                        }

                        DButton {
                            text: I18n.trFor("dmsClock", "Dismiss")
                            variant: "filled"
                            danger: true
                            buttonHeight: Theme.buttonHeightXS
                            onClicked: {
                                if (root.daemon)
                                    root.daemon.handleAlertAction(alertRowCard.modelData.id, "dismiss");
                            }
                        }
                    }
                }
            }
        }
    }
}
