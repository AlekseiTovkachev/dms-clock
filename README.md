# DMS Clock

A clock plugin for Dux Modular Shell 2.0 or later. The DDash Clock tab includes weekday alarms with snooze, world clocks, concurrent countdown timers with presets, a stopwatch with laps, and Pomodoro sessions with optional automatic Do Not Disturb.

## Install

From a checkout of this repository, run the following commands.

```sh
mkdir -p ~/.config/dms/plugins
ln -sT "$PWD" ~/.config/dms/plugins/dmsClock
```

In DMS Settings → Plugins, scan for plugins and enable **DMS Clock**. Add the Clock card to DDash Overview or the Clock widget to DankBar using their layout editors. After registry publication, you will also be able to install **DMS Clock** directly from the DMS plugin browser.

The compiled JavaScript ships in the repository. Sound playback uses `pw-play` or `paplay` and defaults to the freedesktop sound theme. World clocks use the system timezone database and GNU `date`. DMS must be running to deliver alerts.

## Controls and settings

The card and pill prioritize ringing alerts, the shortest running timer, Pomodoro, the stopwatch, then the next alarm. Click the pill for controls or middle-click for the top action. Auto hides the pill when idle. Choose Always to keep it available for paused sessions, or Hidden to suppress it.

In plugin settings, choose the time format, visible tabs, alarm snooze and grace periods, timer overtime, focus and break lengths, and DND behavior. Each alert mode has sound and notification settings with a preview button.

### If the pill or settings are missing

Add **DMS Clock** to each DankBar layout where you want it to appear. The visibility setting controls a widget already placed on a bar. With a running timer, use `dms ipc call widget visibility dmsClock` to check the focused screen. If settings fail to load after updating the plugin, restart DMS to refresh cached QML components.

## IPC

Use `dms ipc call dmsClock` followed by a command below. Quickshell requires a fixed argument count. Pass `""` for an omitted label or the current tab.

```sh
dms ipc call dmsClock openTab timer
dms ipc call dmsClock timerStart 300 "Tea"
dms ipc call dmsClock timerStart 90 ""
dms ipc call dmsClock status
```

| Command | Effect |
| --- | --- |
| `openTab <tab>` | Open `alarm`, `world`, `timer`, `stopwatch`, `pomodoro`, or `""` |
| `timerStart <seconds> <label>` | Start a countdown. Durations like `5m` also work |
| `timerPauseAll` | Pause running countdowns |
| `stopwatchToggle` | Start, pause or resume |
| `stopwatchLap` | Record a lap |
| `stopwatchReset` | Clear the stopwatch and laps |
| `pomodoroToggle` | Start, pause or resume a session |
| `pomodoroSkip` | Advance to the next phase |
| `snooze` | Snooze a ringing alarm |
| `dismiss` | Stop the highest-priority ringing alert |
| `dismissAll` | Stop all ringing alerts |
| `status` | Print JSON with alerts, timers, stopwatch, Pomodoro, next alarm and world clocks |

## Development

Run `npm ci` and `npm run check` to compile TypeScript and run the Node tests. Commit generated `engine/*.mjs` alongside changes to `src/*.mts`. Restart DMS after changing JavaScript modules if a plugin reload still uses cached code.

[MIT license](LICENSE)

For desktop integration tests, run `bash tests/surfaces/run.sh` with DMS 2.1.2 running, or pass the extracted DMS shell directory as the first argument. The test requires Quickshell, QtTest, Sway and `dbus-run-session`. It launches a headless compositor with a temporary home directory and checks alarm editing, Overview actions, both bar orientations, visibility and popout controls. Dashboard navigation is checked at the host request boundary.

Run `bash tests/daemon-notifications.sh` to check dismissal with early and delayed notification IDs. This offscreen test uses stand-ins for the notification service and audio players.
