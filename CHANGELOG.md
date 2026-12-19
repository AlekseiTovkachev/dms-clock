# Changelog

## 0.2.2 — 2026-12-20

- Stopped background daemon timers completely when nothing is scheduled, and used Quickshell's shared `SystemClock.Minutes` for scheduled alarms, snoozes, ringing alerts, and world clocks instead of polling at 1 Hz.
- Watched `/etc/localtime` changes via `FolderListModel` so live system timezone swaps (including same-offset swaps like UTC ↔ GMT) refresh automatically without idle polling.
- Replaced idle `Timer`s on the DankBar pill, DDash Overview card, Alarm tab, and World Clock tab with `SystemClock` (`SystemClock.Minutes` when idle and `SystemClock.Seconds` only where live seconds are visible), and broke a `ClockDashCard` binding loop on clock transitions.
- Clamped `CountdownRing` readout pixel sizing and replaced remaining literal `minimumPixelSize` values with `Theme` tokens.

## 0.2.1 — 2026-12-19

- Replaced the 250 ms background daemon polling loop with a 1-second-aligned deadline timer, leaving sub-second animation strictly to visible views.
- Replaced hardcoded font, icon, button, pill, and row pixel sizes with DMS `Theme` tokens across Clock views and components.
- Derived World Clock map night-side canvas shading from `Theme.scrimColor` instead of hardcoded black RGBA values.
- Migrated all Clock list views to DMS `DListView`.

## 0.2.0 — 2026-12-19

- Added the DMS launcher surface: start named timers (`timer 20m Pizza` or `clock 20m Pizza`), pause/resume/dismiss individual countdowns and start presets (`timer` / `clock timer`), control Stopwatch and Pomodoro, preview and create one-time alarms with confirmation toasts (`alarm 07:30`, `alarm 7:30 am`) plus `alarm snooze` / `alarm dismiss`, and open the `clock` overview with active work, next alarm, and visible-tab shortcuts. [#33](https://github.com/AlekseiTovkachev/dms-clock/issues/33) [#43](https://github.com/AlekseiTovkachev/dms-clock/issues/43)
- Toggle **Prioritize Clock** in settings to rank Clock above Settings and other plugins in All mode and restore the previous order when turned off.
- Search over 34,000 cities and 9,000 IATA airport codes offline in the World Clock picker and launcher, look up local times and cached weather, and compare places with `time difference TLV JFK`. [#42](https://github.com/AlekseiTovkachev/dms-clock/issues/42)
- Delete a paused timer or reset a paused stopwatch or Pomodoro directly from the DankBar popout (and reset paused stopwatch/Pomodoro from the Overview card). [#41](https://github.com/AlekseiTovkachev/dms-clock/issues/41)
- Guarded optional launcher-order settings APIs and clamped initial Stopwatch readout sizing against zero-width font warnings. [#44](https://github.com/AlekseiTovkachev/dms-clock/issues/44)

## 0.1.1 — 2026-12-19

- Fixed keyboard entry in Timer and Alarm. Entering `00:01:30` now starts a 90-second timer, and `245` sets a 24-hour alarm for 02:45. Invalid times are flagged before saving. [#32](https://github.com/AlekseiTovkachev/dms-clock/issues/32)

## 0.1.0 — 2026-12-19

- Added five clock modes (Alarms, World Clock, Timers, Stopwatch, Pomodoro), DDash Overview card, DankBar pill, settings UI, saved sessions, and IPC commands.
- Required DMS 2.1.1 or later for the dashboard button API.
- Fixed silent failures when only `paplay` is installed, lost alerts at pause boundaries, and automatic Do Not Disturb cleanup on unload.
- Preserved disabled alarms on edit and prioritized snoozed alarms on compact surfaces.
- Added seamless multi-digit time entry with auto-advance across Hour/Minute/Second fields, keyboard alarm editing, `Escape` handling in Timers, and eight-second undo for alarm deletion and stopwatch resets with laps.
- Preserved map-hover and bar-pill QML bindings, refreshed local timezone labels immediately on system offset changes, prevented background weather retry storms with per-city backoff, enforced plain-text rendering for user labels, and routed user-facing labels through DMS locale helpers.
