# Changelog

## Unreleased

- Toggle **Prioritize Clock** to show Clock above Settings and other plugins in All mode or restore the previous order.
- Search over 34,000 cities and 9,000 airport codes offline in the World Clock picker and launcher. Compare places with `time difference TLV JFK`. [#42](https://github.com/AlekseiTovkachev/dms-clock/issues/42)
- Type `clock` in the launcher for quick controls, the next alarm, and shortcuts to visible Clock tabs.
- Preview and set one-time alarms, check upcoming alarms, or use `alarm snooze` and `alarm dismiss` for individual ringing alarms.
- Start, pause, and resume Stopwatch and Pomodoro from the DMS launcher.
- Look up local times and cached weather or compare two cities from the DMS launcher.
- Type `timer` or `clock timer` in the launcher to control individual countdowns and start saved presets.
- Delete a paused timer or reset a paused stopwatch or Pomodoro directly from the DankBar popout.
- Start named timers from the DMS launcher with `timer 20m Pizza` or the dedicated shortcut `clock 20m Pizza`.

## 0.1.1 — 2026-12-19

- Fixed keyboard entry in Timer and Alarm. Entering `00:01:30` now starts a 90-second timer, and `245` sets a 24-hour alarm for 02:45. Invalid times are flagged before saving. [#32](https://github.com/AlekseiTovkachev/dms-clock/issues/32)

## 0.1.0 — 2026-12-19

- Added five clock modes (Alarms, World Clock, Timers, Stopwatch, Pomodoro), DDash Overview card, DankBar pill, settings UI, saved sessions, and IPC commands.
- Required DMS 2.1.1 or later for the dashboard button API.
- Fixed silent failures when only `paplay` is installed, lost alerts at pause boundaries, and automatic Do Not Disturb cleanup on unload.
- Preserved disabled alarms on edit and prioritized snoozed alarms on compact surfaces.
- Added seamless multi-digit time entry with auto-advance across Hour/Minute/Second fields, keyboard alarm editing, `Escape` handling in Timers, and eight-second undo for alarm deletion and stopwatch resets with laps.
- Preserved map-hover and bar-pill QML bindings, refreshed local timezone labels immediately on system offset changes, prevented background weather retry storms with per-city backoff, enforced plain-text rendering for user labels, and routed user-facing labels through DMS locale helpers.
