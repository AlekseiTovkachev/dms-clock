import QtQuick
import QtQuick.Layouts
import qs.Common
import qs.Services
import qs.DCommon.Widgets
import "../engine/engine.mjs" as ClockEngineMod
import "../components"

Item {
    id: root

    property var daemon: null
    property bool live: false

    property real nowMs: Date.now()
    property bool pickerOpen: false
    property bool managingCities: false
    property string searchQuery: ""
    property string hoveredCityId: ""
    property bool _weatherRefHeld: false

    readonly property int _daemonRevision: daemon?.stateRevision ?? 0
    readonly property int _weatherRevision: daemon?.weatherRevision ?? 0
    readonly property bool _use24Hour: daemon ? daemon.use24HourClock : SettingsData.use24HourClock
    readonly property bool _useFahrenheit: SettingsData.useFahrenheit
    readonly property bool _weatherEnabled: SettingsData.weatherEnabled
    readonly property string _localAbbr: daemon?.localTimezoneAbbr ?? ""
    readonly property var _savedCities: {
        void _daemonRevision;
        return daemon?.worldClocks ?? [];
    }

    readonly property var localCoords: {
        const loc = typeof WeatherService !== "undefined" ? WeatherService.location : null;
        if (loc && typeof loc.latitude === "number" && isFinite(loc.latitude)
            && typeof loc.longitude === "number" && isFinite(loc.longitude))
            return { lat: loc.latitude, lon: loc.longitude };
        if (daemon?.localTimezoneIana) {
            const byDaemon = ClockEngineMod.findCityCoordinates(null, daemon.localTimezoneIana);
            if (byDaemon)
                return byDaemon;
        }
        try {
            const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
            return tz ? ClockEngineMod.findCityCoordinates(null, tz) : null;
        } catch (e) {
            return null;
        }
    }

    readonly property var localWeather: {
        void _useFahrenheit;
        if (!_weatherEnabled || typeof WeatherService === "undefined")
            return null;
        const w = WeatherService.weather;
        if (!w?.available)
            return null;
        return {
            icon: WeatherService.getWeatherIcon(w.wCode, w.isDay),
            temp: WeatherService.currentTempText(true),
            condition: WeatherService.getWeatherCondition(w.wCode)
        };
    }

    readonly property var cityWeatherMap: {
        void _weatherRevision;
        void _useFahrenheit;
        if (!_weatherEnabled || !daemon?.worldClockWeather)
            return ({});
        const out = {};
        for (const [k, entry] of Object.entries(daemon.worldClockWeather)) {
            if (!entry || typeof entry.tempC !== "number" || !isFinite(entry.tempC))
                continue;
            out[k] = {
                icon: typeof WeatherService !== "undefined" ? WeatherService.getWeatherIcon(entry.wCode, entry.isDay) : "cloud",
                temp: typeof WeatherService !== "undefined" ? WeatherService.formatTemp(entry.tempC, true, true) : Math.round(entry.tempC) + "°"
            };
        }
        return out;
    }

    readonly property var localDisplay: {
        void _daemonRevision;
        return ClockEngineMod.computeLocalClockDisplay(
            root.nowMs,
            ClockEngineMod.getLocalOffsetMinutes(root.nowMs),
            root._localAbbr,
            root._use24Hour
        );
    }

    readonly property var cityDisplays: {
        void _daemonRevision;
        const localOffset = ClockEngineMod.getLocalOffsetMinutes(root.nowMs);
        return root._savedCities.map(c => ClockEngineMod.computeWorldClockDisplay(c, root.nowMs, localOffset, root._use24Hour));
    }

    readonly property var _addedIdSet: new Set(root._savedCities.map(c => c?.id).filter(Boolean))

    readonly property var searchResults: root.pickerOpen
        ? ClockEngineMod.searchWorldClockCatalog(root.searchQuery, { limit: 40 })
        : []

    readonly property string _localHm: (localDisplay.timeDigits || "").length >= 3 ? localDisplay.timeDigits.slice(0, -3) : (localDisplay.timeDigits || "")
    readonly property string _localSec: (localDisplay.timeDigits || "").length >= 3 ? localDisplay.timeDigits.slice(-3) : ""
    readonly property string _localMetaText: {
        const tz = localDisplay.abbr === localDisplay.utcOffsetLabel
            ? localDisplay.utcOffsetLabel
            : localDisplay.abbr + " (" + localDisplay.utcOffsetLabel + ")";
        return localDisplay.dateLabel + "  ·  " + tz;
    }

    implicitHeight: mainColumn.implicitHeight

    function closePicker() {
        pickerOpen = false;
        searchQuery = "";
        searchField.text = "";
    }

    function handleKeyEvent(event) {
        if (event.key !== Qt.Key_Escape)
            return false;
        if (root.pickerOpen) {
            root.closePicker();
            event.accepted = true;
            return true;
        }
        if (root.managingCities) {
            root.managingCities = false;
            event.accepted = true;
            return true;
        }
        return false;
    }

    onCityDisplaysChanged: {
        if (cityDisplays.length === 0) {
            managingCities = false;
            hoveredCityId = "";
        }
    }

    function _syncWeather(active) {
        if (typeof WeatherService !== "undefined" && active !== _weatherRefHeld) {
            _weatherRefHeld = active;
            if (active) WeatherService.addRef();
            else WeatherService.removeRef();
        }
        if (active)
            daemon?.refreshWorldClockWeather(false);
    }

    onLiveChanged: {
        if (live) root.nowMs = Date.now();
        _syncWeather(live && visible);
    }
    onVisibleChanged: _syncWeather(live && visible)
    onDaemonChanged: if (live && visible) _syncWeather(true)
    Component.onCompleted: {
        root.nowMs = Date.now();
        _syncWeather(live && visible);
    }
    Component.onDestruction: _syncWeather(false)

    Timer {
        interval: 1000
        repeat: true
        running: root.live && root.visible
        onTriggered: root.nowMs = Date.now()
    }

    Timer {
        interval: 900000
        repeat: true
        running: root.live && root.visible && root._weatherEnabled
        onTriggered: root.daemon?.refreshWorldClockWeather(false)
    }

    ColumnLayout {
        id: mainColumn
        anchors.fill: parent
        spacing: Theme.spacingM

        // Hero Card: Local Time + Interactive Dot-Matrix World Map
        DCard {
            id: heroCard
            Layout.fillWidth: true
            Layout.fillHeight: !citiesCard.visible && !pickerCard.visible
            pad: Theme.spacingL
            implicitHeight: heroCol.implicitHeight + pad * 2

            Column {
                id: heroCol
                anchors.verticalCenter: parent.verticalCenter
                width: parent.width
                spacing: Theme.spacingM

                Item {
                    width: parent.width
                    implicitHeight: Math.max(localCol.implicitHeight, headerActions.implicitHeight)

                    Column {
                        id: localCol
                        anchors.left: parent.left
                        anchors.right: headerActions.left
                        anchors.rightMargin: Theme.spacingM
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 2

                        Row {
                            spacing: 2

                            StyledText {
                                id: localHmText
                                text: root._localHm
                                font.pixelSize: 40
                                font.weight: Theme.fontWeightMedium
                                font.features: ({ "tnum": 1 })
                                color: heroCard.contentColor
                            }

                            StyledText {
                                visible: root._localSec !== ""
                                anchors.baseline: localHmText.baseline
                                text: root._localSec
                                font.pixelSize: 22
                                font.features: ({ "tnum": 1 })
                                color: heroCard.mutedColor
                            }

                            StyledText {
                                visible: root.localDisplay.period !== ""
                                anchors.baseline: localHmText.baseline
                                leftPadding: Theme.spacingXS
                                text: root.localDisplay.period
                                font.pixelSize: Theme.fontSizeMedium
                                font.weight: Theme.fontWeightMedium
                                color: heroCard.mutedColor
                            }
                        }

                        Row {
                            width: parent.width
                            spacing: Theme.spacingXS

                            StyledText {
                                anchors.verticalCenter: parent.verticalCenter
                                width: Math.min(implicitWidth, parent.width - (localWeatherItem.visible ? localWeatherItem.implicitWidth + parent.spacing : 0))
                                text: root._localMetaText
                                font.pixelSize: Theme.fontSizeSmall
                                color: heroCard.mutedColor
                                elide: Text.ElideRight
                            }

                            Item {
                                id: localWeatherItem
                                visible: root.localWeather !== null
                                anchors.verticalCenter: parent.verticalCenter
                                implicitWidth: localWeatherRow.implicitWidth
                                implicitHeight: localWeatherRow.implicitHeight

                                Row {
                                    id: localWeatherRow
                                    spacing: 3

                                    StyledText {
                                        anchors.verticalCenter: parent.verticalCenter
                                        text: "·"
                                        font.pixelSize: Theme.fontSizeSmall
                                        color: heroCard.mutedColor
                                    }

                                    DIcon {
                                        anchors.verticalCenter: parent.verticalCenter
                                        name: root.localWeather?.icon ?? ""
                                        size: 15
                                        color: localWeatherArea.containsMouse ? Theme.primary : heroCard.mutedColor
                                    }

                                    StyledText {
                                        anchors.verticalCenter: parent.verticalCenter
                                        text: root.localWeather?.temp ?? ""
                                        font.pixelSize: Theme.fontSizeSmall
                                        font.weight: Theme.fontWeightMedium
                                        font.features: ({ "tnum": 1 })
                                        color: localWeatherArea.containsMouse ? Theme.primary : heroCard.mutedColor
                                    }
                                }

                                MouseArea {
                                    id: localWeatherArea
                                    anchors.fill: parent
                                    anchors.margins: -4
                                    hoverEnabled: true
                                    cursorShape: Qt.PointingHandCursor
                                    onClicked: {
                                        if (typeof PopoutService !== "undefined" && typeof PopoutService.openDankDash === "function")
                                            PopoutService.openDankDash("weather");
                                    }
                                }
                            }
                        }
                    }

                    Row {
                        id: headerActions
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: Theme.spacingXS

                        DActionButton {
                            visible: root.cityDisplays.length > 0 && !root.pickerOpen && !root.managingCities
                            anchors.verticalCenter: parent.verticalCenter
                            iconName: "tune"
                            buttonSize: Theme.buttonHeightS
                            tooltipText: I18n.trFor("dmsClock", "Manage cities")
                            onClicked: root.managingCities = true
                        }

                        DButton {
                            visible: root.managingCities
                            anchors.verticalCenter: parent.verticalCenter
                            text: I18n.trFor("dmsClock", "Done")
                            variant: "text"
                            buttonHeight: Theme.buttonHeightS
                            onClicked: root.managingCities = false
                        }

                        DButton {
                            visible: !root.managingCities
                            anchors.verticalCenter: parent.verticalCenter
                            variant: root.pickerOpen ? "text" : "tonal"
                            iconName: root.pickerOpen ? "" : "add"
                            text: root.pickerOpen ? I18n.trFor("dmsClock", "Done") : I18n.trFor("dmsClock", "Add city")
                            buttonHeight: Theme.buttonHeightS
                            onClicked: {
                                if (root.pickerOpen) {
                                    root.closePicker();
                                } else {
                                    root.pickerOpen = true;
                                    searchField.forceActiveFocus();
                                }
                            }
                        }
                    }
                }

                WorldClockMap {
                    width: parent.width
                    cities: root.cityDisplays
                    cityWeather: root.cityWeatherMap
                    localCoords: root.localCoords
                    localTimeText: root.localDisplay.displayTime
                    localWeather: root.localWeather
                    nowMs: root.nowMs
                    hoveredCityId: root.hoveredCityId
                    surfaceColor: heroCard.color
                    onHoveredCityIdChanged: if (root.hoveredCityId !== hoveredCityId) root.hoveredCityId = hoveredCityId
                }
            }
        }

        // Inline Offline City Search Picker
        DCard {
            id: pickerCard
            visible: root.pickerOpen
            Layout.fillWidth: true
            Layout.fillHeight: !citiesCard.visible
            pad: Theme.spacingL
            implicitHeight: visible ? pickerCol.implicitHeight + pad * 2 : 0

            ColumnLayout {
                id: pickerCol
                anchors.fill: parent
                spacing: Theme.spacingS

                DSearchField {
                    id: searchField
                    Layout.fillWidth: true
                    placeholderText: I18n.trFor("dmsClock", "Search city, country, or offset (e.g. Tokyo, UTC+9)")
                    text: root.searchQuery
                    onTextEdited: root.searchQuery = text
                    onCleared: root.searchQuery = ""
                }

                StyledText {
                    visible: root.searchResults.length === 0
                    Layout.fillWidth: true
                    horizontalAlignment: Text.AlignHCenter
                    topPadding: Theme.spacingM
                    bottomPadding: Theme.spacingM
                    text: I18n.trFor("dmsClock", "No cities match \"%1\"").arg(root.searchQuery.trim())
                    font.pixelSize: Theme.fontSizeMedium
                    color: pickerCard.mutedColor
                }

                ListView {
                    id: resultsList
                    visible: root.searchResults.length > 0
                    Layout.fillWidth: true
                    Layout.fillHeight: true
                    implicitHeight: Math.min(count * 46, 220)
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    model: root.searchResults

                    delegate: Item {
                        id: resultRow
                        required property int index
                        required property var modelData
                        readonly property bool alreadyAdded: root._addedIdSet.has(modelData.id)

                        width: ListView.view.width
                        height: 46

                        Column {
                            anchors.left: parent.left
                            anchors.right: addEntryBtn.left
                            anchors.rightMargin: Theme.spacingS
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: 1

                            Row {
                                width: parent.width
                                spacing: Theme.spacingXS

                                StyledText {
                                    id: resCity
                                    width: Math.min(implicitWidth, parent.width)
                                    text: resultRow.modelData.city
                                    font.pixelSize: Theme.fontSizeMedium
                                    font.weight: Theme.fontWeightMedium
                                    color: pickerCard.contentColor
                                    elide: Text.ElideRight
                                }

                                StyledText {
                                    visible: resultRow.modelData.country !== ""
                                    width: Math.max(0, Math.min(implicitWidth, parent.width - resCity.width - Theme.spacingXS))
                                    anchors.baseline: resCity.baseline
                                    text: resultRow.modelData.country
                                    font.pixelSize: Theme.fontSizeSmall
                                    color: pickerCard.mutedColor
                                    elide: Text.ElideRight
                                }
                            }

                            StyledText {
                                width: parent.width
                                text: resultRow.modelData.iana + "  ·  " + ClockEngineMod.formatUtcOffset(resultRow.modelData.standardOffsetMinutes)
                                font.pixelSize: Theme.fontSizeXSmall
                                color: pickerCard.mutedColor
                                elide: Text.ElideRight
                            }
                        }

                        DActionButton {
                            id: addEntryBtn
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            iconName: resultRow.alreadyAdded ? "check" : "add"
                            iconColor: resultRow.alreadyAdded ? Theme.primary : pickerCard.contentColor
                            enabled: !resultRow.alreadyAdded
                            tooltipText: resultRow.alreadyAdded
                                ? I18n.trFor("dmsClock", "Added")
                                : I18n.trFor("dmsClock", "Add %1").arg(resultRow.modelData.city)
                            onClicked: root.daemon?.addWorldClock(resultRow.modelData.id)
                        }

                        Rectangle {
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.bottom: parent.bottom
                            height: 1
                            color: Theme.withAlpha(Theme.outlineVariant, 0.45)
                            visible: resultRow.index < resultsList.count - 1
                        }
                    }
                }
            }
        }

        // Unified Saved Cities Card
        DCard {
            id: citiesCard
            visible: root.cityDisplays.length > 0
            Layout.fillWidth: true
            Layout.fillHeight: true
            pad: Theme.spacingL
            implicitHeight: visible ? citiesList.implicitHeight + pad * 2 : 0

            ListView {
                id: citiesList
                anchors.fill: parent
                anchors.leftMargin: -Theme.spacingS
                anchors.rightMargin: -Theme.spacingS
                implicitHeight: Math.min(count * 54, 270)
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                model: root.cityDisplays.length

                delegate: Item {
                    id: cityRow
                    required property int index
                    readonly property var city: root.cityDisplays[index] ?? null
                    readonly property var weather: city ? (root.cityWeatherMap[city.id] || null) : null
                    readonly property bool isHovered: city !== null && root.hoveredCityId === city.id

                    width: ListView.view.width
                    height: 54

                    Rectangle {
                        anchors.fill: parent
                        anchors.topMargin: 2
                        anchors.bottomMargin: 2
                        radius: Theme.cornerRadiusS
                        color: cityRow.isHovered ? Theme.withAlpha(Theme.primary, 0.08) : "transparent"
                    }

                    MouseArea {
                        anchors.fill: parent
                        hoverEnabled: true
                        acceptedButtons: Qt.NoButton
                        onEntered: if (cityRow.city) root.hoveredCityId = cityRow.city.id
                        onExited: if (cityRow.city && root.hoveredCityId === cityRow.city.id) root.hoveredCityId = ""
                    }

                    Column {
                        anchors.left: parent.left
                        anchors.leftMargin: Theme.spacingS
                        anchors.right: rightSlot.left
                        anchors.rightMargin: Theme.spacingM
                        anchors.verticalCenter: parent.verticalCenter
                        spacing: 2

                        Row {
                            width: parent.width
                            spacing: Theme.spacingXS

                            StyledText {
                                id: cityNameText
                                width: Math.min(implicitWidth, parent.width)
                                text: cityRow.city?.city ?? ""
                                font.pixelSize: Theme.fontSizeMedium
                                font.weight: Theme.fontWeightMedium
                                color: cityRow.isHovered ? Theme.primary : citiesCard.contentColor
                                elide: Text.ElideRight
                            }

                            StyledText {
                                visible: !!cityRow.city?.country
                                width: Math.max(0, Math.min(implicitWidth, parent.width - cityNameText.width - Theme.spacingXS))
                                anchors.baseline: cityNameText.baseline
                                text: cityRow.city?.country ?? ""
                                font.pixelSize: Theme.fontSizeSmall
                                color: citiesCard.mutedColor
                                elide: Text.ElideRight
                            }
                        }

                        Row {
                            width: parent.width
                            spacing: Theme.spacingXS

                            StyledText {
                                text: cityRow.city?.dayDeltaLabel ?? ""
                                font.pixelSize: Theme.fontSizeSmall
                                font.weight: cityRow.city?.dayDelta ? Theme.fontWeightMedium : Theme.fontWeight
                                color: cityRow.city?.dayDelta ? citiesCard.accentColor : citiesCard.mutedColor
                            }

                            StyledText {
                                text: cityRow.city ? "·  " + cityRow.city.relativeOffsetLabel : ""
                                font.pixelSize: Theme.fontSizeSmall
                                color: citiesCard.mutedColor
                            }

                            StyledText {
                                visible: !!cityRow.city?.abbr
                                text: cityRow.city ? "·  " + cityRow.city.abbr : ""
                                font.pixelSize: Theme.fontSizeSmall
                                color: citiesCard.mutedColor
                            }
                        }
                    }

                    Item {
                        id: rightSlot
                        anchors.right: parent.right
                        anchors.rightMargin: Theme.spacingS
                        anchors.verticalCenter: parent.verticalCenter
                        width: root.managingCities ? manageActions.implicitWidth : timeRow.implicitWidth
                        height: Math.max(timeRow.implicitHeight, manageActions.implicitHeight)

                        Row {
                            id: timeRow
                            visible: !root.managingCities
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: Theme.spacingM

                            Row {
                                visible: cityRow.weather !== null
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: 3

                                DIcon {
                                    anchors.verticalCenter: parent.verticalCenter
                                    name: cityRow.weather?.icon ?? ""
                                    size: Theme.iconSizeSmall
                                    color: citiesCard.mutedColor
                                }

                                StyledText {
                                    anchors.verticalCenter: parent.verticalCenter
                                    width: Math.max(implicitWidth, 28)
                                    horizontalAlignment: Text.AlignRight
                                    text: cityRow.weather?.temp ?? ""
                                    font.pixelSize: Theme.fontSizeMedium
                                    font.features: ({ "tnum": 1 })
                                    color: citiesCard.mutedColor
                                }
                            }

                            Row {
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.spacingXXS

                                StyledText {
                                    id: cityTimeDigits
                                    text: cityRow.city?.timeDigits ?? ""
                                    font.pixelSize: Theme.fontSizeXXLarge
                                    font.weight: Theme.fontWeightMedium
                                    font.features: ({ "tnum": 1 })
                                    color: citiesCard.contentColor
                                }

                                StyledText {
                                    visible: !!cityRow.city?.period
                                    anchors.baseline: cityTimeDigits.baseline
                                    text: cityRow.city?.period ?? ""
                                    font.pixelSize: Theme.fontSizeSmall
                                    font.weight: Theme.fontWeightMedium
                                    color: citiesCard.mutedColor
                                }
                            }
                        }

                        Row {
                            id: manageActions
                            visible: root.managingCities
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            spacing: 2

                            DActionButton {
                                iconName: "keyboard_arrow_up"
                                iconSize: Theme.iconSizeSmall
                                buttonSize: 30
                                enabled: cityRow.index > 0
                                tooltipText: I18n.trFor("dmsClock", "Move up")
                                onClicked: root.daemon?.dispatch({ type: "reorderWorldClock", fromIndex: cityRow.index, toIndex: cityRow.index - 1 })
                            }

                            DActionButton {
                                iconName: "keyboard_arrow_down"
                                iconSize: Theme.iconSizeSmall
                                buttonSize: 30
                                enabled: cityRow.index < root.cityDisplays.length - 1
                                tooltipText: I18n.trFor("dmsClock", "Move down")
                                onClicked: root.daemon?.dispatch({ type: "reorderWorldClock", fromIndex: cityRow.index, toIndex: cityRow.index + 1 })
                            }

                            DActionButton {
                                iconName: "close"
                                iconSize: Theme.iconSizeSmall
                                iconColor: Theme.error
                                buttonSize: 30
                                tooltipText: I18n.trFor("dmsClock", "Remove city")
                                onClicked: if (cityRow.city) root.daemon?.removeWorldClock(cityRow.city.id)
                            }
                        }
                    }

                    Rectangle {
                        anchors.left: parent.left
                        anchors.leftMargin: Theme.spacingS
                        anchors.right: parent.right
                        anchors.rightMargin: Theme.spacingS
                        anchors.bottom: parent.bottom
                        height: 1
                        color: Theme.withAlpha(Theme.outlineVariant, 0.45)
                        visible: cityRow.index < citiesList.count - 1
                    }
                }
            }
        }
    }
}
