import QtQuick
import QtQuick.Layouts
import qs.Common
import qs.DCommon.Widgets
import "../engine/engine.mjs" as ClockEngineMod

Item {
    id: root

    property var daemon: null
    property bool live: false

    property real nowMs: Date.now()
    property bool pickerOpen: false
    property string searchQuery: ""

    readonly property int _daemonRevision: daemon ? daemon.stateRevision : 0
    readonly property bool _use24Hour: daemon ? daemon.use24HourClock : SettingsData.use24HourClock
    readonly property string _localAbbr: daemon ? daemon.localTimezoneAbbr : ""
    readonly property var _savedCities: {
        const _rev = _daemonRevision;
        return daemon && Array.isArray(daemon.worldClocks) ? daemon.worldClocks : [];
    }

    readonly property var localDisplay: {
        const _rev = _daemonRevision;
        const ts = root.nowMs;
        if (daemon && typeof daemon.getLocalClockDisplay === "function") {
            return daemon.getLocalClockDisplay(ts);
        }
        return ClockEngineMod.computeLocalClockDisplay(
            ts,
            ClockEngineMod.getLocalOffsetMinutes(ts),
            root._localAbbr,
            root._use24Hour
        );
    }

    readonly property var cityDisplays: {
        const _rev = _daemonRevision;
        const _24h = root._use24Hour;
        const ts = root.nowMs;
        if (daemon && typeof daemon.getWorldClockDisplays === "function") {
            return daemon.getWorldClockDisplays(ts);
        }
        const localOffset = ClockEngineMod.getLocalOffsetMinutes(ts);
        const list = root._savedCities;
        const out = [];
        for (let i = 0; i < list.length; i++) {
            out.push(ClockEngineMod.computeWorldClockDisplay(list[i], ts, localOffset, _24h));
        }
        return out;
    }

    readonly property var _addedIdMap: {
        const map = {};
        const list = root._savedCities;
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (c && c.id) {
                map[c.id] = true;
            }
        }
        return map;
    }

    readonly property var searchResults: {
        if (!root.pickerOpen)
            return [];
        if (daemon && typeof daemon.searchWorldClockCities === "function") {
            return daemon.searchWorldClockCities(root.searchQuery, 40);
        }
        return ClockEngineMod.searchWorldClockCatalog(root.searchQuery, { limit: 40 });
    }

    implicitHeight: mainColumn.implicitHeight

    function handleKeyEvent(event) {
        if (root.pickerOpen && event.key === Qt.Key_Escape) {
            root.pickerOpen = false;
            root.searchQuery = "";
            event.accepted = true;
            return true;
        }
        return false;
    }

    onLiveChanged: {
        if (live) {
            root.nowMs = Date.now();
        }
    }

    Component.onCompleted: {
        root.nowMs = Date.now();
    }

    Timer {
        id: liveClockTimer
        interval: 1000
        repeat: true
        running: root.live
        onTriggered: root.nowMs = Date.now()
    }

    ColumnLayout {
        id: mainColumn
        anchors.fill: parent
        spacing: Theme.spacingM

        // Local Live Clock Header Card
        DCard {
            id: localCard
            Layout.fillHeight: true
            Layout.fillWidth: true
            pad: Theme.spacingL
            implicitHeight: localRow.implicitHeight + pad * 2

            Item {
                id: localRow
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                implicitHeight: Math.max(localLeftCol.implicitHeight, addCityBtn.implicitHeight)

                Column {
                    id: localLeftCol
                    anchors.left: parent.left
                    anchors.right: addCityBtn.left
                    anchors.rightMargin: Theme.spacingM
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.spacingXS

                    Row {
                        spacing: Theme.spacingXS

                        DIcon {
                            anchors.verticalCenter: parent.verticalCenter
                            name: "schedule"
                            size: Theme.iconSizeSmall
                            color: localCard.accentColor
                        }

                        StyledText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: I18n.trFor("dmsClock", "Local Time")
                            font.pixelSize: Theme.fontSizeSmall
                            font.weight: Theme.fontWeightMedium
                            color: localCard.mutedColor
                        }

                        StyledText {
                            anchors.verticalCenter: parent.verticalCenter
                            text: "·  " + (root.localDisplay.abbr === root.localDisplay.utcOffsetLabel
                                ? root.localDisplay.utcOffsetLabel
                                : root.localDisplay.abbr + " (" + root.localDisplay.utcOffsetLabel + ")")
                            font.pixelSize: Theme.fontSizeSmall
                            color: localCard.mutedColor
                        }
                    }

                    Row {
                        spacing: Theme.spacingXS

                        NumericText {
                            id: localTimeDigits
                            text: root.localDisplay.timeDigits
                            reserveText: root._use24Hour ? "00:00:00" : "12:00:00"
                            horizontalAlignment: Text.AlignLeft
                            font.pixelSize: Theme.fontSizeDisplay
                            font.weight: Theme.fontWeightMedium
                            color: localCard.contentColor
                        }

                        StyledText {
                            id: localPeriodText
                            visible: root.localDisplay.period !== ""
                            text: root.localDisplay.period
                            font.pixelSize: Theme.fontSizeLarge
                            font.weight: Theme.fontWeightMedium
                            color: localCard.mutedColor
                            anchors.baseline: localTimeDigits.baseline
                        }
                    }

                    StyledText {
                        text: root.localDisplay.dateLabel
                        font.pixelSize: Theme.fontSizeMedium
                        color: localCard.mutedColor
                    }
                }

                DButton {
                    id: addCityBtn
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    variant: root.pickerOpen ? "outlined" : "tonal"
                    iconName: root.pickerOpen ? "close" : "add"
                    text: root.pickerOpen ? I18n.trFor("dmsClock", "Done") : I18n.trFor("dmsClock", "Add city")
                    onClicked: {
                        root.pickerOpen = !root.pickerOpen;
                        if (root.pickerOpen) {
                            searchField.forceActiveFocus();
                        } else {
                            root.searchQuery = "";
                            searchField.text = "";
                        }
                    }
                }
            }
        }

        // Offline City Search & Picker
        DCard {
            id: pickerCard
            visible: root.pickerOpen
            Layout.fillWidth: true
            pad: Theme.spacingM
            implicitHeight: visible ? pickerCol.implicitHeight + pad * 2 : 0

            Column {
                id: pickerCol
                width: parent.width
                spacing: Theme.spacingS

                DSearchField {
                    id: searchField
                    width: parent.width
                    placeholderText: I18n.trFor("dmsClock", "Search cities, countries, or offsets (e.g. Tokyo, UTC+9)")
                    text: root.searchQuery
                    onTextEdited: root.searchQuery = text
                    onCleared: root.searchQuery = ""
                }

                StyledText {
                    width: parent.width
                    text: root.searchQuery.trim() === ""
                        ? I18n.trFor("dmsClock", "Popular cities (offline catalog)")
                        : I18n.trFor("dmsClock", "%1 matching cities").arg(root.searchResults.length)
                    font.pixelSize: Theme.fontSizeSmall
                    color: pickerCard.mutedColor
                }

                StyledText {
                    visible: root.searchResults.length === 0
                    width: parent.width
                    horizontalAlignment: Text.AlignHCenter
                    topPadding: Theme.spacingM
                    bottomPadding: Theme.spacingM
                    text: I18n.trFor("dmsClock", "No cities match \"%1\"").arg(root.searchQuery.trim())
                    font.pixelSize: Theme.fontSizeMedium
                    color: pickerCard.mutedColor
                }

                Flickable {
                    id: resultsFlick
                    visible: root.searchResults.length > 0
                    width: parent.width
                    height: Math.min(240, resultsCol.implicitHeight)
                    contentWidth: width
                    contentHeight: resultsCol.implicitHeight
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds

                    Column {
                        id: resultsCol
                        width: resultsFlick.width
                        spacing: Theme.spacingXS

                        Repeater {
                            model: root.searchResults

                            delegate: StyledRect {
                                id: resultRow
                                required property var modelData
                                readonly property bool alreadyAdded: root._addedIdMap[modelData.id] === true

                                width: resultsCol.width
                                implicitHeight: Math.max(48, resultMetaCol.implicitHeight + Theme.spacingS * 2)
                                radius: Theme.cornerRadiusM
                                color: Theme.chipSurface

                                Column {
                                    id: resultMetaCol
                                    anchors.left: parent.left
                                    anchors.leftMargin: Theme.spacingM
                                    anchors.right: addEntryBtn.left
                                    anchors.rightMargin: Theme.spacingS
                                    anchors.verticalCenter: parent.verticalCenter
                                    spacing: 2

                                    StyledText {
                                        width: parent.width
                                        text: resultRow.modelData.country
                                            ? resultRow.modelData.city + ", " + resultRow.modelData.country
                                            : resultRow.modelData.city
                                        font.pixelSize: Theme.fontSizeMedium
                                        font.weight: Theme.fontWeightMedium
                                        color: Theme.onSurface
                                        elide: Text.ElideRight
                                    }

                                    StyledText {
                                        width: parent.width
                                        text: resultRow.modelData.iana + "  ·  " + ClockEngineMod.formatUtcOffset(resultRow.modelData.standardOffsetMinutes)
                                        font.pixelSize: Theme.fontSizeSmall
                                        color: Theme.onSurfaceVariant
                                        elide: Text.ElideRight
                                    }
                                }

                                DButton {
                                    id: addEntryBtn
                                    anchors.right: parent.right
                                    anchors.rightMargin: Theme.spacingS
                                    anchors.verticalCenter: parent.verticalCenter
                                    buttonHeight: Theme.buttonHeightXS
                                    variant: resultRow.alreadyAdded ? "text" : "tonal"
                                    enabled: !resultRow.alreadyAdded
                                    iconName: resultRow.alreadyAdded ? "check" : "add"
                                    text: resultRow.alreadyAdded ? I18n.trFor("dmsClock", "Added") : I18n.trFor("dmsClock", "Add")
                                    onClicked: {
                                        if (root.daemon) {
                                            root.daemon.addWorldClock(resultRow.modelData.id);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Empty State when no cities added yet
        DCard {
            id: emptyCard
            Layout.fillHeight: true
            visible: root.cityDisplays.length === 0 && !root.pickerOpen
            Layout.fillWidth: true
            pad: Theme.spacingL
            implicitHeight: visible ? emptyCol.implicitHeight + pad * 2 : 0

            Column {
                id: emptyCol
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                spacing: Theme.spacingS

                DIcon {
                    anchors.horizontalCenter: parent.horizontalCenter
                    name: "public"
                    size: Theme.iconSizeLarge
                    color: emptyCard.accentColor
                }

                StyledText {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", "No world clocks yet")
                    font.pixelSize: Theme.fontSizeLarge
                    font.weight: Theme.fontWeightMedium
                    color: emptyCard.contentColor
                }

                StyledText {
                    anchors.horizontalCenter: parent.horizontalCenter
                    text: I18n.trFor("dmsClock", "Add cities to compare times, DST offsets, and day differences offline.")
                    font.pixelSize: Theme.fontSizeSmall
                    color: emptyCard.mutedColor
                }
            }
        }

        // Reorderable Persisted Cities List
        Column {
            id: cityListCol
            visible: root.cityDisplays.length > 0
            Layout.fillWidth: true
            spacing: Theme.spacingS

            Repeater {
                model: root.cityDisplays

                delegate: DCard {
                    id: cityCard
                    required property var modelData
                    required property int index

                    width: cityListCol.width
                    pad: Theme.spacingM
                    implicitHeight: cityRow.implicitHeight + pad * 2

                    Item {
                        id: cityRow
                        width: parent.width
                        implicitHeight: Math.max(cityInfoCol.implicitHeight, cityRightRow.implicitHeight)

                        Column {
                            id: cityInfoCol
                            anchors.left: parent.left
                            anchors.right: cityRightRow.left
                            anchors.rightMargin: Theme.spacingM
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.spacingXXS

                            Row {
                                width: parent.width
                                spacing: Theme.spacingXS

                                StyledText {
                                    id: cityNameText
                                    width: Math.min(implicitWidth, parent.width)
                                    text: cityCard.modelData.city
                                    font.pixelSize: Theme.fontSizeLarge
                                    font.weight: Theme.fontWeightMedium
                                    color: cityCard.contentColor
                                    elide: Text.ElideRight
                                    wrapMode: Text.NoWrap
                                }

                                StyledText {
                                    visible: cityCard.modelData.country !== ""
                                    width: Math.max(0, Math.min(implicitWidth, parent.width - cityNameText.width - Theme.spacingXS))
                                    anchors.baseline: cityNameText.baseline
                                    text: cityCard.modelData.country
                                    font.pixelSize: Theme.fontSizeSmall
                                    color: cityCard.mutedColor
                                    elide: Text.ElideRight
                                    wrapMode: Text.NoWrap
                                }
                            }

                            Row {
                                width: parent.width
                                spacing: Theme.spacingXS

                                StyledText {
                                    text: cityCard.modelData.dayDeltaLabel
                                    font.pixelSize: Theme.fontSizeSmall
                                    font.weight: cityCard.modelData.dayDelta !== 0
                                        ? Theme.fontWeightMedium
                                        : Theme.fontWeight
                                    color: cityCard.modelData.dayDelta !== 0
                                        ? cityCard.accentColor
                                        : cityCard.mutedColor
                                }

                                StyledText {
                                    text: "·  " + cityCard.modelData.relativeOffsetLabel
                                    font.pixelSize: Theme.fontSizeSmall
                                    color: cityCard.mutedColor
                                }

                                StyledText {
                                    text: "·  " + (cityCard.modelData.abbr === cityCard.modelData.utcOffsetLabel
                                        ? cityCard.modelData.utcOffsetLabel
                                        : cityCard.modelData.abbr + " (" + cityCard.modelData.utcOffsetLabel + ")")
                                    font.pixelSize: Theme.fontSizeSmall
                                    color: cityCard.mutedColor
                                }
                            }
                        }

                        Row {
                            id: cityRightRow
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.spacingS

                            Row {
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.spacingXXS

                                NumericText {
                                    id: cityTimeDigits
                                    text: cityCard.modelData.timeDigits
                                    reserveText: root._use24Hour ? "00:00" : "12:00"
                                    horizontalAlignment: Text.AlignRight
                                    font.pixelSize: Theme.fontSizeXXLarge
                                    font.weight: Theme.fontWeightMedium
                                    color: cityCard.contentColor
                                }

                                StyledText {
                                    visible: cityCard.modelData.period !== ""
                                    anchors.baseline: cityTimeDigits.baseline
                                    text: cityCard.modelData.period
                                    font.pixelSize: Theme.fontSizeSmall
                                    font.weight: Theme.fontWeightMedium
                                    color: cityCard.mutedColor
                                }
                            }

                            Row {
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: 2

                                DIconButton {
                                    iconName: "keyboard_arrow_up"
                                    size: "s"
                                    widthMode: "narrow"
                                    enabled: cityCard.index > 0
                                    tooltipText: I18n.trFor("dmsClock", "Move up")
                                    onClicked: {
                                        if (root.daemon) {
                                            root.daemon.reorderWorldClock(cityCard.index, cityCard.index - 1);
                                        }
                                    }
                                }

                                DIconButton {
                                    iconName: "keyboard_arrow_down"
                                    size: "s"
                                    widthMode: "narrow"
                                    enabled: cityCard.index < root.cityDisplays.length - 1
                                    tooltipText: I18n.trFor("dmsClock", "Move down")
                                    onClicked: {
                                        if (root.daemon) {
                                            root.daemon.reorderWorldClock(cityCard.index, cityCard.index + 1);
                                        }
                                    }
                                }

                                DIconButton {
                                    iconName: "delete_outline"
                                    size: "s"
                                    widthMode: "narrow"
                                    tooltipText: I18n.trFor("dmsClock", "Remove city")
                                    onClicked: {
                                        if (root.daemon) {
                                            root.daemon.removeWorldClock(cityCard.modelData.id);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
