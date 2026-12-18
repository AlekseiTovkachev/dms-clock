import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine } from "../engine/engine.mjs";

const FIXED_NOW = 1766077200000;

test("state serialization and hydration round-trip full runtime state without leaking settings", () => {
  const persistedInput = {
    schemaVersion: 1,
    activeSubTab: "timer",
    alarms: [{ id: "alm-1", label: "Morning", hour: 7, minute: 30, weekdays: [1, 2, 3, 4, 5], enabled: true, snoozeUntilMs: FIXED_NOW + 600000, lastTriggeredDateKey: "2025-12-18" }],
    worldClocks: [{ id: "wc-tokyo", city: "Tokyo", country: "Japan", iana: "Asia/Tokyo", offsetMinutes: 540, abbr: "JST" }],
    timerPresets: [{ id: "p-tea", label: "Tea", durationMs: 180000 }],
    timers: [{ id: "t-1", label: "Pasta", durationMs: 600000, remainingMs: 420000, status: "running", endAtMs: FIXED_NOW + 420000, expiredAtMs: null }],
    stopwatch: { running: true, startedAtMs: FIXED_NOW - 12500, accumulatedMs: 5000, laps: [{ index: 1, splitMs: 5000, totalMs: 5000 }] },
    pomodoro: { phase: "shortBreak", status: "paused", completedWorkSessions: 2, durationMs: 300000, remainingMs: 120000, endAtMs: null, priorDndState: true },
    activeAlerts: [{ id: "alert-1", sourceType: "alarm", sourceId: "alm-1", label: "Morning", startedAtMs: FIXED_NOW - 5000, autoStopAtMs: FIXED_NOW + 295000, ringMode: "loop", sound: "alarm-clock-elapsed", urgency: "critical", bypassDnd: true, interactiveActions: true }],
  };

  const engineA = createClockEngine({ nowMs: FIXED_NOW });
  engineA.hydrateState(persistedInput, FIXED_NOW);
  const serialized = JSON.parse(JSON.stringify(engineA.serializeState()));
  const snapB = createClockEngine({ nowMs: FIXED_NOW + 5000, rawState: serialized }).getSnapshot(FIXED_NOW + 5000);

  assert.deepEqual(snapB.state, persistedInput);
  assert.equal(snapB.hasActiveWork, true);
  assert.equal(snapB.barVisible, true);
  assert.equal("alerts" in serialized || "barVisibility" in serialized, false);
});

test("hydrateState recovers cleanly from null and partially corrupted blobs", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW });
  assert.deepEqual(engine.hydrateState(null, FIXED_NOW).snapshot.state.alarms, []);

  const { state } = engine.hydrateState({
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
    timers: [{ id: "zero", durationMs: 0, remainingMs: 0, status: "running" }],
    stopwatch: { running: true, startedAtMs: null, accumulatedMs: -10, laps: "nope" },
    pomodoro: { phase: "weird", status: "running", endAtMs: null, durationMs: -5 },
  }, FIXED_NOW).snapshot;

  assert.equal(state.activeSubTab, "alarm");
  assert.equal(state.alarms.length, 1);
  assert.deepEqual(state.alarms[0].weekdays, [1, 5]);
  assert.deepEqual(state.worldClocks.map((c) => c.id), ["utc"]);
  assert.deepEqual(state.timers, []);
  assert.deepEqual(state.stopwatch, { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] });
  assert.equal(state.pomodoro.phase, "work");
  assert.equal(state.pomodoro.status, "paused");
  assert.equal(state.pomodoro.durationMs, 25 * 60 * 1000);
});

test("dispatch handles sub-tab switching, hidden tab fallback, openTab intent, and idle tick", () => {
  const engine = createClockEngine({
    nowMs: FIXED_NOW,
    rawSettings: { showPomodoroTab: false, barVisibility: "hidden" },
    rawState: { schemaVersion: 1, activeSubTab: "pomodoro", stopwatch: { running: true, startedAtMs: FIXED_NOW, accumulatedMs: 0, laps: [] } },
  });

  const snap = engine.getSnapshot(FIXED_NOW);
  assert.equal(snap.activeSubTab, "alarm");
  assert.equal(snap.hasActiveWork, true);
  assert.equal(snap.barVisible, false);

  const sw = engine.dispatch({ type: "setActiveSubTab", subTab: "stopwatch" }, FIXED_NOW + 100);
  assert.equal(sw.snapshot.activeSubTab, "stopwatch");
  assert.deepEqual(sw.effects.map((e) => e.type), ["persistState"]);
  assert.deepEqual(engine.dispatch({ type: "setActiveSubTab", subTab: "stopwatch" }, FIXED_NOW + 200).effects, []);

  const openRes = engine.dispatch({ type: "openTab", subTab: "pomodoro" }, FIXED_NOW + 300);
  assert.equal(openRes.snapshot.activeSubTab, "alarm");
  assert.deepEqual(openRes.effects.map((e) => e.type), ["persistState", "openTab"]);

  const tickRes = engine.tick(FIXED_NOW + 5000);
  assert.equal(tickRes.snapshot.nowMs, FIXED_NOW + 5000);
  assert.deepEqual(tickRes.effects, []);
});

test("undo expires and never replaces newer alarms or stopwatch work", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW });
  const act = (type, delta, extra = {}) => engine.dispatch({ type, ...extra }, FIXED_NOW + delta).snapshot.state;
  const alarm = { id: "abc", hour: 9, minute: 10 };
  act("addAlarm", 0, alarm);
  act("deleteAlarm", 1, alarm);
  act("addAlarm", 2, { ...alarm, label: "New" });
  assert.deepEqual(act("undoAlarmDelete", 3, alarm).alarms.map(a => a.label), ["New"]);
  act("deleteAlarm", 4, alarm);
  assert.equal(act("undoAlarmDelete", 8004, alarm).alarms.length, 0);
  act("stopwatchStart", 9000);
  act("stopwatchLap", 9200);
  act("stopwatchReset", 9300);
  act("stopwatchStart", 9400);
  assert.equal(act("undoStopwatchReset", 9500).stopwatch.startedAtMs, FIXED_NOW + 9400);
});

test("daemon ticks only publish changes, including deadlines and timezone refreshes", () => {
  const engine = createClockEngine({ nowMs: 0 });
  assert.equal(engine.tickIfChanged(100), null);
  engine.dispatch({ type: "startTimer", durationMs: 1000 }, 100);
  assert.equal(engine.tickIfChanged(1099), null);
  assert.equal(engine.tickIfChanged(1100).snapshot.ringingAlerts.length, 1);
  assert.equal(engine.tickIfChanged(1101), null);
  assert.ok(engine.tickIfChanged(30 * 60000).effects.some(e => e.type === "refreshTimezones"));
});
