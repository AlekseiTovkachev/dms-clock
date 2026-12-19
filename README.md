# DMS Clock

Set alarms, compare time zones, run multiple timers, record stopwatch laps, and plan Pomodoro sessions from the **Clock** tab in DDash. Requires **Dux Modular Shell (DMS) 2.1.1 or later**.

[Install](#install) · [Controls](#controls) · [IPC](#ipc) · [Troubleshooting](#troubleshooting) · [Changelog](CHANGELOG.md)

<table>
  <tr>
    <td width="55%" valign="middle">
      <a href="docs/screenshots/world-clock.png"><img src="docs/screenshots/world-clock.png" alt="World Clock showing the day and night map, Tokyo highlighted, and local times and weather for four cities"></a>
    </td>
    <td width="45%" valign="middle">
      <a href="docs/screenshots/timer.png"><img src="docs/screenshots/timer.png" alt="Timer set to five minutes with an optional label and five duration presets"></a>
      <br>
      <a href="docs/screenshots/pomodoro.png"><img src="docs/screenshots/pomodoro.png" alt="Pomodoro showing a 25-minute work session with pause and skip controls"></a>
    </td>
  </tr>
</table>

## Install

Clone the repository and link it into your DMS plugins directory. The compiled JavaScript ships with the plugin, so you can skip the build.

```sh
git clone https://github.com/AlekseiTovkachev/dms-clock.git
cd dms-clock
mkdir -p ~/.config/dms/plugins
ln -sT "$PWD" ~/.config/dms/plugins/dmsClock
```

1. In **DMS Settings → Plugins**, scan for plugins and enable **DMS Clock**.
2. Open **DDash → Clock**. To keep controls within reach, add the Clock card to DDash Overview or the Clock widget to DankBar using their layout editors.
3. Preview a sound in the plugin settings before relying on an alarm. Audio requires `pw-play` or `paplay` and uses the freedesktop sound theme by default.

**Keep DMS running to receive alerts.** You can close DDash while timers and alarms are active.

## Controls

- **Alarm** — Choose a one-time alarm or repeat it on selected weekdays. Type `730` or `07:30` for 7:30, then press Enter. In 12-hour mode, check AM or PM before saving.
- **World Clock** — Select **Add city** to compare local times and see which cities are a day ahead or behind. The map works offline using the system timezone database and GNU `date` for city times.
- **Timer** — Pick a preset or enter a duration. Starting in Hours, type `000130` or `00:01:30` for 90 seconds. Give each countdown a label to tell running timers apart.
- **Stopwatch** — Record laps and compare split and total times.
- **Pomodoro** — Set work and break lengths in plugin settings. You can start each phase automatically and enable Do Not Disturb during work sessions.

With **DMS Weather** enabled, DMS requests conditions for saved cities using their catalog coordinates and your enabled weather providers. These requests can continue while the World Clock tab is closed.

### Overview card and DankBar

Click the DankBar pill for quick controls. Middle-click to pause, resume, or dismiss the current item.

The card and pill show ringing alerts first, followed by the shortest running timer, active Pomodoro, running stopwatch, snoozed alarm, paused work (timer, Pomodoro, stopwatch), and next alarm. Otherwise they show world clocks or local time.

In plugin settings, **Auto** hides the pill when nothing is ringing, running, snoozed, or paused. Choose **Always** to keep it visible or **Hidden** to hide it. You can also change the time format, visible tabs, snooze and grace periods, timer overtime, and each mode’s sound, ring behavior, notification urgency, and Do Not Disturb override.

## IPC

Use `dms ipc call dmsClock` in scripts or keybindings. Pass `""` to keep the current tab or leave a timer unlabeled.

```sh
dms ipc call dmsClock openTab timer
dms ipc call dmsClock timerStart 300 "Tea"
dms ipc call dmsClock timerStart 90 ""
dms ipc call dmsClock status
```

| Command | Effect |
| --- | --- |
| `openTab <tab>` | Open `alarm`, `world`, `timer`, `stopwatch`, `pomodoro`, or `""` (current tab) |
| `timerStart <duration> <label>` | Start a countdown. Durations like `5m` or `01:30` also work |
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

## Troubleshooting

### No alarm sound

Run `command -v pw-play` and `command -v paplay`. At least one should print a path. Check that `/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga` is readable, then preview the sound in plugin settings to verify the output device. If a custom sound falls back to the default, check its path and permissions.

### Missing pill or settings

Add **DMS Clock** to each DankBar layout where you want it to appear. The visibility setting only affects widgets already on a bar. With active or paused work, run `dms ipc call widget visibility dmsClock` to check the focused screen. If settings fail to load after an update, run `dms restart` to refresh cached QML modules.

## Development

Run `npm ci && npm run check` to compile `src/*.mts` to `engine/*.mjs` and run the Node tests. Commit generated modules alongside their TypeScript sources. See the [plugin specification](SPEC.md) for the DMS integration details.

### Release checks

On a clean checkout with DMS, Quickshell, QtTest, `dbus-run-session`, and either Sway or Gamescope installed, run

```sh
npm ci
bash tests/release.sh
```

The [release suite](tests/release.sh) builds and tests the engine, checks for stale generated files, and verifies audio fallback, notification cleanup, Do Not Disturb ownership, and desktop controls. The desktop tests use an isolated home and a headless compositor.

To test another DMS version, pass its shell directory to `bash tests/release.sh /path/to/shell`. The directory must contain `VERSION` and the matching `DCommon` directory. To run only the desktop tests, use `bash tests/surfaces/run.sh`.

Before publishing, listen for a real alarm on the intended output device, suspend and resume during a countdown, and check alarms and world clocks after changing time zones.

[MIT license](LICENSE)
