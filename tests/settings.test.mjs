import test from "node:test";
import assert from "node:assert/strict";
import { prioritizeClock, restoreClockOrder } from "../engine/launcherOrder.mjs";
import {
  buildSoundOptions, createDefaultSettings, formatSoundPresetLabel, inspectSoundResolution,
  isValidCustomSoundPath, normalizeCustomSoundPath, normalizeSettings,
  parseDiscoveredSoundsOutput, resolveSoundPath, resolveTestSoundPath,
} from "../engine/settings.mjs";
import { resolveAlertPolicy } from "../engine/alerts.mjs";
import { createClockEngine } from "../engine/engine.mjs";

const FREE = "/usr/share/sounds/freedesktop/stereo/";

test("normalizeSettings enforces defaults, flat-over-nested precedence, bounds clamping, and live tab fallback", () => {
  const defaults = createDefaultSettings();
  for (const bad of [null, undefined, "invalid", [1, 2]]) assert.deepEqual(normalizeSettings(bad), defaults);

  const merged = normalizeSettings({
    alerts: {
      alarm: { ringMode: "chime", sound: "bell", customSoundPath: "/nested/alarm.oga", urgency: "normal", interactiveActions: false, bypassDnd: false },
      timer: { ringMode: "silent", sound: "dialog-warning", customSoundPath: "  /nested/timer.wav  ", urgency: "low", interactiveActions: false, bypassDnd: true },
    },
    alarmRingMode: "silent", alarmSound: "dialog-information", alarmCustomSoundPath: " /flat/alarm.ogg ",
    alarmUrgency: "low", alarmInteractiveActions: true, alarmBypassDnd: true,
    snoozeDurationMinutes: 0, alarmAutoStopMinutes: 999, missedAlarmGraceMinutes: -5,
    pomodoroWorkMinutes: 0.4, pomodoroShortBreakMinutes: 75, pomodoroLongBreakMinutes: NaN, pomodoroSessionsPerCycle: 20,
    timeFormatOverride: "12h", barVisibility: "hidden", showWorldClockTab: false, showPomodoroTab: false,
  });

  assert.deepEqual(merged.alerts.alarm, { ringMode: "silent", sound: "dialog-information", customSoundPath: "/flat/alarm.ogg", urgency: "low", interactiveActions: true, bypassDnd: true });
  assert.deepEqual(merged.alerts.timer, { ringMode: "silent", sound: "dialog-warning", customSoundPath: "/nested/timer.wav", urgency: "low", interactiveActions: false, bypassDnd: true });
  assert.deepEqual(
    [merged.snoozeDurationMinutes, merged.alarmAutoStopMinutes, merged.missedAlarmGraceMinutes, merged.pomodoroWorkMinutes, merged.pomodoroShortBreakMinutes, merged.pomodoroLongBreakMinutes, merged.pomodoroSessionsPerCycle],
    [1, 60, 0, 1, 60, 15, 12],
  );

  const engine = createClockEngine({ nowMs: 1_000_000, rawState: { schemaVersion: 1, activeSubTab: "pomodoro" } });
  const updated = engine.updateSettings({ showPomodoroTab: false, pomodoroWorkMinutes: 40, barVisibility: "always" }, 1_001_000);
  assert.deepEqual([updated.snapshot.activeSubTab, updated.snapshot.state.pomodoro.durationMs, updated.snapshot.barVisible], ["alarm", 40 * 60_000, true]);
  assert.deepEqual(updated.effects.map((e) => e.type), ["persistState"]);
});

test("custom sound path validation, resolution, and freedesktop sound discovery work safely", () => {
  assert.equal(normalizeCustomSoundPath("file:///home/user/My%20Bell.wav"), "/home/user/My Bell.wav");
  for (const good of ["/home/user/bell.oga", "file:///home/user/chime.mp3"]) assert.equal(isValidCustomSoundPath(good), true, good);
  for (const bad of ["", "relative/bell.oga", "https://example.com/a.oga", "/", "/tmp/dir/", "/home/../etc/passwd", "/tmp/a\nb.oga"])
    assert.equal(isValidCustomSoundPath(bad), false, bad);

  assert.equal(resolveSoundPath({ sound: "bell", customSoundPath: "file:///home/user/My%20Alarm.ogg" }), "/home/user/My Alarm.ogg");
  assert.equal(resolveSoundPath({ sound: "bell", customSoundPath: "relative.wav" }), FREE + "bell.oga");
  assert.equal(resolveSoundPath({ sound: "unknown", customSoundPath: "" }, "pomodoro"), FREE + "complete.oga");
  assert.deepEqual(inspectSoundResolution({ sound: "bell", customSoundPath: "bad.ogg" }, "alarm"), { path: FREE + "bell.oga", source: "preset", customPathInvalid: true });

  const parsed = parseDiscoveredSoundsOutput(
    "window-attention.oga\naudio-channel-front-left.oga\naudio-test-signal.oga\nREADME.txt\nbell.oga\ncomplete.oga\nalarm-clock-elapsed.oga\nbell.oga\n",
  );
  assert.deepEqual(parsed.map((item) => item.value), ["alarm-clock-elapsed", "complete", "bell", FREE + "window-attention.oga"]);
  assert.equal(formatSoundPresetLabel(parsed[3].value), "Window Attention");
  assert.ok(buildSoundOptions([]).length >= 7);
  assert.equal(buildSoundOptions(parsed, "/custom/chime.ogg").some((o) => o.value === "/custom/chime.ogg"), true);
});

test("resolveAlertPolicy and resolveTestSoundPath apply per-mode DND rules and fallbacks", () => {
  const settings = normalizeSettings({
    alarmRingMode: "loop", alarmSound: "phone-incoming-call", alarmCustomSoundPath: "invalid/relative.oga",
    alarmUrgency: "normal", alarmBypassDnd: true, alarmAutoStopMinutes: 8,
    timerRingMode: "chime", timerCustomSoundPath: "/home/user/kitchen.wav", timerUrgency: "critical",
    timerInteractiveActions: false, timerBypassDnd: false,
    pomodoroSound: "nonexistent", pomodoroCustomSoundPath: "https://remote.example/sound.mp3",
  });

  const alarmDnd = resolveAlertPolicy("alarm", settings, true);
  assert.deepEqual([alarmDnd.effectiveAudioMode, alarmDnd.effectiveUrgency, alarmDnd.soundPath, alarmDnd.autoStopMs], ["loop", "critical", FREE + "phone-incoming-call.oga", 8 * 60_000]);
  const timerDnd = resolveAlertPolicy("timer", settings, true);
  assert.deepEqual([timerDnd.effectiveAudioMode, timerDnd.effectiveUrgency, timerDnd.interactiveActions], ["silent", "normal", false]);
  assert.equal(resolveAlertPolicy("timer", settings, false).effectiveAudioMode, "chime");

  assert.equal(resolveTestSoundPath("timer", settings), "/home/user/kitchen.wav");
  assert.equal(resolveTestSoundPath("pomodoro", settings), FREE + "complete.oga");
  assert.equal(resolveTestSoundPath("../bad", settings), FREE + "alarm-clock-elapsed.oga");
});

test("prioritizing Clock preserves implicit and customized DMS plugin ordering", () => {
  const builtIns = { power: { defaultSectionPriority: 2.3 }, vpn: { defaultSectionPriority: 2.4 }, qr: {} };
  const plugins = ["notes", "dmsClock", "calc"], original = [];
  const first = prioritizeClock(original, plugins, builtIns);
  assert.deepEqual(original, []);
  assert.deepEqual(first, ["dmsClock", "power", "dms_settings_search", "vpn", "dms_clipboard_search", "notes", "calc", "qr"]);
  assert.deepEqual(prioritizeClock(first, plugins, builtIns), first);
  const custom = ["__files", "vpn", "notes", "dmsClock", "disabled", "dms_settings_search", "__folders"];
  assert.deepEqual(prioritizeClock(custom, plugins, builtIns), ["dmsClock", "power", "dms_clipboard_search", "__files", "vpn", "notes", "disabled", "dms_settings_search", "__folders"]);
});

test("turning off priority restores defaults, custom orders and respects newer manual changes", () => {
  const defaults = prioritizeClock([], ["notes", "dmsClock"], {});
  assert.deepEqual(restoreClockOrder(defaults, null, defaults), []);
  const previous = ["notes", "dmsClock", "__files"], applied = prioritizeClock(previous, [], {}), backup = { previous, applied };
  assert.deepEqual(restoreClockOrder(applied, backup, defaults), previous);
  const moved = ["dmsClock", "__files", "notes", "new"];
  assert.deepEqual(restoreClockOrder(moved, backup, defaults), ["__files", "dmsClock", "notes", "new"]);
  assert.deepEqual(restoreClockOrder(moved, null, defaults), ["__files", "notes", "new"]);
  assert.deepEqual(restoreClockOrder(previous, backup, defaults), previous);
});
