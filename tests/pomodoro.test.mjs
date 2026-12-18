import test from "node:test";
import assert from "node:assert/strict";
import {
  createClockEngine,
  getPomodoroCompletedInCycle,
  getPomodoroProgress,
  getPomodoroRemainingMs,
} from "../engine/engine.mjs";
import { getPomodoroSessionNumber } from "../engine/pomodoro.mjs";

const BASE_NOW = 1766077200000;
const MIN = 60_000;

test("pomodoro start/pause/toggle, full Work->ShortBreak->LongBreak cycle, skip/reset, and live settings", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: { pomodoroWorkMinutes: 10, pomodoroShortBreakMinutes: 3, pomodoroLongBreakMinutes: 12, pomodoroSessionsPerCycle: 2 },
  });

  // Start, drift-free progress, pause, toggle resume
  let now = BASE_NOW;
  engine.dispatch({ type: "pomodoroStart" }, now);
  assert.equal(getPomodoroProgress(engine.getSnapshot(now + 2 * MIN).state.pomodoro, now + 2 * MIN), 0.8);
  engine.dispatch({ type: "pomodoroPause" }, now + 2 * MIN);
  assert.deepEqual(engine.dispatch({ type: "pomodoroPause" }, now + 2 * MIN + 1000).effects, []);
  engine.dispatch({ type: "pomodoroToggle" }, now + 5 * MIN);

  // Complete Work 1 -> Short Break (ringing, session 1/2)
  now += 5 * MIN + 8 * MIN;
  const w1 = engine.tick(now);
  assert.equal(w1.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(w1.snapshot.state.pomodoro.status, "ringing");
  assert.equal(getPomodoroCompletedInCycle(w1.snapshot.state.pomodoro, w1.snapshot.settings), 1);

  // Start Short Break -> complete -> Work 2 -> complete -> Long Break (12m) -> complete -> Work 1 of new cycle
  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 3 * MIN;
  const b1 = engine.tick(now);
  assert.equal(b1.snapshot.state.pomodoro.phase, "work");
  assert.equal(getPomodoroSessionNumber(b1.snapshot.state.pomodoro, b1.snapshot.settings), 2);

  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 10 * MIN;
  const w2 = engine.tick(now);
  assert.equal(w2.snapshot.state.pomodoro.phase, "longBreak");
  assert.equal(w2.snapshot.state.pomodoro.durationMs, 12 * MIN);

  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 12 * MIN;
  const lb = engine.tick(now);
  assert.equal(lb.snapshot.state.pomodoro.phase, "work");
  assert.equal(lb.snapshot.state.pomodoro.completedWorkSessions, 2);
  assert.equal(getPomodoroCompletedInCycle(lb.snapshot.state.pomodoro, lb.snapshot.settings), 0);

  // Skip, phase reset vs full cycle reset, and idle duration update
  engine.dispatch({ type: "pomodoroSkip" }, now);
  const updated = engine.updateSettings({ pomodoroWorkMinutes: 20, pomodoroShortBreakMinutes: 7, pomodoroSessionsPerCycle: 2 }, now);
  assert.equal(updated.snapshot.state.pomodoro.durationMs, 7 * MIN);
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

  // Default chime plays complete.oga; alertChimeFinished stops audio while banner stays until dismissed
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const done1 = engine.tick(BASE_NOW + 5 * MIN);
  const alert1 = done1.snapshot.ringingAlerts[0];
  assert.equal(done1.effects.find((e) => e.type === "syncAudio").sound, "/usr/share/sounds/freedesktop/stereo/complete.oga");
  const chimeDone = engine.dispatch({ type: "alertChimeFinished", alertId: alert1.id }, BASE_NOW + 5 * MIN + 2000);
  assert.equal(chimeDone.effects.find((e) => e.type === "syncAudio").playing, false);
  assert.equal(chimeDone.snapshot.state.pomodoro.status, "ringing");

  const dis = engine.dispatch({ type: "handleAlertAction", alertId: alert1.id, action: "dismiss" }, BASE_NOW + 5 * MIN + 3000);
  assert.equal(dis.snapshot.state.pomodoro.status, "idle");

  // Auto-advance ON: two consecutive completions replace the stale alert and keep next phase running when dismissed
  let now = BASE_NOW + 6 * MIN;
  engine.updateSettings({ pomodoroWorkMinutes: 5, pomodoroShortBreakMinutes: 2, pomodoroRingMode: "chime", pomodoroAutoAdvance: true }, now);
  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 2 * MIN; // shortBreak completes -> auto-starts work
  const auto1 = engine.tick(now);
  assert.equal(auto1.snapshot.state.pomodoro.phase, "work");
  assert.equal(auto1.snapshot.state.pomodoro.status, "running");
  const autoAlert1 = auto1.snapshot.ringingAlerts[0].id;
  engine.dispatch({ type: "alertChimeFinished", alertId: autoAlert1 }, now + 1000);

  now += 5 * MIN; // work completes -> replaces autoAlert1 and chimes again
  const auto2 = engine.tick(now);
  const autoAlert2 = auto2.snapshot.ringingAlerts[0].id;
  assert.notEqual(autoAlert2, autoAlert1);
  assert.equal(auto2.effects.some((e) => e.type === "dismissNotification" && e.alertId === autoAlert1), true);
  assert.equal(auto2.effects.some((e) => e.type === "syncAudio" && e.playing && e.alertId === autoAlert2), true);

  const disRunning = engine.dispatch({ type: "dismissAlert", alertId: autoAlert2 }, now + 1000);
  assert.equal(disRunning.snapshot.state.pomodoro.status, "running");
});

test("pomodoro auto-DND enables during Work, restores prior DND, preserves pre-existing DND, and chimes on break transitions", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: { pomodoroWorkMinutes: 5, pomodoroShortBreakMinutes: 2, pomodoroAutoDnd: true },
  });

  // Start Work -> setDnd(true); pause/reset/skip -> setDnd(false); Break never enables DND
  const s1 = engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  assert.deepEqual(s1.effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: true }]);
  assert.deepEqual(engine.dispatch({ type: "pomodoroPause" }, BASE_NOW + MIN).effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: false }]);

  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 2 * MIN);
  assert.deepEqual(engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 3 * MIN).effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: false }]);
  assert.equal(engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 4 * MIN).effects.some((e) => e.type === "setDnd"), false);

  // Natural Work completion restores DND before alert so chime plays; toggling autoDnd mid-Work restores/enables live
  engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 5 * MIN);
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 6 * MIN);
  const workDone = engine.tick(BASE_NOW + 11 * MIN);
  assert.deepEqual(workDone.effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: false }]);
  assert.equal(workDone.effects.some((e) => e.type === "syncAudio" && e.playing && e.mode === "chime"), true);

  engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 12 * MIN);
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 13 * MIN);
  assert.deepEqual(engine.updateSettings({ pomodoroAutoDnd: false }, BASE_NOW + 14 * MIN).effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: false }]);
  assert.deepEqual(engine.updateSettings({ pomodoroAutoDnd: true }, BASE_NOW + 15 * MIN).effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: true }]);

  // Pre-existing DND=true must NEVER emit setDnd(false)
  const preOn = createClockEngine({ nowMs: BASE_NOW, rawSettings: { pomodoroWorkMinutes: 5, pomodoroAutoDnd: true } });
  preOn.dispatch({ type: "setDndState", enabled: true }, BASE_NOW);
  preOn.dispatch({ type: "pomodoroStart" }, BASE_NOW + 1000);
  assert.equal(preOn.dispatch({ type: "pomodoroPause" }, BASE_NOW + MIN).effects.some((e) => e.type === "setDnd" && !e.enabled), false);

  // Auto-advance Break -> Work re-enables DND AND still plays Break-complete chime
  const auto = createClockEngine({ nowMs: BASE_NOW, rawSettings: { pomodoroWorkMinutes: 5, pomodoroShortBreakMinutes: 2, pomodoroAutoAdvance: true, pomodoroAutoDnd: true } });
  auto.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const toBreak = auto.tick(BASE_NOW + 5 * MIN);
  auto.dispatch({ type: "alertChimeFinished", alertId: toBreak.snapshot.ringingAlerts[0].id }, BASE_NOW + 5 * MIN + 1000);
  const toWork = auto.tick(BASE_NOW + 7 * MIN);
  assert.deepEqual(toWork.effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: true }]);
  assert.equal(toWork.effects.some((e) => e.type === "syncAudio" && e.playing && e.mode === "chime"), true);
});

test("pomodoro restart hydration preserves mid-work DND, rings on recent expiry, clears stale expiry, and recovers stuck DND", () => {
  const settings = { pomodoroWorkMinutes: 10, pomodoroShortBreakMinutes: 5, pomodoroAutoDnd: true, timerAutoStopMinutes: 5 };
  const eng = createClockEngine({ nowMs: BASE_NOW, rawSettings: settings });
  eng.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const saved = eng.serializeState();

  // Mid-work restart (+4m): stays running and pausing still restores priorDndState=false
  const mid = createClockEngine({ nowMs: BASE_NOW + 4 * MIN, rawSettings: settings });
  mid.dispatch({ type: "setDndState", enabled: true }, BASE_NOW + 4 * MIN);
  const hydA = mid.hydrateState(saved, BASE_NOW + 4 * MIN);
  assert.equal(getPomodoroRemainingMs(hydA.snapshot.state.pomodoro, BASE_NOW + 4 * MIN), 6 * MIN);
  assert.deepEqual(mid.dispatch({ type: "pomodoroPause" }, BASE_NOW + 5 * MIN).effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: false }]);

  // Recent offline expiry (+11m, within 5m auto-stop): restores DND and chimes
  const recent = createClockEngine({ nowMs: BASE_NOW + 11 * MIN, rawSettings: settings });
  recent.dispatch({ type: "setDndState", enabled: true }, BASE_NOW + 11 * MIN);
  const hydB = recent.hydrateState(saved, BASE_NOW + 11 * MIN);
  assert.equal(hydB.snapshot.state.pomodoro.status, "ringing");
  assert.equal(hydB.snapshot.ringingAlerts.length, 1);
  assert.deepEqual(hydB.effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: false }]);

  // Stale offline expiry (+120m): restores DND, idle, no alert
  const stale = createClockEngine({ nowMs: BASE_NOW + 120 * MIN, rawSettings: settings });
  stale.dispatch({ type: "setDndState", enabled: true }, BASE_NOW + 120 * MIN);
  const hydC = stale.hydrateState(saved, BASE_NOW + 120 * MIN);
  assert.equal(hydC.snapshot.state.pomodoro.status, "idle");
  assert.equal(hydC.snapshot.ringingAlerts.length, 0);
  assert.deepEqual(hydC.effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: false }]);

  // Leftover priorDndState on a paused session is recovered cleanly on hydrate
  const stuck = mid.serializeState();
  stuck.pomodoro.priorDndState = false;
  const rec = createClockEngine({ nowMs: BASE_NOW + 6 * MIN, rawSettings: settings });
  rec.dispatch({ type: "setDndState", enabled: true }, BASE_NOW + 6 * MIN);
  assert.deepEqual(rec.hydrateState(stuck, BASE_NOW + 6 * MIN).effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: false }]);

  // Recent offline Break completion with autoAdvance + autoDnd enables DND for Work AND still plays break-complete chime
  const autoSettings = { ...settings, pomodoroAutoAdvance: true };
  const brkEng = createClockEngine({ nowMs: BASE_NOW, rawSettings: autoSettings });
  brkEng.dispatch({ type: "pomodoroSkip" }, BASE_NOW); // into shortBreak
  brkEng.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const brkHyd = createClockEngine({ nowMs: BASE_NOW + 6 * MIN, rawSettings: autoSettings }).hydrateState(brkEng.serializeState(), BASE_NOW + 6 * MIN);
  assert.equal(brkHyd.snapshot.state.pomodoro.phase, "work");
  assert.equal(brkHyd.snapshot.state.pomodoro.status, "running");
  assert.deepEqual(brkHyd.effects.filter((e) => e.type === "setDnd"), [{ type: "setDnd", enabled: true }]);
  assert.equal(brkHyd.effects.some((e) => e.type === "syncAudio" && e.playing && e.mode === "chime"), true);
});

test("manual DND changes take precedence for the current work session", () => {
  const rawSettings = { pomodoroAutoDnd: true };
  const engine = createClockEngine({ nowMs: BASE_NOW, rawSettings });
  engine.dispatch({ type: "pomodoroStart" });
  engine.dispatch({ type: "setDndState", enabled: false });
  assert.equal(engine.updateSettings(rawSettings).effects.some(e => e.type === "setDnd"), false);
  engine.dispatch({ type: "setDndState", enabled: true });
  assert.equal(engine.serializeState().pomodoro.priorDndState, null);
  assert.equal(engine.dispatch({ type: "pomodoroPause" }).effects.some(e => e.type === "setDnd"), false);
});
