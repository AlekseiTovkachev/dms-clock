import test from "node:test";
import assert from "node:assert/strict";
import {
  createClockEngine,
  getPomodoroCompletedInCycle,
  getPomodoroPhaseLabel,
  getPomodoroProgress,
  getPomodoroRemainingMs,
  getPomodoroSessionNumber,
} from "../engine/engine.mjs";

const BASE_NOW = 1766077200000; // 2025-12-18T17:00:00.000Z
const MIN = 60 * 1000;

test("pomodoro starts, tracks drift-free remaining time and progress, pauses, resumes, and toggles", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });

  const initial = engine.getSnapshot(BASE_NOW);
  assert.equal(initial.state.pomodoro.phase, "work");
  assert.equal(initial.state.pomodoro.status, "idle");
  assert.equal(initial.state.pomodoro.completedWorkSessions, 0);
  assert.equal(initial.state.pomodoro.durationMs, 25 * MIN);
  assert.equal(initial.state.pomodoro.remainingMs, 25 * MIN);
  assert.equal(initial.state.pomodoro.endAtMs, null);
  assert.equal(initial.hasActiveWork, false);
  assert.equal(getPomodoroRemainingMs(initial.state.pomodoro, BASE_NOW), 25 * MIN);
  assert.equal(getPomodoroProgress(initial.state.pomodoro, BASE_NOW), 1);

  // Start Work phase
  const started = engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  assert.equal(started.snapshot.state.pomodoro.status, "running");
  assert.equal(started.snapshot.state.pomodoro.endAtMs, BASE_NOW + 25 * MIN);
  assert.equal(started.snapshot.hasActiveWork, true);
  assert.equal(started.snapshot.barVisible, true);
  assert.equal(started.effects.some((e) => e.type === "persistState"), true);

  // Check drift-free remaining time and progress 5 minutes in
  const at5m = BASE_NOW + 5 * MIN;
  assert.equal(getPomodoroRemainingMs(started.snapshot.state.pomodoro, at5m), 20 * MIN);
  assert.equal(getPomodoroProgress(started.snapshot.state.pomodoro, at5m), 0.8);

  // Pause at +5m -> remaining locked at 20m, endAtMs cleared
  const paused = engine.dispatch({ type: "pomodoroPause" }, at5m);
  assert.equal(paused.snapshot.state.pomodoro.status, "paused");
  assert.equal(paused.snapshot.state.pomodoro.remainingMs, 20 * MIN);
  assert.equal(paused.snapshot.state.pomodoro.endAtMs, null);
  assert.equal(paused.snapshot.hasActiveWork, false);
  assert.equal(paused.effects.some((e) => e.type === "persistState"), true);

  // Idempotent pause when already paused -> no effects
  const pausedAgain = engine.dispatch({ type: "pomodoroPause" }, at5m + 1000);
  assert.equal(pausedAgain.effects.length, 0);

  // Resume via pomodoroToggle 10 minutes later -> endAtMs anchored to resume timestamp
  const at15m = BASE_NOW + 15 * MIN;
  const resumed = engine.dispatch({ type: "pomodoroToggle" }, at15m);
  assert.equal(resumed.snapshot.state.pomodoro.status, "running");
  assert.equal(resumed.snapshot.state.pomodoro.endAtMs, at15m + 20 * MIN);
  assert.equal(resumed.snapshot.hasActiveWork, true);

  // Toggle while running pauses again
  const toggledPause = engine.dispatch({ type: "pomodoroToggle" }, at15m + 2 * MIN);
  assert.equal(toggledPause.snapshot.state.pomodoro.status, "paused");
  assert.equal(toggledPause.snapshot.state.pomodoro.remainingMs, 18 * MIN);
});

test("pomodoro progresses through full Work -> Short Break -> ... -> Long Break -> Work cycle with auto-advance off and on", () => {
  // Custom durations & 3 sessions per cycle, auto-advance OFF
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      pomodoroWorkMinutes: 10,
      pomodoroShortBreakMinutes: 3,
      pomodoroLongBreakMinutes: 12,
      pomodoroSessionsPerCycle: 3,
      pomodoroAutoAdvance: false,
    },
  });

  assert.equal(getPomodoroPhaseLabel("work"), "Work");
  assert.equal(getPomodoroPhaseLabel("shortBreak"), "Short Break");
  assert.equal(getPomodoroPhaseLabel("longBreak"), "Long Break");

  let now = BASE_NOW;
  const s0 = engine.getSnapshot(now);
  assert.equal(s0.state.pomodoro.durationMs, 10 * MIN);
  assert.equal(getPomodoroSessionNumber(s0.state.pomodoro, s0.settings), 1);
  assert.equal(getPomodoroCompletedInCycle(s0.state.pomodoro, s0.settings), 0);

  // Session 1: Work (10m) -> Short Break (3m), waits (ringing) because autoAdvance=false
  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 10 * MIN;
  const afterWork1 = engine.tick(now);
  assert.equal(afterWork1.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(afterWork1.snapshot.state.pomodoro.status, "ringing");
  assert.equal(afterWork1.snapshot.state.pomodoro.completedWorkSessions, 1);
  assert.equal(afterWork1.snapshot.state.pomodoro.durationMs, 3 * MIN);
  assert.equal(afterWork1.snapshot.state.pomodoro.remainingMs, 3 * MIN);
  assert.equal(afterWork1.snapshot.state.pomodoro.endAtMs, null);
  assert.equal(getPomodoroSessionNumber(afterWork1.snapshot.state.pomodoro, afterWork1.snapshot.settings), 1);
  assert.equal(getPomodoroCompletedInCycle(afterWork1.snapshot.state.pomodoro, afterWork1.snapshot.settings), 1);

  // Starting while ringing starts Short Break (3m) -> completes into Work session 2
  engine.dispatch({ type: "pomodoroStart" }, now + 5_000);
  now += 5_000 + 3 * MIN;
  const afterBreak1 = engine.tick(now);
  assert.equal(afterBreak1.snapshot.state.pomodoro.phase, "work");
  assert.equal(afterBreak1.snapshot.state.pomodoro.status, "ringing");
  assert.equal(afterBreak1.snapshot.state.pomodoro.completedWorkSessions, 1);
  assert.equal(afterBreak1.snapshot.state.pomodoro.durationMs, 10 * MIN);
  assert.equal(getPomodoroSessionNumber(afterBreak1.snapshot.state.pomodoro, afterBreak1.snapshot.settings), 2);

  // Session 2: Work -> Short Break -> Work (session 3)
  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 10 * MIN;
  const afterWork2 = engine.tick(now);
  assert.equal(afterWork2.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(afterWork2.snapshot.state.pomodoro.completedWorkSessions, 2);
  assert.equal(getPomodoroCompletedInCycle(afterWork2.snapshot.state.pomodoro, afterWork2.snapshot.settings), 2);

  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 3 * MIN;
  const afterBreak2 = engine.tick(now);
  assert.equal(afterBreak2.snapshot.state.pomodoro.phase, "work");
  assert.equal(getPomodoroSessionNumber(afterBreak2.snapshot.state.pomodoro, afterBreak2.snapshot.settings), 3);

  // Session 3 (last in cycle): Work -> Long Break (12m)!
  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 10 * MIN;
  const afterWork3 = engine.tick(now);
  assert.equal(afterWork3.snapshot.state.pomodoro.phase, "longBreak");
  assert.equal(afterWork3.snapshot.state.pomodoro.completedWorkSessions, 3);
  assert.equal(afterWork3.snapshot.state.pomodoro.durationMs, 12 * MIN);
  assert.equal(getPomodoroSessionNumber(afterWork3.snapshot.state.pomodoro, afterWork3.snapshot.settings), 3);
  assert.equal(getPomodoroCompletedInCycle(afterWork3.snapshot.state.pomodoro, afterWork3.snapshot.settings), 3);

  // Long Break -> rolls over into Work session 1 of new cycle (completedWorkSessions preserved = 3)
  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 12 * MIN;
  const afterLongBreak = engine.tick(now);
  assert.equal(afterLongBreak.snapshot.state.pomodoro.phase, "work");
  assert.equal(afterLongBreak.snapshot.state.pomodoro.completedWorkSessions, 3);
  assert.equal(getPomodoroSessionNumber(afterLongBreak.snapshot.state.pomodoro, afterLongBreak.snapshot.settings), 1);
  assert.equal(getPomodoroCompletedInCycle(afterLongBreak.snapshot.state.pomodoro, afterLongBreak.snapshot.settings), 0);

  // Now enable auto-advance: Work completes and immediately starts Short Break running
  engine.updateSettings({
    pomodoroWorkMinutes: 10,
    pomodoroShortBreakMinutes: 3,
    pomodoroLongBreakMinutes: 12,
    pomodoroSessionsPerCycle: 2,
    pomodoroAutoAdvance: true,
  }, now);
  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 10 * MIN;
  const autoBreak = engine.tick(now);
  assert.equal(autoBreak.snapshot.state.pomodoro.phase, "longBreak"); // completedWorkSessions=4, 4%2===0 -> longBreak!
  assert.equal(autoBreak.snapshot.state.pomodoro.status, "running");
  assert.equal(autoBreak.snapshot.state.pomodoro.completedWorkSessions, 4);
  assert.equal(autoBreak.snapshot.state.pomodoro.endAtMs, now + 12 * MIN);

  // Auto-advance from Long Break immediately starts Work running
  now += 12 * MIN;
  const autoWork = engine.tick(now);
  assert.equal(autoWork.snapshot.state.pomodoro.phase, "work");
  assert.equal(autoWork.snapshot.state.pomodoro.status, "running");
  assert.equal(autoWork.snapshot.state.pomodoro.endAtMs, now + 10 * MIN);
});

test("pomodoro phase completion integrates with shared Alert Engine (default single chime, loop, silent, dismiss, and auto-advance alert replacement)", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      pomodoroWorkMinutes: 5,
      pomodoroShortBreakMinutes: 2,
      pomodoroAutoAdvance: false,
    },
  });

  // Start Work and complete -> default Pomodoro alert policy is Single chime with complete.oga
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const done1 = engine.tick(BASE_NOW + 5 * MIN);
  assert.equal(done1.snapshot.ringingAlerts.length, 1);
  const alert1 = done1.snapshot.ringingAlerts[0];
  assert.equal(alert1.sourceType, "pomodoro");
  assert.equal(alert1.ringMode, "chime");
  assert.equal(alert1.label, "Work complete — Short Break next");

  const notif1 = done1.effects.find((e) => e.type === "showNotification");
  assert.ok(notif1);
  assert.equal(notif1.title, "Pomodoro complete");
  assert.equal(notif1.body, "Work complete — Short Break next");
  assert.equal(notif1.urgency, "normal");
  assert.deepEqual(notif1.actions, [{ id: "dismiss", label: "Dismiss" }]);

  const audio1 = done1.effects.find((e) => e.type === "syncAudio");
  assert.ok(audio1);
  assert.equal(audio1.playing, true);
  assert.equal(audio1.mode, "chime");
  assert.equal(audio1.sound, "/usr/share/sounds/freedesktop/stereo/complete.oga");
  assert.equal(audio1.alertId, alert1.id);

  // Chime finishes playing -> audio stops, banner stays visible until dismissed
  const chimeDone = engine.dispatch(
    { type: "alertChimeFinished", alertId: alert1.id },
    BASE_NOW + 5 * MIN + 2000,
  );
  const audioStop = chimeDone.effects.find((e) => e.type === "syncAudio");
  assert.ok(audioStop);
  assert.equal(audioStop.playing, false);
  assert.equal(chimeDone.snapshot.ringingAlerts.length, 1);
  assert.equal(chimeDone.snapshot.state.pomodoro.status, "ringing");

  // Dismiss via alert action -> clears alert and moves pomodoro from ringing -> idle ready for Short Break
  const dismissed = engine.dispatch(
    { type: "handleAlertAction", alertId: alert1.id, action: "dismiss" },
    BASE_NOW + 5 * MIN + 3000,
  );
  assert.equal(dismissed.snapshot.ringingAlerts.length, 0);
  assert.equal(dismissed.snapshot.state.pomodoro.status, "idle");
  assert.equal(dismissed.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(
    dismissed.effects.some((e) => e.type === "dismissNotification" && e.alertId === alert1.id),
    true,
  );

  // Switch to loop mode + auto-advance=false -> starting while ringing immediately dismisses alert & stops loop
  engine.updateSettings({
    pomodoroWorkMinutes: 5,
    pomodoroShortBreakMinutes: 2,
    pomodoroRingMode: "loop",
    pomodoroAutoAdvance: false,
  });
  let now = BASE_NOW + 6 * MIN;
  engine.dispatch({ type: "pomodoroStart" }, now);
  now += 2 * MIN;
  const breakDone = engine.tick(now);
  const alert2 = breakDone.snapshot.ringingAlerts[0];
  assert.ok(alert2);
  assert.equal(alert2.ringMode, "loop");
  assert.equal(
    breakDone.effects.some((e) => e.type === "syncAudio" && e.playing && e.mode === "loop"),
    true,
  );

  const startNext = engine.dispatch({ type: "pomodoroStart" }, now + 1000);
  assert.equal(startNext.snapshot.ringingAlerts.length, 0);
  assert.equal(startNext.snapshot.state.pomodoro.status, "running");
  assert.equal(
    startNext.effects.some((e) => e.type === "dismissNotification" && e.alertId === alert2.id),
    true,
  );
  assert.equal(
    startNext.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );

  // Auto-advance ON + chime: completing two back-to-back phases without dismissing replaces the stale alert so the second chimes too
  engine.updateSettings({
    pomodoroWorkMinutes: 5,
    pomodoroShortBreakMinutes: 2,
    pomodoroRingMode: "chime",
    pomodoroAutoAdvance: true,
  });
  now += 1000 + 5 * MIN;
  const auto1 = engine.tick(now);
  const autoAlert1 = auto1.snapshot.ringingAlerts[0];
  assert.ok(autoAlert1);
  assert.equal(auto1.snapshot.state.pomodoro.status, "running");
  assert.equal(auto1.snapshot.state.pomodoro.phase, "shortBreak");
  engine.dispatch({ type: "alertChimeFinished", alertId: autoAlert1.id }, now + 1000);

  // Short break finishes 2m later without dismissing autoAlert1 -> old alert dismissed, new alert chimes!
  now += 2 * MIN;
  const auto2 = engine.tick(now);
  assert.equal(auto2.snapshot.ringingAlerts.length, 1);
  const autoAlert2 = auto2.snapshot.ringingAlerts[0];
  assert.notEqual(autoAlert2.id, autoAlert1.id);
  assert.equal(autoAlert2.label, "Short Break complete — Back to Work");
  assert.equal(
    auto2.effects.some((e) => e.type === "dismissNotification" && e.alertId === autoAlert1.id),
    true,
  );
  assert.equal(
    auto2.effects.some((e) => e.type === "syncAudio" && e.playing && e.mode === "chime" && e.alertId === autoAlert2.id),
    true,
  );

  // Dismissing the alert while auto-advanced Work is running keeps Work running!
  const dismissWhileRunning = engine.dispatch(
    { type: "dismissAlert", alertId: autoAlert2.id },
    now + 1000,
  );
  assert.equal(dismissWhileRunning.snapshot.ringingAlerts.length, 0);
  assert.equal(dismissWhileRunning.snapshot.state.pomodoro.status, "running");
  assert.equal(dismissWhileRunning.snapshot.state.pomodoro.phase, "work");
});

test("pomodoroSkip, pomodoroReset (phase and full cycle), and settings duration updates work deterministically", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      pomodoroWorkMinutes: 25,
      pomodoroShortBreakMinutes: 5,
      pomodoroLongBreakMinutes: 15,
      pomodoroSessionsPerCycle: 2,
      pomodoroRingMode: "loop",
    },
  });

  // Start Work, run 10m, then Reset -> returns to Work idle at full 25m without losing completedWorkSessions
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const reset1 = engine.dispatch({ type: "pomodoroReset" }, BASE_NOW + 10 * MIN);
  assert.equal(reset1.snapshot.state.pomodoro.phase, "work");
  assert.equal(reset1.snapshot.state.pomodoro.status, "idle");
  assert.equal(reset1.snapshot.state.pomodoro.remainingMs, 25 * MIN);
  assert.equal(reset1.snapshot.state.pomodoro.endAtMs, null);
  assert.equal(reset1.effects.some((e) => e.type === "persistState"), true);

  // Reset again while already idle at full duration -> idempotent (no effects)
  const resetIdempotent = engine.dispatch({ type: "pomodoroReset" }, BASE_NOW + 10 * MIN + 1000);
  assert.equal(resetIdempotent.effects.length, 0);

  // Skip Work 1 -> Short Break (idle, completedWorkSessions = 1)
  const skip1 = engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 11 * MIN);
  assert.equal(skip1.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(skip1.snapshot.state.pomodoro.status, "idle");
  assert.equal(skip1.snapshot.state.pomodoro.completedWorkSessions, 1);
  assert.equal(skip1.snapshot.state.pomodoro.durationMs, 5 * MIN);
  assert.equal(skip1.snapshot.state.pomodoro.remainingMs, 5 * MIN);

  // Updating short break duration while idle on Short Break updates duration & remaining immediately
  const updatedBreak = engine.updateSettings(
    {
      pomodoroWorkMinutes: 20,
      pomodoroShortBreakMinutes: 7,
      pomodoroLongBreakMinutes: 18,
      pomodoroSessionsPerCycle: 2,
      pomodoroRingMode: "loop",
    },
    BASE_NOW + 12 * MIN,
  );
  assert.equal(updatedBreak.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(updatedBreak.snapshot.state.pomodoro.durationMs, 7 * MIN);
  assert.equal(updatedBreak.snapshot.state.pomodoro.remainingMs, 7 * MIN);

  // Skip Short Break -> Work (session 2 of 2, 20m)
  const skip2 = engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 12 * MIN);
  assert.equal(skip2.snapshot.state.pomodoro.phase, "work");
  assert.equal(skip2.snapshot.state.pomodoro.durationMs, 20 * MIN);
  assert.equal(skip2.snapshot.state.pomodoro.completedWorkSessions, 1);

  // Start Work 2, let it expire so it rings, then Skip while ringing -> dismisses alert, stops audio, moves to Work (after Long Break!)
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 13 * MIN);
  const expired2 = engine.tick(BASE_NOW + 33 * MIN);
  assert.equal(expired2.snapshot.state.pomodoro.phase, "longBreak");
  assert.equal(expired2.snapshot.state.pomodoro.status, "ringing");
  assert.equal(expired2.snapshot.state.pomodoro.completedWorkSessions, 2);
  assert.equal(expired2.snapshot.ringingAlerts.length, 1);

  const skipWhileRinging = engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 33 * MIN + 5000);
  assert.equal(skipWhileRinging.snapshot.state.pomodoro.phase, "work");
  assert.equal(skipWhileRinging.snapshot.state.pomodoro.status, "idle");
  assert.equal(skipWhileRinging.snapshot.ringingAlerts.length, 0);
  assert.equal(
    skipWhileRinging.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );

  // Full cycle reset clears completedWorkSessions back to 0 and returns to Work idle
  const fullReset = engine.dispatch(
    { type: "pomodoroReset", resetCycle: true },
    BASE_NOW + 34 * MIN,
  );
  assert.equal(fullReset.snapshot.state.pomodoro.phase, "work");
  assert.equal(fullReset.snapshot.state.pomodoro.status, "idle");
  assert.equal(fullReset.snapshot.state.pomodoro.completedWorkSessions, 0);
  assert.equal(fullReset.snapshot.state.pomodoro.durationMs, 20 * MIN);
  assert.equal(fullReset.snapshot.state.pomodoro.remainingMs, 20 * MIN);
});

test("pomodoro auto-DND emits setDnd intents during Work and restores prior DND state across pause, reset, skip, break transition, settings toggle, and auto-advance", () => {
  // 1. Auto-DND disabled -> never emits setDnd
  const noDndEngine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: { pomodoroAutoDnd: false },
  });
  const noDndStart = noDndEngine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  assert.equal(noDndStart.effects.some((e) => e.type === "setDnd"), false);
  assert.equal(noDndStart.snapshot.state.pomodoro.priorDndState, null);

  // 2. Auto-DND enabled with prior DND = false
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      pomodoroWorkMinutes: 5,
      pomodoroShortBreakMinutes: 2,
      pomodoroAutoAdvance: false,
      pomodoroAutoDnd: true,
    },
  });

  // Start Work -> records priorDndState=false and emits setDnd(true)
  const start1 = engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  assert.equal(start1.snapshot.state.pomodoro.priorDndState, false);
  assert.deepEqual(
    start1.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: true }],
  );

  // Pause Work -> restores setDnd(false) and clears priorDndState
  const pause1 = engine.dispatch({ type: "pomodoroPause" }, BASE_NOW + MIN);
  assert.equal(pause1.snapshot.state.pomodoro.priorDndState, null);
  assert.deepEqual(
    pause1.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );

  // Resume Work -> re-enables DND
  const resume1 = engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 2 * MIN);
  assert.equal(resume1.snapshot.state.pomodoro.priorDndState, false);
  assert.deepEqual(
    resume1.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: true }],
  );

  // Reset Work -> restores setDnd(false)
  const reset1 = engine.dispatch({ type: "pomodoroReset" }, BASE_NOW + 3 * MIN);
  assert.equal(reset1.snapshot.state.pomodoro.priorDndState, null);
  assert.deepEqual(
    reset1.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );

  // Start Work then Skip to Short Break -> restores setDnd(false)
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 4 * MIN);
  const skip1 = engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 5 * MIN);
  assert.equal(skip1.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(skip1.snapshot.state.pomodoro.priorDndState, null);
  assert.deepEqual(
    skip1.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );

  // Starting a Break phase must NEVER enable DND
  const breakStart = engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 6 * MIN);
  assert.equal(breakStart.snapshot.state.pomodoro.priorDndState, null);
  assert.equal(breakStart.effects.some((e) => e.type === "setDnd"), false);

  // Skip Break back to Work, start Work, and let Work complete naturally -> restores DND BEFORE alert so chime plays!
  engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 7 * MIN);
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 8 * MIN);
  const workDone = engine.tick(BASE_NOW + 13 * MIN);
  assert.equal(workDone.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(workDone.snapshot.state.pomodoro.priorDndState, null);
  assert.deepEqual(
    workDone.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );
  const workChime = workDone.effects.find((e) => e.type === "syncAudio");
  assert.ok(workChime);
  assert.equal(workChime.playing, true);
  assert.equal(workChime.mode, "chime");

  // Disabling pomodoroAutoDnd mid-Work restores prior DND cleanly; re-enabling mid-Work enables it
  engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW + 14 * MIN); // back to Work
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 15 * MIN);
  const disabledMidWork = engine.updateSettings(
    {
      pomodoroWorkMinutes: 5,
      pomodoroShortBreakMinutes: 2,
      pomodoroAutoDnd: false,
    },
    BASE_NOW + 16 * MIN,
  );
  assert.equal(disabledMidWork.snapshot.state.pomodoro.priorDndState, null);
  assert.deepEqual(
    disabledMidWork.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );
  const enabledMidWork = engine.updateSettings(
    {
      pomodoroWorkMinutes: 5,
      pomodoroShortBreakMinutes: 2,
      pomodoroAutoDnd: true,
    },
    BASE_NOW + 17 * MIN,
  );
  assert.equal(enabledMidWork.snapshot.state.pomodoro.priorDndState, false);
  assert.deepEqual(
    enabledMidWork.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: true }],
  );
  engine.dispatch({ type: "pomodoroReset" }, BASE_NOW + 18 * MIN);

  // 3. Prior DND was ALREADY true -> Pomodoro must preserve DND=true and NEVER emit setDnd(false)
  const dndAlreadyOn = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      pomodoroWorkMinutes: 5,
      pomodoroShortBreakMinutes: 2,
      pomodoroAutoDnd: true,
    },
  });
  dndAlreadyOn.dispatch({ type: "setDndState", enabled: true }, BASE_NOW);
  const sOn = dndAlreadyOn.dispatch({ type: "pomodoroStart" }, BASE_NOW + 1000);
  assert.equal(sOn.snapshot.state.pomodoro.priorDndState, true);
  assert.equal(sOn.effects.some((e) => e.type === "setDnd" && e.enabled === false), false);

  const pOn = dndAlreadyOn.dispatch({ type: "pomodoroPause" }, BASE_NOW + 60_000);
  assert.equal(pOn.snapshot.state.pomodoro.priorDndState, null);
  assert.equal(pOn.effects.some((e) => e.type === "setDnd" && e.enabled === false), false);

  // Also test natural Work completion when prior DND was true
  dndAlreadyOn.dispatch({ type: "pomodoroStart" }, BASE_NOW + 61_000);
  const doneOn = dndAlreadyOn.tick(BASE_NOW + 61_000 + 5 * MIN);
  assert.equal(doneOn.snapshot.state.pomodoro.priorDndState, null);
  assert.equal(doneOn.effects.some((e) => e.type === "setDnd" && e.enabled === false), false);

  // 4. Auto-advance ON + Auto-DND ON: Break -> Work auto-enables DND AND still plays Break-complete chime
  const autoEngine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      pomodoroWorkMinutes: 5,
      pomodoroShortBreakMinutes: 2,
      pomodoroAutoAdvance: true,
      pomodoroAutoDnd: true,
    },
  });
  autoEngine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  const autoBreak = autoEngine.tick(BASE_NOW + 5 * MIN);
  assert.equal(autoBreak.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(autoBreak.snapshot.state.pomodoro.status, "running");
  assert.equal(autoBreak.snapshot.state.pomodoro.priorDndState, null);
  assert.deepEqual(
    autoBreak.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );
  autoEngine.dispatch(
    { type: "alertChimeFinished", alertId: autoBreak.snapshot.ringingAlerts[0].id },
    BASE_NOW + 5 * MIN + 1000,
  );

  const autoWork = autoEngine.tick(BASE_NOW + 7 * MIN);
  assert.equal(autoWork.snapshot.state.pomodoro.phase, "work");
  assert.equal(autoWork.snapshot.state.pomodoro.status, "running");
  assert.equal(autoWork.snapshot.state.pomodoro.priorDndState, false);
  assert.deepEqual(
    autoWork.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: true }],
  );
  const breakChime = autoWork.effects.find((e) => e.type === "syncAudio");
  assert.ok(breakChime);
  assert.equal(breakChime.playing, true);
  assert.equal(breakChime.mode, "chime");
});

test("pomodoro persists phase, remaining timestamp, completed count, and pre-focus DND state across restart hydration and handles offline expiry", () => {
  const settings = {
    pomodoroWorkMinutes: 10,
    pomodoroShortBreakMinutes: 5,
    pomodoroLongBreakMinutes: 15,
    pomodoroSessionsPerCycle: 4,
    pomodoroAutoAdvance: false,
    pomodoroAutoDnd: true,
    timerAutoStopMinutes: 5,
  };

  // Run 1st Work -> Short Break -> back to Work (completedWorkSessions = 1), start 2nd Work with auto-DND
  const engine1 = createClockEngine({ nowMs: BASE_NOW, rawSettings: settings });
  engine1.dispatch({ type: "pomodoroSkip" }, BASE_NOW); // Work -> Short Break (completed=1)
  engine1.dispatch({ type: "pomodoroSkip" }, BASE_NOW); // Short Break -> Work (completed=1)
  const startedWork2 = engine1.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  assert.equal(startedWork2.snapshot.state.pomodoro.priorDndState, false);
  const savedWhileRunning = engine1.serializeState();

  // Case A: Restart 4 minutes later (still running, 6 minutes left; DMS SessionData still has DND=true)
  const restartedMidWork = createClockEngine({
    nowMs: BASE_NOW + 4 * MIN,
    rawSettings: settings,
  });
  restartedMidWork.dispatch({ type: "setDndState", enabled: true }, BASE_NOW + 4 * MIN);
  const hydA = restartedMidWork.hydrateState(savedWhileRunning, BASE_NOW + 4 * MIN);
  assert.equal(hydA.snapshot.state.pomodoro.phase, "work");
  assert.equal(hydA.snapshot.state.pomodoro.status, "running");
  assert.equal(hydA.snapshot.state.pomodoro.completedWorkSessions, 1);
  assert.equal(hydA.snapshot.state.pomodoro.endAtMs, BASE_NOW + 10 * MIN);
  assert.equal(hydA.snapshot.state.pomodoro.priorDndState, false);
  assert.equal(getPomodoroRemainingMs(hydA.snapshot.state.pomodoro, BASE_NOW + 4 * MIN), 6 * MIN);
  assert.equal(hydA.effects.some((e) => e.type === "setDnd" && e.enabled === false), false);

  // Pausing AFTER restart still restores the persisted priorDndState (false)!
  const pauseAfterRestart = restartedMidWork.dispatch(
    { type: "pomodoroPause" },
    BASE_NOW + 5 * MIN,
  );
  assert.equal(pauseAfterRestart.snapshot.state.pomodoro.priorDndState, null);
  assert.equal(pauseAfterRestart.snapshot.state.pomodoro.remainingMs, 5 * MIN);
  assert.deepEqual(
    pauseAfterRestart.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );

  // Case B: Restart 11 minutes later (expired 1 minute ago, inside 5m safety auto-stop window)
  const restartedRecentExpiry = createClockEngine({
    nowMs: BASE_NOW + 11 * MIN,
    rawSettings: settings,
  });
  restartedRecentExpiry.dispatch({ type: "setDndState", enabled: true }, BASE_NOW + 11 * MIN);
  const hydB = restartedRecentExpiry.hydrateState(savedWhileRunning, BASE_NOW + 11 * MIN);
  assert.equal(hydB.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(hydB.snapshot.state.pomodoro.status, "ringing");
  assert.equal(hydB.snapshot.state.pomodoro.completedWorkSessions, 2);
  assert.equal(hydB.snapshot.state.pomodoro.priorDndState, null);
  assert.deepEqual(
    hydB.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );
  assert.equal(hydB.snapshot.ringingAlerts.length, 1);
  assert.equal(hydB.effects.filter((e) => e.type === "showNotification").length, 1);
  assert.equal(hydB.snapshot.ringingAlerts[0].sourceType, "pomodoro");
  assert.equal(
    hydB.effects.some((e) => e.type === "syncAudio" && e.playing && e.mode === "chime"),
    true,
  );
  assert.equal(hydB.effects.some((e) => e.type === "persistState"), true);

  // Case C: Restart 2 hours later (stale expiry past safety auto-stop window) -> restores DND, idle, no stale alert
  const restartedStaleExpiry = createClockEngine({
    nowMs: BASE_NOW + 120 * MIN,
    rawSettings: settings,
  });
  restartedStaleExpiry.dispatch({ type: "setDndState", enabled: true }, BASE_NOW + 120 * MIN);
  const hydC = restartedStaleExpiry.hydrateState(savedWhileRunning, BASE_NOW + 120 * MIN);
  assert.equal(hydC.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(hydC.snapshot.state.pomodoro.status, "idle");
  assert.equal(hydC.snapshot.state.pomodoro.completedWorkSessions, 2);
  assert.equal(hydC.snapshot.state.pomodoro.priorDndState, null);
  assert.equal(hydC.snapshot.ringingAlerts.length, 0);
  assert.equal(hydC.effects.some((e) => e.type === "showNotification"), false);
  assert.deepEqual(
    hydC.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );

  // Case D: Safety recovery if persisted paused state somehow had leftover priorDndState=false
  const stuckDndState = restartedMidWork.serializeState();
  stuckDndState.pomodoro.priorDndState = false;
  const recovered = createClockEngine({ nowMs: BASE_NOW + 6 * MIN, rawSettings: settings });
  recovered.dispatch({ type: "setDndState", enabled: true }, BASE_NOW + 6 * MIN);
  const hydD = recovered.hydrateState(stuckDndState, BASE_NOW + 6 * MIN);
  assert.equal(hydD.snapshot.state.pomodoro.status, "paused");
  assert.equal(hydD.snapshot.state.pomodoro.priorDndState, null);
  assert.deepEqual(
    hydD.effects.filter((e) => e.type === "setDnd"),
    [{ type: "setDnd", enabled: false }],
  );

  // Case E: Pomodoro sub-tab is visible by default and hides cleanly when showPomodoroTab=false
  const tabEngine = createClockEngine({ nowMs: BASE_NOW });
  assert.equal(tabEngine.getSnapshot(BASE_NOW).visibleSubTabs.includes("pomodoro"), true);
  tabEngine.dispatch({ type: "setActiveSubTab", subTab: "pomodoro" }, BASE_NOW);
  assert.equal(tabEngine.getSnapshot(BASE_NOW).activeSubTab, "pomodoro");
  const hiddenRes = tabEngine.updateSettings({ showPomodoroTab: false }, BASE_NOW + 1000);
  assert.equal(hiddenRes.snapshot.visibleSubTabs.includes("pomodoro"), false);
  assert.notEqual(hiddenRes.snapshot.activeSubTab, "pomodoro");
});
