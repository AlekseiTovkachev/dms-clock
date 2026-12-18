import QtQuick
import qs.Common
import qs.Services
import qs.DCommon.Common as DC
import qs.DCommon.Widgets
import qs.Modules.Plugins

DashCardComponent {
    id: root

    readonly property var daemon: PluginService.pluginDaemonInstances[root.pluginId] ?? null
    property string pausedTimerId: ""
    property real nowMs: Date.now()
    property real frameTime: Date.now()

    readonly property int _revision: daemon ? daemon.stateRevision : 0
    readonly property int _weatherRevision: daemon ? daemon.weatherRevision : 0
    readonly property bool _use24Hour: daemon ? daemon.use24HourClock : SettingsData.use24HourClock
    readonly property bool _useFahrenheit: SettingsData.useFahrenheit
    readonly property bool _weatherEnabled: SettingsData.weatherEnabled

    readonly property var projection: {
        const _rev = _revision;
        const _24h = _use24Hour;
        void _rev;
        void _24h;
        if (daemon && typeof daemon.getSurfaceProjection === "function") {
            return daemon.getSurfaceProjection(root.nowMs, root.pausedTimerId);
        }
        return null;
    }

    readonly property string kind: projection ? projection.kind : "worldClock"
    readonly property bool isRinging: projection ? projection.isRinging === true : false
    readonly property bool isActive: projection ? projection.isActive === true : false
    readonly property bool isPaused: projection ? projection.isPaused === true : false
    readonly property string alertSourceType: projection && projection.alertSourceType ? projection.alertSourceType : ""
    readonly property int ringingCount: projection ? (projection.ringingCount || 0) : 0
    readonly property var worldClockList: projection && Array.isArray(projection.worldClocks) ? projection.worldClocks : []

    readonly property real progressValue: {
        if (!projection || typeof projection.progress !== "number" || projection.progress < 0)
            return -1;
        if (!frames.running || !daemon)
            return projection.progress;
        const effectiveNow = Math.max(root.nowMs, root.frameTime);
        if (kind === "timer" && projection.timerId) {
            const timers = daemon.timers || [];
            for (let i = 0; i < timers.length; i++) {
                if (timers[i] && timers[i].id === projection.timerId)
                    return daemon.getTimerProgress(timers[i], effectiveNow);
            }
        }
        if (kind === "pomodoro") {
            return daemon.getPomodoroProgress(effectiveNow);
        }
        return projection.progress;
    }

    // Responsive breakpoints matching DDash grid units (preferredColumnWidth ~128, gridRowUnit 96)
    readonly property bool isCompactHeight: height < 140
    readonly property bool isExpandedHeight: height >= 260
    readonly property bool isNarrowWidth: width < 310
    readonly property bool isWideWidth: width >= 460
    readonly property bool useIconOnlyActions: isCompactHeight || isNarrowWidth

    readonly property bool hasInlineControls: {
        if (kind === "ringing" || kind === "timer" || kind === "pomodoro" || kind === "stopwatch")
            return true;
        if (kind === "alarm" && projection && projection.alarmIsSnoozed)
            return true;
        return false;
    }

    readonly property color fgPrimary: isRinging ? Theme.onErrorContainer : root.contentColor
    readonly property color fgSecondary: isRinging ? Theme.withAlpha(Theme.onErrorContainer, 0.84) : root.mutedColor
    readonly property color stateAccent: {
        if (isRinging)
            return Theme.onErrorContainer;
        if (isPaused)
            return Theme.secondary;
        if (kind === "pomodoro" && projection && projection.pomodoroPhase === "shortBreak")
            return Theme.secondary;
        if (kind === "pomodoro" && projection && projection.pomodoroPhase === "longBreak")
            return Theme.tertiary;
        return root.accentColor;
    }

    readonly property int maxVisibleWorldClocks: {
        if (isCompactHeight)
            return 0;
        const availH = Math.max(0, height - pad * 2 - 80);
        const perRow = 26;
        const rows = Math.max(1, Math.floor(availH / perRow));
        const cols = isWideWidth && worldClockList.length > 2 ? 2 : 1;
        return Math.min(worldClockList.length, rows * cols, 8);
    }

    readonly property var visibleWorldClocks: {
        const list = worldClockList;
        const limit = maxVisibleWorldClocks;
        if (limit <= 0 || list.length === 0)
            return [];
        return list.slice(0, limit);
    }

    clickable: true
    opensTab: true
    clipContent: true
    pad: isCompactHeight ? Theme.spacingS : Theme.spacingM
    color: isRinging ? Theme.errorContainer : root.surfaceColor
    border.color: isRinging ? Theme.error : Theme.outlineVariant

    onClicked: {
        if (root.daemon && root.projection && root.projection.targetSubTab) {
            root.daemon.setActiveSubTab(root.projection.targetSubTab);
        }
    }

    onLiveChanged: {
        if (live) {
            root.nowMs = Date.now();
            root.frameTime = root.nowMs;
        }
    }

    function cityWeatherInfo(cityId) {
        void _weatherRevision;
        void _useFahrenheit;
        if (!_weatherEnabled || !daemon || !daemon.worldClockWeather || !cityId)
            return null;
        const entry = daemon.worldClockWeather[cityId];
        if (!entry || typeof entry.tempC !== "number" || !isFinite(entry.tempC))
            return null;
        return {
            icon: typeof WeatherService !== "undefined" ? WeatherService.getWeatherIcon(entry.wCode, entry.isDay) : "cloud",
            temp: typeof WeatherService !== "undefined" ? WeatherService.formatTemp(entry.tempC, true, true) : Math.round(entry.tempC) + "°"
        };
    }

    function formatFallbackLocalTime(ms) {
        const d = new Date(ms);
        const minutes = String(d.getMinutes()).padStart(2, "0");
        if (root._use24Hour) {
            return String(d.getHours()).padStart(2, "0") + ":" + minutes;
        }
        const h12 = d.getHours() % 12 || 12;
        const suffix = d.getHours() >= 12 ? "PM" : "AM";
        return h12 + ":" + minutes + " " + suffix;
    }

    function displayPrimaryText() {
        if (!projection)
            return formatFallbackLocalTime(root.nowMs);
        if (kind === "worldClock" && isExpandedHeight && projection.localClock && projection.localClock.displayTime) {
            return projection.localClock.displayTime;
        }
        return projection.primaryText || formatFallbackLocalTime(root.nowMs);
    }

    function displayTitle() {
        if (!projection)
            return I18n.trFor("dmsClock", "Clock");
        return projection.title || I18n.trFor("dmsClock", "Clock");
    }

    function displaySubtitle() {
        if (!projection)
            return "";
        return projection.subtitle || "";
    }

    function displayIcon() {
        if (!projection)
            return "schedule";
        return projection.icon || "schedule";
    }

    function headerMetaText() {
        if (isRinging && ringingCount > 1)
            return I18n.trFor("dmsClock", "+%1 more").arg(ringingCount - 1);
        if (kind === "timer" && projection && projection.runningTimerCount > 1)
            return I18n.trFor("dmsClock", "%1 active").arg(projection.runningTimerCount);
        if (kind === "pomodoro" && projection)
            return projection.pomodoroSessionNumber + "/" + projection.pomodoroSessionsPerCycle;
        if (kind === "alarm" && projection && projection.alarmIsSnoozed)
            return I18n.trFor("dmsClock", "Snoozed");
        return "";
    }

    function triggerPrimaryControl() {
        if (!root.daemon || !root.projection)
            return;
        if (root.kind === "ringing") {
            if (root.projection.alertId) {
                root.daemon.handleAlertAction(root.projection.alertId, "dismiss");
            }
            return;
        }
        if (root.kind === "timer" && root.projection.timerId) {
            if (root.isPaused) {
                root.daemon.resumeTimer(root.projection.timerId);
            } else {
                root.pausedTimerId = root.projection.timerId;
                root.daemon.pauseTimer(root.pausedTimerId);
            }
            return;
        }
        if (root.kind === "pomodoro") {
            root.daemon.pomodoroToggle();
            return;
        }
        if (root.kind === "stopwatch") {
            root.daemon.stopwatchPause();
            return;
        }
        if (root.kind === "alarm" && root.projection.alarmIsSnoozed && root.projection.alarmId) {
            root.daemon.cancelAlarmSnooze(root.projection.alarmId);
        }
    }

    function triggerSecondaryControl() {
        if (!root.daemon || !root.projection)
            return;
        if (root.kind === "ringing" && root.projection.alertId) {
            if (root.alertSourceType === "alarm") {
                root.daemon.handleAlertAction(root.projection.alertId, "snooze");
            } else if (root.alertSourceType === "timer") {
                root.daemon.handleAlertAction(root.projection.alertId, "addMinute");
            }
            return;
        }
        if (root.kind === "timer" && root.projection.timerId) {
            root.daemon.addTimerMinute(root.projection.timerId);
            return;
        }
        if (root.kind === "pomodoro") {
            root.daemon.pomodoroSkip();
            return;
        }
        if (root.kind === "stopwatch") {
            root.daemon.stopwatchLap();
        }
    }

    readonly property bool hasSecondaryControl: {
        if (kind === "ringing")
            return alertSourceType === "alarm" || alertSourceType === "timer";
        return kind === "timer" || kind === "pomodoro" || kind === "stopwatch";
    }

    readonly property string primaryControlLabel: {
        if (kind === "ringing")
            return I18n.trFor("dmsClock", "Dismiss");
        if (kind === "timer")
            return isPaused ? I18n.trFor("dmsClock", "Resume") : I18n.trFor("dmsClock", "Pause");
        if (kind === "pomodoro" || kind === "stopwatch")
            return I18n.trFor("dmsClock", "Pause");
        if (kind === "alarm" && projection && projection.alarmIsSnoozed)
            return I18n.trFor("dmsClock", "Cancel Snooze");
        return "";
    }

    readonly property string primaryControlIcon: {
        if (kind === "ringing")
            return "notifications_off";
        if (kind === "timer")
            return isPaused ? "play_arrow" : "pause";
        if (kind === "pomodoro" || kind === "stopwatch")
            return "pause";
        if (kind === "alarm")
            return "alarm_off";
        return "";
    }

    readonly property string secondaryControlLabel: {
        if (kind === "ringing") {
            if (alertSourceType === "alarm")
                return I18n.trFor("dmsClock", "Snooze");
            if (alertSourceType === "timer")
                return I18n.trFor("dmsClock", "+1 min");
            return "";
        }
        if (kind === "timer")
            return I18n.trFor("dmsClock", "+1 min");
        if (kind === "pomodoro")
            return I18n.trFor("dmsClock", "Skip");
        if (kind === "stopwatch")
            return I18n.trFor("dmsClock", "Lap");
        return "";
    }

    readonly property string secondaryControlIcon: {
        if (kind === "ringing") {
            if (alertSourceType === "alarm")
                return "snooze";
            if (alertSourceType === "timer")
                return "more_time";
            return "";
        }
        if (kind === "timer")
            return "more_time";
        if (kind === "pomodoro")
            return "skip_next";
        if (kind === "stopwatch")
            return "flag";
        return "";
    }

    Timer {
        id: cardTickTimer
        interval: root.kind === "stopwatch" ? 50 : (root.isActive || root.isRinging ? 250 : 1000)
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
        id: compactLayout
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
                        name: root.displayIcon()
                        size: Theme.iconSizeSmall
                        color: root.stateAccent
                    }
                }

                DIcon {
                    anchors.centerIn: parent
                    visible: root.progressValue < 0 || root.isRinging
                    name: root.displayIcon()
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
                    text: root.displayPrimaryText()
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
                        const t = root.displayTitle();
                        const s = root.displaySubtitle();
                        if (root.kind === "worldClock") {
                            if (root.worldClockList.length > 0 && !root.isNarrowWidth) {
                                const first = root.worldClockList[0];
                                return first.city + " " + first.displayTime;
                            }
                            return s || t;
                        }
                        if (root.isNarrowWidth)
                            return t;
                        return s ? (t + " · " + s) : t;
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
            visible: root.hasInlineControls

            DIconButton {
                visible: root.hasSecondaryControl
                enabled: root.interactive
                size: "s"
                widthMode: "narrow"
                variant: root.isRinging ? "outlined" : "standard"
                iconName: root.secondaryControlIcon
                iconColor: root.isRinging ? Theme.onErrorContainer : root.fgSecondary
                tooltipText: root.secondaryControlLabel
                onClicked: root.triggerSecondaryControl()
            }

            DIconButton {
                enabled: root.interactive
                size: "s"
                widthMode: "narrow"
                variant: "filled"
                iconName: root.primaryControlIcon
                containerColor: root.isRinging ? Theme.error : Theme.primary
                contentColor: root.isRinging ? Theme.onError : Theme.onPrimary
                tooltipText: root.primaryControlLabel
                onClicked: root.triggerPrimaryControl()
            }
        }
    }

    // Standard (2+ rows) and Expanded (3+ rows) layout
    Item {
        id: standardLayout
        anchors.fill: parent
        visible: !root.isCompactHeight

        // Quiet Top Header Row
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
                    name: root.displayIcon()
                    size: Theme.iconSizeSmall
                    color: root.isRinging ? Theme.onErrorContainer : root.stateAccent
                    filled: root.isRinging
                }

                StyledText {
                    anchors.verticalCenter: parent.verticalCenter
                    width: Math.max(0, headerTitleRow.width - Theme.iconSizeSmall - Theme.spacingXS)
                    text: root.displayTitle()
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
                text: root.headerMetaText()
                font.pixelSize: Theme.fontSizeXSmall
                font.weight: Theme.fontWeightMedium
                font.features: ({ "tnum": 1 })
                color: root.isRinging ? Theme.onErrorContainer : root.stateAccent
            }
        }

        // Center Body (Hero readout + optional smooth progress ring OR world clocks list)
        Item {
            id: bodyArea
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.top: headerBar.bottom
            anchors.topMargin: Theme.spacingXS
            anchors.bottom: actionBar.visible ? actionBar.top : parent.bottom
            anchors.bottomMargin: actionBar.visible ? Theme.spacingS : 0

            // Active / Ringing / Alarm Hero Layout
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
                            text: root.displayPrimaryText()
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
                            text: root.displaySubtitle()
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
                        text: root.displayPrimaryText()
                        font.pixelSize: root.isExpandedHeight ? Theme.fontSizeXXLarge : Theme.fontSizeXLarge
                        font.weight: Theme.fontWeightMedium
                        font.features: ({ "tnum": 1 })
                        color: root.fgPrimary
                    }

                    StyledText {
                        id: localHeroDate
                        anchors.baseline: localHeroTime.baseline
                        width: Math.max(0, parent.width - localHeroTime.implicitWidth - Theme.spacingS)
                        text: root.displaySubtitle()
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
                                text: cityRow.city ? cityRow.city.city : ""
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
                                        name: cityRow.weather ? cityRow.weather.icon : ""
                                        size: 13
                                        color: root.fgSecondary
                                    }

                                    StyledText {
                                        anchors.verticalCenter: parent.verticalCenter
                                        text: cityRow.weather ? cityRow.weather.temp : ""
                                        font.pixelSize: Theme.fontSizeXSmall
                                        font.features: ({ "tnum": 1 })
                                        color: root.fgSecondary
                                    }
                                }

                                StyledText {
                                    anchors.verticalCenter: parent.verticalCenter
                                    text: cityRow.city ? cityRow.city.displayTime : ""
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

        // Bottom Inline Quick Controls Row
        Row {
            id: actionBar
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.bottom: parent.bottom
            spacing: Theme.spacingXS
            visible: root.hasInlineControls

            DButton {
                enabled: root.interactive
                text: root.useIconOnlyActions ? "" : root.primaryControlLabel
                iconName: root.primaryControlIcon
                variant: "filled"
                danger: root.isRinging
                buttonHeight: Theme.buttonHeightXS
                minimumWidth: root.useIconOnlyActions ? Theme.buttonHeightXS : 0
                tooltipText: root.primaryControlLabel
                onClicked: root.triggerPrimaryControl()
            }

            DButton {
                visible: root.hasSecondaryControl
                enabled: root.interactive
                text: root.useIconOnlyActions ? "" : root.secondaryControlLabel
                iconName: root.secondaryControlIcon
                variant: root.isRinging ? "outlined" : "text"
                textColor: root.isRinging ? Theme.onErrorContainer : root.fgSecondary
                buttonHeight: Theme.buttonHeightXS
                minimumWidth: root.useIconOnlyActions ? Theme.buttonHeightXS : 0
                tooltipText: root.secondaryControlLabel
                onClicked: root.triggerSecondaryControl()
            }

            DButton {
                visible: root.isRinging && root.ringingCount > 1 && !root.isNarrowWidth
                enabled: root.interactive
                text: I18n.trFor("dmsClock", "Dismiss All")
                variant: "text"
                danger: true
                buttonHeight: Theme.buttonHeightXS
                minimumWidth: 0
                onClicked: {
                    if (root.daemon)
                        root.daemon.dismissAllAlerts();
                }
            }
        }
    }
}
