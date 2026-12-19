import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine, getPomodoroCompletedInCycle, getPomodoroProgress, getPomodoroRemainingMs } from "../engine/engine.mjs";
import { getPomodoroSessionNumber } from "../engine/pomodoro.mjs";

const BASE_NOW = 1766077200000;
const MIN = 60_000;
const dndFx = (res) => res.effects.filter((e) => e.type === "setDnd").map((e) => e.enabled);
const hasChime = (res) => res.effects.some((e) => e.type === "syncAudio" && e.playing && e.mode === "chime");

test("pomodoro start/pause/toggle, full Work->ShortBreak->LongBreak cycle, skip/reset, and live settings", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: { pomodoroWorkMinutes: 10, pomodoroShortBreakMinutes: 3, pomodoroLongBreakMinutes: 12, pomodoroSessionsPerCycle: 2 },
  });

  let now = BASE_NOW;
  engine.dispatch({ type: "pomodoroStart" }, now);
  assert.equal(getPomodoroProgress(engine.getSnapshot(now + 2 * MIN).state.pomodoro, now + 2 * MIN), 0.8);
  engine.dispatch({ type: "pomodoroPause" }, now + 2 * MIN);
  assert.deepEqual(engine.dispatch({ type: "pomodoroPause" }, now + 2 * MIN + 1000).effects, []);
  engine.dispatch({ type: "pomodoroToggle" }, now + 5 * MIN);

  const w1 = engine.tick(now += 13 * MIN);
  assert.equal(w1.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(w1.snapshot.state.pomodoro.status, "ringing");
  assert.equal(getPomodoroCompletedInCycle(w1.snapshot.state.pomodoro, w1.snapshot.settings), 1);

  engine.dispatch({ type: "pomodoroStart" }, now);
  const b1 = engine.tick(now += 3 * MIN);
  assert.equal(b1.snapshot.state.pomodoro.phase, "work");
  assert.equal(getPomodoroSessionNumber(b1.snapshot.state.pomodoro, b1.snapshot.settings), 2);

  engine.dispatch({ type: "pomodoroStart" }, now);
  const w2 = engine.tick(now += 10 * MIN);
  assert.equal(w2.snapshot.state.pomodoro.phase, "longBreak");
  assert.equal(w2.snapshot.state.pomodoro.durationMs, 12 * MIN);

  engine.dispatch({ type: "pomodoroStart" }, now);
  const lb = engine.tick(now += 12 * MIN);
  assert.equal(lb.snapshot.state.pomodoro.phase, "work");
  assert.equal(lb.snapshot.state.pomodoro.completedWorkSessions, 2);
  assert.equal(getPomodoroCompletedInCycle(lb.snapshot.state.pomodoro, lb.snapshot.settings), 0);

  engine.dispatch({ type: "pomodoroSkip" }, now);
  assert.equal(engine.updateSettings({ pomodoroWorkMinutes: 20, pomodoroShortBreakMinutes: 7, pomodoroSessionsPerCycle: 2 }, now).snapshot.state.pomodoro.durationMs, 7 * MIN);
  const fullReset = engine.dispatch({ type: "pomodoroReset", resetCycle: true }, now);
  assert.equal(fullReset.snapshot.state.pomodoro.phase, "work");
  assert.equal(fullReset.snapshot.state.pomodoro.completedWorkSessions, 0);
  assert.deepEqual(engine.dispatch({ type: "pomodoroReset" }, now).effects, []);
});

test("pomodoro alerts (chime, loop, dismiss) and auto-advance alert replacement", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: { pomodoroWorkMinutes: 5, pomodoroShortBreakMinutes: 2, pomodoroAutoAdvance: false },
  });

  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const done1 = engine.tick(BASE_NOW + 5 * MIN);
  const alert1 = done1.snapshot.ringingAlerts[0];
  assert.equal(done1.effects.find((e) => e.type === "syncAudio").sound, "/usr/share/sounds/freedesktop/stereo/complete.oga");
  const chimeDone = engine.dispatch({ type: "alertChimeFinished", alertId: alert1.id }, BASE_NOW + 5 * MIN + 2000);
  assert.equal(chimeDone.effects.find((e) => e.type === "syncAudio").playing, false);
  assert.equal(chimeDone.snapshot.state.pomodoro.status, "ringing");
  assert.equal(engine.dispatch({ type: "handleAlertAction", alertId: alert1.id, action: "dismiss" }, BASE_NOW + 5 * MIN + 3000).snapshot.state.pomodoro.status, "idle");

  let now = BASE_NOW + 6 * MIN;
  engine.updateSettings({ pomodoroWorkMinutes: 5, pomodoroShortBreakMinutes: 2, pomodoroRingMode: "chime", pomodoroAutoAdvance: true }, now);
  engine.dispatch({ type: "pomodoroStart" }, now);
  const auto1 = engine.tick(now += 2 * MIN);
  assert.equal(auto1.snapshot.state.pomodoro.phase, "work");
  assert.equal(auto1.snapshot.state.pomodoro.status, "running");
  const autoAlert1 = auto1.snapshot.ringingAlerts[0].id;
  engine.dispatch({ type: "alertChimeFinished", alertId: autoAlert1 }, now + 1000);

  const auto2 = engine.tick(now += 5 * MIN);
  const autoAlert2 = auto2.snapshot.ringingAlerts[0].id;
  assert.notEqual(autoAlert2, autoAlert1);
  assert.equal(auto2.effects.some((e) => e.type === "dismissNotification" && e.alertId === autoAlert1), true);
  assert.equal(auto2.effects.some((e) => e.type === "syncAudio" && e.playing && e.alertId === autoAlert2), true);
  assert.equal(engine.dispatch({ type: "dismissAlert", alertId: autoAlert2 }, now + 1000).snapshot.state.pomodoro.status, "running");
});

test("pomodoro auto-DND enables during Work, restores prior DND, preserves pre-existing DND, and chimes on break transitions", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: { pomodoroWorkMinutes: 5, pomodoroShortBreakMinutes: 2, pomodoroAutoDnd: true },
  });

  assert.deepEqual(dndFx(engine.dispatch({ type: "pomodoroStart" }, BASE_NOW)), [true]);
  assert.deepEqual(dndFx(engine.dispatch({ type: "pomodoroPause" }, BASE_NOW + MIN)), [false]);
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 2 * MIN);
  assert.deepEqual(dndFx(engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 3 * MIN)), [false]);
  assert.deepEqual(dndFx(engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 4 * MIN)), []);

  engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 5 * MIN);
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 6 * MIN);
  const workDone = engine.tick(BASE_NOW + 11 * MIN);
  assert.deepEqual(dndFx(workDone), [false]);
  assert.equal(hasChime(workDone), true);

  engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 12 * MIN);
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 13 * MIN);
  assert.deepEqual(dndFx(engine.updateSettings({ pomodoroAutoDnd: false }, BASE_NOW + 14 * MIN)), [false]);
  assert.deepEqual(dndFx(engine.updateSettings({ pomodoroAutoDnd: true }, BASE_NOW + 15 * MIN)), [true]);

  const preOn = createClockEngine({ nowMs: BASE_NOW, rawSettings: { pomodoroWorkMinutes: 5, pomodoroAutoDnd: true } });
  preOn.dispatch({ type: "setDndState", enabled: true }, BASE_NOW);
  preOn.dispatch({ type: "pomodoroStart" }, BASE_NOW + 1000);
  assert.deepEqual(dndFx(preOn.dispatch({ type: "pomodoroPause" }, BASE_NOW + MIN)), []);

  const auto = createClockEngine({ nowMs: BASE_NOW, rawSettings: { pomodoroWorkMinutes: 5, pomodoroShortBreakMinutes: 2, pomodoroAutoAdvance: true, pomodoroAutoDnd: true } });
  auto.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const toBreak = auto.tick(BASE_NOW + 5 * MIN);
  auto.dispatch({ type: "alertChimeFinished", alertId: toBreak.snapshot.ringingAlerts[0].id }, BASE_NOW + 5 * MIN + 1000);
  const toWork = auto.tick(BASE_NOW + 7 * MIN);
  assert.deepEqual(dndFx(toWork), [true]);
  assert.equal(hasChime(toWork), true);
});

test("pomodoro restart hydration preserves mid-work DND, rings on recent expiry, clears stale expiry, and recovers stuck DND", () => {
  const settings = { pomodoroWorkMinutes: 10, pomodoroShortBreakMinutes: 5, pomodoroAutoDnd: true, timerAutoStopMinutes: 5 };
  const eng = createClockEngine({ nowMs: BASE_NOW, rawSettings: settings });
  eng.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const saved = eng.serializeState();
  const hydrateWithDnd = (state, deltaMin) => {
    const at = BASE_NOW + deltaMin * MIN;
    const e = createClockEngine({ nowMs: at, rawSettings: settings });
    e.dispatch({ type: "setDndState", enabled: true }, at);
    return { e, res: e.hydrateState(state, at), at };
  };

  const { e: mid, res: hydA, at: atMid } = hydrateWithDnd(saved, 4);
  assert.equal(getPomodoroRemainingMs(hydA.snapshot.state.pomodoro, atMid), 6 * MIN);
  assert.deepEqual(dndFx(mid.dispatch({ type: "pomodoroPause" }, BASE_NOW + 5 * MIN)), [false]);

  const { res: hydB } = hydrateWithDnd(saved, 11);
  assert.equal(hydB.snapshot.state.pomodoro.status, "ringing");
  assert.equal(hydB.snapshot.ringingAlerts.length, 1);
  assert.deepEqual(dndFx(hydB), [false]);

  const { res: hydC } = hydrateWithDnd(saved, 120);
  assert.equal(hydC.snapshot.state.pomodoro.status, "idle");
  assert.equal(hydC.snapshot.ringingAlerts.length, 0);
  assert.deepEqual(dndFx(hydC), [false]);

  const stuck = mid.serializeState();
  stuck.pomodoro.priorDndState = false;
  assert.deepEqual(dndFx(hydrateWithDnd(stuck, 6).res), [false]);

  const autoSettings = { ...settings, pomodoroAutoAdvance: true };
  const brkEng = createClockEngine({ nowMs: BASE_NOW, rawSettings: autoSettings });
  brkEng.dispatch({ type: "pomodoroSkip" }, BASE_NOW);
  brkEng.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const brkHyd = createClockEngine({ nowMs: BASE_NOW + 6 * MIN, rawSettings: autoSettings }).hydrateState(brkEng.serializeState(), BASE_NOW + 6 * MIN);
  assert.equal(brkHyd.snapshot.state.pomodoro.phase, "work");
  assert.equal(brkHyd.snapshot.state.pomodoro.status, "running");
  assert.deepEqual(dndFx(brkHyd), [true]);
  assert.equal(hasChime(brkHyd), true);
});

test("manual DND changes take precedence for the current work session", () => {
  const rawSettings = { pomodoroAutoDnd: true };
  const engine = createClockEngine({ nowMs: BASE_NOW, rawSettings });
  engine.dispatch({ type: "pomodoroStart" });
  engine.dispatch({ type: "setDndState", enabled: false });
  assert.deepEqual(dndFx(engine.updateSettings(rawSettings)), []);
  engine.dispatch({ type: "setDndState", enabled: true });
  assert.equal(engine.serializeState().pomodoro.priorDndState, null);
  assert.deepEqual(dndFx(engine.dispatch({ type: "pomodoroPause" })), []);
});
