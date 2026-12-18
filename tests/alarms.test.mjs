import test from "node:test";
import assert from "node:assert/strict";
import {
  computeNextAlarmRingMs,
  createClockEngine,
  formatAlarmTime,
  formatNextRingPreview,
  formatWeekdaySummary,
  getNextUpcomingAlarm,
} from "../engine/engine.mjs";

function localMs(year, month, day, hour, minute = 0, second = 0) {
  return new Date(year, month - 1, day, hour, minute, second, 0).getTime();
}

test("alarm CRUD, one-shot scheduling, 12h/24h formatting, and next-ring preview", () => {
  // Wednesday 2026-04-15 06:00 local time
  const now = localMs(2026, 4, 15, 6, 0, 0);
  const engine = createClockEngine({ nowMs: now });

  // Format helpers
  assert.deepEqual(formatAlarmTime(7, 5, true), {
    timeDigits: "07:05",
    period: "",
    displayTime: "07:05",
  });
  assert.deepEqual(formatAlarmTime(7, 5, false), {
    timeDigits: "7:05",
    period: "AM",
    displayTime: "7:05 AM",
  });
  assert.deepEqual(formatAlarmTime(0, 0, false), {
    timeDigits: "12:00",
    period: "AM",
    displayTime: "12:00 AM",
  });
  assert.deepEqual(formatAlarmTime(19, 45, false), {
    timeDigits: "7:45",
    period: "PM",
    displayTime: "7:45 PM",
  });

  assert.equal(formatWeekdaySummary([]), "One-time");
  assert.equal(formatWeekdaySummary([0, 1, 2, 3, 4, 5, 6]), "Every day");
  assert.equal(formatWeekdaySummary([1, 2, 3, 4, 5]), "Weekdays");
  assert.equal(formatWeekdaySummary([0, 6]), "Weekends");
  assert.equal(formatWeekdaySummary([1, 3, 5]), "Mon, Wed, Fri");

  // Add a one-shot alarm later today (07:30 -> 1h 30m away)
  const addToday = engine.dispatch(
    { type: "addAlarm", id: "alm-1", hour: 7, minute: 30, label: "Wake up", weekdays: [] },
    now,
  );
  assert.equal(addToday.snapshot.state.alarms.length, 1);
  assert.equal(addToday.effects.some((e) => e.type === "persistState"), true);
  const alm1 = addToday.snapshot.state.alarms[0];
  assert.equal(alm1.hour, 7);
  assert.equal(alm1.minute, 30);
  assert.equal(alm1.label, "Wake up");
  assert.deepEqual(alm1.weekdays, []);
  assert.equal(alm1.enabled, true);

  assert.equal(computeNextAlarmRingMs(alm1, now), localMs(2026, 4, 15, 7, 30, 0));
  const preview24 = formatNextRingPreview(alm1, now, true);
  assert.ok(preview24);
  assert.equal(preview24.relativeLabel, "In 1h 30m");
  assert.equal(preview24.scheduleLabel, "Today 07:30");
  assert.equal(preview24.summary, "In 1h 30m · Today 07:30");
  assert.equal(preview24.isSnoozed, false);

  const preview12 = formatNextRingPreview(alm1, now, false);
  assert.equal(preview12.scheduleLabel, "Today 7:30 AM");

  // Add a one-shot alarm whose time already passed today (05:15 -> tomorrow 05:15, NOT missed!)
  const addTomorrow = engine.dispatch(
    { type: "addAlarm", id: "alm-2", hour: 5, minute: 15, label: "Early flight" },
    now,
  );
  const alm2 = addTomorrow.snapshot.state.alarms[1];
  assert.equal(computeNextAlarmRingMs(alm2, now), localMs(2026, 4, 16, 5, 15, 0));
  const previewTom = formatNextRingPreview(alm2, now, true);
  assert.equal(previewTom.relativeLabel, "In 23h 15m");
  assert.equal(previewTom.scheduleLabel, "Tomorrow 05:15");

  // Ticking 1 minute later must NOT fire or mark alm-2 as missed
  const tickAfterAdd = engine.tick(localMs(2026, 4, 15, 6, 1, 0));
  assert.equal(tickAfterAdd.snapshot.ringingAlerts.length, 0);
  assert.equal(tickAfterAdd.effects.length, 0);

  // Earliest upcoming alarm is alm-1 (07:30 today)
  const upcoming = getNextUpcomingAlarm(tickAfterAdd.snapshot.state.alarms, now);
  assert.ok(upcoming);
  assert.equal(upcoming.alarm.id, "alm-1");
  assert.equal(upcoming.nextRingMs, localMs(2026, 4, 15, 7, 30, 0));

  // Edit alm-1 to 08:45 with weekdays [1, 3, 5]
  const editRes = engine.dispatch(
    { type: "updateAlarm", id: "alm-1", hour: 8, minute: 45, label: "Gym", weekdays: [5, 1, 3] },
    now + 60_000,
  );
  const edited = editRes.snapshot.state.alarms[0];
  assert.equal(edited.hour, 8);
  assert.equal(edited.minute, 45);
  assert.equal(edited.label, "Gym");
  assert.deepEqual(edited.weekdays, [1, 3, 5]);
  assert.equal(editRes.effects.some((e) => e.type === "persistState"), true);

  // Disable alm-1 -> next ring is null, earliest upcoming becomes alm-2
  const toggleOff = engine.dispatch({ type: "toggleAlarm", id: "alm-1" }, now + 120_000);
  assert.equal(toggleOff.snapshot.state.alarms[0].enabled, false);
  assert.equal(computeNextAlarmRingMs(toggleOff.snapshot.state.alarms[0], now + 120_000), null);
  assert.equal(formatNextRingPreview(toggleOff.snapshot.state.alarms[0], now + 120_000, true), null);
  assert.equal(getNextUpcomingAlarm(toggleOff.snapshot.state.alarms, now + 120_000).alarm.id, "alm-2");

  // Delete alm-2
  const delRes = engine.dispatch({ type: "deleteAlarm", id: "alm-2" }, now + 180_000);
  assert.equal(delRes.snapshot.state.alarms.length, 1);
  assert.equal(delRes.snapshot.state.alarms[0].id, "alm-1");

  // Reject invalid hour/minute
  const badAdd = engine.dispatch({ type: "addAlarm", hour: 25, minute: 0 }, now + 240_000);
  assert.equal(badAdd.snapshot.state.alarms.length, 1);
  assert.equal(badAdd.effects.length, 0);
});

test("one-shot alarms auto-disable after ringing and repeating alarms wrap cleanly across midnight and week boundaries", () => {
  // Wednesday 2026-04-15 06:50
  const start = localMs(2026, 4, 15, 6, 50, 0);
  const engine = createClockEngine({ nowMs: start });

  engine.dispatch(
    { type: "addAlarm", id: "one-shot", hour: 7, minute: 0, label: "Dentist", weekdays: [] },
    start,
  );
  engine.dispatch(
    {
      type: "addAlarm",
      id: "mwf",
      hour: 7,
      minute: 0,
      label: "Standup",
      weekdays: [1, 3, 5], // Mon, Wed, Fri
    },
    start,
  );

  // Tick at 06:59:59 -> nothing rings yet
  const before = engine.tick(localMs(2026, 4, 15, 6, 59, 59));
  assert.equal(before.snapshot.ringingAlerts.length, 0);

  // Tick at Wed 07:00:00 -> both ring; one-shot auto-disables, repeating stays enabled
  const wedRing = engine.tick(localMs(2026, 4, 15, 7, 0, 0));
  assert.equal(wedRing.snapshot.ringingAlerts.length, 2);

  const oneShotState = wedRing.snapshot.state.alarms.find((a) => a.id === "one-shot");
  const mwfState = wedRing.snapshot.state.alarms.find((a) => a.id === "mwf");
  assert.equal(oneShotState.enabled, false);
  assert.equal(mwfState.enabled, true);

  const notifEffects = wedRing.effects.filter((e) => e.type === "showNotification");
  assert.equal(notifEffects.length, 2);
  assert.deepEqual(notifEffects[0].actions, [
    { id: "snooze", label: "Snooze" },
    { id: "dismiss", label: "Dismiss" },
  ]);
  const audioEffect = wedRing.effects.find((e) => e.type === "syncAudio");
  assert.ok(audioEffect);
  assert.equal(audioEffect.playing, true);
  assert.equal(audioEffect.mode, "loop");

  // Dismiss both alerts
  const dismissAll = engine.dispatch({ type: "dismissAllAlerts" }, localMs(2026, 4, 15, 7, 0, 15));
  assert.equal(dismissAll.snapshot.ringingAlerts.length, 0);

  // Tick again at Wed 07:00:30 -> must NOT double-fire
  const noDouble = engine.tick(localMs(2026, 4, 15, 7, 0, 30));
  assert.equal(noDouble.snapshot.ringingAlerts.length, 0);

  // Next ring for MWF on Wed 07:00:30 is Friday 2026-04-17 07:00
  const mwfAfterWed = noDouble.snapshot.state.alarms.find((a) => a.id === "mwf");
  assert.equal(
    computeNextAlarmRingMs(mwfAfterWed, localMs(2026, 4, 15, 7, 0, 30)),
    localMs(2026, 4, 17, 7, 0, 0),
  );
  const previewFri = formatNextRingPreview(mwfAfterWed, localMs(2026, 4, 15, 7, 0, 30), true);
  assert.equal(previewFri.scheduleLabel, "Fri 07:00");

  // Thursday 07:00 -> neither one-shot (auto-disabled) nor MWF rings
  const thuTick = engine.tick(localMs(2026, 4, 16, 7, 0, 0));
  assert.equal(thuTick.snapshot.ringingAlerts.length, 0);

  // Friday 07:00 -> MWF rings
  const friRing = engine.tick(localMs(2026, 4, 17, 7, 0, 0));
  assert.equal(friRing.snapshot.ringingAlerts.length, 1);
  assert.equal(friRing.snapshot.ringingAlerts[0].sourceId, "mwf");
  engine.dispatch({ type: "dismissAllAlerts" }, localMs(2026, 4, 17, 7, 0, 20));

  // After Friday, next ring wraps over weekend to Monday 2026-04-20 07:00
  const mwfAfterFri = engine.getSnapshot().state.alarms.find((a) => a.id === "mwf");
  assert.equal(
    computeNextAlarmRingMs(mwfAfterFri, localMs(2026, 4, 17, 7, 0, 20)),
    localMs(2026, 4, 20, 7, 0, 0),
  );
  const previewMon = formatNextRingPreview(mwfAfterFri, localMs(2026, 4, 17, 7, 0, 20), true);
  assert.equal(previewMon.scheduleLabel, "Mon 07:00");

  // Monday 07:00 -> MWF rings again
  const monRing = engine.tick(localMs(2026, 4, 20, 7, 0, 0));
  assert.equal(monRing.snapshot.ringingAlerts.length, 1);
  assert.equal(monRing.snapshot.ringingAlerts[0].sourceId, "mwf");

  // Midnight & year wraparound: Dec 31 23:55 -> alarm at 00:05 Jan 1
  const nye = localMs(2026, 12, 31, 23, 55, 0);
  const midnightEngine = createClockEngine({ nowMs: nye });
  midnightEngine.dispatch({ type: "addAlarm", id: "ny", hour: 0, minute: 5, label: "" }, nye);
  const nyAlarm = midnightEngine.getSnapshot(nye).state.alarms[0];
  assert.equal(computeNextAlarmRingMs(nyAlarm, nye), localMs(2027, 1, 1, 0, 5, 0));
  const nyPreview = formatNextRingPreview(nyAlarm, nye, true);
  assert.equal(nyPreview.relativeLabel, "In 10m");
  assert.equal(nyPreview.scheduleLabel, "Tomorrow 00:05");

  const nyRing = midnightEngine.tick(localMs(2027, 1, 1, 0, 5, 0));
  assert.equal(nyRing.snapshot.ringingAlerts.length, 1);
  // Unlabeled alarm uses formatted time as alert label
  assert.equal(nyRing.snapshot.ringingAlerts[0].label, "00:05");
  assert.equal(nyRing.snapshot.state.alarms[0].enabled, false);
});

test("snooze re-rings one-shot and repeating alarms, supports cancel snooze, and enforces safety auto-stop", () => {
  const start = localMs(2026, 4, 15, 6, 55, 0);
  const engine = createClockEngine({
    nowMs: start,
    rawSettings: {
      snoozeDurationMinutes: 7,
      alarmAutoStopMinutes: 3,
    },
  });

  engine.dispatch(
    { type: "addAlarm", id: "wake", hour: 7, minute: 0, label: "Morning", weekdays: [] },
    start,
  );

  // Ring at 07:00
  const ring1 = engine.tick(localMs(2026, 4, 15, 7, 0, 0));
  assert.equal(ring1.snapshot.ringingAlerts.length, 1);
  assert.equal(ring1.snapshot.state.alarms[0].enabled, false);
  const alert1Id = ring1.snapshot.ringingAlerts[0].id;

  // Snooze at 07:00:30 via shared Alert Engine action -> snooze until 07:07:30
  const snoozeTime = localMs(2026, 4, 15, 7, 0, 30);
  const snooze1 = engine.dispatch(
    { type: "handleAlertAction", alertId: alert1Id, action: "snooze" },
    snoozeTime,
  );
  assert.equal(snooze1.snapshot.ringingAlerts.length, 0);
  assert.equal(snooze1.snapshot.hasActiveWork, true);
  assert.equal(snooze1.snapshot.state.alarms[0].snoozeUntilMs, snoozeTime + 7 * 60_000);
  assert.equal(
    snooze1.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );

  // Next ring preview reflects active snooze
  const snoozePreview = formatNextRingPreview(snooze1.snapshot.state.alarms[0], snoozeTime, true);
  assert.ok(snoozePreview);
  assert.equal(snoozePreview.isSnoozed, true);
  assert.equal(snoozePreview.relativeLabel, "In 7m");
  assert.ok(snoozePreview.summary.indexOf("Snoozed") !== -1);

  // Re-rings at 07:07:30 even though one-shot alarm auto-disabled
  const ring2 = engine.tick(snoozeTime + 7 * 60_000);
  assert.equal(ring2.snapshot.ringingAlerts.length, 1);
  assert.equal(ring2.snapshot.state.alarms[0].snoozeUntilMs, null);
  assert.equal(ring2.snapshot.ringingAlerts[0].autoStopAtMs, snoozeTime + 7 * 60_000 + 3 * 60_000);

  // Snooze again via direct snoozeAlarm command
  const snooze2Time = snoozeTime + 7 * 60_000 + 10_000;
  const snooze2 = engine.dispatch({ type: "snoozeAlarm", id: "wake" }, snooze2Time);
  assert.equal(snooze2.snapshot.ringingAlerts.length, 0);
  assert.equal(snooze2.snapshot.state.alarms[0].snoozeUntilMs, snooze2Time + 7 * 60_000);
  assert.equal(
    snooze2.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );

  // Cancel snooze -> snoozeUntilMs cleared, hasActiveWork false, does not ring at snooze expiry
  const cancelRes = engine.dispatch({ type: "cancelAlarmSnooze", id: "wake" }, snooze2Time + 5_000);
  assert.equal(cancelRes.snapshot.state.alarms[0].snoozeUntilMs, null);
  assert.equal(cancelRes.snapshot.hasActiveWork, false);
  const afterCancelled = engine.tick(snooze2Time + 7 * 60_000 + 1_000);
  assert.equal(afterCancelled.snapshot.ringingAlerts.length, 0);

  // Test safety auto-stop (3 minutes): add alarm for 08:00, ring at 08:00, auto-stops at 08:03
  engine.dispatch(
    { type: "addAlarm", id: "autostop", hour: 8, minute: 0, label: "Meeting" },
    localMs(2026, 4, 15, 7, 50, 0),
  );
  const ringAuto = engine.tick(localMs(2026, 4, 15, 8, 0, 0));
  assert.equal(ringAuto.snapshot.ringingAlerts.length, 1);
  const autoAlertId = ringAuto.snapshot.ringingAlerts[0].id;

  // Still ringing at 08:02:59
  const stillRinging = engine.tick(localMs(2026, 4, 15, 8, 2, 59));
  assert.equal(stillRinging.snapshot.ringingAlerts.length, 1);

  // Auto-stops at 08:03:00
  const stopped = engine.tick(localMs(2026, 4, 15, 8, 3, 0));
  assert.equal(stopped.snapshot.ringingAlerts.length, 0);
  assert.equal(
    stopped.effects.some((e) => e.type === "dismissNotification" && e.alertId === autoAlertId),
    true,
  );
  assert.equal(
    stopped.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );
});

test("missed-alarm grace window rings on brief wake delay and emits Missed alarm notice when older", () => {
  const start = localMs(2026, 4, 15, 6, 30, 0);

  // Case 1: Wake 4m30s late (within default 5m grace) -> rings with full 5m auto-stop from wake time
  const engGrace = createClockEngine({ nowMs: start });
  engGrace.dispatch(
    { type: "addAlarm", id: "wake-grace", hour: 7, minute: 0, label: "Standup", weekdays: [] },
    start,
  );
  const wakeAt = localMs(2026, 4, 15, 7, 4, 30);
  const wakeRes = engGrace.tick(wakeAt);
  assert.equal(wakeRes.snapshot.ringingAlerts.length, 1);
  assert.equal(wakeRes.snapshot.ringingAlerts[0].startedAtMs, wakeAt);
  assert.equal(wakeRes.snapshot.ringingAlerts[0].autoStopAtMs, wakeAt + 5 * 60_000);
  assert.equal(wakeRes.snapshot.state.alarms[0].enabled, false);
  assert.equal(
    wakeRes.effects.some((e) => e.type === "syncAudio" && e.playing === true),
    true,
  );

  // Case 2: Wake 5m01s late (past 5m grace) -> skipped + Missed alarm notification (one-shot disables, repeating stays enabled)
  const engMissed = createClockEngine({ nowMs: start });
  engMissed.dispatch(
    { type: "addAlarm", id: "one", hour: 7, minute: 0, label: "Train", weekdays: [] },
    start,
  );
  engMissed.dispatch(
    { type: "addAlarm", id: "daily", hour: 7, minute: 0, label: "Meds", weekdays: [0, 1, 2, 3, 4, 5, 6] },
    start,
  );
  const missedRes = engMissed.tick(localMs(2026, 4, 15, 7, 5, 1));
  assert.equal(missedRes.snapshot.ringingAlerts.length, 0);
  assert.equal(
    missedRes.effects.some((e) => e.type === "syncAudio" && e.playing === true),
    false,
  );
  const missedNotifs = missedRes.effects.filter(
    (e) => e.type === "showNotification" && e.title === "Missed alarm",
  );
  assert.equal(missedNotifs.length, 2);
  assert.equal(missedNotifs[0].body, "Train (07:00)");
  assert.deepEqual(missedNotifs[0].actions, []);
  assert.equal(missedNotifs[1].body, "Meds (07:00)");
  assert.equal(missedRes.snapshot.state.alarms.find((a) => a.id === "one").enabled, false);
  assert.equal(missedRes.snapshot.state.alarms.find((a) => a.id === "daily").enabled, true);

  // Subsequent tick must NOT re-emit missed alarm notices
  const nextTick = engMissed.tick(localMs(2026, 4, 15, 7, 6, 0));
  assert.equal(nextTick.effects.length, 0);

  // Case 3: Sleep across midnight (23:58 alarm, wake at 00:02 = 4m late -> rings; wake at 00:15 = 17m late -> missed)
  const nightStart = localMs(2026, 4, 15, 23, 30, 0);
  const engMidRing = createClockEngine({ nowMs: nightStart });
  engMidRing.dispatch({ type: "addAlarm", id: "mid-1", hour: 23, minute: 58, label: "Backup" }, nightStart);
  const midRingRes = engMidRing.tick(localMs(2026, 4, 16, 0, 2, 0));
  assert.equal(midRingRes.snapshot.ringingAlerts.length, 1);

  const engMidMiss = createClockEngine({ nowMs: nightStart });
  engMidMiss.dispatch({ type: "addAlarm", id: "mid-2", hour: 23, minute: 58, label: "Backup" }, nightStart);
  const midMissRes = engMidMiss.tick(localMs(2026, 4, 16, 0, 15, 0));
  assert.equal(midMissRes.snapshot.ringingAlerts.length, 0);
  assert.equal(
    midMissRes.effects.some((e) => e.type === "showNotification" && e.title === "Missed alarm"),
    true,
  );

  // Case 4: Custom grace window (15m rings at 12m late; 0m skips at 1m late)
  const engCustomGrace = createClockEngine({
    nowMs: start,
    rawSettings: { missedAlarmGraceMinutes: 15 },
  });
  engCustomGrace.dispatch({ type: "addAlarm", id: "g15", hour: 7, minute: 0, label: "Late wake" }, start);
  const g15Res = engCustomGrace.tick(localMs(2026, 4, 15, 7, 12, 0));
  assert.equal(g15Res.snapshot.ringingAlerts.length, 1);

  const engZeroGrace = createClockEngine({
    nowMs: start,
    rawSettings: { missedAlarmGraceMinutes: 0 },
  });
  engZeroGrace.dispatch({ type: "addAlarm", id: "g0", hour: 7, minute: 0, label: "Strict" }, start);
  const g0Res = engZeroGrace.tick(localMs(2026, 4, 15, 7, 1, 0));
  assert.equal(g0Res.snapshot.ringingAlerts.length, 0);
  assert.equal(
    g0Res.effects.some((e) => e.type === "showNotification" && e.title === "Missed alarm"),
    true,
  );
});

test("alarms bypass Do Not Disturb by default and respect alarmBypassDnd when disabled", () => {
  const start = localMs(2026, 4, 15, 6, 55, 0);

  // Default: alarmBypassDnd = true -> critical urgency + audio playback even when DND is active
  const engBypass = createClockEngine({ nowMs: start });
  engBypass.dispatch({ type: "setDndState", enabled: true }, start);
  engBypass.dispatch({ type: "addAlarm", id: "a1", hour: 7, minute: 0, label: "Flight" }, start);

  const ringBypass = engBypass.tick(localMs(2026, 4, 15, 7, 0, 0));
  assert.equal(ringBypass.snapshot.ringingAlerts.length, 1);
  const notifBypass = ringBypass.effects.find((e) => e.type === "showNotification");
  assert.ok(notifBypass);
  assert.equal(notifBypass.urgency, "critical");
  const audioBypass = ringBypass.effects.find((e) => e.type === "syncAudio");
  assert.ok(audioBypass);
  assert.equal(audioBypass.playing, true);
  assert.equal(audioBypass.mode, "loop");

  // Disabled: alarmBypassDnd = false -> downgraded to normal urgency + no audio while DND is active
  const engRespect = createClockEngine({
    nowMs: start,
    rawSettings: { alarmBypassDnd: false },
  });
  engRespect.dispatch({ type: "setDndState", enabled: true }, start);
  engRespect.dispatch({ type: "addAlarm", id: "a2", hour: 7, minute: 0, label: "Reminder" }, start);

  const ringRespect = engRespect.tick(localMs(2026, 4, 15, 7, 0, 0));
  assert.equal(ringRespect.snapshot.ringingAlerts.length, 1);
  const notifRespect = ringRespect.effects.find((e) => e.type === "showNotification");
  assert.ok(notifRespect);
  assert.equal(notifRespect.urgency, "normal");
  assert.equal(
    ringRespect.effects.some((e) => e.type === "syncAudio" && e.playing === true),
    false,
  );
});

test("restart hydration reconciles due alarms within grace, missed alarms, pending snoozes, and stale ringing alerts", () => {
  const start = localMs(2026, 4, 15, 6, 50, 0);
  const engineA = createClockEngine({ nowMs: start });

  // Alarm 1: due at 07:00 (will be within grace on restart at 07:03)
  engineA.dispatch(
    { type: "addAlarm", id: "due-grace", hour: 7, minute: 0, label: "Coffee", weekdays: [] },
    start,
  );
  // Alarm 2: due at 06:52 (will be missed on restart at 07:03 -> 11m late > 5m grace)
  engineA.dispatch(
    { type: "addAlarm", id: "due-missed", hour: 6, minute: 52, label: "Stretch", weekdays: [1, 2, 3, 4, 5] },
    start,
  );
  // Alarm 3: snoozed until 07:10 (still pending on restart at 07:03)
  engineA.dispatch(
    { type: "addAlarm", id: "snoozed", hour: 6, minute: 51, label: "Pill", weekdays: [] },
    start,
  );
  const ringSnooze = engineA.tick(localMs(2026, 4, 15, 6, 51, 0));
  engineA.dispatch(
    { type: "handleAlertAction", alertId: ringSnooze.snapshot.ringingAlerts[0].id, action: "snooze" },
    localMs(2026, 4, 15, 6, 51, 30), // snooze until 07:01:30... wait: use 10m -> 07:01:30
  );
  // Actually set snooze duration to 20m or snooze at 07:00 so snooze is still in future at 07:03;
  // here at 07:03, 07:01:30 is 1m30s past -> within grace! Let's also test a future snooze separately.
  const saved = JSON.parse(JSON.stringify(engineA.serializeState()));

  // Restart at 07:03:00
  const restartAt = localMs(2026, 4, 15, 7, 3, 0);
  const engineB = createClockEngine({ nowMs: restartAt });
  const hydrated = engineB.hydrateState(saved, restartAt);

  // due-grace (07:00, 3m late) AND snoozed (07:01:30, 1m30s late) both ring once (no duplicate notifications!)
  assert.equal(hydrated.snapshot.ringingAlerts.length, 2);
  const alertNotifs = hydrated.effects.filter(
    (e) => e.type === "showNotification" && e.title === "Alarm",
  );
  assert.equal(alertNotifs.length, 2);
  assert.equal(
    hydrated.effects.some((e) => e.type === "syncAudio" && e.playing === true),
    true,
  );

  // due-missed (06:52, 11m late) emits exactly 1 Missed alarm notification and stays enabled (repeating)
  const missedNotifs = hydrated.effects.filter(
    (e) => e.type === "showNotification" && e.title === "Missed alarm",
  );
  assert.equal(missedNotifs.length, 1);
  assert.equal(missedNotifs[0].body, "Stretch (06:52)");
  assert.equal(hydrated.snapshot.state.alarms.find((a) => a.id === "due-missed").enabled, true);
  assert.equal(hydrated.snapshot.state.alarms.find((a) => a.id === "due-grace").enabled, false);

  // Restart with a future snooze preserved -> rings when snooze time arrives
  const snoozeBase = localMs(2026, 4, 15, 8, 0, 0);
  const engSnoozeA = createClockEngine({ nowMs: snoozeBase, rawSettings: { snoozeDurationMinutes: 10 } });
  engSnoozeA.dispatch({ type: "addAlarm", id: "s1", hour: 8, minute: 1, label: "Standup" }, snoozeBase);
  const sRing = engSnoozeA.tick(localMs(2026, 4, 15, 8, 1, 0));
  engSnoozeA.dispatch(
    { type: "handleAlertAction", alertId: sRing.snapshot.ringingAlerts[0].id, action: "snooze" },
    localMs(2026, 4, 15, 8, 1, 15),
  );
  const snoozeSaved = JSON.parse(JSON.stringify(engSnoozeA.serializeState()));

  const engSnoozeB = createClockEngine({ nowMs: localMs(2026, 4, 15, 8, 5, 0) });
  const hydSnooze = engSnoozeB.hydrateState(snoozeSaved, localMs(2026, 4, 15, 8, 5, 0));
  assert.equal(hydSnooze.snapshot.ringingAlerts.length, 0);
  assert.equal(hydSnooze.snapshot.hasActiveWork, true);
  assert.equal(hydSnooze.snapshot.state.alarms[0].snoozeUntilMs, localMs(2026, 4, 15, 8, 11, 15));

  const reRing = engSnoozeB.tick(localMs(2026, 4, 15, 8, 11, 15));
  assert.equal(reRing.snapshot.ringingAlerts.length, 1);
  assert.equal(reRing.snapshot.ringingAlerts[0].sourceId, "s1");

  // Restart hours later after a snooze was missed -> emits Missed alarm and does NOT ring
  const engSnoozeLate = createClockEngine({ nowMs: localMs(2026, 4, 15, 10, 0, 0) });
  const hydLate = engSnoozeLate.hydrateState(snoozeSaved, localMs(2026, 4, 15, 10, 0, 0));
  assert.equal(hydLate.snapshot.ringingAlerts.length, 0);
  assert.equal(hydLate.snapshot.state.alarms[0].snoozeUntilMs, null);
  assert.equal(
    hydLate.effects.some((e) => e.type === "showNotification" && e.title === "Missed alarm"),
    true,
  );
});

test("mutating or deleting a ringing alarm syncs the Alert Engine, and multi-day sleep misses one-shot alarms", () => {
  const start = localMs(2026, 4, 15, 6, 50, 0);
  const engine = createClockEngine({ nowMs: start });

  engine.dispatch(
    { type: "addAlarm", id: "rep-1", hour: 7, minute: 0, label: "Morning", weekdays: [1, 2, 3, 4, 5] },
    start,
  );
  const ringRes = engine.tick(localMs(2026, 4, 15, 7, 0, 0));
  assert.equal(ringRes.snapshot.ringingAlerts.length, 1);
  const alertId = ringRes.snapshot.ringingAlerts[0].id;

  // Disabling a ringing alarm dismisses its alert and stops audio
  const disableRes = engine.dispatch({ type: "toggleAlarm", id: "rep-1", enabled: false }, localMs(2026, 4, 15, 7, 0, 10));
  assert.equal(disableRes.snapshot.ringingAlerts.length, 0);
  assert.equal(
    disableRes.effects.some((e) => e.type === "dismissNotification" && e.alertId === alertId),
    true,
  );
  assert.equal(
    disableRes.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );

  // Deleting a ringing alarm dismisses its alert and stops audio
  engine.dispatch({ type: "addAlarm", id: "del-ring", hour: 7, minute: 5, label: "Temp" }, localMs(2026, 4, 15, 7, 1, 0));
  const ring2 = engine.tick(localMs(2026, 4, 15, 7, 5, 0));
  assert.equal(ring2.snapshot.ringingAlerts.length, 1);
  const alert2Id = ring2.snapshot.ringingAlerts[0].id;
  const delRes = engine.dispatch({ type: "deleteAlarm", id: "del-ring" }, localMs(2026, 4, 15, 7, 5, 5));
  assert.equal(delRes.snapshot.ringingAlerts.length, 0);
  assert.equal(
    delRes.effects.some((e) => e.type === "dismissNotification" && e.alertId === alert2Id),
    true,
  );
  assert.equal(
    delRes.effects.some((e) => e.type === "syncAudio" && e.playing === false),
    true,
  );

  // Multi-day sleep on a one-shot alarm set for Apr 15 07:00, waking Apr 18 07:02 -> missed, NOT ringing!
  const engMultiDay = createClockEngine({ nowMs: localMs(2026, 4, 15, 6, 0, 0) });
  engMultiDay.dispatch(
    { type: "addAlarm", id: "once-old", hour: 7, minute: 0, label: "Flight", weekdays: [] },
    localMs(2026, 4, 15, 6, 0, 0),
  );
  const wakeDaysLater = engMultiDay.tick(localMs(2026, 4, 18, 7, 2, 0));
  assert.equal(wakeDaysLater.snapshot.ringingAlerts.length, 0);
  assert.equal(wakeDaysLater.snapshot.state.alarms[0].enabled, false);
  assert.equal(
    wakeDaysLater.effects.some((e) => e.type === "showNotification" && e.title === "Missed alarm"),
    true,
  );
});
