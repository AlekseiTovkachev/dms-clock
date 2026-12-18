import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine, resolveSoundPath } from "../engine/engine.mjs";

const FIXED_NOW = 1766077200000; // 2025-12-18T17:00:00.000Z

test("ClockEngine initializes with spec-compliant defaults and empty runtime state", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW });
  const snap = engine.getSnapshot(FIXED_NOW);

  assert.equal(snap.nowMs, FIXED_NOW);
  assert.equal(snap.activeSubTab, "alarm");
  assert.deepEqual(snap.visibleSubTabs, [
    "alarm",
    "worldClock",
    "timer",
    "stopwatch",
    "pomodoro",
  ]);
  assert.deepEqual(snap.state.alarms, []);
  assert.deepEqual(snap.state.worldClocks, []);
  assert.deepEqual(snap.state.timers, []);
  assert.deepEqual(snap.ringingAlerts, []);
  assert.equal(snap.state.stopwatch.running, false);
  assert.equal(snap.state.stopwatch.accumulatedMs, 0);
  assert.deepEqual(snap.state.stopwatch.laps, []);
  assert.equal(snap.state.pomodoro.phase, "work");
  assert.equal(snap.state.pomodoro.status, "idle");
  assert.equal(snap.state.pomodoro.durationMs, 25 * 60 * 1000);
  assert.equal(snap.state.pomodoro.remainingMs, 25 * 60 * 1000);
  assert.ok(snap.state.timerPresets.length >= 3);
  assert.equal(snap.hasActiveWork, false);
  assert.equal(snap.barVisible, false);

  // Per-mode alert defaults from spec
  assert.equal(snap.settings.alerts.alarm.ringMode, "loop");
  assert.equal(snap.settings.alerts.alarm.bypassDnd, true);
  assert.equal(snap.settings.alerts.alarm.urgency, "critical");
  assert.equal(snap.settings.alerts.timer.ringMode, "loop");
  assert.equal(snap.settings.alerts.timer.bypassDnd, false);
  assert.equal(snap.settings.alerts.pomodoro.ringMode, "chime");
  assert.equal(snap.settings.snoozeDurationMinutes, 10);
  assert.equal(snap.settings.alarmAutoStopMinutes, 5);
  assert.equal(snap.settings.timerAutoStopMinutes, 5);
  assert.equal(snap.settings.missedAlarmGraceMinutes, 5);
  assert.equal(snap.settings.timerOvertimeEnabled, true);
  assert.equal(snap.settings.timeFormatOverride, "system");
  assert.equal(snap.settings.barVisibility, "auto");
  assert.equal(snap.settings.showWorldClockTab, true);
  assert.equal(snap.settings.showPomodoroTab, true);
});

test("updateSettings normalizes flat DMS pluginData keys, clamps bounds, and falls back hidden activeSubTab", () => {
  const engine = createClockEngine({
    nowMs: FIXED_NOW,
    rawState: { schemaVersion: 1, activeSubTab: "pomodoro" },
  });

  assert.equal(engine.getSnapshot(FIXED_NOW).activeSubTab, "pomodoro");

  const result = engine.updateSettings(
    {
      alarmRingMode: "silent",
      alarmBypassDnd: false,
      timerRingMode: "invalid-mode",
      pomodoroRingMode: "loop",
      pomodoroSound: "bell",
      pomodoroCustomSoundPath: "/home/user/chime.ogg",
      snoozeDurationMinutes: 999,
      missedAlarmGraceMinutes: -5,
      pomodoroWorkMinutes: 50,
      timeFormatOverride: "24h",
      barVisibility: "always",
      showWorldClockTab: false,
      showPomodoroTab: false,
    },
    FIXED_NOW + 1000,
  );

  const { snapshot, effects } = result;
  assert.equal(snapshot.settings.alerts.alarm.ringMode, "silent");
  assert.equal(snapshot.settings.alerts.alarm.bypassDnd, false);
  // Invalid enum falls back to default
  assert.equal(snapshot.settings.alerts.timer.ringMode, "loop");
  assert.equal(snapshot.settings.alerts.pomodoro.ringMode, "loop");
  assert.equal(snapshot.settings.alerts.pomodoro.sound, "bell");
  assert.equal(snapshot.settings.alerts.pomodoro.customSoundPath, "/home/user/chime.ogg");
  // Bounds clamped
  assert.equal(snapshot.settings.snoozeDurationMinutes, 60);
  assert.equal(snapshot.settings.missedAlarmGraceMinutes, 0);
  assert.equal(snapshot.settings.pomodoroWorkMinutes, 50);
  assert.equal(snapshot.state.pomodoro.durationMs, 50 * 60 * 1000);
  assert.equal(snapshot.state.pomodoro.remainingMs, 50 * 60 * 1000);
  assert.equal(snapshot.settings.timeFormatOverride, "24h");
  assert.equal(snapshot.settings.barVisibility, "always");
  assert.equal(snapshot.barVisible, true);
  assert.deepEqual(snapshot.visibleSubTabs, ["alarm", "timer", "stopwatch"]);
  // Previously active hidden tab fell back to "alarm" and emitted persistState
  assert.equal(snapshot.activeSubTab, "alarm");
  assert.equal(effects.length, 1);
  assert.equal(effects[0].type, "persistState");
  assert.equal(effects[0].state.activeSubTab, "alarm");
});

test("state serialization and hydration round-trips full runtime state across restarts", () => {
  const persistedInput = {
    schemaVersion: 1,
    activeSubTab: "timer",
    alarms: [
      {
        id: "alm-1",
        label: "Morning",
        hour: 7,
        minute: 30,
        weekdays: [1, 2, 3, 4, 5],
        enabled: true,
        snoozeUntilMs: FIXED_NOW + 600000,
        lastTriggeredDateKey: "2025-12-18",
      },
    ],
    worldClocks: [
      {
        id: "wc-tokyo",
        city: "Tokyo",
        country: "Japan",
        iana: "Asia/Tokyo",
        offsetMinutes: 540,
        abbr: "JST",
      },
    ],
    timerPresets: [
      { id: "p-tea", label: "Tea", durationMs: 180000 },
    ],
    timers: [
      {
        id: "t-1",
        label: "Pasta",
        durationMs: 600000,
        remainingMs: 420000,
        status: "running",
        endAtMs: FIXED_NOW + 420000,
        expiredAtMs: null,
      },
    ],
    stopwatch: {
      running: true,
      startedAtMs: FIXED_NOW - 12500,
      accumulatedMs: 5000,
      laps: [
        { index: 1, splitMs: 5000, totalMs: 5000 },
      ],
    },
    pomodoro: {
      phase: "shortBreak",
      status: "paused",
      completedWorkSessions: 2,
      durationMs: 300000,
      remainingMs: 120000,
      endAtMs: null,
      priorDndState: true,
    },
    activeAlerts: [
      {
        id: "alert-1",
        sourceType: "alarm",
        sourceId: "alm-1",
        label: "Morning",
        startedAtMs: FIXED_NOW - 5000,
        autoStopAtMs: FIXED_NOW + 295000,
        ringMode: "loop",
        sound: "alarm-clock-elapsed",
        urgency: "critical",
        bypassDnd: true,
        interactiveActions: true,
      },
    ],
  };

  const engineA = createClockEngine({ nowMs: FIXED_NOW });
  engineA.hydrateState(persistedInput, FIXED_NOW);
  const serialized = JSON.parse(JSON.stringify(engineA.serializeState()));

  const engineB = createClockEngine({ nowMs: FIXED_NOW + 5000, rawState: serialized });
  const snapB = engineB.getSnapshot(FIXED_NOW + 5000);

  assert.deepEqual(snapB.state, persistedInput);
  assert.equal(snapB.hasActiveWork, true);
  assert.equal(snapB.barVisible, true);
  // Persisted runtime state must not contain user preference fields
  assert.equal("alerts" in serialized, false);
  assert.equal("barVisibility" in serialized, false);
});

test("hydrateState gracefully recovers from null, primitive, and partially corrupted state blobs", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW });

  const nullRes = engine.hydrateState(null, FIXED_NOW);
  assert.equal(nullRes.snapshot.state.schemaVersion, 1);
  assert.deepEqual(nullRes.snapshot.state.alarms, []);

  const corruptRes = engine.hydrateState(
    {
      schemaVersion: "bad",
      activeSubTab: "nonexistent",
      alarms: [
        { id: "bad-hour", hour: 99, minute: 0, weekdays: [1], enabled: true },
        { id: "ok-alarm", hour: 8, minute: 15, weekdays: [5, 1, 1, 9, -1], enabled: true },
      ],
      worldClocks: [
        { id: "", city: "NoId", iana: "UTC" },
        { id: "utc", city: "UTC", country: "", iana: "UTC", offsetMinutes: 0, abbr: "UTC" },
      ],
      timers: [
        { id: "zero", durationMs: 0, remainingMs: 0, status: "running" },
      ],
      stopwatch: { running: true, startedAtMs: null, accumulatedMs: -10, laps: "nope" },
      pomodoro: { phase: "weird", status: "running", endAtMs: null, durationMs: -5 },
    },
    FIXED_NOW,
  );

  const state = corruptRes.snapshot.state;
  assert.equal(state.activeSubTab, "alarm");
  assert.equal(state.alarms.length, 1);
  assert.equal(state.alarms[0].id, "ok-alarm");
  assert.deepEqual(state.alarms[0].weekdays, [1, 5]);
  assert.equal(state.worldClocks.length, 1);
  assert.equal(state.worldClocks[0].id, "utc");
  assert.deepEqual(state.timers, []);
  assert.equal(state.stopwatch.running, false);
  assert.equal(state.stopwatch.accumulatedMs, 0);
  assert.deepEqual(state.stopwatch.laps, []);
  assert.equal(state.pomodoro.phase, "work");
  assert.equal(state.pomodoro.status, "paused");
  assert.equal(state.pomodoro.durationMs, 25 * 60 * 1000);
});

test("dispatch handles sub-tab switching, openTab intents, barVisibility hidden mode, and deterministic tick", () => {
  const engine = createClockEngine({
    nowMs: FIXED_NOW,
    rawSettings: { showPomodoroTab: false, barVisibility: "hidden" },
    rawState: {
      schemaVersion: 1,
      stopwatch: { running: true, startedAtMs: FIXED_NOW, accumulatedMs: 0, laps: [] },
    },
  });

  // barVisibility === "hidden" hides pill even with active stopwatch
  const initialSnap = engine.getSnapshot(FIXED_NOW);
  assert.equal(initialSnap.hasActiveWork, true);
  assert.equal(initialSnap.barVisible, false);

  // Switching to a visible tab persists state
  const switchRes = engine.dispatch({ type: "setActiveSubTab", subTab: "stopwatch" }, FIXED_NOW + 100);
  assert.equal(switchRes.snapshot.activeSubTab, "stopwatch");
  assert.equal(switchRes.effects.length, 1);
  assert.equal(switchRes.effects[0].type, "persistState");

  // Switching to the same tab is a no-op (no redundant persistState)
  const noopRes = engine.dispatch({ type: "setActiveSubTab", subTab: "stopwatch" }, FIXED_NOW + 200);
  assert.equal(noopRes.effects.length, 0);

  // Requesting a hidden sub-tab via openTab falls back to first visible tab and emits openTab intent
  const openRes = engine.dispatch({ type: "openTab", subTab: "pomodoro" }, FIXED_NOW + 300);
  assert.equal(openRes.snapshot.activeSubTab, "alarm");
  assert.deepEqual(
    openRes.effects.map((e) => e.type),
    ["persistState", "openTab"],
  );
  assert.equal(openRes.effects[1].subTab, "alarm");

  // Deterministic tick updates nowMs without side effects when idle
  const tickRes = engine.tick(FIXED_NOW + 5000);
  assert.equal(tickRes.snapshot.nowMs, FIXED_NOW + 5000);
  assert.deepEqual(tickRes.effects, []);
});

test("resolveSoundPath resolves preset names, custom paths, and falls back safely", () => {
  assert.equal(
    resolveSoundPath({ sound: "alarm-clock-elapsed", customSoundPath: "" }),
    "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga",
  );
  assert.equal(
    resolveSoundPath({ sound: "complete", customSoundPath: "/home/user/custom.wav" }),
    "/home/user/custom.wav",
  );
  assert.equal(
    resolveSoundPath({ sound: "/usr/share/sounds/other.oga", customSoundPath: "" }),
    "/usr/share/sounds/other.oga",
  );
  assert.equal(
    resolveSoundPath({ sound: "unknown-preset", customSoundPath: "" }),
    "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga",
  );
});



