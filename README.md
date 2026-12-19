# DMS Clock

Set alarms, compare time zones, run multiple timers, record stopwatch laps, and plan Pomodoro sessions from the **Clock** tab in DDash. Requires **Dux Modular Shell (DMS) 2.1.1 or later**.

[Install](#install) · [Controls](#controls) · [IPC](#ipc) · [Troubleshooting](#troubleshooting) · [Changelog](CHANGELOG.md)

<table>
  <tr>
    <td width="50%" valign="middle">
      <a href="docs/screenshots/world-clock.png"><img src="docs/screenshots/world-clock.png" alt="World Clock showing the day and night map, Tokyo highlighted, and local times and weather for four cities"></a>
    </td>
    <td width="50%" valign="middle">
      <a href="docs/screenshots/launcher.png"><img src="docs/screenshots/launcher.png" alt="DMS launcher showing Clock overview with active Tea timer, running Pomodoro session, next Morning alarm, and shortcuts to Clock tabs"></a>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="middle">
      <a href="docs/screenshots/timer.png"><img src="docs/screenshots/timer.png" alt="Timer set to five minutes with an optional label and five duration presets"></a>
    </td>
    <td width="50%" valign="middle">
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
- **World Clock** — Select **Add city** and search by city name or three-letter airport code to compare local times and see which cities are a day ahead or behind. The map works offline using the system timezone database and GNU `date` for city times.
- **Timer** — Pick a preset or enter a duration. Starting in Hours, type `000130` or `00:01:30` for 90 seconds. Give each countdown a label to tell running timers apart.
- **Stopwatch** — Record laps and compare split and total times.
- **Pomodoro** — Set work and break lengths in plugin settings. You can start each phase automatically and enable Do Not Disturb during work sessions.

With **DMS Weather** enabled, DMS requests conditions for saved cities using their catalog coordinates and your enabled weather providers. These requests can continue while the World Clock tab is closed.

### Clock overview in the launcher

Type `clock` on its own to see up to five quick actions followed by shortcuts to your visible Clock tabs. Ringing alerts come first, followed by running sessions, snoozed alarms, and paused work. The Alarms shortcut shows the next scheduled alarm. When idle, the shortcuts show example commands. Selecting a shortcut opens the tab without running the example.

To put Clock above Settings and other plugins in **All** mode, turn on **General & Surfaces → Prioritize Clock** in Clock settings. Applications still appear first. Turn it off to restore your previous order. If you rearrange other plugins while Clock is first, switching it off preserves those changes. Moving Clock down in **DMS Settings → Launcher → Plugin visibility** switches priority off automatically.

### Start and control timers from the launcher

In the DMS launcher’s **All** mode, type `timer 2m` or add a label with `timer 20m Pizza`. Select the Clock result, check the duration and label, then press Enter. Escape cancels the preview. No DankBar widget is required.

`timer 120s` and `timer 2m` both start a two-minute countdown. Combine units with `timer 1m30s` or `timer 1h30m Laundry`. Whole seconds (`timer 90`), words (`timer 20 minutes Pizza`), and colon formats (`timer 1:30` or `timer 00:01:30`) also work. The maximum is `99:59:59`.

Type `timer` to pause or resume an individual countdown, dismiss a ringing timer, or start a saved preset. Duplicate labels get numbers to help distinguish them. DMS limits All-mode results to ten per plugin. If Applications or Settings fill the screen, scroll down to Clock or type `clock timer` to see the full list directly.

If Clock is hidden from All mode or another plugin handles `timer`, use `clock 20m Pizza` to search Clock directly. Change this dedicated prefix under **General & Surfaces → Launcher Trigger** in the plugin settings.

### Set a one-time alarm from the launcher

Type `alarm 0730`, `alarm 07:30`, or `alarm 7:30 am` in All mode, or use `clock alarm 07:30` for a dedicated search. Check the local day, time, and time until ringing. Press Enter on the preview to save the alarm or Escape to cancel. If the preview expires, select the updated occurrence to confirm it.

Use two hour digits for 24-hour input or include AM/PM for 12-hour input. **`alarm 07:30` sets a morning alarm.** Both `timer 07:30` and `clock 07:30` start a seven-minute, 30-second countdown. Type `alarm` to see ringing controls first, then open the alarm list or inspect upcoming alarms.

Use `alarm snooze` or `alarm dismiss` to see only that action for each ringing alarm. Select an alarm and press Enter. Snooze uses the duration shown in the result, taken from Clock settings. Dismiss stops just that occurrence. If no alarms are ringing, the launcher shows “No alarms ringing”.

### Control Stopwatch and Pomodoro from the launcher

Type `stopwatch` or `pomodoro` in All mode, or use `clock stopwatch` or `clock pomodoro` for a dedicated search. The result shows elapsed stopwatch time or the current Pomodoro phase and time remaining. Press Enter to start, pause, or resume the session. Laps, cycle progress, and automatic Do Not Disturb settings carry over from DDash.

If the session changes before you select the result, search again. When a phase is ringing, the result opens Pomodoro so you can handle the alert. Hiding the Pomodoro tab also hides its launcher result.

### Look up city times from the launcher

Try `time in New York`, `time in NYC`, `what time is it in Tokyo`, or `clock Tokyo`. Results show the local time and day relative to yours. If DMS Weather is enabled, cached conditions appear when available. Searching works offline and never requests weather or saves a city. Select a result to open World Clock.

The [offline catalog](data/README.md) covers over 34,000 cities and 9,000 airports. Use `time in Haifa`, `time in JFK`, or `time in lhr`. Bare names such as `Tokyo` are limited to the original featured cities to keep unrelated searches clear.

Compare places with `time difference TLV JFK` or `time difference London England Tokyo`. A positive difference means the second place is ahead. When several places match, each pair gets its own result. For example, `time difference Haifa Brest` compares Haifa with Brest in Belarus and Brest in France. Add a country to narrow the list, as in `time difference Haifa Brest France`. All mode shows up to ten Clock results. Use `clock time difference` followed by the places for longer lists. Hiding the World Clock tab also hides launcher lookups.

### Overview card and DankBar

Click the DankBar pill for quick controls. Timers stay in creation order as you pause and resume them. To remove a countdown, click **Pause**, then **Delete** beside **Resume**. This leaves saved presets intact. Pause the stopwatch or Pomodoro to **Reset** it from the pill or Overview card. Middle-click to pause, resume, or dismiss the current item.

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

## License

Plugin code is licensed under the [MIT license](LICENSE). The bundled [offline World Clock index](data/README.md) (`data/places.tsv`) is derived from [GeoNames](https://www.geonames.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), [OurAirports](https://ourairports.com/data/) (public domain), and [OpenStreetMap](https://www.openstreetmap.org/copyright) / [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) ([ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)). See [data/README.md](data/README.md) for attribution and rebuild steps.
