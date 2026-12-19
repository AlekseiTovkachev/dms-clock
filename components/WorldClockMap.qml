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

    signal cityHoverChanged(string cityId)

    readonly property int _solarBucket: Math.floor(nowMs / 300000)
    readonly property real padX: 8
    readonly property real padY: 8
    readonly property real plotW: Math.max(1, width - padX * 2)
    readonly property real plotH: Math.max(1, height - padY * 2)
    readonly property bool _darkSurface: surfaceColor.hslLightness < 0.5

    readonly property var _pinCities: Array.isArray(cities)
        ? cities.filter(c => c && typeof c.lat === "number" && isFinite(c.lat) && typeof c.lon === "number" && isFinite(c.lon))
        : []

    readonly property bool _showLocalPin: Boolean(
        localCoords && typeof localCoords.lat === "number" && typeof localCoords.lon === "number"
        && !_pinCities.some(c => Math.abs(c.lat - localCoords.lat) < 1.8 && Math.abs(c.lon - localCoords.lon) < 1.8)
    )

    readonly property var _activeTooltip: {
        if (hoveredCityId) {
            const c = _pinCities.find(item => item.id === hoveredCityId);
            if (c) {
                const w = cityWeather?.[c.id];
                return {
                    label: c.city,
                    time: c.displayTime || c.timeDigits || "",
                    weatherIcon: w?.icon ?? "",
                    weatherTemp: w?.temp ?? "",
                    x: lonToX(c.lon),
                    y: latToY(c.lat),
                    isLocal: false
                };
            }
        }
        if (localHovered && _showLocalPin) {
            return {
                label: I18n.trFor("dmsClock", "Local"),
                time: localTimeText,
                weatherIcon: localWeather?.icon ?? "",
                weatherTemp: localWeather?.temp ?? "",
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
        const dLon = (MapData.MAP_LON_MAX - MapData.MAP_LON_MIN) / cols;
        const dLat = (MapData.MAP_LAT_MAX - MapData.MAP_LAT_MIN) / rows;
        const degToRad = Math.PI / 180;

        for (let r = 0; r < rows; r++) {
            const hex = MapData.MAP_LAND_HEX_ROWS[r];
            if (!hex) continue;
            const latRad = (MapData.MAP_LAT_MAX - (r + 0.5) * dLat) * degToRad;
            const sinLat = Math.sin(latRad);
            const cosLat = Math.cos(latRad);
            const ny = (r + 0.5) / rows;
            for (let i = 0; i < hex.length; i++) {
                const nibble = parseInt(hex.charAt(i), 16);
                if (!nibble) continue;
                for (let b = 0; b < 4; b++) {
                    const c = i * 4 + b;
                    if ((nibble & (8 >> b)) && c < cols) {
                        dots.push({
                            nx: (c + 0.5) / cols,
                            ny: ny,
                            sinLat: sinLat,
                            cosLat: cosLat,
                            lonRad: (MapData.MAP_LON_MIN + (c + 0.5) * dLon) * degToRad
                        });
                    }
                }
            }
        }
        _landDots = dots;
    }

    function _solarGeometry(ms) {
        const d = new Date(ms);
        const dayOfYear = (ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000;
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

    Component.onCompleted: { _decodeLandDots(); mapCanvas.requestPaint(); }
    on_SolarBucketChanged: mapCanvas.requestPaint()
    onWidthChanged: mapCanvas.requestPaint()
    onHeightChanged: mapCanvas.requestPaint()
    on_DarkSurfaceChanged: mapCanvas.requestPaint()

    Connections {
        target: Theme
        function onOnSurfaceChanged() { mapCanvas.requestPaint(); }
        function onPrimaryChanged() { mapCanvas.requestPaint(); }
    }

    component PinAnim: DC.DAnim {
        duration: DC.Style.expressiveDurations.expressiveFastSpatial
        easing.bezierCurve: DC.Style.expressiveCurves.expressiveFastSpatial
    }

    StyledRect {
        anchors.fill: parent
        radius: Theme.cornerRadiusM
        color: Theme.withAlpha(Theme.onSurface, root._darkSurface ? 0.03 : 0.025)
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
                if (w <= 4 || h <= 4 || !root._landDots.length)
                    return;

                const solar = root._solarGeometry(root.nowMs);
                const px = root.padX, py = root.padY, pw = root.plotW, ph = root.plotH;

                // Subtle night-side shadow wave
                const tanDeclRaw = Math.tan(solar.declRad);
                const tanDecl = Math.abs(tanDeclRaw) < 0.012 ? (tanDeclRaw >= 0 ? 0.012 : -0.012) : tanDeclRaw;
                const edgeY = solar.declRad < 0 ? 0 : h;
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(0, edgeY);
                for (let i = 0; i <= 96; i++) {
                    const x = (i / 96) * w;
                    const lonDeg = MapData.MAP_LON_MIN + ((x - px) / pw) * (MapData.MAP_LON_MAX - MapData.MAP_LON_MIN);
                    const termLatDeg = Math.atan(-Math.cos(lonDeg * (Math.PI / 180) - solar.subsolarLonRad) / tanDecl) * (180 / Math.PI);
                    const y = py + ((MapData.MAP_LAT_MAX - termLatDeg) / (MapData.MAP_LAT_MAX - MapData.MAP_LAT_MIN)) * ph;
                    ctx.lineTo(x, Math.max(-2, Math.min(h + 2, y)));
                }
                ctx.lineTo(w, edgeY);
                ctx.closePath();
                ctx.fillStyle = root._darkSurface ? "rgba(0, 0, 0, 0.22)" : "rgba(0, 0, 0, 0.055)";
                ctx.fill();
                ctx.restore();

                // Dot-matrix continents shaded by solar altitude (3 batched fills)
                const r = Math.max(1.0, Math.min(1.65, Math.min(pw / MapData.MAP_COLS, ph / MapData.MAP_ROWS) * 0.30));
                const twoPi = Math.PI * 2;
                const dayPts = [], twilightPts = [], nightPts = [];
                for (const dot of root._landDots) {
                    const sinAlt = dot.sinLat * solar.sinDecl + dot.cosLat * solar.cosDecl * Math.cos(dot.lonRad - solar.subsolarLonRad);
                    const bucket = sinAlt >= 0.03 ? dayPts : sinAlt > -0.09 ? twilightPts : nightPts;
                    bucket.push(px + dot.nx * pw, py + dot.ny * ph);
                }

                const drawBatch = (pts, color) => {
                    if (!pts.length) return;
                    ctx.fillStyle = color;
                    ctx.beginPath();
                    for (let i = 0; i < pts.length; i += 2) {
                        ctx.moveTo(pts[i] + r, pts[i + 1]);
                        ctx.arc(pts[i], pts[i + 1], r, 0, twoPi);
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
                        PinAnim {}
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
                        PinAnim {}
                    }
                }

                MouseArea {
                    anchors.fill: parent
                    hoverEnabled: true
                    acceptedButtons: Qt.NoButton
                    onEntered: if (pinItem.city) root.cityHoverChanged(pinItem.city.id)
                    onExited: if (pinItem.city && root.hoveredCityId === pinItem.city.id) root.cityHoverChanged("")
                }
            }
        }

        // Compact floating tooltip pill when hovering a pin or a city row
        StyledRect {
            visible: root._activeTooltip !== null
            z: 10
            implicitWidth: tooltipRow.implicitWidth + Theme.spacingS * 2
            implicitHeight: tooltipRow.implicitHeight + Theme.spacingXS * 2
            radius: Theme.cornerRadiusS
            color: Theme.surfaceContainerHighest
            border.width: 1
            border.color: Theme.outlineVariant

            x: root._activeTooltip ? Math.max(6, Math.min(parent.width - width - 6, root._activeTooltip.x - width / 2)) : 0
            y: {
                if (!root._activeTooltip) return 0;
                const above = root._activeTooltip.y - height - 10;
                return above >= 6 ? above : Math.min(parent.height - height - 6, root._activeTooltip.y + 12);
            }

            Row {
                id: tooltipRow
                anchors.centerIn: parent
                spacing: Theme.spacingXS

                StyledText {
                    anchors.verticalCenter: parent.verticalCenter
                    text: root._activeTooltip?.label ?? ""
                    font.pixelSize: Theme.fontSizeSmall
                    font.weight: Theme.fontWeightMedium
                    color: Theme.onSurface
                }

                StyledText {
                    visible: !!root._activeTooltip?.time
                    anchors.verticalCenter: parent.verticalCenter
                    text: root._activeTooltip?.time ?? ""
                    font.pixelSize: Theme.fontSizeSmall
                    font.weight: Theme.fontWeightMedium
                    font.features: ({ "tnum": 1 })
                    color: root._activeTooltip?.isLocal ? Theme.onSurfaceVariant : Theme.primary
                }

                Row {
                    visible: !!root._activeTooltip?.weatherTemp
                    anchors.verticalCenter: parent.verticalCenter
                    spacing: 2

                    DIcon {
                        visible: !!root._activeTooltip?.weatherIcon
                        anchors.verticalCenter: parent.verticalCenter
                        name: root._activeTooltip?.weatherIcon ?? ""
                        size: 13
                        color: Theme.onSurfaceVariant
                    }

                    StyledText {
                        anchors.verticalCenter: parent.verticalCenter
                        text: root._activeTooltip?.weatherTemp ?? ""
                        font.pixelSize: Theme.fontSizeSmall
                        font.features: ({ "tnum": 1 })
                        color: Theme.onSurfaceVariant
                    }
                }
            }
        }
    }
}
