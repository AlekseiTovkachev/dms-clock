import test from "node:test";
import assert from "node:assert/strict";
import {
  createClockEngine,
  formatOvertimeDuration,
  formatTimerDuration,
  getTimerOvertimeMs,
  getTimerRemainingMs,
  parseTimerDurationMs,
} from "../engine/engine.mjs";

const BASE_NOW = 1766077200000;

test("timer duration parsing/formatting, concurrent timers, and quick preset CRUD", () => {
  assert.equal(parseTimerDurationMs("01:30:15"), 5415_000);
  assert.equal(parseTimerDurationMs("02:30"), 150_000);
  assert.equal(parseTimerDurationMs("1h30m"), 5400_000);
  assert.equal(parseTimerDurationMs("45s"), 45_000);
  assert.equal(parseTimerDurationMs("00:00:00"), null);
  assert.equal(parseTimerDurationMs("invalid"), null);
  assert.equal(formatTimerDuration(59_100), "01:00");
  assert.equal(formatTimerDuration(100), "00:01");
  assert.equal(formatTimerDuration(3661_000), "01:01:01");

  const engine = createClockEngine({ nowMs: BASE_NOW });
  const initialPresets = engine.getSnapshot(BASE_NOW).state.timerPresets.length;

  // Quick preset CRUD + invalid duration rejection
  const addP = engine.dispatch({ type: "addTimerPreset", label: "Tea", durationMs: 180_000 }, BASE_NOW);
  const presetId = addP.snapshot.state.timerPresets.at(-1).id;
  assert.deepEqual(engine.dispatch({ type: "addTimerPreset", label: "Bad", durationMs: 0 }, BASE_NOW).effects, []);
  engine.dispatch({ type: "updateTimerPreset", id: presetId, label: "Green Tea", durationMs: 240_000 }, BASE_NOW);

  // Start concurrent timers: preset + custom
  const r1 = engine.dispatch({ type: "startTimerFromPreset", presetId }, BASE_NOW);
  const t1 = r1.snapshot.state.timers[0].id;
  assert.equal(r1.snapshot.state.timers[0].label, "Green Tea");
  const r2 = engine.dispatch({ type: "startTimer", durationMs: 120_000, label: "Pasta" }, BASE_NOW + 10_000);
  const t2 = r2.snapshot.state.timers[1].id;

  // Pause t1 at +30s (210s left), +1 min on running t2 & paused t1, resume, reset, delete
  engine.dispatch({ type: "pauseTimer", id: t1 }, BASE_NOW + 30_000);
  const addRun = engine.dispatch({ type: "addTimerMinute", id: t2 }, BASE_NOW + 40_000);
  assert.equal(getTimerRemainingMs(addRun.snapshot.state.timers.find((t) => t.id === t2), BASE_NOW + 40_000), 150_000);
  const addPaused = engine.dispatch({ type: "addTimerMinute", id: t1 }, BASE_NOW + 45_000);
  assert.equal(addPaused.snapshot.state.timers.find((t) => t.id === t1).remainingMs, 270_000);

  engine.dispatch({ type: "resumeTimer", id: t1 }, BASE_NOW + 50_000);
  const reset1 = engine.dispatch({ type: "resetTimer", id: t1 }, BASE_NOW + 60_000);
  assert.equal(reset1.snapshot.state.timers.find((t) => t.id === t1).status, "idle");
  const del2 = engine.dispatch({ type: "deleteTimer", id: t2 }, BASE_NOW + 65_000);
  assert.equal(del2.snapshot.hasActiveWork, false);

  const delP = engine.dispatch({ type: "deleteTimerPreset", id: presetId }, BASE_NOW + 70_000);
  assert.equal(delP.snapshot.state.timerPresets.length, initialPresets);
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
  assert.deepEqual(tickRes.effects.find((e) => e.type === "showNotification").actions, [
    { id: "addMinute", label: "+1 min" },
    { id: "dismiss", label: "Dismiss" },
  ]);

  // pauseAllTimers pauses only running timers, not ringing ones
  const pausedAll = engine.dispatch({ type: "pauseAllTimers" }, BASE_NOW + 43_000);
  assert.equal(pausedAll.snapshot.state.timers.find((t) => t.id === "t-keep").status, "paused");
  assert.equal(pausedAll.snapshot.state.timers.find((t) => t.id === "t-pasta").status, "ringing");

  // +1 min stops ringing and resumes 60s countdown
  const addMin = engine.dispatch({ type: "handleAlertAction", alertId, action: "addMinute" }, BASE_NOW + 44_000);
  assert.equal(addMin.snapshot.ringingAlerts.length, 0);
  assert.equal(addMin.snapshot.state.timers[0].endAtMs, BASE_NOW + 104_000);
  assert.equal(addMin.effects.some((e) => e.type === "syncAudio" && !e.playing), true);

  // Expire again, Dismiss resets to idle
  const ring2 = engine.tick(BASE_NOW + 104_000);
  const dis = engine.dispatch({ type: "handleAlertAction", alertId: ring2.snapshot.ringingAlerts[0].id, action: "dismiss" }, BASE_NOW + 105_000);
  assert.equal(dis.snapshot.state.timers[0].status, "idle");

  // Deleting a ringing timer dismisses its alert and stops audio
  engine.dispatch({ type: "startTimer", id: "t-del", durationMs: 5_000 }, BASE_NOW + 110_000);
  engine.tick(BASE_NOW + 115_000);
  const del = engine.dispatch({ type: "deleteTimer", id: "t-del" }, BASE_NOW + 116_000);
  assert.equal(del.snapshot.ringingAlerts.length, 0);
  assert.equal(del.effects.some((e) => e.type === "syncAudio" && !e.playing), true);
});

test("Alert Engine enforces ring modes, DND bypass, chime completion persistence, single-stream priority handoff, and auto-stop", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      alarmRingMode: "loop",
      alarmBypassDnd: true,
      timerRingMode: "silent",
      timerInteractiveActions: false,
      pomodoroRingMode: "chime",
      pomodoroCustomSoundPath: "/home/user/zen-bell.ogg",
      pomodoroBypassDnd: false,
    },
  });

  engine.dispatch({ type: "setDndState", enabled: true }, BASE_NOW);

  // Silent timer -> no actions, no audio; Pomodoro under DND -> suppressed audio; Alarm bypasses DND
  const sTimer = engine.dispatch({ type: "enqueueAlert", id: "a-t", sourceType: "timer", sourceId: "t1", label: "Silent" }, BASE_NOW + 1000);
  assert.deepEqual(sTimer.effects.find((e) => e.type === "showNotification").actions, []);
  assert.equal(sTimer.effects.some((e) => e.type === "syncAudio" && e.playing), false);

  const sPomo = engine.dispatch({ type: "enqueueAlert", id: "a-p", sourceType: "pomodoro", sourceId: "pomo", label: "Done" }, BASE_NOW + 2000);
  assert.equal(sPomo.effects.some((e) => e.type === "syncAudio" && e.playing), false);

  const sAlarm = engine.dispatch({ type: "enqueueAlert", id: "a-a", sourceType: "alarm", sourceId: "alm", label: "Wake" }, BASE_NOW + 3000);
  assert.equal(sAlarm.effects.find((e) => e.type === "syncAudio").alertId, "a-a");

  // Dismiss alarm + turn DND off -> pomodoro chime plays with custom sound; chimeFinished persists silence across restart
  engine.dispatch({ type: "dismissAlert", alertId: "a-a" }, BASE_NOW + 4000);
  const dndOff = engine.dispatch({ type: "setDndState", enabled: false }, BASE_NOW + 5000);
  const chimeAudio = dndOff.effects.find((e) => e.type === "syncAudio");
  assert.equal(chimeAudio.mode, "chime");
  assert.equal(chimeAudio.sound, "/home/user/zen-bell.ogg");

  const done = engine.dispatch({ type: "alertChimeFinished", alertId: "a-p" }, BASE_NOW + 7000);
  assert.equal(done.effects.find((e) => e.type === "syncAudio").playing, false);
  const restored = createClockEngine().hydrateState(done.effects.find((e) => e.type === "persistState").state, BASE_NOW + 8000);
  assert.equal(restored.effects.some((e) => e.type === "syncAudio" && e.playing), false);

  // Simultaneous alerts: single audio stream stays on earliest timer, preempted by alarm, hands off on dismiss & auto-stop
  const coord = createClockEngine({ nowMs: BASE_NOW, rawSettings: { timerAutoStopMinutes: 2, timerSound: "bell" } });
  coord.dispatch({ type: "startTimer", id: "ta", durationMs: 10_000, label: "A" }, BASE_NOW);
  coord.dispatch({ type: "startTimer", id: "tb", durationMs: 20_000, label: "B" }, BASE_NOW);
  const alertA = coord.tick(BASE_NOW + 10_000).snapshot.ringingAlerts[0].id;
  const t2 = coord.tick(BASE_NOW + 20_000);
  const alertB = t2.snapshot.ringingAlerts[1].id;
  assert.equal(t2.effects.some((e) => e.type === "syncAudio"), false);

  const preempt = coord.dispatch({ type: "enqueueAlert", id: "a-wake", sourceType: "alarm", sourceId: "alm", label: "Wake" }, BASE_NOW + 25_000);
  assert.equal(preempt.effects.find((e) => e.type === "syncAudio").alertId, "a-wake");
  const handoff = coord.dispatch({ type: "dismissAlert", alertId: "a-wake" }, BASE_NOW + 30_000);
  assert.equal(handoff.effects.find((e) => e.type === "syncAudio").alertId, alertA);

  // Auto-stop alertA at +130s hands audio to alertB; dismissAllAlerts silences all
  const autoStop = coord.tick(BASE_NOW + 130_000);
  assert.deepEqual(autoStop.snapshot.ringingAlerts.map((a) => a.id), [alertB]);
  assert.equal(autoStop.effects.find((e) => e.type === "syncAudio").alertId, alertB);

  const cleared = coord.dispatch({ type: "dismissAllAlerts" }, BASE_NOW + 132_000);
  assert.equal(cleared.snapshot.ringingAlerts.length, 0);
  assert.equal(cleared.effects.find((e) => e.type === "syncAudio").playing, false);
});

test("restart hydration restores running/paused timers and recent expiries while auto-stopping stale ones", () => {
  const before = createClockEngine({ nowMs: BASE_NOW, rawSettings: { timerAutoStopMinutes: 5 } });
  before.dispatch({ type: "startTimer", id: "run", durationMs: 600_000 }, BASE_NOW);
  before.dispatch({ type: "startTimer", id: "pause", durationMs: 300_000 }, BASE_NOW);
  before.dispatch({ type: "pauseTimer", id: "pause" }, BASE_NOW + 10_000);
  before.dispatch({ type: "startTimer", id: "recent", durationMs: 60_000 }, BASE_NOW);
  before.dispatch({ type: "startTimer", id: "ringing", durationMs: 15_000 }, BASE_NOW);
  before.tick(BASE_NOW + 20_000);
  const saved = JSON.parse(JSON.stringify(before.serializeState()));

  // Restart at +90s: run=510s, pause=290s, recent=30s overtime, both recent+ringing emit notifications + audio
  const hyd = createClockEngine({ nowMs: BASE_NOW + 90_000, rawSettings: { timerAutoStopMinutes: 5 } }).hydrateState(saved, BASE_NOW + 90_000);
  assert.equal(getTimerRemainingMs(hyd.snapshot.state.timers.find((t) => t.id === "run"), BASE_NOW + 90_000), 510_000);
  assert.equal(hyd.snapshot.state.timers.find((t) => t.id === "pause").remainingMs, 290_000);
  assert.equal(getTimerOvertimeMs(hyd.snapshot.state.timers.find((t) => t.id === "recent"), BASE_NOW + 90_000, true), 30_000);
  assert.equal(hyd.snapshot.ringingAlerts.length, 2);
  assert.equal(hyd.effects.some((e) => e.type === "syncAudio" && e.playing), true);

  // Restart 2h later: expired timers reset to idle with zero stale alerts
  const late = createClockEngine({ nowMs: BASE_NOW + 7200_000, rawSettings: { timerAutoStopMinutes: 5 } }).hydrateState(saved, BASE_NOW + 7200_000);
  assert.equal(late.snapshot.ringingAlerts.length, 0);
  assert.equal(late.snapshot.state.timers.find((t) => t.id === "recent").status, "idle");
  assert.equal(late.snapshot.state.timers.find((t) => t.id === "ringing").status, "idle");
});
