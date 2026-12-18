import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSoundOptions,
  createDefaultSettings,
  formatSoundPresetLabel,
  inspectSoundResolution,
  isValidCustomSoundPath,
  normalizeCustomSoundPath,
  normalizeSettings,
  parseDiscoveredSoundsOutput,
  resolveSoundPath,
  resolveTestSoundPath,
} from "../engine/settings.mjs";
import { resolveAlertPolicy } from "../engine/alerts.mjs";
import { createClockEngine } from "../engine/engine.mjs";

test("normalizeSettings enforces defaults, flat-over-nested precedence, bounds clamping, and live tab fallback", () => {
  const defaults = createDefaultSettings();
  for (const bad of [null, undefined, "invalid", [1, 2]]) {
    assert.deepEqual(normalizeSettings(bad), defaults);
  }

  const merged = normalizeSettings({
    alerts: {
      alarm: { ringMode: "chime", sound: "bell", customSoundPath: "/nested/alarm.oga", urgency: "normal", interactiveActions: false, bypassDnd: false },
      timer: { ringMode: "silent", sound: "dialog-warning", customSoundPath: "  /nested/timer.wav  ", urgency: "low", interactiveActions: false, bypassDnd: true },
    },
    alarmRingMode: "silent",
    alarmSound: "dialog-information",
    alarmCustomSoundPath: " /flat/alarm.ogg ",
    alarmUrgency: "low",
    alarmInteractiveActions: true,
    alarmBypassDnd: true,
    snoozeDurationMinutes: 0,
    alarmAutoStopMinutes: 999,
    missedAlarmGraceMinutes: -5,
    pomodoroWorkMinutes: 0.4,
    pomodoroShortBreakMinutes: 75,
    pomodoroLongBreakMinutes: NaN,
    pomodoroSessionsPerCycle: 20,
    timeFormatOverride: "12h",
    barVisibility: "hidden",
    showWorldClockTab: false,
    showPomodoroTab: false,
  });

  assert.deepEqual(merged.alerts.alarm, { ringMode: "silent", sound: "dialog-information", customSoundPath: "/flat/alarm.ogg", urgency: "low", interactiveActions: true, bypassDnd: true });
  assert.deepEqual(merged.alerts.timer, { ringMode: "silent", sound: "dialog-warning", customSoundPath: "/nested/timer.wav", urgency: "low", interactiveActions: false, bypassDnd: true });
  assert.equal(merged.snoozeDurationMinutes, 1);
  assert.equal(merged.alarmAutoStopMinutes, 60);
  assert.equal(merged.missedAlarmGraceMinutes, 0);
  assert.equal(merged.pomodoroWorkMinutes, 1);
  assert.equal(merged.pomodoroShortBreakMinutes, 60);
  assert.equal(merged.pomodoroLongBreakMinutes, 15);
  assert.equal(merged.pomodoroSessionsPerCycle, 12);

  // Live updateSettings falls back hidden activeSubTab and updates idle Pomodoro duration
  const engine = createClockEngine({ nowMs: 1_000_000, rawState: { schemaVersion: 1, activeSubTab: "pomodoro" } });
  const updated = engine.updateSettings({ showPomodoroTab: false, pomodoroWorkMinutes: 40, barVisibility: "always" }, 1_001_000);
  assert.equal(updated.snapshot.activeSubTab, "alarm");
  assert.equal(updated.snapshot.state.pomodoro.durationMs, 40 * 60_000);
  assert.equal(updated.snapshot.barVisible, true);
  assert.deepEqual(updated.effects.map((e) => e.type), ["persistState"]);
});

test("custom sound path validation, resolution, and freedesktop sound discovery work safely", () => {
  assert.equal(normalizeCustomSoundPath("file:///home/user/My%20Bell.wav"), "/home/user/My Bell.wav");
  assert.equal(isValidCustomSoundPath("/home/user/bell.oga"), true);
  assert.equal(isValidCustomSoundPath("file:///home/user/chime.mp3"), true);
  for (const bad of ["", "relative/bell.oga", "https://example.com/a.oga", "/", "/tmp/dir/", "/home/../etc/passwd", "/tmp/a\nb.oga"]) {
    assert.equal(isValidCustomSoundPath(bad), false, bad);
  }

  assert.equal(resolveSoundPath({ sound: "bell", customSoundPath: "file:///home/user/My%20Alarm.ogg" }), "/home/user/My Alarm.ogg");
  assert.equal(resolveSoundPath({ sound: "bell", customSoundPath: "relative.wav" }), "/usr/share/sounds/freedesktop/stereo/bell.oga");
  assert.equal(resolveSoundPath({ sound: "unknown", customSoundPath: "" }, "pomodoro"), "/usr/share/sounds/freedesktop/stereo/complete.oga");

  assert.deepEqual(inspectSoundResolution({ sound: "bell", customSoundPath: "bad.ogg" }, "alarm"), {
    path: "/usr/share/sounds/freedesktop/stereo/bell.oga",
    source: "preset",
    customPathInvalid: true,
  });

  const parsed = parseDiscoveredSoundsOutput(
    "window-attention.oga\naudio-channel-front-left.oga\naudio-test-signal.oga\nREADME.txt\nbell.oga\ncomplete.oga\nalarm-clock-elapsed.oga\nbell.oga\n",
  );
  assert.deepEqual(parsed.map((item) => item.value), [
    "alarm-clock-elapsed",
    "complete",
    "bell",
    "/usr/share/sounds/freedesktop/stereo/window-attention.oga",
  ]);
  assert.equal(formatSoundPresetLabel(parsed[3].value), "Window Attention");
  assert.ok(buildSoundOptions([]).length >= 7);
  assert.equal(buildSoundOptions(parsed, "/custom/chime.ogg").some((o) => o.value === "/custom/chime.ogg"), true);
});

test("resolveAlertPolicy and resolveTestSoundPath apply per-mode DND rules and fallbacks", () => {
  const settings = normalizeSettings({
    alarmRingMode: "loop",
    alarmSound: "phone-incoming-call",
    alarmCustomSoundPath: "invalid/relative.oga",
    alarmUrgency: "normal",
    alarmBypassDnd: true,
    alarmAutoStopMinutes: 8,
    timerRingMode: "chime",
    timerCustomSoundPath: "/home/user/kitchen.wav",
    timerUrgency: "critical",
    timerInteractiveActions: false,
    timerBypassDnd: false,
    pomodoroSound: "nonexistent",
    pomodoroCustomSoundPath: "https://remote.example/sound.mp3",
  });

  const alarmDnd = resolveAlertPolicy("alarm", settings, true);
  assert.equal(alarmDnd.effectiveAudioMode, "loop");
  assert.equal(alarmDnd.effectiveUrgency, "critical");
  assert.equal(alarmDnd.soundPath, "/usr/share/sounds/freedesktop/stereo/phone-incoming-call.oga");
  assert.equal(alarmDnd.autoStopMs, 8 * 60_000);

  const timerDnd = resolveAlertPolicy("timer", settings, true);
  assert.equal(timerDnd.effectiveAudioMode, "silent");
  assert.equal(timerDnd.effectiveUrgency, "normal");
  assert.equal(timerDnd.interactiveActions, false);
  assert.equal(resolveAlertPolicy("timer", settings, false).effectiveAudioMode, "chime");

  assert.equal(resolveTestSoundPath("timer", settings), "/home/user/kitchen.wav");
  assert.equal(resolveTestSoundPath("pomodoro", settings), "/usr/share/sounds/freedesktop/stereo/complete.oga");
  assert.equal(resolveTestSoundPath("../bad", settings), "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga");
});
