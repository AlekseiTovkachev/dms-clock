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

const BASE_NOW = 1766077200000; // 2025-12-18T17:00:00.000Z

test("concurrent timers start from presets and custom durations with drift-free pause, resume, +1 min, reset, and delete", () => {
  assert.equal(parseTimerDurationMs("00:05:00"), 5 * 60 * 1000);
  assert.equal(parseTimerDurationMs("01:30:15"), (90 * 60 + 15) * 1000);
  assert.equal(parseTimerDurationMs("02:30"), 150 * 1000);
  assert.equal(parseTimerDurationMs("5m"), 5 * 60 * 1000);
  assert.equal(parseTimerDurationMs("1h30m"), 90 * 60 * 1000);
  assert.equal(parseTimerDurationMs("45s"), 45 * 1000);
  assert.equal(parseTimerDurationMs("00:00:00"), null);
  assert.equal(parseTimerDurationMs("invalid"), null);

  assert.equal(formatTimerDuration(5 * 60 * 1000), "05:00");
  assert.equal(formatTimerDuration(59100), "01:00");
  assert.equal(formatTimerDuration(100), "00:01");
  assert.equal(formatTimerDuration(0), "00:00");
  assert.equal(formatTimerDuration(3661000), "01:01:01");

  const engine = createClockEngine({ nowMs: BASE_NOW });

  // Start two concurrent timers: one from default preset-5m, one custom 2m with label
  const r1 = engine.dispatch({ type: "startTimerFromPreset", presetId: "preset-5m" }, BASE_NOW);
  assert.equal(r1.snapshot.state.timers.length, 1);
  assert.equal(r1.snapshot.hasActiveWork, true);
  assert.equal(r1.snapshot.barVisible, true);
  assert.equal(r1.effects.some((e) => e.type === "persistState"), true);

  const t1Id = r1.snapshot.state.timers[0].id;
  assert.equal(r1.snapshot.state.timers[0].status, "running");
  assert.equal(r1.snapshot.state.timers[0].durationMs, 5 * 60 * 1000);
  assert.equal(r1.snapshot.state.timers[0].endAtMs, BASE_NOW + 5 * 60 * 1000);

  const r2 = engine.dispatch(
    { type: "startTimer", durationMs: 2 * 60 * 1000, label: "Tea" },
    BASE_NOW + 10_000,
  );
  assert.equal(r2.snapshot.state.timers.length, 2);
  const t2Id = r2.snapshot.state.timers[1].id;
  assert.equal(r2.snapshot.state.timers[1].label, "Tea");

  // 30 seconds after BASE_NOW, t1 has 4m30s left and t2 (started at +10s) has 1m40s left
  const tCheck = BASE_NOW + 30_000;
  assert.equal(getTimerRemainingMs(r2.snapshot.state.timers[0], tCheck), 270_000);
  assert.equal(getTimerRemainingMs(r2.snapshot.state.timers[1], tCheck), 100_000);

  // Pause t1 at +30s -> remaining locked at 270_000ms, endAtMs cleared; t2 keeps running
  const rPause = engine.dispatch({ type: "pauseTimer", id: t1Id }, tCheck);
  const t1Paused = rPause.snapshot.state.timers.find((t) => t.id === t1Id);
  const t2StillRunning = rPause.snapshot.state.timers.find((t) => t.id === t2Id);
  assert.equal(t1Paused.status, "paused");
  assert.equal(t1Paused.remainingMs, 270_000);
  assert.equal(t1Paused.endAtMs, null);
  assert.equal(t2StillRunning.status, "running");

  // Add +1 min to running t2 at +40s -> remaining goes from 90s to 150s (and durationMs expands cleanly)
  const rAddRunning = engine.dispatch({ type: "addTimerMinute", id: t2Id }, BASE_NOW + 40_000);
  const t2Added = rAddRunning.snapshot.state.timers.find((t) => t.id === t2Id);
  assert.equal(t2Added.status, "running");
  assert.equal(getTimerRemainingMs(t2Added, BASE_NOW + 40_000), 150_000);
  assert.equal(t2Added.durationMs, 150_000);

  // Add +1 min to paused t1 at +45s -> remaining goes from 270s to 330s
  const rAddPaused = engine.dispatch({ type: "addTimerMinute", id: t1Id }, BASE_NOW + 45_000);
  const t1Added = rAddPaused.snapshot.state.timers.find((t) => t.id === t1Id);
  assert.equal(t1Added.status, "paused");
  assert.equal(t1Added.remainingMs, 330_000);
  assert.equal(t1Added.durationMs, 330_000);

  // Resume t1 at +50s -> endAtMs = (BASE_NOW + 50_000) + 330_000
  const rResume = engine.dispatch({ type: "resumeTimer", id: t1Id }, BASE_NOW + 50_000);
  const t1Resumed = rResume.snapshot.state.timers.find((t) => t.id === t1Id);
  assert.equal(t1Resumed.status, "running");
  assert.equal(t1Resumed.endAtMs, BASE_NOW + 50_000 + 330_000);

  // Reset t1 -> returns to idle with full durationMs
  const rReset = engine.dispatch({ type: "resetTimer", id: t1Id }, BASE_NOW + 60_000);
  const t1Reset = rReset.snapshot.state.timers.find((t) => t.id === t1Id);
  assert.equal(t1Reset.status, "idle");
  assert.equal(t1Reset.remainingMs, t1Reset.durationMs);
  assert.equal(t1Reset.endAtMs, null);

  // Delete t2 -> only t1 remains (idle), so hasActiveWork becomes false
  const rDelete = engine.dispatch({ type: "deleteTimer", id: t2Id }, BASE_NOW + 65_000);
  assert.equal(rDelete.snapshot.state.timers.length, 1);
  assert.equal(rDelete.snapshot.state.timers[0].id, t1Id);
  assert.equal(rDelete.snapshot.hasActiveWork, false);
});

test("quick timer presets can be added, edited, deleted, and started", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  const initialCount = engine.getSnapshot(BASE_NOW).state.timerPresets.length;

  // Add a custom preset
  const addRes = engine.dispatch(
    { type: "addTimerPreset", label: "Tea", durationMs: 3 * 60 * 1000 },
    BASE_NOW + 1000,
  );
  assert.equal(addRes.snapshot.state.timerPresets.length, initialCount + 1);
  assert.equal(addRes.effects.some((e) => e.type === "persistState"), true);
  const added = addRes.snapshot.state.timerPresets[addRes.snapshot.state.timerPresets.length - 1];
  assert.equal(added.label, "Tea");
  assert.equal(added.durationMs, 180_000);

  // Reject invalid duration (0 or negative)
  const invalidAdd = engine.dispatch(
    { type: "addTimerPreset", label: "Bad", durationMs: 0 },
    BASE_NOW + 2000,
  );
  assert.equal(invalidAdd.snapshot.state.timerPresets.length, initialCount + 1);
  assert.equal(invalidAdd.effects.length, 0);

  // Edit preset label & duration
  const editRes = engine.dispatch(
    { type: "updateTimerPreset", id: added.id, label: "Green Tea", durationMs: 4 * 60 * 1000 },
    BASE_NOW + 3000,
  );
  const edited = editRes.snapshot.state.timerPresets.find((p) => p.id === added.id);
  assert.equal(edited.label, "Green Tea");
  assert.equal(edited.durationMs, 240_000);
  assert.equal(editRes.effects.some((e) => e.type === "persistState"), true);

  // Start timer from edited preset
  const startRes = engine.dispatch(
    { type: "startTimerFromPreset", presetId: added.id },
    BASE_NOW + 4000,
  );
  assert.equal(startRes.snapshot.state.timers.length, 1);
  assert.equal(startRes.snapshot.state.timers[0].label, "Green Tea");
  assert.equal(startRes.snapshot.state.timers[0].durationMs, 240_000);

  // Delete preset
  const delRes = engine.dispatch({ type: "deleteTimerPreset", id: added.id }, BASE_NOW + 5000);
  assert.equal(delRes.snapshot.state.timerPresets.length, initialCount);
  assert.equal(delRes.snapshot.state.timerPresets.some((p) => p.id === added.id), false);
  assert.equal(delRes.effects.some((e) => e.type === "persistState"), true);
});

test("timer expiry triggers shared Alert Engine, counts negative overtime, and handles +1 min and Dismiss", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  const startRes = engine.dispatch(
    { type: "startTimer", id: "t-pasta", durationMs: 30_000, label: "Pasta" },
    BASE_NOW,
  );
  assert.equal(startRes.snapshot.ringingAlerts.length, 0);

  // Tick 12s past expiry -> timer enters ringing with 12s overtime, emits showNotification + syncAudio + persistState
  const expireCheckMs = BASE_NOW + 42_000;
  const tickRes = engine.tick(expireCheckMs);
  const timer = tickRes.snapshot.state.timers[0];
  assert.equal(timer.status, "ringing");
  assert.equal(timer.remainingMs, 0);
  assert.equal(timer.expiredAtMs, BASE_NOW + 30_000);
  assert.equal(getTimerOvertimeMs(timer, expireCheckMs, true), 12_000);
  assert.equal(formatOvertimeDuration(getTimerOvertimeMs(timer, expireCheckMs, true)), "-00:12");
  // When overtime setting is disabled, overtime reads 0
  assert.equal(getTimerOvertimeMs(timer, expireCheckMs, false), 0);

  assert.equal(tickRes.snapshot.ringingAlerts.length, 1);
  const alert = tickRes.snapshot.ringingAlerts[0];
  assert.equal(alert.sourceType, "timer");
  assert.equal(alert.sourceId, "t-pasta");
  assert.equal(alert.label, "Pasta");
  assert.equal(alert.ringMode, "loop");
  assert.equal(alert.autoStopAtMs, BASE_NOW + 30_000 + 5 * 60 * 1000);

  const notifEffect = tickRes.effects.find((e) => e.type === "showNotification");
  assert.ok(notifEffect);
  assert.equal(notifEffect.alertId, alert.id);
  assert.equal(notifEffect.urgency, "normal");
  assert.deepEqual(notifEffect.actions, [
    { id: "addMinute", label: "+1 min" },
    { id: "dismiss", label: "Dismiss" },
  ]);

  const audioEffect = tickRes.effects.find((e) => e.type === "syncAudio");
  assert.ok(audioEffect);
  assert.equal(audioEffect.playing, true);
  assert.equal(audioEffect.mode, "loop");
  assert.equal(audioEffect.sound, "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga");
  assert.equal(audioEffect.alertId, alert.id);

  // Clicking "+1 min" (via handleAlertAction or addTimerMinute) stops ringing and resumes a 1-minute countdown
  const addMinRes = engine.dispatch(
    { type: "handleAlertAction", alertId: alert.id, action: "addMinute" },
    expireCheckMs + 1000,
  );
  assert.equal(addMinRes.snapshot.ringingAlerts.length, 0);
  const resumed = addMinRes.snapshot.state.timers[0];
  assert.equal(resumed.status, "running");
  assert.equal(resumed.endAtMs, expireCheckMs + 1000 + 60_000);
  assert.equal(resumed.expiredAtMs, null);
  assert.equal(
    addMinRes.effects.some((e) => e.type === "dismissNotification" && e.alertId === alert.id),
    true,
  );
  const stopAudio = addMinRes.effects.find((e) => e.type === "syncAudio");
  assert.ok(stopAudio);
  assert.equal(stopAudio.playing, false);

  // Let it expire again, then Dismiss -> stops ringing and resets timer to idle with full duration
  const expireAgainMs = expireCheckMs + 1000 + 60_000;
  const ringAgain = engine.tick(expireAgainMs);
  assert.equal(ringAgain.snapshot.ringingAlerts.length, 1);
  const alert2Id = ringAgain.snapshot.ringingAlerts[0].id;

  const dismissRes = engine.dispatch(
    { type: "handleAlertAction", alertId: alert2Id, action: "dismiss" },
    expireAgainMs + 5000,
  );
  assert.equal(dismissRes.snapshot.ringingAlerts.length, 0);
  const resetTimer = dismissRes.snapshot.state.timers[0];
  assert.equal(resetTimer.status, "idle");
  assert.equal(resetTimer.remainingMs, resetTimer.durationMs);
  assert.equal(resetTimer.expiredAtMs, null);
  assert.equal(
    dismissRes.effects.some((e) => e.type === "dismissNotification" && e.alertId === alert2Id),
    true,
  );
  const stopAudio2 = dismissRes.effects.find((e) => e.type === "syncAudio");
  assert.ok(stopAudio2);
  assert.equal(stopAudio2.playing, false);
});

test("Alert Engine resolves per-mode Loop / Single chime / Silent policies, custom sounds, interactive actions, and DND bypass", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      alarmRingMode: "loop",
      alarmSound: "alarm-clock-elapsed",
      alarmBypassDnd: true,
      timerRingMode: "silent",
      timerInteractiveActions: false,
      timerBypassDnd: false,
      pomodoroRingMode: "chime",
      pomodoroCustomSoundPath: "/home/user/zen-bell.ogg",
      pomodoroBypassDnd: false,
    },
  });

  // Enable DND
  engine.dispatch({ type: "setDndState", enabled: true }, BASE_NOW);

  // Silent timer -> emits notification without actions, does NOT start audio
  const silentRes = engine.dispatch(
    { type: "enqueueAlert", id: "a-timer", sourceType: "timer", sourceId: "t-1", label: "Silent Tea" },
    BASE_NOW + 1000,
  );
  const silentNotif = silentRes.effects.find((e) => e.type === "showNotification");
  assert.ok(silentNotif);
  assert.deepEqual(silentNotif.actions, []);
  assert.equal(silentRes.effects.some((e) => e.type === "syncAudio" && e.playing), false);

  // Pomodoro chime while DND is active & bypassDnd=false -> suppressed audio, notification emitted
  const pomoDndRes = engine.dispatch(
    { type: "enqueueAlert", id: "a-pomo", sourceType: "pomodoro", sourceId: "pomo", label: "Work done" },
    BASE_NOW + 2000,
  );
  const pomoNotif = pomoDndRes.effects.find((e) => e.type === "showNotification");
  assert.ok(pomoNotif);
  assert.equal(pomoNotif.urgency, "normal");
  assert.deepEqual(pomoNotif.actions, [{ id: "dismiss", label: "Dismiss" }]);
  assert.equal(pomoDndRes.effects.some((e) => e.type === "syncAudio" && e.playing), false);

  // Alarm with bypassDnd=true while DND is active -> critical urgency + plays loop audio!
  const alarmRes = engine.dispatch(
    { type: "enqueueAlert", id: "a-alarm", sourceType: "alarm", sourceId: "alm-1", label: "Wake up" },
    BASE_NOW + 3000,
  );
  const alarmNotif = alarmRes.effects.find((e) => e.type === "showNotification");
  assert.ok(alarmNotif);
  assert.equal(alarmNotif.urgency, "critical");
  assert.deepEqual(alarmNotif.actions, [
    { id: "snooze", label: "Snooze" },
    { id: "dismiss", label: "Dismiss" },
  ]);
  const alarmAudio = alarmRes.effects.find((e) => e.type === "syncAudio");
  assert.ok(alarmAudio);
  assert.equal(alarmAudio.playing, true);
  assert.equal(alarmAudio.mode, "loop");
  assert.equal(alarmAudio.alertId, "a-alarm");

  // Dismiss alarm and turn DND off -> pomodoro chime now becomes active with custom sound path
  engine.dispatch({ type: "dismissAlert", alertId: "a-alarm" }, BASE_NOW + 4000);
  const dndOffRes = engine.dispatch({ type: "setDndState", enabled: false }, BASE_NOW + 5000);
  const chimeAudio = dndOffRes.effects.find((e) => e.type === "syncAudio");
  assert.ok(chimeAudio);
  assert.equal(chimeAudio.playing, true);
  assert.equal(chimeAudio.mode, "chime");
  assert.equal(chimeAudio.sound, "/home/user/zen-bell.ogg");
  assert.equal(chimeAudio.alertId, "a-pomo");

  // Once chime finishes playing, audio stops cleanly without re-triggering
  const chimeDoneRes = engine.dispatch(
    { type: "alertChimeFinished", alertId: "a-pomo" },
    BASE_NOW + 7000,
  );
  const stopAfterChime = chimeDoneRes.effects.find((e) => e.type === "syncAudio");
  assert.ok(stopAfterChime);
  assert.equal(stopAfterChime.playing, false);
  const saved = chimeDoneRes.effects.find((e) => e.type === "persistState");
  assert.ok(saved);
  const restored = createClockEngine().hydrateState(saved.state, BASE_NOW + 8000);
  assert.ok(restored.snapshot.ringingAlerts.some((a) => a.id === "a-pomo"));
  assert.equal(restored.effects.some((e) => e.type === "syncAudio" && e.playing), false);
});

test("simultaneous ringing alerts coordinate a single audio stream, support Dismiss All, and respect safety auto-stop", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: {
      timerAutoStopMinutes: 2,
      alarmAutoStopMinutes: 3,
      timerSound: "bell",
      alarmSound: "alarm-clock-elapsed",
    },
  });

  // Start two timers that expire at +10s and +20s
  engine.dispatch({ type: "startTimer", id: "t-a", durationMs: 10_000, label: "Eggs" }, BASE_NOW);
  engine.dispatch({ type: "startTimer", id: "t-b", durationMs: 20_000, label: "Rice" }, BASE_NOW);

  // At +10s, t-a rings with bell
  const tick1 = engine.tick(BASE_NOW + 10_000);
  assert.equal(tick1.snapshot.ringingAlerts.length, 1);
  const alertA = tick1.snapshot.ringingAlerts[0];
  const audio1 = tick1.effects.find((e) => e.type === "syncAudio");
  assert.equal(audio1.playing, true);
  assert.equal(audio1.alertId, alertA.id);
  assert.equal(audio1.sound, "/usr/share/sounds/freedesktop/stereo/bell.oga");

  // At +20s, t-b ALSO rings -> still single audio stream (stays on earliest t-a, no duplicate syncAudio)
  const tick2 = engine.tick(BASE_NOW + 20_000);
  assert.equal(tick2.snapshot.ringingAlerts.length, 2);
  const alertB = tick2.snapshot.ringingAlerts[1];
  assert.equal(tick2.effects.some((e) => e.type === "syncAudio"), false);

  // At +25s, an Alarm alert ALSO enqueues -> Alarm preempts Timer as the single active audio stream
  const alarmEnq = engine.dispatch(
    { type: "enqueueAlert", id: "a-wake", sourceType: "alarm", sourceId: "alm-1", label: "Meeting" },
    BASE_NOW + 25_000,
  );
  assert.equal(alarmEnq.snapshot.ringingAlerts.length, 3);
  const alarmAudio = alarmEnq.effects.find((e) => e.type === "syncAudio");
  assert.ok(alarmAudio);
  assert.equal(alarmAudio.alertId, "a-wake");
  assert.equal(alarmAudio.sound, "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga");

  // Dismissing the alarm hands the single audio stream back to alertA (not silent!)
  const dismissAlarm = engine.dispatch({ type: "dismissAlert", alertId: "a-wake" }, BASE_NOW + 30_000);
  assert.equal(dismissAlarm.snapshot.ringingAlerts.length, 2);
  const handoffAudio = dismissAlarm.effects.find((e) => e.type === "syncAudio");
  assert.ok(handoffAudio);
  assert.equal(handoffAudio.playing, true);
  assert.equal(handoffAudio.alertId, alertA.id);

  // Safety auto-stop for t-a fires at +10s + 2min = +130s -> auto-stops t-a and hands audio to t-b!
  const autoStop1 = engine.tick(BASE_NOW + 130_000);
  assert.equal(autoStop1.snapshot.ringingAlerts.length, 1);
  assert.equal(autoStop1.snapshot.ringingAlerts[0].id, alertB.id);
  assert.equal(
    autoStop1.effects.some((e) => e.type === "dismissNotification" && e.alertId === alertA.id),
    true,
  );
  const timerA = autoStop1.snapshot.state.timers.find((t) => t.id === "t-a");
  assert.equal(timerA.status, "idle");
  const handoffToB = autoStop1.effects.find((e) => e.type === "syncAudio");
  assert.ok(handoffToB);
  assert.equal(handoffToB.playing, true);
  assert.equal(handoffToB.alertId, alertB.id);

  // Enqueue another alert then test Dismiss All -> clears everything, dismisses all notifications, stops audio
  engine.dispatch(
    { type: "enqueueAlert", id: "a-extra", sourceType: "pomodoro", sourceId: "pomo", label: "Break" },
    BASE_NOW + 131_000,
  );
  const dismissAll = engine.dispatch({ type: "dismissAllAlerts" }, BASE_NOW + 132_000);
  assert.equal(dismissAll.snapshot.ringingAlerts.length, 0);
  assert.equal(
    dismissAll.effects.filter((e) => e.type === "dismissNotification").length,
    2,
  );
  const finalAudio = dismissAll.effects.find((e) => e.type === "syncAudio");
  assert.ok(finalAudio);
  assert.equal(finalAudio.playing, false);
  const timerB = dismissAll.snapshot.state.timers.find((t) => t.id === "t-b");
  assert.equal(timerB.status, "idle");
});

test("restart hydration restores running/paused timers, presets, and ringing alerts while auto-stopping stale expiries", () => {
  // Build state before restart
  const engineBefore = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: { timerAutoStopMinutes: 5 },
  });
  engineBefore.dispatch(
    { type: "addTimerPreset", id: "p-custom", label: "Steep", durationMs: 210_000 },
    BASE_NOW,
  );
  // t-running: 10m timer, still running at restart (+90s)
  engineBefore.dispatch(
    { type: "startTimer", id: "t-running", durationMs: 600_000, label: "Laundry" },
    BASE_NOW,
  );
  // t-paused: 5m timer paused after 10s (290s left)
  engineBefore.dispatch(
    { type: "startTimer", id: "t-paused", durationMs: 300_000, label: "Stretch" },
    BASE_NOW,
  );
  engineBefore.dispatch({ type: "pauseTimer", id: "t-paused" }, BASE_NOW + 10_000);
  // t-recent: 60s timer, expires at +60s -> at restart (+90s) is 30s into overtime (within 5m auto-stop)
  engineBefore.dispatch(
    { type: "startTimer", id: "t-recent", durationMs: 60_000, label: "Kettle" },
    BASE_NOW,
  );
  // t-stale: 10s timer that expired at +10s; we'll simulate restart at +90s for t-recent, then a second restart at +10m for stale check
  // t-already-ringing: 15s timer already ringing at +20s before restart
  engineBefore.dispatch(
    { type: "startTimer", id: "t-ringing", durationMs: 15_000, label: "Toast" },
    BASE_NOW,
  );
  engineBefore.tick(BASE_NOW + 20_000);

  const savedBlob = JSON.parse(JSON.stringify(engineBefore.serializeState()));

  // Restart DMS at BASE_NOW + 90_000 (70s later)
  const restartNow = BASE_NOW + 90_000;
  const engineAfter = createClockEngine({
    nowMs: restartNow,
    rawSettings: { timerAutoStopMinutes: 5 },
  });
  const hydrateRes = engineAfter.hydrateState(savedBlob, restartNow);

  // Custom preset survived
  assert.equal(
    hydrateRes.snapshot.state.timerPresets.some((p) => p.id === "p-custom" && p.durationMs === 210_000),
    true,
  );

  // t-running still running with exact remaining time (510s)
  const tRunning = hydrateRes.snapshot.state.timers.find((t) => t.id === "t-running");
  assert.equal(tRunning.status, "running");
  assert.equal(getTimerRemainingMs(tRunning, restartNow), 510_000);

  // t-paused still paused with exact 290s remaining
  const tPaused = hydrateRes.snapshot.state.timers.find((t) => t.id === "t-paused");
  assert.equal(tPaused.status, "paused");
  assert.equal(tPaused.remainingMs, 290_000);

  // t-recent expired while offline -> now ringing with 30s overtime
  const tRecent = hydrateRes.snapshot.state.timers.find((t) => t.id === "t-recent");
  assert.equal(tRecent.status, "ringing");
  assert.equal(getTimerOvertimeMs(tRecent, restartNow, true), 30_000);

  // Both t-ringing (started at +15s) and t-recent (started at +60s) are active alerts
  assert.equal(hydrateRes.snapshot.ringingAlerts.length, 2);

  // Notifications and single coordinated audio stream are re-emitted on hydration
  const notifEffects = hydrateRes.effects.filter((e) => e.type === "showNotification");
  assert.equal(notifEffects.length, 2);
  const audioEffect = hydrateRes.effects.find((e) => e.type === "syncAudio");
  assert.ok(audioEffect);
  assert.equal(audioEffect.playing, true);
  assert.equal(audioEffect.mode, "loop");
  assert.equal(hydrateRes.effects.some((e) => e.type === "persistState"), true);

  // Now simulate restarting 2 hours later -> all expired timers/alerts are past safety auto-stop and do NOT ring
  const farLater = BASE_NOW + 2 * 60 * 60 * 1000;
  const engineLate = createClockEngine({
    nowMs: farLater,
    rawSettings: { timerAutoStopMinutes: 5 },
  });
  const lateHydrate = engineLate.hydrateState(savedBlob, farLater);
  assert.equal(lateHydrate.snapshot.ringingAlerts.length, 0);
  assert.equal(lateHydrate.effects.some((e) => e.type === "syncAudio" && e.playing), false);
  assert.equal(lateHydrate.effects.some((e) => e.type === "showNotification"), false);
  const staleRecent = lateHydrate.snapshot.state.timers.find((t) => t.id === "t-recent");
  assert.equal(staleRecent.status, "idle");
  const staleRinging = lateHydrate.snapshot.state.timers.find((t) => t.id === "t-ringing");
  assert.equal(staleRinging.status, "idle");
});

test("direct timer controls on ringing timers, pauseAllTimers, and alarm snooze action sync the Alert Engine", () => {
  const engine = createClockEngine({
    nowMs: BASE_NOW,
    rawSettings: { snoozeDurationMinutes: 10 },
    rawState: {
      schemaVersion: 1,
      alarms: [
        {
          id: "alm-1",
          label: "Standup",
          hour: 9,
          minute: 0,
          weekdays: [1, 2, 3, 4, 5],
          enabled: true,
          snoozeUntilMs: null,
          lastTriggeredDateKey: null,
        },
      ],
    },
  });

  // Start two timers; let t1 expire and t2 keep running
  engine.dispatch({ type: "startTimer", id: "t-1", durationMs: 5_000, label: "One" }, BASE_NOW);
  engine.dispatch({ type: "startTimer", id: "t-2", durationMs: 60_000, label: "Two" }, BASE_NOW);
  const ring1 = engine.tick(BASE_NOW + 5_000);
  const alert1Id = ring1.snapshot.ringingAlerts[0].id;

  // pauseAllTimers pauses t-2 without disturbing ringing t-1
  const pauseAll = engine.dispatch({ type: "pauseAllTimers" }, BASE_NOW + 6_000);
  assert.equal(pauseAll.snapshot.state.timers.find((t) => t.id === "t-2").status, "paused");
  assert.equal(pauseAll.snapshot.state.timers.find((t) => t.id === "t-1").status, "ringing");

  // Direct deleteTimer on ringing t-1 clears its alert, dismisses notification, and stops audio
  const delRinging = engine.dispatch({ type: "deleteTimer", id: "t-1" }, BASE_NOW + 7_000);
  assert.equal(delRinging.snapshot.ringingAlerts.length, 0);
  assert.equal(
    delRinging.effects.some((e) => e.type === "dismissNotification" && e.alertId === alert1Id),
    true,
  );
  assert.equal(
    delRinging.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );

  // Alarm snooze action via shared Alert Engine sets snoozeUntilMs and stops ringing
  engine.dispatch(
    { type: "enqueueAlert", id: "a-alm", sourceType: "alarm", sourceId: "alm-1", label: "Standup" },
    BASE_NOW + 10_000,
  );
  const snoozeRes = engine.dispatch(
    { type: "handleAlertAction", alertId: "a-alm", action: "snooze" },
    BASE_NOW + 15_000,
  );
  assert.equal(snoozeRes.snapshot.ringingAlerts.length, 0);
  assert.equal(snoozeRes.snapshot.state.alarms[0].snoozeUntilMs, BASE_NOW + 15_000 + 10 * 60_000);
  assert.equal(
    snoozeRes.effects.some((e) => e.type === "dismissNotification" && e.alertId === "a-alm"),
    true,
  );
  assert.equal(
    snoozeRes.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );
});
