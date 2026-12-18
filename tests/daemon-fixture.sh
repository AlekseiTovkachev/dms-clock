# Shared isolated Quickshell environment for daemon tests.
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cp -r ClockDaemon.qml engine "$dir"
mkdir "$dir/components"
cp components/AudioPlayer.qml "$dir/components"
cd "$dir"
mkdir Common Services
singleton() {
    printf 'pragma Singleton\nimport QtQuick\nQtObject { %s }\n' "$2" > "$1.qml"
    echo "singleton ${1#*/} 1.0 ${1#*/}.qml" >> "${1%/*}/qmldir"
}
singleton Common/I18n 'function trFor(plugin, text) { return text }'
singleton Common/SettingsData 'property bool use24HourClock: true'
singleton Common/SessionData 'property bool doNotDisturb: false; function setDoNotDisturb(value, minutes, origin) { doNotDisturb = value }'
singleton Common/Proc 'property string dmsBin: "fake-dms"'
singleton Services/NotificationService 'property var allWrappers: [{notification:{id:41}}, {notification:{id:42}}]; function dismissNotification(w) { console.warn("closed", w.notification.id) }'
export QT_QPA_PLATFORMTHEME=basic QT_STYLE_OVERRIDE=Basic XDG_CURRENT_DESKTOP=none XDG_RUNTIME_DIR="$dir" QT_QPA_PLATFORM=offscreen PATH="$dir:$PATH"
unset WAYLAND_DISPLAY DISPLAY
