import QtQuick
import qs.Common
import qs.DCommon.Common as DC
import qs.DCommon.Widgets
import "./worldMapData.mjs" as MapData

Item {
    id: root

    property var cities: []
    property var cityWeather: ({})
    property var localCoords: null
    property string localTimeText: ""
    property var localWeather: null
    property real nowMs: Date.now()
    property string hoveredCityId: ""
    property bool localHovered: false
    property color surfaceColor: Theme.surfaceContainerLow

    readonly property int _solarBucket: Math.floor(nowMs / 300000)
    readonly property real padX: 8
    readonly property real padY: 8
    readonly property real plotW: Math.max(1, width - padX * 2)
    readonly property real plotH: Math.max(1, height - padY * 2)

    readonly property bool _darkSurface: surfaceColor.hslLightness < 0.5

    readonly property var _pinCities: {
        const list = Array.isArray(cities) ? cities : [];
        const out = [];
        for (let i = 0; i < list.length; i++) {
            const c = list[i];
            if (c && typeof c.lat === "number" && isFinite(c.lat) && typeof c.lon === "number" && isFinite(c.lon)) {
                out.push(c);
            }
        }
        return out;
    }

    readonly property bool _showLocalPin: {
        if (!localCoords || typeof localCoords.lat !== "number" || typeof localCoords.lon !== "number")
            return false;
        for (let i = 0; i < _pinCities.length; i++) {
            const c = _pinCities[i];
            if (Math.abs(c.lat - localCoords.lat) < 1.8 && Math.abs(c.lon - localCoords.lon) < 1.8)
                return false;
        }
        return true;
    }

    readonly property var _activeTooltip: {
        if (hoveredCityId) {
            for (let i = 0; i < _pinCities.length; i++) {
                const c = _pinCities[i];
                if (c.id === hoveredCityId) {
                    const w = cityWeather ? cityWeather[c.id] : null;
                    return {
                        label: c.city,
                        time: c.displayTime || c.timeDigits || "",
                        weatherIcon: w ? (w.icon || "") : "",
                        weatherTemp: w ? (w.temp || "") : "",
                        x: lonToX(c.lon),
                        y: latToY(c.lat),
                        isLocal: false
                    };
                }
            }
        }
        if (localHovered && _showLocalPin) {
            return {
                label: I18n.trFor("dmsClock", "Local"),
                time: localTimeText,
                weatherIcon: localWeather ? (localWeather.icon || "") : "",
                weatherTemp: localWeather ? (localWeather.temp || "") : "",
                x: lonToX(localCoords.lon),
                y: latToY(localCoords.lat),
                isLocal: true
            };
        }
        return null;
    }

    property var _landDots: []

    implicitHeight: width > 0 ? Math.max(148, Math.min(188, Math.round(width / 2.72))) : 176

    function _rgba(c, alpha) {
        return "rgba(" + Math.round(c.r * 255) + "," + Math.round(c.g * 255) + "," + Math.round(c.b * 255) + "," + alpha + ")";
    }

    function lonToX(lon) {
        const clamped = Math.max(MapData.MAP_LON_MIN, Math.min(MapData.MAP_LON_MAX, lon));
        return padX + ((clamped - MapData.MAP_LON_MIN) / (MapData.MAP_LON_MAX - MapData.MAP_LON_MIN)) * plotW;
    }

    function latToY(lat) {
        const clamped = Math.max(MapData.MAP_LAT_MIN, Math.min(MapData.MAP_LAT_MAX, lat));
        return padY + ((MapData.MAP_LAT_MAX - clamped) / (MapData.MAP_LAT_MAX - MapData.MAP_LAT_MIN)) * plotH;
    }

    function _decodeLandDots() {
        const dots = [];
        const cols = MapData.MAP_COLS;
        const rows = MapData.MAP_ROWS;
        const hexRows = MapData.MAP_LAND_HEX_ROWS;
        const dLon = (MapData.MAP_LON_MAX - MapData.MAP_LON_MIN) / cols;
        const dLat = (MapData.MAP_LAT_MAX - MapData.MAP_LAT_MIN) / rows;
        const degToRad = Math.PI / 180;

        for (let r = 0; r < rows; r++) {
            const hex = hexRows[r];
            if (!hex)
                continue;
            const latDeg = MapData.MAP_LAT_MAX - (r + 0.5) * dLat;
            const latRad = latDeg * degToRad;
            const sinLat = Math.sin(latRad);
            const cosLat = Math.cos(latRad);
            const ny = (r + 0.5) / rows;

            for (let chIdx = 0; chIdx < hex.length; chIdx++) {
                const nibble = parseInt(hex.charAt(chIdx), 16);
                if (!nibble)
                    continue;
                const baseCol = chIdx * 4;
                for (let b = 0; b < 4; b++) {
                    if (nibble & (8 >> b)) {
                        const c = baseCol + b;
                        if (c < cols) {
                            const lonDeg = MapData.MAP_LON_MIN + (c + 0.5) * dLon;
                            dots.push({
                                nx: (c + 0.5) / cols,
                                ny: ny,
                                sinLat: sinLat,
                                cosLat: cosLat,
                                lonRad: lonDeg * degToRad
                            });
                        }
                    }
                }
            }
        }
        _landDots = dots;
    }

    function _solarGeometry(ms) {
        const d = new Date(ms);
        const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
        const dayOfYear = (ms - yearStart) / 86400000;
        const declRad = -23.44 * (Math.PI / 180) * Math.cos(2 * Math.PI * (dayOfYear + 10) / 365.24);
        const utcHours = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
        const subsolarLonDeg = (((12 - utcHours) * 15 + 540) % 360 + 360) % 360 - 180;
        return {
            declRad: declRad,
            sinDecl: Math.sin(declRad),
            cosDecl: Math.cos(declRad),
            subsolarLonRad: subsolarLonDeg * (Math.PI / 180)
        };
    }

    Component.onCompleted: {
        _decodeLandDots();
        mapCanvas.requestPaint();
    }

    on_SolarBucketChanged: mapCanvas.requestPaint()
    onWidthChanged: mapCanvas.requestPaint()
    onHeightChanged: mapCanvas.requestPaint()
    on_DarkSurfaceChanged: mapCanvas.requestPaint()

    Connections {
        target: Theme
        function onOnSurfaceChanged() { mapCanvas.requestPaint(); }
        function onPrimaryChanged() { mapCanvas.requestPaint(); }
    }

    StyledRect {
        id: mapFrame
        anchors.fill: parent
        radius: Theme.cornerRadiusM
        color: root._darkSurface
            ? Theme.withAlpha(Theme.onSurface, 0.03)
            : Theme.withAlpha(Theme.onSurface, 0.025)
        clip: true

        Canvas {
            id: mapCanvas
            anchors.fill: parent
            antialiasing: true

            onPaint: {
                const ctx = getContext("2d");
                const w = width;
                const h = height;
                ctx.clearRect(0, 0, w, h);
                if (w <= 4 || h <= 4 || !root._landDots || root._landDots.length === 0)
                    return;

                const solar = root._solarGeometry(root.nowMs);
                const px = root.padX;
                const py = root.padY;
                const pw = root.plotW;
                const ph = root.plotH;

                // Subtle night-side shadow wave
                const tanDeclRaw = Math.tan(solar.declRad);
                const tanDecl = Math.abs(tanDeclRaw) < 0.012
                    ? (tanDeclRaw >= 0 ? 0.012 : -0.012)
                    : tanDeclRaw;
                const nightAtTop = solar.declRad < 0;
                const steps = 96;

                ctx.save();
                ctx.beginPath();
                ctx.moveTo(0, nightAtTop ? 0 : h);
                for (let i = 0; i <= steps; i++) {
                    const t = i / steps;
                    const x = t * w;
                    const lonDeg = MapData.MAP_LON_MIN + ((x - px) / pw) * (MapData.MAP_LON_MAX - MapData.MAP_LON_MIN);
                    const dLon = lonDeg * (Math.PI / 180) - solar.subsolarLonRad;
                    const termLatDeg = Math.atan(-Math.cos(dLon) / tanDecl) * (180 / Math.PI);
                    const y = py + ((MapData.MAP_LAT_MAX - termLatDeg) / (MapData.MAP_LAT_MAX - MapData.MAP_LAT_MIN)) * ph;
                    ctx.lineTo(x, Math.max(-2, Math.min(h + 2, y)));
                }
                ctx.lineTo(w, nightAtTop ? 0 : h);
                ctx.closePath();
                ctx.fillStyle = root._darkSurface
                    ? "rgba(0, 0, 0, 0.22)"
                    : "rgba(0, 0, 0, 0.055)";
                ctx.fill();
                ctx.restore();

                // Dot-matrix continents shaded by solar altitude (3 batched fills)
                const dots = root._landDots;
                const r = Math.max(1.0, Math.min(1.65, Math.min(pw / MapData.MAP_COLS, ph / MapData.MAP_ROWS) * 0.30));
                const twoPi = Math.PI * 2;
                const dayPts = [];
                const twilightPts = [];
                const nightPts = [];

                for (let i = 0; i < dots.length; i++) {
                    const dot = dots[i];
                    const sinAlt = dot.sinLat * solar.sinDecl + dot.cosLat * solar.cosDecl * Math.cos(dot.lonRad - solar.subsolarLonRad);
                    const cx = px + dot.nx * pw;
                    const cy = py + dot.ny * ph;
                    if (sinAlt >= 0.03) {
                        dayPts.push(cx, cy);
                    } else if (sinAlt > -0.09) {
                        twilightPts.push(cx, cy);
                    } else {
                        nightPts.push(cx, cy);
                    }
                }

                const drawBatch = (pts, color) => {
                    if (pts.length === 0)
                        return;
                    ctx.fillStyle = color;
                    ctx.beginPath();
                    for (let i = 0; i < pts.length; i += 2) {
                        const x = pts[i];
                        const y = pts[i + 1];
                        ctx.moveTo(x + r, y);
                        ctx.arc(x, y, r, 0, twoPi);
                    }
                    ctx.fill();
                };

                drawBatch(nightPts, root._rgba(Theme.onSurface, root._darkSurface ? 0.15 : 0.14));
                drawBatch(twilightPts, root._rgba(Theme.onSurface, root._darkSurface ? 0.25 : 0.22));
                drawBatch(dayPts, root._rgba(Theme.onSurface, root._darkSurface ? 0.40 : 0.34));
            }
        }

        // Subtle local location pin (shown if not covered by a saved city)
        Item {
            id: localPin
            visible: root._showLocalPin
            x: visible ? root.lonToX(root.localCoords.lon) - width / 2 : 0
            y: visible ? root.latToY(root.localCoords.lat) - height / 2 : 0
            width: 22
            height: 22

            Rectangle {
                anchors.centerIn: parent
                width: root.localHovered ? 12 : 9
                height: width
                radius: width / 2
                color: "transparent"
                border.width: 1.5
                border.color: Theme.withAlpha(Theme.onSurfaceVariant, root.localHovered ? 0.95 : 0.65)
            }

            Rectangle {
                anchors.centerIn: parent
                width: 3.5
                height: 3.5
                radius: 1.75
                color: Theme.withAlpha(Theme.onSurfaceVariant, root.localHovered ? 0.95 : 0.75)
            }

            MouseArea {
                anchors.fill: parent
                hoverEnabled: true
                acceptedButtons: Qt.NoButton
                onEntered: root.localHovered = true
                onExited: root.localHovered = false
            }
        }

        // Saved city pins
        Repeater {
            model: root._pinCities.length

            delegate: Item {
                id: pinItem
                required property int index
                readonly property var city: root._pinCities[index] ?? null
                readonly property bool isActive: city !== null && root.hoveredCityId === city.id

                visible: city !== null
                x: city ? root.lonToX(city.lon) - width / 2 : 0
                y: city ? root.latToY(city.lat) - height / 2 : 0
                width: 24
                height: 24
                z: isActive ? 3 : 1

                Rectangle {
                    anchors.centerIn: parent
                    width: pinItem.isActive ? 20 : 12
                    height: width
                    radius: width / 2
                    color: Theme.withAlpha(Theme.primary, pinItem.isActive ? 0.28 : 0.16)

                    Behavior on width {
                        enabled: !DC.Style.reduceMotion && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None
                        DC.DAnim {
                            duration: DC.Style.expressiveDurations.expressiveFastSpatial
                            easing.bezierCurve: DC.Style.expressiveCurves.expressiveFastSpatial
                        }
                    }
                }

                Rectangle {
                    anchors.centerIn: parent
                    width: pinItem.isActive ? 9 : 7
                    height: width
                    radius: width / 2
                    color: Theme.primary
                    border.width: 1.25
                    border.color: root.surfaceColor

                    Behavior on width {
                        enabled: !DC.Style.reduceMotion && DC.Style.currentAnimationSpeed !== DC.Style.AnimationSpeed.None
                        DC.DAnim {
                            duration: DC.Style.expressiveDurations.expressiveFastSpatial
                            easing.bezierCurve: DC.Style.expressiveCurves.expressiveFastSpatial
                        }
                    }
                }

                MouseArea {
                    anchors.fill: parent
                    hoverEnabled: true
                    acceptedButtons: Qt.NoButton
                    onEntered: if (pinItem.city) root.hoveredCityId = pinItem.city.id
                    onExited: if (pinItem.city && root.hoveredCityId === pinItem.city.id) root.hoveredCityId = ""
                }
            }
        }

        // Compact floating tooltip pill when hovering a pin or a city row
        StyledRect {
            id: pinTooltip
            visible: root._activeTooltip !== null
            z: 10
            implicitWidth: tooltipRow.implicitWidth + Theme.spacingS * 2
            implicitHeight: tooltipRow.implicitHeight + Theme.spacingXS * 2
            radius: Theme.cornerRadiusS
            color: Theme.surfaceContainerHighest
            border.width: 1
            border.color: Theme.outlineVariant

            x: root._activeTooltip
                ? Math.max(6, Math.min(parent.width - width - 6, root._activeTooltip.x - width / 2))
                : 0
            y: {
                if (!root._activeTooltip)
                    return 0;
                const above = root._activeTooltip.y - height - 10;
                return above >= 6 ? above : Math.min(parent.height - height - 6, root._activeTooltip.y + 12);
            }

            Row {
                id: tooltipRow
                anchors.centerIn: parent
                spacing: Theme.spacingXS

                StyledText {
                    anchors.verticalCenter: parent.verticalCenter
                    text: root._activeTooltip ? root._activeTooltip.label : ""
                    font.pixelSize: Theme.fontSizeSmall
                    font.weight: Theme.fontWeightMedium
                    color: Theme.onSurface
                }

                StyledText {
                    visible: root._activeTooltip && root._activeTooltip.time !== ""
                    anchors.verticalCenter: parent.verticalCenter
                    text: root._activeTooltip ? root._activeTooltip.time : ""
                    font.pixelSize: Theme.fontSizeSmall
                    font.weight: Theme.fontWeightMedium
                    font.features: ({ "tnum": 1 })
                    color: root._activeTooltip && root._activeTooltip.isLocal ? Theme.onSurfaceVariant : Theme.primary
                }

                Row {
                    visible: root._activeTooltip && root._activeTooltip.weatherTemp !== ""
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 2

                    DIcon {
                        visible: root._activeTooltip && root._activeTooltip.weatherIcon !== ""
                        anchors.verticalCenter: parent.verticalCenter
                        name: root._activeTooltip ? root._activeTooltip.weatherIcon : ""
                        size: 13
                        color: Theme.onSurfaceVariant
                    }

                    StyledText {
                        anchors.verticalCenter: parent.verticalCenter
                        text: root._activeTooltip ? root._activeTooltip.weatherTemp : ""
                        font.pixelSize: Theme.fontSizeSmall
                        font.features: ({ "tnum": 1 })
                        color: Theme.onSurfaceVariant
                    }
                }
            }
        }
    }
}
