import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine } from "../engine/engine.mjs";

const FIXED_NOW = 1766077200000; // 2025-12-18T17:00:00.000Z

test("IPC openTab opens current tab by default, maps world alias, and rejects unknown or hidden tabs without mutating state", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW });

  // No arg opens current active tab ("alarm") without persisting a tab change
  const openDefault = engine.handleIpc("openTab", [], FIXED_NOW);
  assert.equal(openDefault.ok, true);
  assert.equal(openDefault.response, "OK: opened alarm");
  assert.equal(openDefault.snapshot.activeSubTab, "alarm");
  assert.deepEqual(openDefault.effects, [{ type: "openTab", subTab: "alarm" }]);

  // Empty string (as passed by fixed-arity Quickshell IpcHandler) also opens current tab
  const openEmpty = engine.handleIpc("openTab", [""], FIXED_NOW + 100);
  assert.equal(openEmpty.ok, true);
  assert.equal(openEmpty.snapshot.activeSubTab, "alarm");
  assert.deepEqual(openEmpty.effects, [{ type: "openTab", subTab: "alarm" }]);

  // "world" alias maps to "worldClock"
  const openWorld = engine.handleIpc("openTab", ["world"], FIXED_NOW + 200);
  assert.equal(openWorld.ok, true);
  assert.equal(openWorld.response, "OK: opened worldClock");
  assert.equal(openWorld.snapshot.activeSubTab, "worldClock");
  assert.ok(openWorld.effects.some((e) => e.type === "openTab" && e.subTab === "worldClock"));
  assert.ok(openWorld.effects.some((e) => e.type === "persistState"));

  // Explicit "worldClock", uppercase/trimmed "TIMER", "stopwatch", "pomodoro"
  assert.equal(engine.handleIpc("openTab", [" TIMER "], FIXED_NOW + 300).snapshot.activeSubTab, "timer");
  assert.equal(engine.handleIpc("openTab", ["stopwatch"], FIXED_NOW + 400).snapshot.activeSubTab, "stopwatch");
  assert.equal(engine.handleIpc("openTab", ["pomodoro"], FIXED_NOW + 500).snapshot.activeSubTab, "pomodoro");
  assert.equal(engine.handleIpc("openTab", ["worldClock"], FIXED_NOW + 600).snapshot.activeSubTab, "worldClock");

  // Unknown tab name returns clear error and leaves state & effects untouched
  const beforeInvalid = JSON.stringify(engine.serializeState());
  const unknownTab = engine.handleIpc("openTab", ["calendar"], FIXED_NOW + 700);
  assert.equal(unknownTab.ok, false);
  assert.match(unknownTab.response, /^ERROR:/);
  assert.match(unknownTab.response, /calendar/);
  assert.deepEqual(unknownTab.effects, []);
  assert.equal(JSON.stringify(engine.serializeState()), beforeInvalid);

  // Hidden optional tab returns clear error without mutating activeSubTab
  engine.updateSettings({ showPomodoroTab: false }, FIXED_NOW + 800);
  const beforeHidden = JSON.stringify(engine.serializeState());
  const hiddenTab = engine.handleIpc("openTab", ["pomodoro"], FIXED_NOW + 900);
  assert.equal(hiddenTab.ok, false);
  assert.match(hiddenTab.response, /^ERROR:/);
  assert.match(hiddenTab.response, /hidden/i);
  assert.deepEqual(hiddenTab.effects, []);
  assert.equal(JSON.stringify(engine.serializeState()), beforeHidden);

  // Unknown IPC command returns clear error without corrupting state
  const unknownCmd = engine.handleIpc("explode", [], FIXED_NOW + 1000);
  assert.equal(unknownCmd.ok, false);
  assert.match(unknownCmd.response, /^ERROR:/);
  assert.match(unknownCmd.response, /explode/);
  assert.deepEqual(unknownCmd.effects, []);
  assert.equal(JSON.stringify(engine.serializeState()), beforeHidden);
});

test("IPC timerStart validates duration and label, starts concurrent timers, and timerPauseAll pauses only running timers", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW });

  // Plain integer seconds + label
  const t1 = engine.handleIpc("timerStart", ["300", "Brew Tea"], FIXED_NOW);
  assert.equal(t1.ok, true);
  assert.match(t1.response, /^OK:/);
  assert.match(t1.response, /05:00/);
  assert.match(t1.response, /Brew Tea/);
  assert.equal(t1.snapshot.state.timers.length, 1);
  assert.equal(t1.snapshot.state.timers[0].durationMs, 300000);
  assert.equal(t1.snapshot.state.timers[0].label, "Brew Tea");
  assert.equal(t1.snapshot.state.timers[0].status, "running");
  assert.ok(t1.effects.some((e) => e.type === "persistState"));

  // Shorthand duration and empty/omitted label
  const t2 = engine.handleIpc("timerStart", ["1m30s", ""], FIXED_NOW + 1000);
  assert.equal(t2.ok, true);
  assert.equal(t2.snapshot.state.timers.length, 2);
  assert.equal(t2.snapshot.state.timers[1].durationMs, 90000);
  assert.equal(t2.snapshot.state.timers[1].label, "");

  // Numeric seconds argument (e.g. from JS caller)
  const t3 = engine.handleIpc("timerStart", [45], FIXED_NOW + 2000);
  assert.equal(t3.ok, true);
  assert.equal(t3.snapshot.state.timers.length, 3);
  assert.equal(t3.snapshot.state.timers[2].durationMs, 45000);

  // Invalid durations return clear errors without corrupting existing timers
  const beforeBad = JSON.stringify(engine.serializeState());
  const badInputs = [[], [""], ["0"], ["-15"], ["abc"], ["1.5"], ["00:00"], ["9999999"], [NaN], [-10]];
  for (let i = 0; i < badInputs.length; i++) {
    const res = engine.handleIpc("timerStart", badInputs[i], FIXED_NOW + 3000 + i);
    assert.equal(res.ok, false, "Expected error for input " + JSON.stringify(badInputs[i]));
    assert.match(res.response, /^ERROR:/);
    assert.deepEqual(res.effects, []);
  }
  assert.equal(JSON.stringify(engine.serializeState()), beforeBad);

  // timerPauseAll pauses all 3 running timers
  const paused = engine.handleIpc("timerPauseAll", [], FIXED_NOW + 10000);
  assert.equal(paused.ok, true);
  assert.match(paused.response, /paused 3 timers/i);
  assert.ok(paused.snapshot.state.timers.every((t) => t.status === "paused"));
  assert.ok(paused.effects.some((e) => e.type === "persistState"));

  // timerPauseAll when none are running is idempotent and emits no effects
  const pausedAgain = engine.handleIpc("timerPauseAll", [], FIXED_NOW + 11000);
  assert.equal(pausedAgain.ok, true);
  assert.match(pausedAgain.response, /no running timers/i);
  assert.deepEqual(pausedAgain.effects, []);
});

test("IPC stopwatchToggle, stopwatchLap, and stopwatchReset control stopwatch and reject lap when stopped", () => {
  const engine = createClockEngine({ nowMs: FIXED_NOW });

  // Lap when stopped returns clear error without mutating state
  const beforeLapErr = JSON.stringify(engine.serializeState());
  const lapStopped = engine.handleIpc("stopwatchLap", [], FIXED_NOW);
  assert.equal(lapStopped.ok, false);
  assert.match(lapStopped.response, /^ERROR:/);
  assert.match(lapStopped.response, /not running/i);
  assert.deepEqual(lapStopped.effects, []);
  assert.equal(JSON.stringify(engine.serializeState()), beforeLapErr);

  // Start stopwatch
  const started = engine.handleIpc("stopwatchToggle", [], FIXED_NOW + 1000);
  assert.equal(started.ok, true);
  assert.match(started.response, /running/i);
  assert.equal(started.snapshot.state.stopwatch.running, true);

  // Record two laps while running
  const lap1 = engine.handleIpc("stopwatchLap", [], FIXED_NOW + 3500);
  assert.equal(lap1.ok, true);
  assert.match(lap1.response, /lap 1/i);
  assert.equal(lap1.snapshot.state.stopwatch.laps.length, 1);
  assert.equal(lap1.snapshot.state.stopwatch.laps[0].splitMs, 2500);

  const lap2 = engine.handleIpc("stopwatchLap", [], FIXED_NOW + 5000);
  assert.equal(lap2.ok, true);
  assert.match(lap2.response, /lap 2/i);
  assert.equal(lap2.snapshot.state.stopwatch.laps.length, 2);
  assert.equal(lap2.snapshot.state.stopwatch.laps[1].splitMs, 1500);
  assert.equal(lap2.snapshot.state.stopwatch.laps[1].totalMs, 4000);

  // Pause stopwatch
  const paused = engine.handleIpc("stopwatchToggle", [], FIXED_NOW + 6000);
  assert.equal(paused.ok, true);
  assert.match(paused.response, /paused/i);
  assert.equal(paused.snapshot.state.stopwatch.running, false);
  assert.equal(paused.snapshot.state.stopwatch.accumulatedMs, 5000);

  // Reset stopwatch
  const reset = engine.handleIpc("stopwatchReset", [], FIXED_NOW + 7000);
  assert.equal(reset.ok, true);
  assert.match(reset.response, /reset/i);
  assert.equal(reset.snapshot.state.stopwatch.running, false);
  assert.equal(reset.snapshot.state.stopwatch.accumulatedMs, 0);
  assert.deepEqual(reset.snapshot.state.stopwatch.laps, []);
});

test("IPC pomodoroToggle and pomodoroSkip advance focus phases and coordinate auto-DND", () => {
  const engine = createClockEngine({
    nowMs: FIXED_NOW,
    rawSettings: { pomodoroAutoDnd: true },
  });

  // Start Work session via pomodoroToggle (also enables auto-DND)
  const started = engine.handleIpc("pomodoroToggle", [], FIXED_NOW);
  assert.equal(started.ok, true);
  assert.match(started.response, /running/i);
  assert.match(started.response, /Work/i);
  assert.equal(started.snapshot.state.pomodoro.status, "running");
  assert.equal(started.snapshot.state.pomodoro.phase, "work");
  assert.ok(started.effects.some((e) => e.type === "setDnd" && e.enabled === true));

  // Pause Work session via pomodoroToggle (restores DND to false)
  const paused = engine.handleIpc("pomodoroToggle", [], FIXED_NOW + 5000);
  assert.equal(paused.ok, true);
  assert.match(paused.response, /paused/i);
  assert.equal(paused.snapshot.state.pomodoro.status, "paused");
  assert.ok(paused.effects.some((e) => e.type === "setDnd" && e.enabled === false));

  // Skip to Short Break via pomodoroSkip
  const skipped = engine.handleIpc("pomodoroSkip", [], FIXED_NOW + 6000);
  assert.equal(skipped.ok, true);
  assert.match(skipped.response, /Short Break/i);
  assert.equal(skipped.snapshot.state.pomodoro.phase, "shortBreak");
  assert.equal(skipped.snapshot.state.pomodoro.status, "idle");
});

test("IPC snooze, dismiss, and dismissAll prioritize alerts cleanly and handle empty/non-alarm states safely", () => {
  const engine = createClockEngine({
    nowMs: FIXED_NOW,
    rawSettings: { snoozeDurationMinutes: 7 },
  });

  // No alerts active: snooze returns clear error, dismiss/dismissAll are safe no-ops
  const snoozeEmpty = engine.handleIpc("snooze", [], FIXED_NOW);
  assert.equal(snoozeEmpty.ok, false);
  assert.match(snoozeEmpty.response, /^ERROR:/);
  assert.deepEqual(snoozeEmpty.effects, []);

  const dismissEmpty = engine.handleIpc("dismiss", [], FIXED_NOW);
  assert.equal(dismissEmpty.ok, true);
  assert.match(dismissEmpty.response, /no active alerts/i);
  assert.deepEqual(dismissEmpty.effects, []);

  const dismissAllEmpty = engine.handleIpc("dismissAll", [], FIXED_NOW);
  assert.equal(dismissAllEmpty.ok, true);
  assert.match(dismissAllEmpty.response, /no active alerts/i);
  assert.deepEqual(dismissAllEmpty.effects, []);

  // Trigger a timer alert only — snooze must refuse without corrupting the timer alert
  engine.dispatch({ type: "startTimer", id: "t-1", durationMs: 5000, label: "Pasta" }, FIXED_NOW);
  engine.tick(FIXED_NOW + 5000);
  assert.equal(engine.getSnapshot(FIXED_NOW + 5000).ringingAlerts.length, 1);

  const beforeTimerSnooze = JSON.stringify(engine.serializeState());
  const snoozeTimerOnly = engine.handleIpc("snooze", [], FIXED_NOW + 5500);
  assert.equal(snoozeTimerOnly.ok, false);
  assert.match(snoozeTimerOnly.response, /^ERROR:/);
  assert.deepEqual(snoozeTimerOnly.effects, []);
  assert.equal(JSON.stringify(engine.serializeState()), beforeTimerSnooze);

  // Add an alarm that rings at local minute matching FIXED_NOW + 60_000, plus a pomodoro alert
  const nextMinute = new Date(FIXED_NOW + 60000);
  engine.dispatch(
    {
      type: "addAlarm",
      id: "alm-1",
      hour: nextMinute.getHours(),
      minute: nextMinute.getMinutes(),
      label: "Standup",
    },
    FIXED_NOW + 6000,
  );
  engine.dispatch(
    {
      type: "enqueueAlert",
      id: "al-pomo",
      sourceType: "pomodoro",
      sourceId: "pomodoro",
      label: "Work complete",
    },
    FIXED_NOW + 7000,
  );
  engine.tick(nextMinute.getTime());
  assert.equal(engine.getSnapshot(nextMinute.getTime()).ringingAlerts.length, 3);

  // snooze targets the ringing alarm for 7 minutes while leaving timer + pomodoro alerts active
  const snoozed = engine.handleIpc("snooze", [], nextMinute.getTime() + 1000);
  assert.equal(snoozed.ok, true);
  assert.match(snoozed.response, /7m/);
  assert.equal(snoozed.snapshot.ringingAlerts.length, 2);
  assert.equal(
    snoozed.snapshot.state.alarms[0].snoozeUntilMs,
    nextMinute.getTime() + 1000 + 7 * 60 * 1000,
  );

  // dismiss prioritizes timer over pomodoro (alarm > timer > pomodoro)
  const dismissedOne = engine.handleIpc("dismiss", [], nextMinute.getTime() + 2000);
  assert.equal(dismissedOne.ok, true);
  assert.match(dismissedOne.response, /timer/i);
  assert.equal(dismissedOne.snapshot.ringingAlerts.length, 1);
  assert.equal(dismissedOne.snapshot.ringingAlerts[0].sourceType, "pomodoro");
  assert.equal(dismissedOne.snapshot.state.timers[0].status, "idle");

  // Enqueue another timer alert and verify dismissAll clears everything and stops audio
  engine.dispatch(
    {
      type: "enqueueAlert",
      id: "al-extra",
      sourceType: "timer",
      sourceId: "t-1",
      label: "Extra",
    },
    nextMinute.getTime() + 3000,
  );
  assert.equal(engine.getSnapshot(nextMinute.getTime() + 3000).ringingAlerts.length, 2);

  const dismissedAll = engine.handleIpc("dismissAll", [], nextMinute.getTime() + 4000);
  assert.equal(dismissedAll.ok, true);
  assert.match(dismissedAll.response, /dismissed 2 alerts/i);
  assert.equal(dismissedAll.snapshot.ringingAlerts.length, 0);
  assert.ok(dismissedAll.effects.some((e) => e.type === "syncAudio" && e.playing === false));
});

test("IPC status returns structured JSON summarizing ringing alerts, timers, stopwatch, pomodoro, next alarm, and world clocks", () => {
  const engine = createClockEngine({
    nowMs: FIXED_NOW,
    rawSettings: {
      pomodoroWorkMinutes: 25,
      pomodoroSessionsPerCycle: 4,
      pomodoroAutoAdvance: true,
      pomodoroAutoDnd: true,
      timerOvertimeEnabled: true,
    },
  });

  // 1. Idle baseline schema
  const idleRes = engine.handleIpc("status", [], FIXED_NOW, true);
  assert.equal(idleRes.ok, true);
  assert.deepEqual(idleRes.effects, []);
  const idleJson = JSON.parse(idleRes.response);
  assert.equal(idleJson.pluginId, "dmsClock");
  assert.equal(idleJson.nowMs, FIXED_NOW);
  assert.equal(idleJson.activeSubTab, "alarm");
  assert.deepEqual(idleJson.visibleSubTabs, [
    "alarm",
    "worldClock",
    "timer",
    "stopwatch",
    "pomodoro",
  ]);
  assert.equal(idleJson.hasActiveWork, false);
  assert.equal(idleJson.barVisible, false);
  assert.equal(idleJson.use24Hour, true);
  assert.deepEqual(idleJson.ringingAlerts, []);
  assert.equal(idleJson.timers.total, 0);
  assert.equal(idleJson.timers.runningCount, 0);
  assert.equal(idleJson.timers.pausedCount, 0);
  assert.equal(idleJson.timers.ringingCount, 0);
  assert.deepEqual(idleJson.timers.items, []);
  assert.equal(idleJson.stopwatch.running, false);
  assert.equal(idleJson.stopwatch.elapsedMs, 0);
  assert.equal(idleJson.stopwatch.formatted, "00:00.000");
  assert.equal(idleJson.stopwatch.lapCount, 0);
  assert.equal(idleJson.pomodoro.phase, "work");
  assert.equal(idleJson.pomodoro.phaseLabel, "Work");
  assert.equal(idleJson.pomodoro.status, "idle");
  assert.equal(idleJson.pomodoro.sessionNumber, 1);
  assert.equal(idleJson.pomodoro.sessionsPerCycle, 4);
  assert.equal(idleJson.alarms.total, 0);
  assert.equal(idleJson.nextAlarm, null);
  assert.deepEqual(idleJson.worldClocks, []);

  // 2. Populate rich active state across every subsystem
  // Ringing timer (10s duration, expired at FIXED_NOW + 10_000, queried at +22_000 => 12s overtime)
  engine.dispatch({ type: "startTimer", id: "t-ring", durationMs: 10000, label: "Eggs" }, FIXED_NOW);
  // Running timer (5m duration, started at FIXED_NOW)
  engine.dispatch({ type: "startTimer", id: "t-run", durationMs: 300000, label: "Tea" }, FIXED_NOW);
  // Paused timer
  engine.dispatch({ type: "startTimer", id: "t-pause", durationMs: 120000, label: "Stretch" }, FIXED_NOW);
  engine.dispatch({ type: "pauseTimer", id: "t-pause" }, FIXED_NOW + 5000);
  engine.tick(FIXED_NOW + 10000);

  // Stopwatch running with 1 lap
  engine.dispatch({ type: "stopwatchStart" }, FIXED_NOW + 10000);
  engine.dispatch({ type: "stopwatchLap" }, FIXED_NOW + 14500);

  // Pomodoro running Work session
  engine.dispatch({ type: "pomodoroStart" }, FIXED_NOW + 12000);

  // Alarms: one enabled upcoming in 2 hours, one disabled
  const futureLocal = new Date(FIXED_NOW + 2 * 3600 * 1000);
  engine.dispatch(
    {
      type: "addAlarm",
      id: "alm-next",
      hour: futureLocal.getHours(),
      minute: futureLocal.getMinutes(),
      label: "Evening run",
      weekdays: [1, 2, 3, 4, 5],
      enabled: true,
    },
    FIXED_NOW + 12000,
  );
  engine.dispatch(
    {
      type: "addAlarm",
      id: "alm-off",
      hour: 6,
      minute: 0,
      label: "Off",
      enabled: false,
    },
    FIXED_NOW + 12000,
  );

  // World clocks with resolved timezone offsets
  engine.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, FIXED_NOW + 12000);
  engine.dispatch({ type: "addWorldClock", catalogId: "new-york" }, FIXED_NOW + 12000);
  engine.dispatch(
    {
      type: "applyTimezoneOffsets",
      offsets: {
        "Asia/Tokyo": { offsetMinutes: 540, abbr: "JST" },
        "America/New_York": { offsetMinutes: -300, abbr: "EST" },
      },
    },
    FIXED_NOW + 12000,
  );

  const queryNow = FIXED_NOW + 22000;
  const activeRes = engine.handleIpc("status", [], queryNow, false);
  assert.equal(activeRes.ok, true);
  assert.deepEqual(activeRes.effects, []);

  const status = JSON.parse(activeRes.response);
  assert.equal(status.nowMs, queryNow);
  assert.equal(status.hasActiveWork, true);
  assert.equal(status.barVisible, true);
  assert.equal(status.use24Hour, false);

  // Ringing alerts
  assert.equal(status.ringingAlerts.length, 1);
  assert.equal(status.ringingAlerts[0].sourceType, "timer");
  assert.equal(status.ringingAlerts[0].sourceId, "t-ring");
  assert.equal(status.ringingAlerts[0].label, "Eggs");

  // Timers summary & items
  assert.equal(status.timers.total, 3);
  assert.equal(status.timers.ringingCount, 1);
  assert.equal(status.timers.runningCount, 1);
  assert.equal(status.timers.pausedCount, 1);
  const ringTimer = status.timers.items.find((t) => t.id === "t-ring");
  assert.ok(ringTimer);
  assert.equal(ringTimer.remainingMs, 0);
  assert.equal(ringTimer.overtimeMs, 12000);
  assert.equal(ringTimer.formattedOvertime, "-00:12");
  const runTimer = status.timers.items.find((t) => t.id === "t-run");
  assert.ok(runTimer);
  assert.equal(runTimer.remainingMs, 278000);
  assert.equal(runTimer.formattedRemaining, "04:38");

  // Stopwatch
  assert.equal(status.stopwatch.running, true);
  assert.equal(status.stopwatch.elapsedMs, 12000);
  assert.equal(status.stopwatch.formatted, "00:12.000");
  assert.equal(status.stopwatch.lapCount, 1);
  assert.equal(status.stopwatch.currentLapSplitMs, 7500);

  // Pomodoro
  assert.equal(status.pomodoro.phase, "work");
  assert.equal(status.pomodoro.status, "running");
  assert.equal(status.pomodoro.remainingMs, 25 * 60 * 1000 - 10000);
  assert.equal(status.pomodoro.formattedRemaining, "24:50");
  assert.equal(status.pomodoro.autoAdvance, true);
  assert.equal(status.pomodoro.autoDnd, true);

  // Alarms & nextAlarm
  assert.equal(status.alarms.total, 2);
  assert.equal(status.alarms.enabledCount, 1);
  assert.equal(status.alarms.snoozedCount, 0);
  assert.ok(status.nextAlarm);
  assert.equal(status.nextAlarm.id, "alm-next");
  assert.equal(status.nextAlarm.label, "Evening run");
  assert.equal(status.nextAlarm.weekdaySummary, "Weekdays");
  assert.equal(status.nextAlarm.isSnoozed, false);
  assert.match(status.nextAlarm.displayTime, /(AM|PM)$/);

  // World clocks
  assert.equal(status.worldClocks.length, 2);
  const tokyo = status.worldClocks.find((c) => c.iana === "Asia/Tokyo");
  assert.ok(tokyo);
  assert.equal(tokyo.city, "Tokyo");
  assert.equal(tokyo.abbr, "JST");
  assert.equal(tokyo.utcOffsetLabel, "UTC+9");
  assert.equal(tokyo.isFallbackOffset, false);
  assert.match(tokyo.displayTime, /(AM|PM)$/);

  // Settings 24h override takes precedence over system use24Hour=false
  engine.updateSettings({ timeFormatOverride: "24h" }, queryNow);
  const overrideStatus = JSON.parse(engine.handleIpc("status", [], queryNow, false).response);
  assert.equal(overrideStatus.use24Hour, true);
  assert.doesNotMatch(overrideStatus.nextAlarm.displayTime, /(AM|PM)$/);
});

test("IPC dismiss and alarm-only snooze break simultaneous ties by ascending alert ID", () => {
  for (const action of ["dismiss", "snooze"]) {
    const activeAlerts = ["z", "a"].map((id) => ({
      id, sourceType: "alarm", sourceId: id, startedAtMs: FIXED_NOW,
    }));
    const alarms = activeAlerts.map(({ id }) => ({ id, hour: 8, minute: 0, enabled: true }));
    const engine = createClockEngine({ nowMs: FIXED_NOW, rawState: { schemaVersion: 1, alarms, activeAlerts } });
    const result = engine.handleIpc(action, [], FIXED_NOW);
    assert.deepEqual(result.snapshot.ringingAlerts.map((a) => a.id), ["z"], action);
  }
});
