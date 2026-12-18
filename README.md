# DMS Clock

A clock plugin for Dux Modular Shell (DMS) 2.1.1 or later. The DDash Clock tab includes weekday alarms with snooze, a world clock with an offline dot-matrix day/night map and DMS weather integration, concurrent countdown timers with presets, a stopwatch with laps, and Pomodoro sessions with optional automatic Do Not Disturb.

## Install

From a checkout of this repository, symlink the plugin into your DMS plugins directory:

```sh
mkdir -p ~/.config/dms/plugins
ln -sT "$PWD" ~/.config/dms/plugins/dmsClock
```

In DMS Settings → Plugins, scan for plugins and enable **DMS Clock**. Add the Clock card to DDash Overview or the Clock widget to DankBar using their layout editors. After registry publication, you can install **DMS Clock** directly from the DMS plugin browser.

Compiled JavaScript (`engine/*.mjs`) ships in the repository. Sound playback uses `pw-play` or `paplay` and defaults to the freedesktop sound theme. World clocks use the system timezone database, GNU `date`, and (when DMS Weather is enabled) `WeatherService` / `DMSService` for local and per-city conditions. DMS must be running to deliver alerts.

## Controls and settings

The Overview card and DankBar pill share a single priority projection: ringing alerts → shortest running timer → active Pomodoro → running stopwatch → snoozed alarm → paused work (timer, Pomodoro, stopwatch) → next scheduled alarm → world clocks / local time.

- Click the DankBar pill for quick controls or middle-click for the top action (pause, resume, or dismiss).
- **Auto** shows the pill while anything is ringing, running, snoozed, or paused, and hides it once idle. **Always** keeps it visible even when idle; **Hidden** suppresses it.
- In plugin settings, configure time format, visible sub-tabs, alarm snooze and grace periods, timer overtime, Pomodoro cycle lengths and auto-DND, and per-mode alert ring mode, sound, urgency, and DND bypass (with live sound preview).

### If the pill or settings are missing

Add **DMS Clock** to each DankBar layout where you want it to appear. The visibility setting controls a widget already placed on a bar. With active or paused work, use `dms ipc call widget visibility dmsClock` to check the focused screen. If settings fail to load after updating the plugin, run `dms restart` to refresh cached QML modules.

## IPC

Use `dms ipc call dmsClock` followed by a command below. Quickshell enforces fixed arity on IPC methods, so pass `""` for an omitted tab or timer label.

```sh
dms ipc call dmsClock openTab timer
dms ipc call dmsClock timerStart 300 "Tea"
dms ipc call dmsClock timerStart 90 ""
dms ipc call dmsClock status
```

| Command | Effect |
| --- | --- |
| `openTab <tab>` | Open `alarm`, `world`, `timer`, `stopwatch`, `pomodoro`, or `""` (current tab) |
| `timerStart <seconds> <label>` | Start a countdown. Durations like `5m` or `01:30` also work |
| `timerPauseAll` | Pause running countdowns |
| `stopwatchToggle` | Start, pause, or resume |
| `stopwatchLap` | Record a lap while running |
| `stopwatchReset` | Clear the stopwatch and laps |
| `pomodoroToggle` | Start, pause, or resume a session |
| `pomodoroSkip` | Advance to the next phase |
| `snooze` | Snooze a ringing alarm |
| `dismiss` | Stop the highest-priority ringing alert |
| `dismissAll` | Stop all ringing alerts |
| `status` | Print JSON with alerts, timers, stopwatch, Pomodoro, next alarm, and world clocks |

## Development

Run `npm ci && npm run check` to compile `src/*.mts` to `engine/*.mjs` (ES2017 ESM for Qt QML V4) and run the Node test suite. Commit generated `engine/*.mjs` alongside `src/*.mts` changes, and run `dms restart` after editing JS/QML modules if a plugin reload still serves cached code.

For desktop integration checks:

- `bash tests/surfaces/run.sh` — runs headless Sway + Quickshell + QtTest exercising all 5 sub-tabs, Overview card controls, horizontal/vertical DankBar pills, popout actions, and settings loading.
- `bash tests/daemon-notifications.sh` — runs offscreen `dbus-run-session` + Quickshell to verify early and delayed notification ID teardown.

[MIT license](LICENSE)

## Release checks

Run `npm ci` and `bash tests/release.sh` on a clean checkout with Quickshell, QtTest, Sway and dbus-run-session installed. Pass the path to a prepared DMS shell directory as the first argument to test another version. It must contain VERSION and the matching DCommon directory. The suite checks the generated engine, DST boundaries, missing audio players, DND ownership, notification cleanup and desktop controls. The desktop harness uses an isolated home and a headless compositor.

Before publishing, check a real alarm through the intended audio output, suspend and resume during a countdown, and verify the result after changing time zones. DMS 2.0.0 and 2.1.0 lack the button properties used by the ringing banner. The surface suite passed against 2.1.1 and 2.1.2.

When DMS Weather is enabled, the daemon requests conditions for saved cities through DMS using catalog coordinates and enabled providers. This can happen while the World Clock tab is closed. The map itself is offline.

### Sound diagnostics

Run `command -v pw-play` and `command -v paplay` to check which players are installed. At least one should print a path. Check that `/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga` is readable, then use the preview in plugin settings to verify the selected sound and output device. If the preview falls back, check the custom file path and permissions.

### Screenshots

[World Clock](docs/screenshots/world-clock.png) · [Timer](docs/screenshots/timer.png) · [Pomodoro](docs/screenshots/pomodoro.png) · [Changelog](CHANGELOG.md)
