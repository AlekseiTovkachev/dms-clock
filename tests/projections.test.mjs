import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine, quickItems } from "../engine/engine.mjs";

const BASE_NOW = Date.UTC(2025, 11, 18, 17, 5, 30); // 2025-12-18T17:05:30Z

test("fallback projection renders local clock and saved world clocks with 12h/24h and tab visibility fallback", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });

  // Empty state -> local clock fallback
  const emptyProj = engine.getSurfaceProjection(BASE_NOW, true, {
    localOffsetMinutes: 0,
    localTimezoneAbbr: "UTC",
  });

  assert.equal(emptyProj.kind, "worldClock");
  assert.equal(emptyProj.targetSubTab, "worldClock");
  assert.equal(emptyProj.icon, "schedule");
  assert.equal(emptyProj.title, "Local Time");
  assert.equal(emptyProj.primaryText, "17:05");
  assert.equal(emptyProj.compactText, "17:05");
  assert.equal(emptyProj.subtitle, "Thu, Dec 18 · UTC");
  assert.equal(emptyProj.isRinging, false);
  assert.equal(emptyProj.isActive, false);
  assert.equal(emptyProj.isPaused, false);
  assert.equal(emptyProj.progress, -1);
  assert.equal(emptyProj.alertId, null);
  assert.equal(emptyProj.timerId, null);
  assert.equal(emptyProj.alarmId, null);
  assert.deepEqual(emptyProj.worldClocks, []);
  assert.equal(emptyProj.localClock.displayTime, "17:05:30");

  // Add saved world clocks and test 12h formatting
  engine.dispatch(
    {
      type: "addWorldClock",
      city: {
        id: "tokyo",
        city: "Tokyo",
        country: "Japan",
        iana: "Asia/Tokyo",
        offsetMinutes: 540,
        abbr: "JST",
      },
    },
    BASE_NOW,
  );
  engine.dispatch(
    {
      type: "addWorldClock",
      city: {
        id: "new-york",
        city: "New York",
        country: "United States",
        iana: "America/New_York",
        offsetMinutes: -300,
        abbr: "EST",
      },
    },
    BASE_NOW,
  );

  const worldProj12 = engine.getSurfaceProjection(BASE_NOW, false, {
    localOffsetMinutes: 0,
    localTimezoneAbbr: "UTC",
  });

  assert.equal(worldProj12.kind, "worldClock");
  assert.equal(worldProj12.targetSubTab, "worldClock");
  assert.equal(worldProj12.icon, "public");
  assert.equal(worldProj12.title, "World Clock");
  assert.equal(worldProj12.primaryText, "5:05 PM");
  assert.equal(worldProj12.compactText, "5:05 PM");
  assert.equal(worldProj12.worldClocks.length, 2);
  assert.equal(worldProj12.worldClocks[0].city, "Tokyo");
  assert.equal(worldProj12.worldClocks[0].displayTime, "2:05 AM");
  assert.equal(worldProj12.worldClocks[0].dayDeltaLabel, "Tomorrow");
  assert.equal(worldProj12.worldClocks[1].city, "New York");
  assert.equal(worldProj12.worldClocks[1].displayTime, "12:05 PM");
  assert.equal(worldProj12.worldClocks[1].dayDeltaLabel, "Today");

  // Settings timeFormatOverride="24h" overrides system 12h, and hidden worldClock tab falls back to "alarm"
  engine.updateSettings({ timeFormatOverride: "24h", showWorldClockTab: false }, BASE_NOW);
  const overridden = engine.getSurfaceProjection(BASE_NOW, false, {
    localOffsetMinutes: 0,
    localTimezoneAbbr: "UTC",
  });
  assert.equal(overridden.primaryText, "17:05");
  assert.equal(overridden.worldClocks[0].displayTime, "02:05");
  assert.equal(overridden.targetSubTab, "alarm");
});

test("next upcoming alarm takes priority over world clocks fallback and handles snoozed alarms", () => {
  // Use local time constructor so alarm scheduling aligns deterministically with local timezone
  const localNow = new Date(2025, 11, 18, 10, 0, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: localNow });

  engine.dispatch(
    {
      type: "addWorldClock",
      city: {
        id: "tokyo",
        city: "Tokyo",
        country: "Japan",
        iana: "Asia/Tokyo",
        offsetMinutes: 540,
        abbr: "JST",
      },
    },
    localNow,
  );

  // Disabled alarm should NOT override world clock fallback
  engine.dispatch(
    { type: "addAlarm", id: "alm-off", hour: 11, minute: 0, label: "Off", enabled: false },
    localNow,
  );
  assert.equal(engine.getSurfaceProjection(localNow, true).kind, "worldClock");

  // Two enabled alarms: 14:30 and 11:15 -> 11:15 wins
  engine.dispatch(
    { type: "addAlarm", id: "alm-late", hour: 14, minute: 30, label: "Afternoon", enabled: true },
    localNow,
  );
  engine.dispatch(
    { type: "addAlarm", id: "alm-early", hour: 11, minute: 15, label: "Standup", enabled: true },
    localNow,
  );

  const proj24 = engine.getSurfaceProjection(localNow, true);
  assert.equal(proj24.kind, "alarm");
  assert.equal(proj24.targetSubTab, "alarm");
  assert.equal(proj24.icon, "alarm");
  assert.equal(proj24.alarmId, "alm-early");
  assert.equal(proj24.alarmIsSnoozed, false);
  assert.equal(proj24.title, "Standup");
  assert.equal(proj24.primaryText, "11:15");
  assert.equal(proj24.compactText, "11:15");
  assert.equal(proj24.isRinging, false);
  assert.equal(proj24.isActive, false);
  assert.ok(proj24.subtitle.indexOf("11:15") !== -1);
  assert.ok(proj24.nextRingMs !== null && proj24.nextRingMs > localNow);

  const proj12 = engine.getSurfaceProjection(localNow, false);
  assert.equal(proj12.primaryText, "11:15 AM");
  assert.equal(proj12.compactText, "11:15 AM");

  // Snoozed alarm earlier than 11:15 takes priority and marks isActive=true + snooze icon
  const atLate = new Date(2025, 11, 18, 11, 15, 0, 0).getTime();
  engine.tick(atLate);
  engine.dispatch({ type: "snoozeAlarm", id: "alm-early", durationMinutes: 10 }, atLate);

  const snoozedProj = engine.getSurfaceProjection(atLate + 60_000, true);
  assert.equal(snoozedProj.kind, "alarm");
  assert.equal(snoozedProj.alarmId, "alm-early");
  assert.equal(snoozedProj.alarmIsSnoozed, true);
  assert.equal(snoozedProj.icon, "snooze");
  assert.equal(snoozedProj.isActive, true);
  assert.equal(snoozedProj.primaryText, "11:25");
  assert.ok(snoozedProj.subtitle.indexOf("Snoozed") !== -1);
});

test("running stopwatch takes priority over upcoming alarm, and paused stopwatch falls through", () => {
  const localNow = new Date(2025, 11, 18, 10, 0, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: localNow });

  engine.dispatch(
    { type: "addAlarm", id: "alm-1", hour: 12, minute: 0, label: "Lunch", enabled: true },
    localNow,
  );
  engine.dispatch({ type: "stopwatchStart" }, localNow);

  const at83s = localNow + 83_450;
  const swProj = engine.getSurfaceProjection(at83s, true);
  assert.equal(swProj.kind, "stopwatch");
  assert.equal(swProj.targetSubTab, "stopwatch");
  assert.equal(swProj.icon, "timer");
  assert.equal(swProj.title, "Stopwatch");
  assert.equal(swProj.primaryText, "01:23.45");
  assert.equal(swProj.compactText, "01:23");
  assert.equal(swProj.subtitle, "Running");
  assert.equal(swProj.isActive, true);
  assert.equal(swProj.isRinging, false);
  assert.equal(swProj.elapsedMs, 83_450);
  assert.equal(swProj.stopwatchLapCount, 0);

  // Record a lap and verify subtitle + lapCount
  engine.dispatch({ type: "stopwatchLap" }, at83s);
  const swWithLap = engine.getSurfaceProjection(at83s + 1000, true);
  assert.equal(swWithLap.stopwatchLapCount, 1);
  assert.equal(swWithLap.subtitle, "Running · 1 lap");

  engine.dispatch({ type: "stopwatchLap" }, at83s + 2000);
  const swWith2Laps = engine.getSurfaceProjection(at83s + 2500, true);
  assert.equal(swWith2Laps.stopwatchLapCount, 2);
  assert.equal(swWith2Laps.subtitle, "Running · 2 laps");

  // Pausing stopwatch falls through to the upcoming alarm
  engine.dispatch({ type: "stopwatchPause" }, at83s + 3000);
  const afterPause = engine.getSurfaceProjection(at83s + 3000, true);
  assert.equal(afterPause.kind, "alarm");
  assert.equal(afterPause.alarmId, "alm-1");
});

test("active Pomodoro takes priority over running stopwatch and falls through when paused", () => {
  const localNow = new Date(2025, 11, 18, 10, 0, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: localNow });

  engine.dispatch({ type: "stopwatchStart" }, localNow);
  engine.dispatch({ type: "pomodoroStart" }, localNow);

  const at5m = localNow + 5 * 60_000;
  const pomoProj = engine.getSurfaceProjection(at5m, true);
  assert.equal(pomoProj.kind, "pomodoro");
  assert.equal(pomoProj.targetSubTab, "pomodoro");
  assert.equal(pomoProj.icon, "self_improvement");
  assert.equal(pomoProj.title, "Work");
  assert.equal(pomoProj.primaryText, "20:00");
  assert.equal(pomoProj.compactText, "20:00");
  assert.equal(pomoProj.subtitle, "Session 1 of 4");
  assert.equal(pomoProj.pomodoroPhase, "work");
  assert.equal(pomoProj.pomodoroPhaseLabel, "Work");
  assert.equal(pomoProj.pomodoroSessionNumber, 1);
  assert.equal(pomoProj.pomodoroSessionsPerCycle, 4);
  assert.equal(pomoProj.remainingMs, 20 * 60_000);
  assert.equal(pomoProj.progress, 0.8);
  assert.equal(pomoProj.isActive, true);
  assert.equal(pomoProj.isPaused, false);

  // Hidden pomodoro tab falls back targetSubTab safely to "alarm"
  engine.updateSettings({ showPomodoroTab: false }, at5m);
  assert.equal(engine.getSurfaceProjection(at5m, true).targetSubTab, "alarm");
  engine.updateSettings({ showPomodoroTab: true }, at5m);

  // Pausing Pomodoro lets running stopwatch win
  engine.dispatch({ type: "pomodoroPause" }, at5m);
  const afterPomoPause = engine.getSurfaceProjection(at5m + 1000, true);
  assert.equal(afterPomoPause.kind, "stopwatch");
});

test("shortest running timer beats active Pomodoro, breaks ties deterministically, and ignores paused timers", () => {
  const localNow = new Date(2025, 11, 18, 10, 0, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: localNow });

  engine.dispatch({ type: "pomodoroStart" }, localNow);
  engine.dispatch(
    { type: "startTimer", id: "tmr-long", durationMs: 10 * 60_000, label: "Pasta" },
    localNow,
  );
  engine.dispatch(
    { type: "startTimer", id: "tmr-short", durationMs: 3 * 60_000, label: "Tea" },
    localNow,
  );
  engine.dispatch(
    { type: "startTimer", id: "tmr-paused", durationMs: 60_000, label: "Paused" },
    localNow,
  );
  engine.dispatch({ type: "pauseTimer", id: "tmr-paused" }, localNow + 5_000);

  const checkAt = localNow + 30_000;
  const proj = engine.getSurfaceProjection(checkAt, true);
  assert.equal(proj.kind, "timer");
  assert.equal(proj.targetSubTab, "timer");
  assert.equal(proj.icon, "hourglass_bottom");
  assert.equal(proj.timerId, "tmr-short");
  assert.equal(proj.runningTimerCount, 2);
  assert.equal(proj.title, "Tea");
  assert.equal(proj.primaryText, "02:30");
  assert.equal(proj.compactText, "02:30");
  assert.equal(proj.subtitle, "Running · +1 more");
  assert.equal(proj.remainingMs, 150_000);
  assert.equal(proj.isActive, true);
  assert.equal(proj.isPaused, false);
  assert.ok(proj.progress > 0.8 && proj.progress < 0.85);

  // Adding +1 min to tmr-short still leaves it shorter (3:30 vs 9:30); pausing it promotes tmr-long
  engine.dispatch({ type: "pauseTimer", id: "tmr-short" }, checkAt);
  const nextProj = engine.getSurfaceProjection(checkAt, true);
  assert.equal(nextProj.kind, "timer");
  assert.equal(nextProj.timerId, "tmr-long");
  assert.equal(nextProj.runningTimerCount, 1);
  assert.equal(nextProj.title, "Pasta");
  assert.equal(nextProj.subtitle, "Running");

  // Equal remaining time tie-break: deterministic by shorter total duration, then id
  engine.dispatch(
    { type: "startTimer", id: "tmr-tie-b", durationMs: 9 * 60_000 + 30_000, label: "Tie B" },
    checkAt,
  );
  engine.dispatch(
    { type: "startTimer", id: "tmr-tie-a", durationMs: 9 * 60_000 + 30_000, label: "Tie A" },
    checkAt,
  );
  const tieProj = engine.getSurfaceProjection(checkAt, true);
  // tmr-tie-a and tmr-tie-b both have 9:30 remaining & 9:30 duration, while tmr-long has 9:30 remaining & 10:00 duration
  assert.equal(tieProj.timerId, "tmr-tie-a");
  assert.equal(tieProj.runningTimerCount, 3);

  // Pausing all timers falls through to active Pomodoro
  engine.dispatch({ type: "pauseAllTimers" }, checkAt);
  const afterPauseAll = engine.getSurfaceProjection(checkAt, true);
  assert.equal(afterPauseAll.kind, "pomodoro");
});

test("ringing alert beats all other tiers, formats timer overtime, and breaks multi-alert ties deterministically", () => {
  const localNow = new Date(2025, 11, 18, 10, 0, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: localNow });

  // Start a running timer so tier 2 would otherwise be active
  engine.dispatch(
    { type: "startTimer", id: "tmr-running", durationMs: 5 * 60_000, label: "Running" },
    localNow,
  );
  // Start a short timer that expires at +10s
  engine.dispatch(
    { type: "startTimer", id: "tmr-done", durationMs: 10_000, label: "Eggs" },
    localNow,
  );

  // Tick past expiry to +22s (12s overtime)
  const at22s = localNow + 22_000;
  engine.tick(at22s);

  const timerRingProj = engine.getSurfaceProjection(at22s, true);
  assert.equal(timerRingProj.kind, "ringing");
  assert.equal(timerRingProj.targetSubTab, "timer");
  assert.equal(timerRingProj.icon, "notifications_active");
  assert.equal(timerRingProj.alertSourceType, "timer");
  assert.equal(timerRingProj.timerId, "tmr-done");
  assert.equal(timerRingProj.alarmId, null);
  assert.equal(timerRingProj.ringingCount, 1);
  assert.equal(timerRingProj.title, "Eggs");
  assert.equal(timerRingProj.primaryText, "-00:12");
  assert.equal(timerRingProj.compactText, "-00:12");
  assert.equal(timerRingProj.subtitle, "Timer finished");
  assert.equal(timerRingProj.isRinging, true);
  assert.equal(timerRingProj.isActive, true);
  assert.equal(timerRingProj.progress, 1);

  // Overtime disabled -> 00:00 instead of negative overtime
  engine.updateSettings({ timerOvertimeEnabled: false }, at22s);
  const noOvertimeProj = engine.getSurfaceProjection(at22s, true);
  assert.equal(noOvertimeProj.primaryText, "00:00");
  assert.equal(noOvertimeProj.compactText, "00:00");
  engine.updateSettings({ timerOvertimeEnabled: true }, at22s);

  // Add a Pomodoro alert AND an Alarm alert simultaneously -> Alarm takes priority over Timer & Pomodoro
  engine.dispatch(
    {
      type: "enqueueAlert",
      id: "alert-pomo",
      sourceType: "pomodoro",
      sourceId: "pomodoro",
      label: "Work complete — Short Break next",
      startedAtMs: at22s - 5_000,
    },
    at22s,
  );
  engine.dispatch(
    { type: "addAlarm", id: "alm-ring", hour: 10, minute: 1, label: "Wake up", enabled: true },
    localNow,
  );
  engine.dispatch(
    {
      type: "enqueueAlert",
      id: "alert-alarm",
      sourceType: "alarm",
      sourceId: "alm-ring",
      label: "Wake up",
      startedAtMs: at22s,
    },
    at22s,
  );

  const multiProj = engine.getSurfaceProjection(at22s, true);
  assert.equal(multiProj.kind, "ringing");
  assert.equal(multiProj.targetSubTab, "alarm");
  assert.equal(multiProj.alertId, "alert-alarm");
  assert.equal(multiProj.alertSourceType, "alarm");
  assert.equal(multiProj.alarmId, "alm-ring");
  assert.equal(multiProj.ringingCount, 3);
  assert.equal(multiProj.title, "Wake up");
  assert.equal(multiProj.primaryText, "10:01");
  assert.equal(multiProj.compactText, "10:01");
  assert.equal(multiProj.subtitle, "Alarm ringing · +2 more");

  // Dismiss alarm alert -> timer alert beats pomodoro alert
  engine.dispatch({ type: "dismissAlert", alertId: "alert-alarm" }, at22s);
  const afterAlarmDismiss = engine.getSurfaceProjection(at22s, true);
  assert.equal(afterAlarmDismiss.alertSourceType, "timer");
  assert.equal(afterAlarmDismiss.ringingCount, 2);
  assert.equal(afterAlarmDismiss.subtitle, "Timer finished · +1 more");

  // Dismiss timer alert -> pomodoro alert remains
  engine.dispatch({ type: "dismissAlert", alertId: afterAlarmDismiss.alertId }, at22s);
  const pomoAlertProj = engine.getSurfaceProjection(at22s, true);
  assert.equal(pomoAlertProj.kind, "ringing");
  assert.equal(pomoAlertProj.targetSubTab, "pomodoro");
  assert.equal(pomoAlertProj.alertSourceType, "pomodoro");
  assert.equal(pomoAlertProj.ringingCount, 1);
  assert.equal(pomoAlertProj.primaryText, "00:00");
  assert.equal(pomoAlertProj.subtitle, "Pomodoro complete");
});

test("full deterministic cascade steps cleanly through all 6 priority tiers", () => {
  const localNow = new Date(2025, 11, 18, 10, 0, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: localNow });

  // Populate all 6 tiers simultaneously
  engine.dispatch(
    {
      type: "addWorldClock",
      city: {
        id: "london",
        city: "London",
        country: "United Kingdom",
        iana: "Europe/London",
        offsetMinutes: 0,
        abbr: "GMT",
      },
    },
    localNow,
  );
  engine.dispatch(
    { type: "addAlarm", id: "alm-1", hour: 15, minute: 0, label: "Meeting", enabled: true },
    localNow,
  );
  engine.dispatch({ type: "stopwatchStart" }, localNow);
  engine.dispatch({ type: "pomodoroStart" }, localNow);
  engine.dispatch(
    { type: "startTimer", id: "tmr-1", durationMs: 5 * 60_000, label: "Coffee" },
    localNow,
  );
  engine.dispatch(
    {
      type: "enqueueAlert",
      id: "alert-1",
      sourceType: "timer",
      sourceId: "tmr-expired",
      label: "Done",
      startedAtMs: localNow,
    },
    localNow,
  );

  const t1 = localNow + 5_000;
  assert.equal(engine.getSurfaceProjection(t1, true).kind, "ringing");

  engine.dispatch({ type: "dismissAllAlerts" }, t1);
  assert.equal(engine.getSurfaceProjection(t1, true).kind, "timer");

  engine.dispatch({ type: "pauseTimer", id: "tmr-1" }, t1);
  assert.equal(engine.getSurfaceProjection(t1, true).kind, "pomodoro");

  engine.dispatch({ type: "pomodoroPause" }, t1);
  assert.equal(engine.getSurfaceProjection(t1, true).kind, "stopwatch");

  engine.dispatch({ type: "stopwatchPause" }, t1);
  assert.equal(engine.getSurfaceProjection(t1, true).kind, "alarm");

  engine.dispatch({ type: "toggleAlarm", id: "alm-1", enabled: false }, t1);
  assert.equal(engine.getSurfaceProjection(t1, true).kind, "worldClock");
});

test("projection handles empty labels, same-source alert tie-breaking, and hidden tab fallback when ringing", () => {
  const localNow = new Date(2025, 11, 18, 8, 30, 0, 0).getTime();
  const engine = createClockEngine({
    nowMs: localNow,
    rawSettings: { showPomodoroTab: false },
  });

  // Unnamed alarm gets default "Next Alarm" title
  engine.dispatch(
    { type: "addAlarm", id: "alm-unlabeled", hour: 9, minute: 0, label: "", enabled: true },
    localNow,
  );
  const unnamedAlarm = engine.getSurfaceProjection();
  assert.equal(unnamedAlarm.kind, "alarm");
  assert.equal(unnamedAlarm.title, "Next Alarm");

  // Two timer alerts: earlier startedAtMs wins; equal startedAtMs breaks by id
  engine.dispatch(
    {
      type: "enqueueAlert",
      id: "alert-b",
      sourceType: "timer",
      sourceId: "t-b",
      label: "",
      startedAtMs: localNow + 2000,
    },
    localNow + 2000,
  );
  engine.dispatch(
    {
      type: "enqueueAlert",
      id: "alert-a",
      sourceType: "timer",
      sourceId: "t-a",
      label: "",
      startedAtMs: localNow + 1000,
    },
    localNow + 2000,
  );

  const earliest = engine.getSurfaceProjection(localNow + 5000, true);
  assert.equal(earliest.alertId, "alert-a");
  assert.equal(earliest.title, "Timer");

  engine.dispatch({ type: "dismissAllAlerts" }, localNow + 5000);

  // Ringing pomodoro when pomodoro tab is hidden falls back targetSubTab to "alarm"
  engine.dispatch(
    {
      type: "enqueueAlert",
      id: "alert-pomo-hidden",
      sourceType: "pomodoro",
      sourceId: "pomodoro",
      label: "",
      startedAtMs: localNow + 5000,
    },
    localNow + 5000,
  );
  const hiddenPomoRing = engine.getSurfaceProjection(localNow + 6000, true);
  assert.equal(hiddenPomoRing.kind, "ringing");
  assert.equal(hiddenPomoRing.title, "Pomodoro");
  assert.equal(hiddenPomoRing.targetSubTab, "alarm");
});

test("Auto shows active and paused work, hides when idle, and Always/Hidden override", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  const visible = () => engine.getSnapshot(BASE_NOW).barVisible;
  assert.equal(visible(), false);
  engine.updateSettings({ barVisibility: "always" }, BASE_NOW);
  assert.equal(visible(), true);
  engine.updateSettings({ barVisibility: "auto" }, BASE_NOW);
  assert.equal(visible(), false);

  // Timer: visible while running and paused, hidden when deleted
  engine.dispatch({ type: "startTimer", id: "tea", durationMs: 1000 }, BASE_NOW);
  assert.equal(visible(), true);
  engine.dispatch({ type: "pauseTimer", id: "tea" }, BASE_NOW);
  assert.equal(visible(), true);
  assert.equal(engine.getSurfaceProjection(BASE_NOW, true, { pausedTimerId: "tea" }).isPaused, true);
  engine.dispatch({ type: "resumeTimer", id: "tea" }, BASE_NOW);
  engine.tick(BASE_NOW + 1200);
  assert.equal(visible(), true);
  engine.updateSettings({ barVisibility: "hidden" }, BASE_NOW + 1200);
  assert.equal(visible(), false);
  engine.updateSettings({ barVisibility: "auto" }, BASE_NOW + 1200);
  engine.dispatch({ type: "deleteTimer", id: "tea" }, BASE_NOW + 1200);
  assert.equal(visible(), false);

  // Pomodoro & Stopwatch: stay visible when paused, hide when reset
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW + 1200);
  engine.dispatch({ type: "pomodoroPause" }, BASE_NOW + 2200);
  assert.equal(engine.getSnapshot(BASE_NOW + 2200).barVisible, true);
  engine.dispatch({ type: "pomodoroReset", resetCycle: true }, BASE_NOW + 2200);
  assert.equal(engine.getSnapshot(BASE_NOW + 2200).barVisible, false);

  engine.dispatch({ type: "stopwatchStart" }, BASE_NOW + 2200);
  engine.dispatch({ type: "stopwatchPause" }, BASE_NOW + 3200);
  assert.equal(engine.getSnapshot(BASE_NOW + 3200).barVisible, true);
  engine.dispatch({ type: "stopwatchReset" }, BASE_NOW + 3200);
  assert.equal(engine.getSnapshot(BASE_NOW + 3200).barVisible, false);
});

test("middle click targets the projected item, then resumes paused work", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  let now = BASE_NOW;
  const rows = () => quickItems(engine.getSnapshot(now).state, engine.getSurfaceProjection(now), now);
  const click = () => engine.dispatch(rows()[0].primary, now);
  assert.deepEqual(rows(), []);
  engine.dispatch({ type: "stopwatchStart" }, now);
  engine.dispatch({ type: "pomodoroStart" }, now);
  engine.dispatch({ type: "startTimer", id: "long", durationMs: 5000 }, now);
  engine.dispatch({ type: "startTimer", id: "short", durationMs: 1000 }, now);
  now += 1200;
  engine.tick(now);
  assert.equal(rows()[0].primary.type, "dismissAlert");
  assert.equal(rows()[0].secondary.action, "addMinute");
  click();
  assert.deepEqual(rows()[0].primary, { type: "pauseTimer", id: "long" });
  click();
  assert.equal(rows()[0].primary.type, "pomodoroPause");
  click();
  assert.equal(rows()[0].primary.type, "stopwatchPause");
  click();
  assert.equal(rows()[0].primary.type, "resumeTimer");
  click();
  assert.equal(engine.getSurfaceProjection(now).timerId, "long");
});
