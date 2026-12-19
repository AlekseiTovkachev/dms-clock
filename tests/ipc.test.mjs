import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine } from "../engine/engine.mjs";

const FIXED_NOW = 1766077200000;

test("IPC openTab handles defaults, world alias, and rejects hidden or unknown tabs/commands without mutating state", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW });
  assert.deepEqual(engine.handleIpc("openTab", [""], FIXED_NOW).effects, [{ type: "openTab", subTab: "alarm" }]);
  assert.equal(engine.handleIpc("openTab", ["world"], FIXED_NOW + 100).snapshot.activeSubTab, "worldClock");
  assert.equal(engine.handleIpc("openTab", [" TIMER "], FIXED_NOW + 200).snapshot.activeSubTab, "timer");

  engine.updateSettings({ showPomodoroTab: false }, FIXED_NOW + 300);
  const snapshotBefore = JSON.stringify(engine.serializeState());
  for (const [cmd, args] of [["openTab", ["calendar"]], ["openTab", ["pomodoro"]], ["explode", []]]) {
    const res = engine.handleIpc(cmd, args, FIXED_NOW + 400);
    assert.equal(res.ok, false);
    assert.match(res.response, /^ERROR:/);
    assert.deepEqual(res.effects, []);
  }
  assert.equal(JSON.stringify(engine.serializeState()), snapshotBefore);
});

test("IPC timerStart, timerPauseAll, stopwatch, and pomodoro commands validate inputs and update state", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW, rawSettings: { pomodoroAutoDnd: true } });
  assert.equal(engine.handleIpc("timerStart", ["300", "Brew Tea"], FIXED_NOW).snapshot.state.timers[0].durationMs, 300_000);
  assert.equal(engine.handleIpc("timerStart", ["1m30s", ""], FIXED_NOW + 1000).snapshot.state.timers[1].durationMs, 90_000);
  for (const bad of [[], [""], ["0"], ["-15"], ["abc"], ["9999999"]]) {
    const r = engine.handleIpc("timerStart", bad, FIXED_NOW + 2000);
    assert.deepEqual([r.ok, r.effects], [false, []]);
  }
  assert.match(engine.handleIpc("timerPauseAll", [], FIXED_NOW + 5000).response, /paused 2 timers/i);
  assert.deepEqual(engine.handleIpc("timerPauseAll", [], FIXED_NOW + 6000).effects, []);

  engine.handleIpc("timerStart", ["5", "Soon"], FIXED_NOW + 10_000);
  engine.handleIpc("timerStart", ["60", "Later"], FIXED_NOW + 10_000);
  const partialPause = engine.handleIpc("timerPauseAll", [], FIXED_NOW + 16_000);
  assert.deepEqual([partialPause.response, partialPause.snapshot.ringingAlerts.length], ["OK: paused 1 timer", 1]);

  assert.equal(engine.handleIpc("stopwatchLap", [], FIXED_NOW).ok, false);
  engine.handleIpc("stopwatchToggle", [], FIXED_NOW + 1000);
  assert.equal(engine.handleIpc("stopwatchLap", [], FIXED_NOW + 3500).snapshot.state.stopwatch.laps[0].splitMs, 2500);
  assert.equal(engine.handleIpc("stopwatchToggle", [], FIXED_NOW + 5000).snapshot.state.stopwatch.running, false);
  assert.equal(engine.handleIpc("stopwatchReset", [], FIXED_NOW + 6000).snapshot.state.stopwatch.accumulatedMs, 0);

  assert.ok(engine.handleIpc("pomodoroToggle", [], FIXED_NOW).effects.some((e) => e.type === "setDnd" && e.enabled));
  assert.ok(engine.handleIpc("pomodoroToggle", [], FIXED_NOW + 5000).effects.some((e) => e.type === "setDnd" && !e.enabled));
  assert.equal(engine.handleIpc("pomodoroSkip", [], FIXED_NOW + 6000).snapshot.state.pomodoro.phase, "shortBreak");
});

test("IPC snooze, dismiss, and dismissAll prioritize alerts, break ties by id, and handle empty states", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW, rawSettings: { snoozeDurationMinutes: 7 } });
  assert.equal(engine.handleIpc("snooze", [], FIXED_NOW).ok, false);
  assert.deepEqual(engine.handleIpc("dismiss", [], FIXED_NOW).effects, []);
  assert.deepEqual(engine.handleIpc("dismissAll", [], FIXED_NOW).effects, []);

  engine.dispatch({ type: "startTimer", id: "t-1", durationMs: 5000, label: "Pasta" }, FIXED_NOW);
  engine.tick(FIXED_NOW + 5000);
  assert.equal(engine.handleIpc("snooze", [], FIXED_NOW + 5500).ok, false);

  const nextMin = new Date(FIXED_NOW + 60_000);
  engine.dispatch({ type: "addAlarm", id: "alm-1", hour: nextMin.getHours(), minute: nextMin.getMinutes() }, FIXED_NOW + 6000);
  engine.dispatch({ type: "enqueueAlert", id: "al-p", sourceType: "pomodoro", sourceId: "pomodoro", label: "Done" }, FIXED_NOW + 7000);
  engine.tick(nextMin.getTime());

  const sn = engine.handleIpc("snooze", [], nextMin.getTime() + 1000);
  assert.deepEqual([sn.ok, sn.snapshot.ringingAlerts.length], [true, 2]);
  assert.equal(engine.handleIpc("dismiss", [], nextMin.getTime() + 2000).snapshot.ringingAlerts[0].sourceType, "pomodoro");
  const all = engine.handleIpc("dismissAll", [], nextMin.getTime() + 3000);
  assert.equal(all.snapshot.ringingAlerts.length, 0);
  assert.ok(all.effects.some((e) => e.type === "syncAudio" && !e.playing));

  for (const action of ["dismiss", "snooze"]) {
    const activeAlerts = ["z", "a"].map((id) => ({ id, sourceType: "alarm", sourceId: id, startedAtMs: FIXED_NOW }));
    const alarms = activeAlerts.map(({ id }) => ({ id, hour: 8, minute: 0, enabled: true }));
    const tieEng = createClockEngine({ nowMs: FIXED_NOW, rawState: { schemaVersion: 1, alarms, activeAlerts } });
    assert.deepEqual(tieEng.handleIpc(action, [], FIXED_NOW).snapshot.ringingAlerts.map((a) => a.id), ["z"]);
  }
});

test("IPC status returns structured JSON across idle and populated states and honors 24h override", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW, rawSettings: { pomodoroAutoAdvance: true, pomodoroAutoDnd: true } });
  const idle = JSON.parse(engine.handleIpc("status", [], FIXED_NOW, true).response);
  assert.deepEqual([idle.pluginId, idle.hasActiveWork, idle.stopwatch.formatted, idle.nextAlarm], ["dmsClock", false, "00:00.000", null]);

  const future = new Date(FIXED_NOW + 7200_000);
  engine.dispatch({ type: "startTimer", id: "t-ring", durationMs: 10_000, label: "Eggs" }, FIXED_NOW);
  engine.dispatch({ type: "startTimer", id: "t-run", durationMs: 300_000, label: "Tea" }, FIXED_NOW);
  engine.tick(FIXED_NOW + 10_000);
  engine.dispatch({ type: "stopwatchStart" }, FIXED_NOW + 10_000);
  engine.dispatch({ type: "stopwatchLap" }, FIXED_NOW + 14_500);
  for (const cmd of [
    { type: "pomodoroStart" },
    { type: "addAlarm", id: "alm", hour: future.getHours(), minute: future.getMinutes(), label: "Run", weekdays: [1, 2, 3, 4, 5] },
    { type: "addWorldClock", catalogId: "tokyo" },
    { type: "applyTimezoneOffsets", offsets: { "Asia/Tokyo": { offsetMinutes: 540, abbr: "JST" } } },
  ]) engine.dispatch(cmd, FIXED_NOW + 12_000);

  const queryNow = FIXED_NOW + 22_000;
  const status = JSON.parse(engine.handleIpc("status", [], queryNow, false).response);
  assert.deepEqual(
    [status.hasActiveWork, status.timers.ringingCount, status.timers.items.find((t) => t.id === "t-ring").formattedOvertime, status.stopwatch.currentLapSplitMs, status.pomodoro.formattedRemaining, status.worldClocks[0].abbr],
    [true, 1, "-00:12", 7500, "24:50", "JST"],
  );
  assert.match(status.nextAlarm.displayTime, /(AM|PM)$/);

  engine.updateSettings({ timeFormatOverride: "24h" }, queryNow);
  const override = JSON.parse(engine.handleIpc("status", [], queryNow, false).response);
  assert.equal(override.use24Hour, true);
  assert.doesNotMatch(override.nextAlarm.displayTime, /(AM|PM)$/);
});
