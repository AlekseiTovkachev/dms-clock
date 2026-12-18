#!/usr/bin/env bash
set -euo pipefail
# Requires DMS 2.1.2, qs, QtTest, sway and dbus-run-session. Optional argument is the shell directory.
cd "$(dirname "$0")/../.."
command -v sway >/dev/null || { echo "Install sway or add it to PATH for the headless compositor" >&2; exit 1; }
shells=("${XDG_RUNTIME_DIR:-/run/user/$UID}"/dms-shell/*)
source_dir=${1:-${shells[0]}}
[[ $(cat "$source_dir/VERSION") == v2.1.2 ]] || exit 1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/shell" "$tmp/shell/Clock"
cp -R "$source_dir/." "$tmp/shell/"
chmod -R u+w "$tmp/shell"
cp -R ./*.qml engine views components "$tmp/shell/Clock/"
cp tests/surfaces/shell.qml "$tmp/shell/"
cd "$tmp"
env -i HOME="$tmp" XDG_RUNTIME_DIR="$tmp" PATH="$PATH" LANG=C.UTF-8 \
    WLR_BACKENDS=headless WLR_RENDERER=pixman WLR_LIBINPUT_NO_DEVICES=1 \
    QT_QPA_PLATFORM=wayland QT_QUICK_BACKEND=software \
    dbus-run-session -- timeout 55 bash -ec '
        echo "xwayland disable" > sway.conf
        sway -c "$PWD/sway.conf" >sway.log 2>&1 &
        pid=$!
        trap "kill $pid || true" EXIT
        for i in {1..100}; do
            for socket in wayland-*; do
                if [[ -S $socket ]]; then
                    CLOCK_TEST_DIR="$PWD/shell/Clock" WAYLAND_DISPLAY=$socket qs -p "$PWD/shell/shell.qml"
                    exit
                fi
            done
            sleep .05
        done
        cat sway.log
        exit 1
    ' >log 2>&1 || { cat log; exit 1; }
if grep -E "(TimerView|StopwatchView|PomodoroView|WorldClockView|WorldClockMap|AlarmView|ClockDashCard|ClockBarWidget|ClockSettings).qml.*(TypeError|ReferenceError)" log; then exit 1; fi
grep 'SURFACES PASS' log || { cat log; exit 1; }
