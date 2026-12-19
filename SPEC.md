# DMS Clock

Android Clock–style time suite for **Dux Modular Shell (DMS >= 2.1.1)**: Alarms, World Clock, Timers, Stopwatch, and optional Pomodoro, built as a single composite DMS plugin and intended for publication to `duxlabs-dev/dux-plugin-registry`.

## Agreed Scope

### Surfaces (`type: "composite"`)
Five DMS plugin surfaces plus IPC

1. **`daemon`** — Persistent background engine loaded continuously by DMS while the session runs:
   - Drift-free `Date.now()`-based timing (accurate even when DDash is closed).
   - Persistence of alarms, world-clock cities, timer presets, and settings across restarts.
   - Audio playback (`pw-play` / `paplay`, custom sound file support, clean process teardown on dismiss/snooze) and desktop notifications (`dms notify` with actions).
   - `dms ipc call` support for keybindings and scripting.
2. **`dash`** (`DashTabComponent`) — Native **Clock** tab inside DDash (`Overview | Media | Wallpapers | Weather | Digital wellbeing | Clock`) with internal sub-tabs:
   - **Alarm**: multiple alarms, 12h/24h picker, label, weekday repeat toggles, on/off switch, next-ring preview, ringing banner with **Snooze** / **Dismiss**.
   - **World Clock**: live local clock + searchable city/timezone list with UTC offset and day delta (`Today`, `Tomorrow`, `Yesterday`).
   - **Timer**: multiple concurrent countdown timers, quick presets + custom `HH:MM:SS`, labels, pause/resume, `+1 min`, reset/delete.
   - **Stopwatch**: millisecond-precision elapsed time, Start/Pause/Reset, laps with split delta & total time, copy laps to clipboard.
   - **Pomodoro** *(toggleable in Settings)*: work / short break / long break cycles, configurable session count, optional auto-advance and auto-DND.
3. **`dashCard`** (`DashCardComponent`) — Resizable Overview card prioritizing active state (ringing alert → running timer → active Pomodoro → running stopwatch → snoozed alarm → paused work → next scheduled alarm → world clocks or local time) with inline quick controls; clicking opens the Clock tab (`opensTab: true`).
4. **`widget`** (`dankbar-widget`) — Compact DankBar pill with configurable visibility (**Auto when ringing, running, snoozed, or paused**, **Always**, or **Hidden**), plus popout/quick controls.
5. **`launcher`** — Use action words in DMS All mode and keep the configurable `clock` trigger for dedicated searches. Preview and start a named countdown with `timer 20m Pizza` or `clock 20m Pizza`.
   - Bind **Prioritize Clock** to the DMS launcher order. Save the previous order when enabled and restore it when disabled. Preserve subsequent manual changes, respect managed settings and visibility, and reflect manual demotion without reapplying priority.
   - Type `timer` or `clock timer` to pause, resume or dismiss a specific timer and start saved presets.
   - Search the shared offline city and IATA airport index with `time in Haifa` or `time in JFK`. Compare current offsets with `time difference TLV JFK`. Show each matching pair with its own offset and qualify repeated names by region or country. Accept qualifiers to narrow the list. Keep bare searches restricted to featured cities. Use local time zones and cached conditions without changing saved cities.
   - Use `stopwatch` and `pomodoro` to preview and control the current session. Validate the action against the current state before applying it.
   - Show ringing controls before upcoming alarms with `alarm`. Filter to `alarm snooze` or `alarm dismiss` and act only on the selected ringing occurrence. Use the configured snooze duration. Preview and confirm a one-time local alarm with `alarm 0730`, `alarm 07:30`, or `alarm 7:30 am`. Reconfirm if the scheduled occurrence changes.
   - Type the dedicated trigger alone for the [Clock overview](https://github.com/AlekseiTovkachev/dms-clock/issues/39). Show up to five prioritized actions, the next alarm, and shortcuts to visible tabs with examples when idle.

### Dynamic Alert & Sound Behavior (Settings)
Configurable in plugin settings (globally and/or per mode: Alarms, Timers, Pomodoro):
- **Ring mode**:
  - *Loop until dismissed* (Android Clock style, with configurable snooze duration and safety auto-stop timeout)
  - *Single chime* (play once)
  - *Notification only* (silent)
- **Sound**: system sound or custom audio file path, with a Test Sound action.
- **Notifications**: urgency level and interactive Snooze/Dismiss actions.
- **Sub-tab visibility**: allow showing/hiding optional sub-tabs (e.g., Pomodoro, World Clock).

## DMS 2.x Technical Notes (Verified Locally on `dms v2.1.2`)

- See [plugin.json](plugin.json) for the component paths, dashboard card dimensions, permissions, and minimum DMS version.
- See [the release checks](README.md#release-checks) for desktop integration tests against a local DMS shell.
- Local live testing path: symlink this repo into `~/.config/dms/plugins/dmsClock` (do not forget to scan/enable in DMS Settings → Plugins).
- Publishing target: PR to `duxlabs-dev/dux-plugin-registry` adding `plugins/<github-user>-dms-clock.json`.
