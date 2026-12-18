# DMS Clock

Android Clock–style time suite for **Dux Modular Shell (DMS >= 2.1.1)**: Alarms, World Clock, Timers, Stopwatch, and optional Pomodoro, built as a single composite DMS plugin and intended for publication to `duxlabs-dev/dux-plugin-registry`.

## Agreed Scope

### Surfaces (`type: "composite"`)
All four DMS 2.x plugin surfaces plus IPC:

1. **`daemon`** — Persistent background engine loaded continuously by DMS while the session runs:
   - Drift-free `Date.now()`-based timing (accurate even when DDash is closed).
   - Persistence of alarms, world-clock cities, timer presets, and settings across restarts.
   - Audio playback (`pw-play` / `paplay`, custom sound file support, clean process teardown on dismiss/snooze) and desktop notifications (`notify-send` / DMS notifications with actions).
   - `dms ipc call` support for keybindings and scripting.
2. **`dash`** (`DashTabComponent`) — Native **Clock** tab inside DDash (`Overview | Media | Wallpapers | Weather | Digital wellbeing | Clock`) with internal sub-tabs:
   - **Alarm**: multiple alarms, 12h/24h picker, label, weekday repeat toggles, on/off switch, next-ring preview, ringing banner with **Snooze** / **Dismiss**.
   - **World Clock**: live local clock + searchable city/timezone list with UTC offset and day delta (`Today`, `Tomorrow`, `Yesterday`).
   - **Timer**: multiple concurrent countdown timers, quick presets + custom `HH:MM:SS`, labels, pause/resume, `+1 min`, reset/delete.
   - **Stopwatch**: millisecond-precision elapsed time, Start/Pause/Reset, laps with split delta & total time, copy laps to clipboard.
   - **Pomodoro** *(toggleable in Settings)*: work / short break / long break cycles, configurable session count, optional auto-advance and auto-DND.
3. **`dashCard`** (`DashCardComponent`) — Resizable Overview card prioritizing active state (ringing alert → active timer/stopwatch → next alarm → world clocks fallback) with inline quick controls; clicking opens the Clock tab (`opensTab: true`).
4. **`widget`** (`dankbar-widget`) — Compact DankBar pill with configurable visibility (**Auto: only when active/ringing**, **Always**, or **Hidden**), plus popout/quick controls.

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

- Local reference UI sources (v2.1.0 copy, same DDash/PluginService architecture):
  - `~/.local/share/dms-annotate-ui/Modules/DDash/DashRegistry.qml`
  - `~/.local/share/dms-annotate-ui/Modules/DDash/DashTabHost.qml`
  - `~/.local/share/dms-annotate-ui/Modules/DDash/Overview/DashCardSlot.qml`
  - `~/.local/share/dms-annotate-ui/Modules/Plugins/DashTabComponent.qml`
  - `~/.local/share/dms-annotate-ui/Modules/Plugins/DashCardComponent.qml`
  - `~/.local/share/dms-annotate-ui/Services/PluginService.qml`
- Valid `plugin.json` `components` surface keys: `["widget", "desktop", "daemon", "launcher", "dash", "dashCard"]`.
- `plugin.json` composite pattern (verified against `ghosty2004/dms-home-assistant` and `DashRegistry.qml`):
  ```json
  {
    "id": "dmsClock",
    "name": "DMS Clock",
    "type": "composite",
    "capabilities": ["daemon", "dash-tab", "dash-card", "dankbar-widget", "ipc"],
    "components": {
      "daemon": "./ClockDaemon.qml",
      "dash": "./ClockDashTab.qml",
      "dashCard": "./ClockDashCard.qml",
      "widget": "./ClockBarWidget.qml"
    },
    "settings": "./ClockSettings.qml",
    "dash": {
      "title": "Clock",
      "icon": "alarm",
      "card": {
        "title": "Clock",
        "icon": "alarm",
        "w": 3,
        "h": 2,
        "minW": 2,
        "minH": 1,
        "maxW": 8,
        "maxH": 6
      }
    },
    "requires_dms": ">=2.1.1",
    "license": "MIT",
    "permissions": ["settings_read", "settings_write", "process"]
  }
  ```
- Local live testing path: symlink this repo into `~/.config/dms/plugins/dmsClock` (do not forget to scan/enable in DMS Settings → Plugins).
- Publishing target: PR to `duxlabs-dev/dux-plugin-registry` adding `plugins/<github-user>-dms-clock.json`.
