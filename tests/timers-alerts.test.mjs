import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine, formatOvertimeDuration, formatTimerDuration, getTimerOvertimeMs, getTimerRemainingMs, parseTimerDurationMs } from "../engine/engine.mjs";

const BASE_NOW = 1766077200000;
const audioFx = (res) => res.effects.find((e) => e.type === "syncAudio");
const timerById = (res, id) => res.snapshot.state.timers.find((t) => t.id === id);

test("timer duration parsing/formatting, concurrent timers, and quick preset CRUD", () => {
  for (const [raw, exp] of [["01:30:15", 5415_000], ["02:30", 150_000], ["1h30m", 5400_000], ["45s", 45_000], ["00:00:00", null], ["invalid", null]])
    assert.equal(parseTimerDurationMs(raw), exp);
  for (const [ms, exp] of [[59_100, "01:00"], [100, "00:01"], [3661_000, "01:01:01"]])
    assert.equal(formatTimerDuration(ms), exp);

  const engine = createClockEngine({ nowMs: BASE_NOW });
  const initialPresets = engine.getSnapshot(BASE_NOW).state.timerPresets.length;
  const presetId = engine.dispatch({ type: "addTimerPreset", label: "Tea", durationMs: 180_000 }, BASE_NOW).snapshot.state.timerPresets.at(-1).id;
  assert.deepEqual(engine.dispatch({ type: "addTimerPreset", label: "Bad", durationMs: 0 }, BASE_NOW).effects, []);
  engine.dispatch({ type: "updateTimerPreset", id: presetId, label: "Green Tea", durationMs: 240_000 }, BASE_NOW);

  const r1 = engine.dispatch({ type: "startTimerFromPreset", presetId }, BASE_NOW);
  const t1 = r1.snapshot.state.timers[0].id;
  assert.equal(r1.snapshot.state.timers[0].label, "Green Tea");
  const t2 = engine.dispatch({ type: "startTimer", durationMs: 120_000, label: "Pasta" }, BASE_NOW + 10_000).snapshot.state.timers[1].id;

  engine.dispatch({ type: "pauseTimer", id: t1 }, BASE_NOW + 30_000);
  const addRun = engine.dispatch({ type: "addTimerMinute", id: t2 }, BASE_NOW + 40_000);
  assert.equal(getTimerRemainingMs(timerById(addRun, t2), BASE_NOW + 40_000), 150_000);
  assert.equal(timerById(engine.dispatch({ type: "addTimerMinute", id: t1 }, BASE_NOW + 45_000), t1).remainingMs, 270_000);

  engine.dispatch({ type: "resumeTimer", id: t1 }, BASE_NOW + 50_000);
  assert.equal(timerById(engine.dispatch({ type: "resetTimer", id: t1 }, BASE_NOW + 60_000), t1).status, "idle");
  assert.equal(engine.dispatch({ type: "deleteTimer", id: t2 }, BASE_NOW + 65_000).snapshot.hasActiveWork, false);
  assert.equal(engine.dispatch({ type: "deleteTimerPreset", id: presetId }, BASE_NOW + 70_000).snapshot.state.timerPresets.length, initialPresets);
});

test("timer expiry drives Alert Engine, overtime, +1 min, Dismiss, and direct delete sync", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  engine.dispatch({ type: "startTimer", id: "t-pasta", durationMs: 30_000, label: "Pasta" }, BASE_NOW);
  engine.dispatch({ type: "startTimer", id: "t-keep", durationMs: 120_000, label: "Keep" }, BASE_NOW);

  const tickRes = engine.tick(BASE_NOW + 42_000);
  const pasta = tickRes.snapshot.state.timers[0];
  assert.equal(pasta.status, "ringing");
  assert.equal(formatOvertimeDuration(getTimerOvertimeMs(pasta, BASE_NOW + 42_000, true)), "-00:12");
  assert.equal(getTimerOvertimeMs(pasta, BASE_NOW + 42_000, false), 0);
  const alertId = tickRes.snapshot.ringingAlerts[0].id;
  assert.deepEqual(tickRes.effects.find((e) => e.type === "showNotification").actions, [{ id: "addMinute", label: "+1 min" }, { id: "dismiss", label: "Dismiss" }]);

  const pausedAll = engine.dispatch({ type: "pauseAllTimers" }, BASE_NOW + 43_000);
  assert.equal(timerById(pausedAll, "t-keep").status, "paused");
  assert.equal(timerById(pausedAll, "t-pasta").status, "ringing");

  const addMin = engine.dispatch({ type: "handleAlertAction", alertId, action: "addMinute" }, BASE_NOW + 44_000);
  assert.equal(addMin.snapshot.ringingAlerts.length, 0);
  assert.equal(addMin.snapshot.state.timers[0].endAtMs, BASE_NOW + 104_000);
  assert.equal(audioFx(addMin)?.playing, false);

  const ring2 = engine.tick(BASE_NOW + 104_000);
  assert.equal(engine.dispatch({ type: "handleAlertAction", alertId: ring2.snapshot.ringingAlerts[0].id, action: "dismiss" }, BASE_NOW + 105_000).snapshot.state.timers[0].status, "idle");

  engine.dispatch({ type: "startTimer", id: "t-del", durationMs: 5_000 }, BASE_NOW + 110_000);
  engine.tick(BASE_NOW + 115_000);
  const del = engine.dispatch({ type: "deleteTimer", id: "t-del" }, BASE_NOW + 116_000);
  assert.equal(del.snapshot.ringingAlerts.length, 0);
  assert.equal(audioFx(del)?.playing, false);
});

test("Alert Engine enforces ring modes, DND bypass, chime completion persistence, single-stream priority handoff, and auto-stop", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      alarmRingMode: "loop", alarmBypassDnd: true, timerRingMode: "silent", timerInteractiveActions: false,
      pomodoroRingMode: "chime", pomodoroCustomSoundPath: "/home/user/zen-bell.ogg", pomodoroBypassDnd: false,
    },
  });

  engine.dispatch({ type: "setDndState", enabled: true }, BASE_NOW);
  const sTimer = engine.dispatch({ type: "enqueueAlert", id: "a-t", sourceType: "timer", sourceId: "t1", label: "Silent" }, BASE_NOW + 1000);
  assert.deepEqual(sTimer.effects.find((e) => e.type === "showNotification").actions, []);
  assert.equal(Boolean(audioFx(sTimer)?.playing), false);
  assert.equal(Boolean(audioFx(engine.dispatch({ type: "enqueueAlert", id: "a-p", sourceType: "pomodoro", sourceId: "pomo", label: "Done" }, BASE_NOW + 2000))?.playing), false);
  assert.equal(audioFx(engine.dispatch({ type: "enqueueAlert", id: "a-a", sourceType: "alarm", sourceId: "alm", label: "Wake" }, BASE_NOW + 3000)).alertId, "a-a");

  engine.dispatch({ type: "dismissAlert", alertId: "a-a" }, BASE_NOW + 4000);
  const chimeAudio = audioFx(engine.dispatch({ type: "setDndState", enabled: false }, BASE_NOW + 5000));
  assert.equal(chimeAudio.mode, "chime");
  assert.equal(chimeAudio.sound, "/home/user/zen-bell.ogg");

  const done = engine.dispatch({ type: "alertChimeFinished", alertId: "a-p" }, BASE_NOW + 7000);
  assert.equal(audioFx(done).playing, false);
  const restored = createClockEngine().hydrateState(done.effects.find((e) => e.type === "persistState").state, BASE_NOW + 8000);
  assert.equal(Boolean(audioFx(restored)?.playing), false);

  const coord = createClockEngine({ nowMs: BASE_NOW, rawSettings: { timerAutoStopMinutes: 2, timerSound: "bell" } });
  coord.dispatch({ type: "startTimer", id: "ta", durationMs: 10_000, label: "A" }, BASE_NOW);
  coord.dispatch({ type: "startTimer", id: "tb", durationMs: 20_000, label: "B" }, BASE_NOW);
  const alertA = coord.tick(BASE_NOW + 10_000).snapshot.ringingAlerts[0].id;
  const t2 = coord.tick(BASE_NOW + 20_000);
  const alertB = t2.snapshot.ringingAlerts[1].id;
  assert.equal(audioFx(t2), undefined);

  assert.equal(audioFx(coord.dispatch({ type: "enqueueAlert", id: "a-wake", sourceType: "alarm", sourceId: "alm", label: "Wake" }, BASE_NOW + 25_000)).alertId, "a-wake");
  assert.equal(audioFx(coord.dispatch({ type: "dismissAlert", alertId: "a-wake" }, BASE_NOW + 30_000)).alertId, alertA);

  const autoStop = coord.tick(BASE_NOW + 130_000);
  assert.deepEqual(autoStop.snapshot.ringingAlerts.map((a) => a.id), [alertB]);
  assert.equal(audioFx(autoStop).alertId, alertB);

  const cleared = coord.dispatch({ type: "dismissAllAlerts" }, BASE_NOW + 132_000);
  assert.equal(cleared.snapshot.ringingAlerts.length, 0);
  assert.equal(audioFx(cleared).playing, false);
});

test("restart hydration restores running/paused timers and recent expiries while auto-stopping stale ones", () => {
  const before = createClockEngine({ nowMs: BASE_NOW, rawSettings: { timerAutoStopMinutes: 5 } });
  for (const [id, durationMs] of [["run", 600_000], ["pause", 300_000], ["recent", 60_000], ["ringing", 15_000]])
    before.dispatch({ type: "startTimer", id, durationMs }, BASE_NOW);
  before.dispatch({ type: "pauseTimer", id: "pause" }, BASE_NOW + 10_000);
  before.tick(BASE_NOW + 20_000);
  const saved = structuredClone(before.serializeState());

  const hyd = createClockEngine({ nowMs: BASE_NOW + 90_000, rawSettings: { timerAutoStopMinutes: 5 } }).hydrateState(saved, BASE_NOW + 90_000);
  assert.equal(getTimerRemainingMs(timerById(hyd, "run"), BASE_NOW + 90_000), 510_000);
  assert.equal(timerById(hyd, "pause").remainingMs, 290_000);
  assert.equal(getTimerOvertimeMs(timerById(hyd, "recent"), BASE_NOW + 90_000, true), 30_000);
  assert.equal(hyd.snapshot.ringingAlerts.length, 2);
  assert.equal(audioFx(hyd)?.playing, true);

  const late = createClockEngine({ nowMs: BASE_NOW + 7200_000, rawSettings: { timerAutoStopMinutes: 5 } }).hydrateState(saved, BASE_NOW + 7200_000);
  assert.equal(late.snapshot.ringingAlerts.length, 0);
  assert.equal(timerById(late, "recent").status, "idle");
  assert.equal(timerById(late, "ringing").status, "idle");
});
