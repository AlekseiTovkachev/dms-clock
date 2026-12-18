import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SOUND_PRESETS,
  FREEDESKTOP_SOUND_DIR,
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

test("createDefaultSettings and normalizeSettings enforce defaults, flat-over-nested precedence, and bounds clamping", () => {
  const defaults = createDefaultSettings();

  // Null, primitive, and array inputs fall back cleanly to defaults
  assert.deepEqual(normalizeSettings(null), defaults);
  assert.deepEqual(normalizeSettings(undefined), defaults);
  assert.deepEqual(normalizeSettings("invalid"), defaults);
  assert.deepEqual(normalizeSettings([1, 2, 3]), defaults);

  assert.equal(FREEDESKTOP_SOUND_DIR, "/usr/share/sounds/freedesktop/stereo");
  assert.equal(
    DEFAULT_SOUND_PRESETS["message-new-instant"],
    "/usr/share/sounds/freedesktop/stereo/message-new-instant.oga",
  );

  // Nested alerts work when flat keys are absent; flat keys win when both are present
  const merged = normalizeSettings({
    alerts: {
      alarm: {
        ringMode: "chime",
        sound: "bell",
        customSoundPath: "/nested/alarm.oga",
        urgency: "normal",
        interactiveActions: false,
        bypassDnd: false,
      },
      timer: {
        ringMode: "silent",
        sound: "dialog-warning",
        customSoundPath: "  /nested/timer.wav  ",
        urgency: "low",
        interactiveActions: false,
        bypassDnd: true,
      },
      pomodoro: {
        ringMode: "loop",
        sound: "message",
        customSoundPath: "/nested/pomo.ogg",
        urgency: "critical",
        interactiveActions: false,
        bypassDnd: true,
      },
    },
    // Flat overrides for alarm only
    alarmRingMode: "silent",
    alarmSound: "dialog-information",
    alarmCustomSoundPath: " /flat/alarm.ogg ",
    alarmUrgency: "low",
    alarmInteractiveActions: true,
    alarmBypassDnd: true,
    // Bounds & type checks
    snoozeDurationMinutes: 0,
    alarmAutoStopMinutes: 999,
    timerAutoStopMinutes: -4,
    missedAlarmGraceMinutes: 120,
    timerOvertimeEnabled: false,
    pomodoroWorkMinutes: 0.4,
    pomodoroShortBreakMinutes: 75,
    pomodoroLongBreakMinutes: NaN,
    pomodoroSessionsPerCycle: 20,
    pomodoroAutoAdvance: true,
    pomodoroAutoDnd: true,
    timeFormatOverride: "12h",
    barVisibility: "hidden",
    showWorldClockTab: false,
    showPomodoroTab: false,
  });

  // Flat keys overrode nested alarm settings
  assert.deepEqual(merged.alerts.alarm, {
    ringMode: "silent",
    sound: "dialog-information",
    customSoundPath: "/flat/alarm.ogg",
    urgency: "low",
    interactiveActions: true,
    bypassDnd: true,
  });

  // Nested timer and pomodoro settings preserved
  assert.deepEqual(merged.alerts.timer, {
    ringMode: "silent",
    sound: "dialog-warning",
    customSoundPath: "/nested/timer.wav",
    urgency: "low",
    interactiveActions: false,
    bypassDnd: true,
  });
  assert.deepEqual(merged.alerts.pomodoro, {
    ringMode: "loop",
    sound: "message",
    customSoundPath: "/nested/pomo.ogg",
    urgency: "critical",
    interactiveActions: false,
    bypassDnd: true,
  });

  // Clamped & fallback numeric / boolean / enum values
  assert.equal(merged.snoozeDurationMinutes, 1);
  assert.equal(merged.alarmAutoStopMinutes, 60);
  assert.equal(merged.timerAutoStopMinutes, 1);
  assert.equal(merged.missedAlarmGraceMinutes, 60);
  assert.equal(merged.timerOvertimeEnabled, false);
  assert.equal(merged.pomodoroWorkMinutes, 1);
  assert.equal(merged.pomodoroShortBreakMinutes, 60);
  assert.equal(merged.pomodoroLongBreakMinutes, 15);
  assert.equal(merged.pomodoroSessionsPerCycle, 12);
  assert.equal(merged.pomodoroAutoAdvance, true);
  assert.equal(merged.pomodoroAutoDnd, true);
  assert.equal(merged.timeFormatOverride, "12h");
  assert.equal(merged.barVisibility, "hidden");
  assert.equal(merged.showWorldClockTab, false);
  assert.equal(merged.showPomodoroTab, false);
});

test("custom sound path validation and resolveSoundPath safely handle valid paths, file URIs, and invalid fallbacks", () => {
  assert.equal(normalizeCustomSoundPath("  /home/user/bell.oga  "), "/home/user/bell.oga");
  assert.equal(normalizeCustomSoundPath("file:///home/user/My%20Bell.wav"), "/home/user/My Bell.wav");
  assert.equal(normalizeCustomSoundPath("   "), "");

  // Valid absolute paths
  assert.equal(isValidCustomSoundPath("/home/user/bell.oga"), true);
  assert.equal(isValidCustomSoundPath("file:///home/user/chime.mp3"), true);

  // Invalid paths
  assert.equal(isValidCustomSoundPath(""), false);
  assert.equal(isValidCustomSoundPath("   "), false);
  assert.equal(isValidCustomSoundPath("relative/bell.oga"), false);
  assert.equal(isValidCustomSoundPath("bell.oga"), false);
  assert.equal(isValidCustomSoundPath("https://example.com/bell.oga"), false);
  assert.equal(isValidCustomSoundPath("/"), false);
  assert.equal(isValidCustomSoundPath("/home/user/sounds/"), false);
  assert.equal(isValidCustomSoundPath("/home/user/../etc/passwd"), false);
  assert.equal(isValidCustomSoundPath("/home/user/bad\n.oga"), false);
  assert.equal(isValidCustomSoundPath("/home/user/bad\0.oga"), false);

  // Valid custom path overrides preset
  assert.equal(
    resolveSoundPath({ sound: "bell", customSoundPath: "file:///home/user/My%20Alarm.ogg" }),
    "/home/user/My Alarm.ogg",
  );

  // Invalid custom path falls back to selected preset
  assert.equal(
    resolveSoundPath({ sound: "bell", customSoundPath: "not-an-absolute-path.wav" }),
    "/usr/share/sounds/freedesktop/stereo/bell.oga",
  );
  assert.equal(
    resolveSoundPath({ sound: "dialog-warning", customSoundPath: "/tmp/folder/" }),
    "/usr/share/sounds/freedesktop/stereo/dialog-warning.oga",
  );
  assert.equal(
    resolveSoundPath({ sound: "complete", customSoundPath: "/home/user/../bad.oga" }),
    "/usr/share/sounds/freedesktop/stereo/complete.oga",
  );

  // Invalid custom path + unknown/custom sound falls back to mode default
  assert.equal(
    resolveSoundPath({ sound: "custom", customSoundPath: "" }, "alarm"),
    "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga",
  );
  assert.equal(
    resolveSoundPath({ sound: "custom", customSoundPath: "relative.wav" }, "pomodoro"),
    "/usr/share/sounds/freedesktop/stereo/complete.oga",
  );
  assert.equal(
    resolveSoundPath({ sound: "../bad.oga", customSoundPath: "" }, "timer"),
    "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga",
  );

  // inspectSoundResolution reports source and custom path validity
  assert.deepEqual(
    inspectSoundResolution({ sound: "bell", customSoundPath: "/home/user/tone.ogg" }, "alarm"),
    {
      path: "/home/user/tone.ogg",
      source: "custom",
      customPathInvalid: false,
    },
  );
  assert.deepEqual(
    inspectSoundResolution({ sound: "bell", customSoundPath: "relative.ogg" }, "alarm"),
    {
      path: "/usr/share/sounds/freedesktop/stereo/bell.oga",
      source: "preset",
      customPathInvalid: true,
    },
  );
  assert.deepEqual(
    inspectSoundResolution({ sound: "unknown", customSoundPath: "" }, "pomodoro"),
    {
      path: "/usr/share/sounds/freedesktop/stereo/complete.oga",
      source: "fallback",
      customPathInvalid: false,
    },
  );
});

test("freedesktop sound discovery parses live directory output, filters test channels, sorts alert sounds first, and falls back to built-ins", () => {
  assert.equal(formatSoundPresetLabel("alarm-clock-elapsed"), "Alarm Clock Elapsed");
  assert.equal(
    formatSoundPresetLabel("/usr/share/sounds/freedesktop/stereo/window-attention.oga"),
    "Window Attention",
  );

  const sampleLs = [
    "window-attention.oga",
    "audio-channel-front-left.oga",
    "audio-test-signal.oga",
    "README.txt",
    "bell.oga",
    "complete.oga",
    "alarm-clock-elapsed.oga",
    "bell.oga",
    "service-login.oga",
  ].join("\n");

  const parsed = parseDiscoveredSoundsOutput(sampleLs);
  assert.deepEqual(
    parsed.map((item) => item.value),
    [
      "alarm-clock-elapsed",
      "complete",
      "bell",
      "/usr/share/sounds/freedesktop/stereo/service-login.oga",
      "/usr/share/sounds/freedesktop/stereo/window-attention.oga",
    ],
  );
  assert.equal(parsed[0].label, "Alarm Clock Elapsed");
  assert.equal(parsed[3].label, "Service Login");
  assert.equal(parsed[4].path, "/usr/share/sounds/freedesktop/stereo/window-attention.oga");

  // Extra discovered path resolves directly through resolveSoundPath
  assert.equal(
    resolveSoundPath({ sound: parsed[4].value, customSoundPath: "" }),
    "/usr/share/sounds/freedesktop/stereo/window-attention.oga",
  );

  // Empty discovery falls back to DEFAULT_SOUND_PRESETS
  const fallbackOptions = buildSoundOptions([]);
  assert.ok(fallbackOptions.length >= 7);
  assert.equal(fallbackOptions[0].value, "alarm-clock-elapsed");

  // Preserves currently selected extra path when building options
  const withSaved = buildSoundOptions(parsed, "/usr/share/sounds/custom-theme/chime.ogg");
  assert.equal(
    withSaved.some((opt) => opt.value === "/usr/share/sounds/custom-theme/chime.ogg"),
    true,
  );
});

test("resolveAlertPolicy resolves independent per-mode overrides, DND rules, and mode-aware fallback sounds", () => {
  const settings = normalizeSettings({
    alarmRingMode: "loop",
    alarmSound: "phone-incoming-call",
    alarmCustomSoundPath: "invalid/relative.oga",
    alarmUrgency: "normal",
    alarmInteractiveActions: true,
    alarmBypassDnd: true,
    alarmAutoStopMinutes: 8,
    timerRingMode: "chime",
    timerSound: "bell",
    timerCustomSoundPath: "/home/user/kitchen.wav",
    timerUrgency: "critical",
    timerInteractiveActions: false,
    timerBypassDnd: false,
    timerAutoStopMinutes: 3,
    pomodoroRingMode: "chime",
    pomodoroSound: "nonexistent-sound",
    pomodoroCustomSoundPath: "https://remote.example/sound.mp3",
    pomodoroUrgency: "low",
    pomodoroInteractiveActions: true,
    pomodoroBypassDnd: false,
  });

  // Under DND: alarm bypasses DND (elevated to critical urgency, plays preset fallback since custom path invalid)
  const alarmPolicy = resolveAlertPolicy("alarm", settings, true);
  assert.equal(alarmPolicy.ringMode, "loop");
  assert.equal(alarmPolicy.effectiveAudioMode, "loop");
  assert.equal(alarmPolicy.effectiveUrgency, "critical");
  assert.equal(alarmPolicy.soundPath, "/usr/share/sounds/freedesktop/stereo/phone-incoming-call.oga");
  assert.equal(alarmPolicy.autoStopMs, 8 * 60 * 1000);
  assert.equal(alarmPolicy.interactiveActions, true);

  // Under DND: timer does not bypass DND -> audio silenced, critical urgency clamped to normal, custom path kept
  const timerDndPolicy = resolveAlertPolicy("timer", settings, true);
  assert.equal(timerDndPolicy.ringMode, "chime");
  assert.equal(timerDndPolicy.effectiveAudioMode, "silent");
  assert.equal(timerDndPolicy.effectiveUrgency, "normal");
  assert.equal(timerDndPolicy.soundPath, "/home/user/kitchen.wav");
  assert.equal(timerDndPolicy.autoStopMs, 3 * 60 * 1000);
  assert.equal(timerDndPolicy.interactiveActions, false);

  // Without DND: timer plays chime with configured critical urgency
  const timerOpenPolicy = resolveAlertPolicy("timer", settings, false);
  assert.equal(timerOpenPolicy.effectiveAudioMode, "chime");
  assert.equal(timerOpenPolicy.effectiveUrgency, "critical");

  // Pomodoro with invalid custom URL + unknown preset falls back specifically to complete.oga
  const pomoPolicy = resolveAlertPolicy("pomodoro", settings, false);
  assert.equal(pomoPolicy.ringMode, "chime");
  assert.equal(pomoPolicy.effectiveAudioMode, "chime");
  assert.equal(pomoPolicy.effectiveUrgency, "low");
  assert.equal(pomoPolicy.soundPath, "/usr/share/sounds/freedesktop/stereo/complete.oga");

  // resolveTestSoundPath handles mode names, preset keys, custom paths, and invalid paths
  assert.equal(
    resolveTestSoundPath("alarm", settings),
    "/usr/share/sounds/freedesktop/stereo/phone-incoming-call.oga",
  );
  assert.equal(resolveTestSoundPath("timer", settings), "/home/user/kitchen.wav");
  assert.equal(
    resolveTestSoundPath("pomodoro", settings),
    "/usr/share/sounds/freedesktop/stereo/complete.oga",
  );
  assert.equal(
    resolveTestSoundPath("bell", settings),
    "/usr/share/sounds/freedesktop/stereo/bell.oga",
  );
  assert.equal(
    resolveTestSoundPath("/tmp/preview.wav", settings),
    "/tmp/preview.wav",
  );
  assert.equal(
    resolveTestSoundPath("../bad-path", settings),
    "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga",
  );

  // Live ClockEngine.updateSettings applies overrides immediately across surfaces & next alert
  const now = 1766077200000;
  const engine = createClockEngine({ nowMs: now });
  const updated = engine.updateSettings(
    {
      timeFormatOverride: "12h",
      barVisibility: "always",
      showWorldClockTab: false,
      showPomodoroTab: true,
      pomodoroWorkMinutes: 30,
      pomodoroShortBreakMinutes: 7,
      pomodoroLongBreakMinutes: 20,
      pomodoroSessionsPerCycle: 3,
      pomodoroAutoAdvance: true,
      pomodoroAutoDnd: true,
      timerRingMode: "silent",
      timerOvertimeEnabled: false,
    },
    now + 1000,
  );
  assert.equal(updated.snapshot.settings.timeFormatOverride, "12h");
  assert.equal(updated.snapshot.barVisible, true);
  assert.deepEqual(updated.snapshot.visibleSubTabs, ["alarm", "timer", "stopwatch", "pomodoro"]);
  assert.equal(updated.snapshot.state.pomodoro.durationMs, 30 * 60 * 1000);
  assert.equal(updated.snapshot.settings.timerOvertimeEnabled, false);
  assert.equal(updated.snapshot.settings.alerts.timer.ringMode, "silent");
});
