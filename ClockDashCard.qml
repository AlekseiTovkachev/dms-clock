import QtQuick
import qs.Common
import qs.Services
import qs.DCommon.Common as DC
import qs.DCommon.Widgets
import qs.Modules.Plugins
import "./engine/engine.mjs" as ClockEngineMod

DashCardComponent {
    id: root

    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    property real nowMs: Date.now()
    property real frameTime: Date.now()

    readonly property int _revision: daemon?.stateRevision ?? 0
    readonly property int _weatherRevision: daemon?.weatherRevision ?? 0
    readonly property bool _use24Hour: daemon ? daemon.use24HourClock : SettingsData.use24HourClock
    readonly property bool _useFahrenheit: SettingsData.useFahrenheit
    readonly property bool _weatherEnabled: SettingsData.weatherEnabled

    readonly property var projection: {
        void _revision;
        void _use24Hour;
        return daemon ? daemon.getSurfaceProjection(root.nowMs) : null;
    }

    readonly property string kind: projection?.kind ?? "worldClock"
    readonly property bool isRinging: projection?.isRinging === true
    readonly property bool isActive: projection?.isActive === true
    readonly property bool isPaused: projection?.isPaused === true
    readonly property int ringingCount: projection?.ringingCount ?? 0
    readonly property var primaryAction: projection?.primaryAction ?? null
    readonly property var secondaryAction: projection?.secondaryAction ?? null
    readonly property var worldClockList: Array.isArray(projection?.worldClocks) ? projection.worldClocks : []

    readonly property string displayIcon: projection?.icon || "schedule"
    readonly property string displayTitle: projection?.title || I18n.trFor("dmsClock", "Clock")
    readonly property string displaySubtitle: projection?.subtitle || ""
    readonly property string displayPrimaryText: {
        if (projection) {
            if (kind === "worldClock" && isExpandedHeight && projection.localClock?.displayTime)
                return projection.localClock.displayTime;
            if (projection.primaryText)
                return projection.primaryText;
        }
        const d = new Date(root.nowMs);
        return ClockEngineMod.formatAlarmTime(d.getHours(), d.getMinutes(), root._use24Hour).displayTime;
    }
    readonly property string headerMetaText: {
        if (isRinging && ringingCount > 1)
            return I18n.trFor("dmsClock", "+%1 more").arg(ringingCount - 1);
        if (kind === "timer" && projection?.runningTimerCount > 1)
            return I18n.trFor("dmsClock", "%1 active").arg(projection.runningTimerCount);
        if (kind === "pomodoro" && projection)
            return projection.pomodoroSessionNumber + "/" + projection.pomodoroSessionsPerCycle;
        if (kind === "alarm" && projection?.alarmIsSnoozed)
            return I18n.trFor("dmsClock", "Snoozed");
        return "";
    }

    readonly property real progressValue: {
        if (!projection || typeof projection.progress !== "number" || projection.progress < 0)
            return -1;
        if (!frames.running || !daemon)
            return projection.progress;
        const effectiveNow = Math.max(root.nowMs, root.frameTime);
        if (kind === "timer" && projection.timerId) {
            const timer = (daemon.timers || []).find(t => t && t.id === projection.timerId);
            if (timer)
                return ClockEngineMod.getTimerProgress(timer, effectiveNow);
        }
        if (kind === "pomodoro")
            return ClockEngineMod.getPomodoroProgress(daemon.pomodoro, effectiveNow);
        return projection.progress;
    }

    // Responsive breakpoints matching DDash grid units (preferredColumnWidth ~128, gridRowUnit 96)
    readonly property bool isCompactHeight: height < 140
    readonly property bool isExpandedHeight: height >= 260
    readonly property bool isNarrowWidth: width < 310
    readonly property bool isWideWidth: width >= 460
    readonly property bool useIconOnlyActions: isCompactHeight || isNarrowWidth

    readonly property color fgPrimary: isRinging ? Theme.onErrorContainer : root.contentColor
    readonly property color fgSecondary: isRinging ? Theme.withAlpha(Theme.onErrorContainer, 0.84) : root.mutedColor
    readonly property color stateAccent: {
        if (isRinging) return Theme.onErrorContainer;
        if (isPaused) return Theme.secondary;
        if (kind === "pomodoro" && projection?.pomodoroPhase === "shortBreak") return Theme.secondary;
        if (kind === "pomodoro" && projection?.pomodoroPhase === "longBreak") return Theme.tertiary;
        return root.accentColor;
    }

    readonly property var visibleWorldClocks: {
        if (isCompactHeight || worldClockList.length === 0)
            return [];
        const rows = Math.max(1, Math.floor(Math.max(0, height - pad * 2 - 80) / 26));
        const cols = isWideWidth && worldClockList.length > 2 ? 2 : 1;
        return worldClockList.slice(0, Math.min(worldClockList.length, rows * cols, 8));
    }

    clickable: true
    opensTab: true
    clipContent: true
    pad: isCompactHeight ? Theme.spacingS : Theme.spacingM
    color: isRinging ? Theme.errorContainer : root.surfaceColor
    border.color: isRinging ? Theme.error : Theme.outlineVariant

    onClicked: if (root.daemon && root.projection?.targetSubTab) root.daemon.setActiveSubTab(root.projection.targetSubTab)
    onLiveChanged: if (live) { root.nowMs = Date.now(); root.frameTime = root.nowMs; }

    function runAction(action) {
        if (action?.command)
            root.daemon?.dispatch(action.command);
    }

    function cityWeatherInfo(cityId) {
        void _weatherRevision;
        void _useFahrenheit;
        if (!_weatherEnabled || !cityId)
            return null;
        const entry = daemon?.worldClockWeather?.[cityId];
        if (!entry || typeof entry.tempC !== "number" || !isFinite(entry.tempC))
            return null;
        return {
            icon: typeof WeatherService !== "undefined" ? WeatherService.getWeatherIcon(entry.wCode, entry.isDay) : "cloud",
            temp: typeof WeatherService !== "undefined" ? WeatherService.formatTemp(entry.tempC, true, true) : Math.round(entry.tempC) + "°"
        };
    }

    Timer {
        interval: root.kind === "stopwatch" && root.isActive ? 50 : (root.isActive || root.isRinging ? 250 : 1000)
        repeat: true
        running: root.live
        triggeredOnStart: true
        onTriggered: root.nowMs = Date.now()
    }

    FrameAnimation {
        id: frames
        running: root.live && root.visible && root.isActive && !root.isPaused && !root.isRinging
                 && (root.kind === "timer" || root.kind === "pomodoro")
                 && !DC.Style.reduceMotion
                 && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None
        onTriggered: root.frameTime = Date.now()
    }

    // Compact 1-row layout (minW: 2, minH: 1 -> ~260x96 px)
    Item {
        anchors.fill: parent
        visible: root.isCompactHeight

        Row {
            id: compactInfoRow
            anchors.left: parent.left
            anchors.right: compactActionsRow.visible ? compactActionsRow.left : parent.right
            anchors.rightMargin: compactActionsRow.visible ? Theme.spacingS : 0
            anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.spacingS

            Item {
                width: 34
                height: 34
                anchors.verticalCenter: parent.verticalCenter

                DRingGauge {
                    anchors.fill: parent
                    visible: root.progressValue >= 0 && !root.isRinging
                    value: root.progressValue
                    strokeWidth: 3
                    ringColor: root.stateAccent
                    trackColor: Theme.withAlpha(root.fgPrimary, 0.12)
                    animated: false

                    DIcon {
                        name: root.displayIcon
                        size: Theme.iconSizeSmall
                        color: root.stateAccent
                    }
                }

                DIcon {
                    anchors.centerIn: parent
                    visible: root.progressValue < 0 || root.isRinging
                    name: root.displayIcon
                    size: Theme.iconSize
                    color: root.stateAccent
                    filled: root.isRinging
                }
            }

            Column {
                anchors.verticalCenter: parent.verticalCenter
                width: Math.max(0, compactInfoRow.width - 34 - Theme.spacingS)
                spacing: 1

                StyledText {
                    width: parent.width
                    text: root.displayPrimaryText
                    font.pixelSize: root.isNarrowWidth ? Theme.fontSizeLarge : Theme.fontSizeXLarge
                    font.weight: Theme.fontWeightMedium
                    font.features: ({ "tnum": 1 })
                    color: root.fgPrimary
                    elide: Text.ElideRight
                    maximumLineCount: 1
                }

                StyledText {
                    width: parent.width
                    text: {
                        if (root.kind === "worldClock") {
                            if (root.worldClockList.length > 0 && !root.isNarrowWidth)
                                return root.worldClockList[0].city + " " + root.worldClockList[0].displayTime;
                            return root.displaySubtitle || root.displayTitle;
                        }
                        if (root.isNarrowWidth)
                            return root.displayTitle;
                        return root.displaySubtitle ? (root.displayTitle + " · " + root.displaySubtitle) : root.displayTitle;
                    }
                    font.pixelSize: Theme.fontSizeSmall
                    color: root.fgSecondary
                    elide: Text.ElideRight
                    maximumLineCount: 1
                }
            }
        }

        Row {
            id: compactActionsRow
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            spacing: Theme.spacingXS
            visible: root.primaryAction !== null

            DIconButton {
                visible: root.secondaryAction !== null
                enabled: root.interactive
                size: "s"
                widthMode: "narrow"
                variant: root.isRinging ? "outlined" : "standard"
                iconName: root.secondaryAction?.icon ?? ""
                iconColor: root.isRinging ? Theme.onErrorContainer : root.fgSecondary
                tooltipText: root.secondaryAction ? I18n.trFor("dmsClock", root.secondaryAction.label) : ""
                onClicked: root.runAction(root.secondaryAction)
            }

            DIconButton {
                enabled: root.interactive
                size: "s"
                widthMode: "narrow"
                variant: "filled"
                iconName: root.primaryAction?.icon ?? ""
                containerColor: root.primaryAction?.danger ? Theme.error : Theme.primary
                contentColor: root.primaryAction?.danger ? Theme.onError : Theme.onPrimary
                tooltipText: root.primaryAction ? I18n.trFor("dmsClock", root.primaryAction.label) : ""
                onClicked: root.runAction(root.primaryAction)
            }
        }
    }

    // Standard (2+ rows) and Expanded (3+ rows) layout
    Item {
        anchors.fill: parent
        visible: !root.isCompactHeight

        Item {
            id: headerBar
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: parent.top
            height: Math.max(headerTitleRow.implicitHeight, headerMeta.implicitHeight)

            Row {
                id: headerTitleRow
                anchors.left: parent.left
                anchors.right: headerMeta.visible ? headerMeta.left : parent.right
                anchors.rightMargin: headerMeta.visible ? Theme.spacingXS : 0
                anchors.verticalCenter: parent.verticalCenter
                spacing: Theme.spacingXS

                DIcon {
                    anchors.verticalCenter: parent.verticalCenter
                    name: root.displayIcon
                    size: Theme.iconSizeSmall
                    color: root.isRinging ? Theme.onErrorContainer : root.stateAccent
                    filled: root.isRinging
                }

                StyledText {
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(0, headerTitleRow.width - Theme.iconSizeSmall - Theme.spacingXS)
                    text: root.displayTitle
                    font.pixelSize: Theme.fontSizeSmall
                    font.weight: Theme.fontWeightMedium
                    color: root.fgSecondary
                    elide: Text.ElideRight
                    maximumLineCount: 1
                }
            }

            StyledText {
                id: headerMeta
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                visible: text !== ""
                text: root.headerMetaText
                font.pixelSize: Theme.fontSizeXSmall
                font.weight: Theme.fontWeightMedium
                font.features: ({ "tnum": 1 })
                color: root.isRinging ? Theme.onErrorContainer : root.stateAccent
            }
        }

        Item {
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: headerBar.bottom
            anchors.topMargin: Theme.spacingXS
            anchors.bottom: actionBar.visible ? actionBar.top : parent.bottom
            anchors.bottomMargin: actionBar.visible ? Theme.spacingS : 0

            // Active / Paused / Ringing / Alarm Hero Layout
            Item {
                anchors.fill: parent
                visible: root.kind !== "worldClock" || root.visibleWorldClocks.length === 0

                Row {
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: Theme.spacingM

                    DRingGauge {
                        id: heroRing
                        visible: !root.isNarrowWidth && root.progressValue >= 0 && !root.isRinging
                        anchors.verticalCenter: parent.verticalCenter
                        width: root.isExpandedHeight ? 68 : 48
                        height: width
                        value: root.progressValue
                        strokeWidth: root.isExpandedHeight ? 5 : 4
                        ringColor: root.stateAccent
                        trackColor: Theme.withAlpha(root.fgPrimary, 0.10)
                        animated: false
                    }

                    Column {
                        anchors.verticalCenter: parent.verticalCenter
                        width: Math.max(0, parent.width - (heroRing.visible ? heroRing.width + Theme.spacingM : 0))
                        spacing: 2

                        StyledText {
                            width: parent.width
                            text: root.displayPrimaryText
                            font.pixelSize: root.isExpandedHeight
                                ? Theme.fontSizeDisplay
                                : (root.isNarrowWidth ? Theme.fontSizeXLarge : Theme.fontSizeXXLarge)
                            font.weight: Theme.fontWeightMedium
                            font.features: ({ "tnum": 1 })
                            color: root.fgPrimary
                            elide: Text.ElideRight
                            maximumLineCount: 1
                        }

                        StyledText {
                            width: parent.width
                            visible: text !== ""
                            text: root.displaySubtitle
                            font.pixelSize: Theme.fontSizeSmall
                            color: root.fgSecondary
                            elide: Text.ElideRight
                            maximumLineCount: root.isExpandedHeight ? 2 : 1
                        }
                    }
                }
            }

            // World Clocks Fallback Layout (when user has saved world cities)
            Column {
                anchors.fill: parent
                visible: root.kind === "worldClock" && root.visibleWorldClocks.length > 0
                spacing: Theme.spacingS

                Row {
                    width: parent.width
                    spacing: Theme.spacingS

                    StyledText {
                        id: localHeroTime
                        text: root.displayPrimaryText
                        font.pixelSize: root.isExpandedHeight ? Theme.fontSizeXXLarge : Theme.fontSizeXLarge
                        font.weight: Theme.fontWeightMedium
                        font.features: ({ "tnum": 1 })
                        color: root.fgPrimary
                    }

                    StyledText {
                        anchors.baseline: localHeroTime.baseline
                        width: Math.max(0, parent.width - localHeroTime.implicitWidth - Theme.spacingS)
                        text: root.displaySubtitle
                        font.pixelSize: Theme.fontSizeSmall
                        color: root.fgSecondary
                        elide: Text.ElideRight
                        maximumLineCount: 1
                    }
                }

                Grid {
                    id: worldClockGrid
                    width: parent.width
                    columns: root.isWideWidth && root.visibleWorldClocks.length > 2 ? 2 : 1
                    columnSpacing: Theme.spacingM
                    rowSpacing: Theme.spacingXS

                    Repeater {
                        model: root.visibleWorldClocks.length

                        Item {
                            id: cityRow
                            required property int index
                            readonly property var city: root.visibleWorldClocks[index] ?? null
                            readonly property var weather: city ? root.cityWeatherInfo(city.id) : null
                            width: worldClockGrid.columns > 1
                                ? Math.floor((worldClockGrid.width - worldClockGrid.columnSpacing) / 2)
                                : worldClockGrid.width
                            height: 22

                            StyledText {
                                anchors.left: parent.left
                                anchors.right: cityTimeRow.left
                                anchors.rightMargin: Theme.spacingXS
                                anchors.verticalCenter: parent.verticalCenter
                                text: cityRow.city?.city ?? ""
                                font.pixelSize: Theme.fontSizeSmall
                                color: root.fgSecondary
                                elide: Text.ElideRight
                                maximumLineCount: 1
                            }

                            Row {
                                id: cityTimeRow
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                spacing: Theme.spacingXS

                                Row {
                                    visible: !root.isNarrowWidth && cityRow.weather !== null
                                    anchors.verticalCenter: parent.verticalCenter
                                    spacing: 2

                                    DIcon {
                                        anchors.verticalCenter: parent.verticalCenter
                                        name: cityRow.weather?.icon ?? ""
                                        size: 13
                                        color: root.fgSecondary
                                    }

                                    StyledText {
                                        anchors.verticalCenter: parent.verticalCenter
                                        text: cityRow.weather?.temp ?? ""
                                        font.pixelSize: Theme.fontSizeXSmall
                                        font.features: ({ "tnum": 1 })
                                        color: root.fgSecondary
                                    }
                                }

                                StyledText {
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: cityRow.city?.displayTime ?? ""
                                    font.pixelSize: Theme.fontSizeSmall
                                    font.weight: Theme.fontWeightMedium
                                    font.features: ({ "tnum": 1 })
                                    color: root.fgPrimary
                                }
                            }
                        }
                    }
                }
            }
        }

        Row {
            id: actionBar
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            spacing: Theme.spacingXS
            visible: root.primaryAction !== null

            DButton {
                enabled: root.interactive
                text: root.useIconOnlyActions || !root.primaryAction ? "" : I18n.trFor("dmsClock", root.primaryAction.label)
                iconName: root.primaryAction?.icon ?? ""
                variant: "filled"
                danger: root.primaryAction?.danger === true
                buttonHeight: Theme.buttonHeightXS
                minimumWidth: root.useIconOnlyActions ? Theme.buttonHeightXS : 0
                tooltipText: root.primaryAction ? I18n.trFor("dmsClock", root.primaryAction.label) : ""
                onClicked: root.runAction(root.primaryAction)
            }

            DButton {
                visible: root.secondaryAction !== null
                enabled: root.interactive
                text: root.useIconOnlyActions || !root.secondaryAction ? "" : I18n.trFor("dmsClock", root.secondaryAction.label)
                iconName: root.secondaryAction?.icon ?? ""
                variant: root.isRinging ? "outlined" : "text"
                textColor: root.isRinging ? Theme.onErrorContainer : root.fgSecondary
                buttonHeight: Theme.buttonHeightXS
                minimumWidth: root.useIconOnlyActions ? Theme.buttonHeightXS : 0
                tooltipText: root.secondaryAction ? I18n.trFor("dmsClock", root.secondaryAction.label) : ""
                onClicked: root.runAction(root.secondaryAction)
            }

            DButton {
                visible: root.isRinging && root.ringingCount > 1 && !root.isNarrowWidth
                enabled: root.interactive
                text: I18n.trFor("dmsClock", "Dismiss All")
                variant: "text"
                danger: true
                buttonHeight: Theme.buttonHeightXS
                minimumWidth: 0
                onClicked: root.daemon?.dismissAllAlerts()
            }
        }
    }
}
