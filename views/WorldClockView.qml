import QtQuick
import QtQuick.Layouts
import Quickshell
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
    readonly property bool _use24Hour: daemon ? daemon.use24HourClock : SettingsData.use24HourClock
    readonly property bool _useFahrenheit: SettingsData.useFahrenheit
    readonly property bool _weatherEnabled: SettingsData.weatherEnabled
    readonly property string _localAbbr: daemon?.localTimezoneAbbr ?? ""
    readonly property var _savedCities: { void _daemonRevision; return daemon?.worldClocks ?? [] }
    readonly property var cityWeatherMap: daemon?.formattedCityWeather ?? ({})
    readonly property var _addedIdSet: new Set(_savedCities.map(c => c?.id).filter(Boolean))
    readonly property var searchResults: pickerOpen ? daemon?.places.search(searchQuery, 40) ?? [] : []

    readonly property var localCoords: {
        const loc = typeof WeatherService !== "undefined" ? WeatherService.location : null
        if (loc && typeof loc.latitude === "number" && isFinite(loc.latitude) && typeof loc.longitude === "number" && isFinite(loc.longitude))
            return { lat: loc.latitude, lon: loc.longitude }
        const byDaemon = daemon?.localTimezoneIana ? ClockEngineMod.findCityCoordinates(null, daemon.localTimezoneIana) : null
        if (byDaemon) return byDaemon
        try { const tz = Intl.DateTimeFormat().resolvedOptions().timeZone; return tz ? ClockEngineMod.findCityCoordinates(null, tz) : null }
        catch (e) { return null }
    }

    readonly property var localWeather: {
        void _useFahrenheit
        const w = _weatherEnabled && typeof WeatherService !== "undefined" ? WeatherService.weather : null
        return w?.available ? { icon: WeatherService.getWeatherIcon(w.wCode, w.isDay), temp: WeatherService.currentTempText(true), condition: WeatherService.getWeatherCondition(w.wCode) } : null
    }

    readonly property int localOffset: ClockEngineMod.getLocalOffsetMinutes(nowMs)
    onLocalOffsetChanged: daemon?.checkLocalOffset(localOffset)
    readonly property var localDisplay: {
        void _daemonRevision
        const cachedOffset = daemon?.localTimezoneOffsetMinutes ?? null
        return ClockEngineMod.computeLocalClockDisplay(nowMs, localOffset, cachedOffset === null || cachedOffset === localOffset ? _localAbbr : "", _use24Hour)
    }

    readonly property var cityDisplays: {
        void _daemonRevision
        return _savedCities.map(c => ClockEngineMod.computeWorldClockDisplay(c, nowMs, localOffset, _use24Hour, tr))
    }

    readonly property string _localHm: (localDisplay.timeDigits || "").length >= 3 ? localDisplay.timeDigits.slice(0, -3) : (localDisplay.timeDigits || "")
    readonly property string _localSec: (localDisplay.timeDigits || "").length >= 3 ? localDisplay.timeDigits.slice(-3) : ""
    readonly property string _localMetaText: {
        const tz = localDisplay.abbr === localDisplay.utcOffsetLabel ? localDisplay.utcOffsetLabel : localDisplay.abbr + " (" + localDisplay.utcOffsetLabel + ")"
        return Qt.formatDate(new Date(nowMs), "ddd, MMM d") + "  ·  " + tz
    }
    implicitHeight: mainColumn.implicitHeight

    function tr(s) { return I18n.trFor("dmsClock", s) }
    function closePicker() { pickerOpen = false; searchQuery = ""; searchField.text = "" }

    function handleKeyEvent(event) {
        if (event.key !== Qt.Key_Escape) return false
        if (pickerOpen) closePicker()
        else if (managingCities) managingCities = false
        else return false
        event.accepted = true; return true
    }

    onCityDisplaysChanged: if (cityDisplays.length === 0) { managingCities = false; hoveredCityId = "" }

    function _syncWeather(active) {
        if (typeof WeatherService !== "undefined" && active !== _weatherRefHeld) {
            _weatherRefHeld = active; active ? WeatherService.addRef() : WeatherService.removeRef()
        }
        if (active) daemon?.refreshWorldClockWeather(false)
    }

    onLiveChanged: { if (live) nowMs = Date.now(); _syncWeather(live && visible) }
    onVisibleChanged: _syncWeather(live && visible)
    onDaemonChanged: if (live && visible) { daemon?.checkLocalOffset(localOffset); _syncWeather(true) }
    Component.onCompleted: { nowMs = Date.now(); _syncWeather(live && visible) }
    Component.onDestruction: _syncWeather(false)

    SystemClock {
        enabled: root.live && root.visible
        precision: SystemClock.Seconds
        onEnabledChanged: if (enabled) root.nowMs = Date.now()
        onDateChanged: { const ms = date?.getTime(); if (Number.isFinite(ms)) root.nowMs = ms }
    }
    Timer { interval: root.daemon?.weatherTtlMs ?? 900000; repeat: true; running: root.live && root.visible && root._weatherEnabled; onTriggered: root.daemon?.refreshWorldClockWeather(false) }

    component CityHeader: Row {
        required property string cityName
        required property string countryName
        required property color cityColor
        required property color countryColor
        width: parent.width; spacing: Theme.spacingXS
        StyledText { id: nameText; width: Math.min(implicitWidth, parent.width); text: cityName; font.pixelSize: Theme.fontSizeMedium; font.weight: Theme.fontWeightMedium; color: cityColor; elide: Text.ElideRight }
        StyledText { visible: countryName !== ""; width: Math.max(0, Math.min(implicitWidth, parent.width - nameText.width - Theme.spacingXS)); anchors.baseline: nameText.baseline; text: countryName; font.pixelSize: Theme.fontSizeSmall; color: countryColor; elide: Text.ElideRight }
    }

    ColumnLayout {
        id: mainColumn
        anchors.fill: parent; spacing: Theme.spacingM

        // Hero Card: Local Time + Interactive Dot-Matrix World Map
        DCard {
            id: heroCard
            Layout.fillWidth: true; Layout.fillHeight: !citiesCard.visible && !pickerCard.visible
            pad: Theme.spacingL; implicitHeight: heroCol.implicitHeight + pad * 2

            Column {
                id: heroCol; anchors.verticalCenter: parent.verticalCenter; width: parent.width; spacing: Theme.spacingM

                Item {
                    width: parent.width; implicitHeight: Math.max(localCol.implicitHeight, headerActions.implicitHeight)

                    Column {
                        id: localCol; anchors { left: parent.left; right: headerActions.left; rightMargin: Theme.spacingM; verticalCenter: parent.verticalCenter } spacing: 2

                        Row {
                            spacing: 2
                            StyledText { id: localHmText; text: root._localHm; font.pixelSize: Theme.fontSizeDisplay; font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: heroCard.contentColor }
                            StyledText { visible: root._localSec !== ""; anchors.baseline: localHmText.baseline; text: root._localSec; font.pixelSize: Theme.fontSizeXLarge; font.features: ({ "tnum": 1 }); color: heroCard.mutedColor }
                            StyledText { visible: root.localDisplay.period !== ""; anchors.baseline: localHmText.baseline; leftPadding: Theme.spacingXS; text: root.localDisplay.period; font.pixelSize: Theme.fontSizeMedium; font.weight: Theme.fontWeightMedium; color: heroCard.mutedColor }
                        }

                        Row {
                            width: parent.width; spacing: Theme.spacingXS
                            StyledText { anchors.verticalCenter: parent.verticalCenter; width: Math.min(implicitWidth, parent.width - (localWeatherItem.visible ? localWeatherItem.implicitWidth + parent.spacing : 0)); text: root._localMetaText; font.pixelSize: Theme.fontSizeSmall; color: heroCard.mutedColor; elide: Text.ElideRight }
                            Item {
                                id: localWeatherItem; visible: root.localWeather !== null; anchors.verticalCenter: parent.verticalCenter
                                implicitWidth: localWeatherRow.implicitWidth; implicitHeight: localWeatherRow.implicitHeight
                                Row {
                                    id: localWeatherRow; spacing: 3
                                    StyledText { anchors.verticalCenter: parent.verticalCenter; text: "·"; font.pixelSize: Theme.fontSizeSmall; color: heroCard.mutedColor }
                                    DIcon { anchors.verticalCenter: parent.verticalCenter; name: root.localWeather?.icon ?? ""; size: Theme.iconSizeSmall; color: localWeatherArea.containsMouse ? Theme.primary : heroCard.mutedColor }
                                    StyledText { anchors.verticalCenter: parent.verticalCenter; text: root.localWeather?.temp ?? ""; font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: localWeatherArea.containsMouse ? Theme.primary : heroCard.mutedColor }
                                }
                                MouseArea {
                                    id: localWeatherArea; anchors { fill: parent; margins: -4 } hoverEnabled: true; cursorShape: Qt.PointingHandCursor
                                    onClicked: if (typeof PopoutService !== "undefined" && typeof PopoutService.openDankDash === "function") PopoutService.openDankDash("weather", 0, 0, 0, "")
                                }
                            }
                        }
                    }

                    Row {
                        id: headerActions; anchors { right: parent.right; verticalCenter: parent.verticalCenter } spacing: Theme.spacingXS
                        DActionButton { visible: root.cityDisplays.length > 0 && !root.pickerOpen && !root.managingCities; anchors.verticalCenter: parent.verticalCenter; iconName: "tune"; buttonSize: Theme.buttonHeightS; tooltipText: root.tr("Manage cities"); onClicked: root.managingCities = true }
                        DButton { visible: root.managingCities; anchors.verticalCenter: parent.verticalCenter; text: root.tr("Done"); variant: "text"; buttonHeight: Theme.buttonHeightS; onClicked: root.managingCities = false }
                        DButton {
                            visible: !root.managingCities; anchors.verticalCenter: parent.verticalCenter; variant: root.pickerOpen ? "text" : "tonal"
                            iconName: root.pickerOpen ? "" : "add"; text: root.tr(root.pickerOpen ? "Done" : "Add city"); buttonHeight: Theme.buttonHeightS
                            onClicked: if (root.pickerOpen) root.closePicker(); else { root.pickerOpen = true; searchField.forceActiveFocus() }
                        }
                    }
                }

                WorldClockMap {
                    width: parent.width; cities: root.cityDisplays; cityWeather: root.cityWeatherMap; localCoords: root.localCoords
                    localTimeText: root.localDisplay.displayTime; localWeather: root.localWeather; nowMs: root.nowMs
                    hoveredCityId: root.hoveredCityId; surfaceColor: heroCard.color
                    onCityHoverChanged: cityId => { if (root.hoveredCityId !== cityId) root.hoveredCityId = cityId }
                }
            }
        }

        // Inline Offline City Search Picker
        DCard {
            id: pickerCard
            visible: root.pickerOpen; Layout.fillWidth: true; Layout.fillHeight: !citiesCard.visible
            pad: Theme.spacingL; implicitHeight: visible ? pickerCol.implicitHeight + pad * 2 : 0

            ColumnLayout {
                id: pickerCol; anchors.fill: parent; spacing: Theme.spacingS
                DSearchField { id: searchField; Layout.fillWidth: true; placeholderText: root.tr("Search city, airport code, country or UTC offset"); text: root.searchQuery; onTextEdited: root.searchQuery = text; onCleared: root.searchQuery = "" }
                StyledText { visible: root.searchResults.length === 0; Layout.fillWidth: true; horizontalAlignment: Text.AlignHCenter; topPadding: Theme.spacingM; bottomPadding: Theme.spacingM; text: root.tr("No cities match \"%1\"").arg(root.searchQuery.trim()); textFormat: Text.PlainText; font.pixelSize: Theme.fontSizeMedium; color: pickerCard.mutedColor }

                DListView {
                    id: resultsList
                    readonly property real rowHeight: Theme.buttonHeightS + Theme.spacingS
                    visible: root.searchResults.length > 0; Layout.fillWidth: true; Layout.fillHeight: true; implicitHeight: Math.min(count * rowHeight, rowHeight * 4.5)
                    clip: true; boundsBehavior: Flickable.StopAtBounds; model: root.searchResults

                    delegate: Item {
                        id: resultRow; required property int index; required property var modelData
                        readonly property bool alreadyAdded: root._addedIdSet.has(modelData.id)
                        width: ListView.view.width; height: resultsList.rowHeight

                        Column {
                            anchors { left: parent.left; right: addEntryBtn.left; rightMargin: Theme.spacingS; verticalCenter: parent.verticalCenter } spacing: 1
                            CityHeader { cityName: resultRow.modelData.city; countryName: resultRow.modelData.country; cityColor: pickerCard.contentColor; countryColor: pickerCard.mutedColor }
                            StyledText { width: parent.width; text: resultRow.modelData.iana + "  ·  " + ClockEngineMod.formatUtcOffset(resultRow.modelData.standardOffsetMinutes); font.pixelSize: Theme.fontSizeXSmall; color: pickerCard.mutedColor; elide: Text.ElideRight }
                        }

                        DActionButton {
                            id: addEntryBtn; anchors { right: parent.right; verticalCenter: parent.verticalCenter }
                            iconName: resultRow.alreadyAdded ? "check" : "add"; iconColor: resultRow.alreadyAdded ? Theme.primary : pickerCard.contentColor
                            enabled: !resultRow.alreadyAdded; tooltipText: resultRow.alreadyAdded ? root.tr("Added") : root.tr("Add %1").arg(resultRow.modelData.city)
                            onClicked: {
                                const city = resultRow.modelData
                                if (city.id.startsWith("geo-") || city.id.startsWith("iata-")) root.daemon?.dispatch({ type: "addWorldClock", city })
                                else root.daemon?.addWorldClock(city.id)
                            }
                        }

                        Rectangle { anchors { left: parent.left; right: parent.right; bottom: parent.bottom } height: 1; color: Theme.withAlpha(Theme.outlineVariant, 0.45); visible: resultRow.index < resultsList.count - 1 }
                    }
                }
            }
        }

        // Saved Cities Card
        DCard {
            id: citiesCard
            visible: root.cityDisplays.length > 0; Layout.fillWidth: true; Layout.fillHeight: true
            pad: Theme.spacingL; implicitHeight: visible ? citiesList.implicitHeight + pad * 2 : 0

            DListView {
                id: citiesList
                readonly property real rowHeight: Theme.buttonHeightM
                anchors { fill: parent; leftMargin: -Theme.spacingS; rightMargin: -Theme.spacingS }
                implicitHeight: Math.min(count * rowHeight, rowHeight * 5); clip: true; boundsBehavior: Flickable.StopAtBounds; model: root.cityDisplays.length

                delegate: Item {
                    id: cityRow; required property int index
                    readonly property var city: root.cityDisplays[index] ?? null
                    readonly property var weather: city ? (root.cityWeatherMap[city.id] || null) : null
                    readonly property bool isHovered: city !== null && root.hoveredCityId === city.id
                    width: ListView.view.width; height: citiesList.rowHeight

                    Rectangle { anchors { fill: parent; topMargin: 2; bottomMargin: 2 } radius: Theme.cornerRadiusS; color: cityRow.isHovered ? Theme.withAlpha(Theme.primary, 0.08) : "transparent" }
                    MouseArea { anchors.fill: parent; hoverEnabled: true; acceptedButtons: Qt.NoButton; onEntered: if (cityRow.city) root.hoveredCityId = cityRow.city.id; onExited: if (cityRow.city && root.hoveredCityId === cityRow.city.id) root.hoveredCityId = "" }

                    Column {
                        anchors { left: parent.left; leftMargin: Theme.spacingS; right: rightSlot.left; rightMargin: Theme.spacingM; verticalCenter: parent.verticalCenter } spacing: 2
                        CityHeader { cityName: cityRow.city?.city ?? ""; countryName: cityRow.city?.country ?? ""; cityColor: cityRow.isHovered ? Theme.primary : citiesCard.contentColor; countryColor: citiesCard.mutedColor }
                        Row {
                            width: parent.width; spacing: Theme.spacingXS
                            StyledText { text: cityRow.city?.dayDeltaLabel ?? ""; font.pixelSize: Theme.fontSizeSmall; font.weight: cityRow.city?.dayDelta ? Theme.fontWeightMedium : Theme.fontWeight; color: cityRow.city?.dayDelta ? citiesCard.accentColor : citiesCard.mutedColor }
                            StyledText { text: cityRow.city ? "·  " + cityRow.city.relativeOffsetLabel : ""; font.pixelSize: Theme.fontSizeSmall; color: citiesCard.mutedColor }
                            StyledText { visible: !!cityRow.city?.abbr; text: cityRow.city ? "·  " + cityRow.city.abbr : ""; font.pixelSize: Theme.fontSizeSmall; color: citiesCard.mutedColor }
                        }
                    }

                    Item {
                        id: rightSlot; anchors { right: parent.right; rightMargin: Theme.spacingS; verticalCenter: parent.verticalCenter }
                        width: root.managingCities ? manageActions.implicitWidth : timeRow.implicitWidth; height: Math.max(timeRow.implicitHeight, manageActions.implicitHeight)

                        Row {
                            id: timeRow; visible: !root.managingCities; anchors { right: parent.right; verticalCenter: parent.verticalCenter } spacing: Theme.spacingM
                            Row {
                                visible: cityRow.weather !== null; anchors.verticalCenter: parent.verticalCenter; spacing: 3
                                DIcon { anchors.verticalCenter: parent.verticalCenter; name: cityRow.weather?.icon ?? ""; size: Theme.iconSizeSmall; color: citiesCard.mutedColor }
                                StyledText { anchors.verticalCenter: parent.verticalCenter; width: Math.max(implicitWidth, 28); horizontalAlignment: Text.AlignRight; text: cityRow.weather?.temp ?? ""; font.pixelSize: Theme.fontSizeMedium; font.features: ({ "tnum": 1 }); color: citiesCard.mutedColor }
                            }
                            Row {
                                anchors.verticalCenter: parent.verticalCenter; spacing: Theme.spacingXXS
                                StyledText { id: cityTimeDigits; text: cityRow.city?.timeDigits ?? ""; font.pixelSize: Theme.fontSizeXXLarge; font.weight: Theme.fontWeightMedium; font.features: ({ "tnum": 1 }); color: citiesCard.contentColor }
                                StyledText { visible: !!cityRow.city?.period; anchors.baseline: cityTimeDigits.baseline; text: cityRow.city?.period ?? ""; font.pixelSize: Theme.fontSizeSmall; font.weight: Theme.fontWeightMedium; color: citiesCard.mutedColor }
                            }
                        }

                        Row {
                            id: manageActions; visible: root.managingCities; anchors { right: parent.right; verticalCenter: parent.verticalCenter } spacing: 2
                            DActionButton { iconName: "keyboard_arrow_up"; iconSize: Theme.iconSizeSmall; buttonSize: Theme.buttonHeightXXS; enabled: cityRow.index > 0; tooltipText: root.tr("Move up"); onClicked: root.daemon?.dispatch({ type: "reorderWorldClock", fromIndex: cityRow.index, toIndex: cityRow.index - 1 }) }
                            DActionButton { iconName: "keyboard_arrow_down"; iconSize: Theme.iconSizeSmall; buttonSize: Theme.buttonHeightXXS; enabled: cityRow.index < root.cityDisplays.length - 1; tooltipText: root.tr("Move down"); onClicked: root.daemon?.dispatch({ type: "reorderWorldClock", fromIndex: cityRow.index, toIndex: cityRow.index + 1 }) }
                            DActionButton { iconName: "close"; iconSize: Theme.iconSizeSmall; iconColor: Theme.error; buttonSize: Theme.buttonHeightXXS; tooltipText: root.tr("Remove city"); onClicked: if (cityRow.city) root.daemon?.removeWorldClock(cityRow.city.id) }
                        }
                    }

                    Rectangle { anchors { left: parent.left; leftMargin: Theme.spacingS; right: parent.right; rightMargin: Theme.spacingS; bottom: parent.bottom } height: 1; color: Theme.withAlpha(Theme.outlineVariant, 0.45); visible: cityRow.index < citiesList.count - 1 }
                }
            }
        }
    }
}
