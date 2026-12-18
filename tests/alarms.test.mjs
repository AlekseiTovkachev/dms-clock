import test from "node:test";
import assert from "node:assert/strict";
import {
  createClockEngine,
  formatAlarmTime,
  formatNextRingPreview,
  formatWeekdaySummary,
  getNextUpcomingAlarm,
} from "../engine/engine.mjs";
import { computeNextAlarmRingMs } from "../engine/alarms.mjs";

const localMs = (y, m, d, h, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s, 0).getTime();

test("alarm CRUD, 12h/24h formatting, weekday summary, and next-ring scheduling", () => {
  const now = localMs(2026, 4, 15, 6, 0); // Wed 06:00
  const engine = createClockEngine({ nowMs: now });

  assert.equal(formatAlarmTime(7, 5, true).displayTime, "07:05");
  assert.equal(formatAlarmTime(0, 0, false).displayTime, "12:00 AM");
  assert.equal(formatAlarmTime(19, 45, false).displayTime, "7:45 PM");
  assert.equal(formatWeekdaySummary([]), "One-time");
  assert.equal(formatWeekdaySummary([0, 1, 2, 3, 4, 5, 6]), "Every day");
  assert.equal(formatWeekdaySummary([1, 2, 3, 4, 5]), "Weekdays");
  assert.equal(formatWeekdaySummary([0, 6]), "Weekends");
  assert.equal(formatWeekdaySummary([1, 3, 5]), "Mon, Wed, Fri");

  const { snapshot: s1 } = engine.dispatch({ type: "addAlarm", id: "alm-1", hour: 7, minute: 30, label: "Wake up" }, now);
  const { snapshot: s2 } = engine.dispatch({ type: "addAlarm", id: "alm-2", hour: 5, minute: 15, label: "Early" }, now);

  assert.equal(formatNextRingPreview(s1.state.alarms[0], now, true).summary, "In 1h 30m · Today 07:30");
  assert.equal(formatNextRingPreview(s1.state.alarms[0], now, false).scheduleLabel, "Today 7:30 AM");
  // Time already passed today schedules for tomorrow and does NOT fire or trigger missed notice
  assert.equal(computeNextAlarmRingMs(s2.state.alarms[1], now), localMs(2026, 4, 16, 5, 15));
  assert.deepEqual(engine.tick(localMs(2026, 4, 15, 6, 1)).effects, []);
  assert.equal(getNextUpcomingAlarm(s2.state.alarms, now).alarm.id, "alm-1");

  // Update, toggle off, delete, and reject invalid hour
  const edited = engine.dispatch({ type: "updateAlarm", id: "alm-1", hour: 8, minute: 45, label: "Gym", weekdays: [5, 1, 3] }, now + 60_000);
  assert.deepEqual(edited.snapshot.state.alarms[0].weekdays, [1, 3, 5]);
  const off = engine.dispatch({ type: "toggleAlarm", id: "alm-1" }, now + 120_000);
  assert.equal(computeNextAlarmRingMs(off.snapshot.state.alarms[0], now + 120_000), null);
  assert.equal(getNextUpcomingAlarm(off.snapshot.state.alarms, now + 120_000).alarm.id, "alm-2");
  engine.dispatch({ type: "deleteAlarm", id: "alm-2" }, now + 180_000);
  assert.deepEqual(engine.dispatch({ type: "addAlarm", hour: 25, minute: 0 }, now + 240_000).effects, []);
});

test("one-shot alarms auto-disable, repeating alarms wrap weeks/midnight/year, and never double-fire", () => {
  const start = localMs(2026, 4, 15, 6, 50); // Wed
  const engine = createClockEngine({ nowMs: start });
  engine.dispatch({ type: "addAlarm", id: "once", hour: 7, minute: 0, label: "Dentist" }, start);
  engine.dispatch({ type: "addAlarm", id: "mwf", hour: 7, minute: 0, label: "Standup", weekdays: [1, 3, 5] }, start);

  assert.equal(engine.tick(localMs(2026, 4, 15, 6, 59, 59)).snapshot.ringingAlerts.length, 0);
  const wed = engine.tick(localMs(2026, 4, 15, 7, 0));
  assert.equal(wed.snapshot.ringingAlerts.length, 2);
  assert.equal(wed.snapshot.state.alarms.find((a) => a.id === "once").enabled, false);
  assert.equal(wed.snapshot.state.alarms.find((a) => a.id === "mwf").enabled, true);
  assert.equal(wed.effects.some((e) => e.type === "syncAudio" && e.playing && e.mode === "loop"), true);

  engine.dispatch({ type: "dismissAllAlerts" }, localMs(2026, 4, 15, 7, 0, 15));
  assert.equal(engine.tick(localMs(2026, 4, 15, 7, 0, 30)).snapshot.ringingAlerts.length, 0);
  assert.equal(engine.tick(localMs(2026, 4, 16, 7, 0)).snapshot.ringingAlerts.length, 0); // Thu

  const fri = engine.tick(localMs(2026, 4, 17, 7, 0));
  assert.deepEqual(fri.snapshot.ringingAlerts.map((a) => a.sourceId), ["mwf"]);
  engine.dispatch({ type: "dismissAllAlerts" }, localMs(2026, 4, 17, 7, 0, 20));
  assert.equal(computeNextAlarmRingMs(engine.getSnapshot().state.alarms[1], localMs(2026, 4, 17, 7, 0, 20)), localMs(2026, 4, 20, 7, 0));
  assert.equal(engine.tick(localMs(2026, 4, 20, 7, 0)).snapshot.ringingAlerts.length, 1);

  // Midnight & year boundary + unlabeled alarm fallback label (24h and 12h system clock)
  const nye = localMs(2026, 12, 31, 23, 55);
  const nyEng = createClockEngine({ nowMs: nye });
  nyEng.dispatch({ type: "addAlarm", id: "ny", hour: 0, minute: 5, label: "" }, nye);
  const nyRing = nyEng.tick(localMs(2027, 1, 1, 0, 5));
  assert.equal(nyRing.snapshot.ringingAlerts[0].label, "00:05");
  assert.equal(nyRing.snapshot.state.alarms[0].enabled, false);

  const eng12h = createClockEngine({ nowMs: nye });
  eng12h.setSystemUse24Hour(false);
  eng12h.dispatch({ type: "addAlarm", id: "ny12", hour: 0, minute: 5, label: "" }, nye);
  assert.equal(eng12h.tick(localMs(2027, 1, 1, 0, 5)).snapshot.ringingAlerts[0].label, "12:05 AM");
});

test("snooze re-rings, supports cancel snooze, and enforces safety auto-stop", () => {
  const start = localMs(2026, 4, 15, 6, 55);
  const engine = createClockEngine({ nowMs: start, rawSettings: { snoozeDurationMinutes: 7, alarmAutoStopMinutes: 3 } });
  engine.dispatch({ type: "addAlarm", id: "wake", hour: 7, minute: 0, label: "Morning" }, start);

  const ring1 = engine.tick(localMs(2026, 4, 15, 7, 0));
  const snoozeAt = localMs(2026, 4, 15, 7, 0, 30);
  const s1 = engine.dispatch({ type: "handleAlertAction", alertId: ring1.snapshot.ringingAlerts[0].id, action: "snooze" }, snoozeAt);
  assert.equal(s1.snapshot.hasActiveWork, true);
  assert.equal(s1.snapshot.state.alarms[0].snoozeUntilMs, snoozeAt + 7 * 60_000);
  assert.equal(formatNextRingPreview(s1.snapshot.state.alarms[0], snoozeAt, true).isSnoozed, true);

  // Re-rings at snooze expiry even though one-shot auto-disabled
  const ring2 = engine.tick(snoozeAt + 7 * 60_000);
  assert.equal(ring2.snapshot.ringingAlerts.length, 1);
  assert.equal(ring2.snapshot.state.alarms[0].snoozeUntilMs, null);

  // Direct snooze + cancel snooze suppresses re-ring
  engine.dispatch({ type: "snoozeAlarm", id: "wake" }, snoozeAt + 7 * 60_000 + 10_000);
  const cancelled = engine.dispatch({ type: "cancelAlarmSnooze", id: "wake" }, snoozeAt + 7 * 60_000 + 15_000);
  assert.equal(cancelled.snapshot.hasActiveWork, false);
  assert.equal(engine.tick(snoozeAt + 15 * 60_000).snapshot.ringingAlerts.length, 0);

  // Safety auto-stop after 3 minutes
  engine.dispatch({ type: "addAlarm", id: "auto", hour: 8, minute: 0, label: "Meet" }, localMs(2026, 4, 15, 7, 50));
  const ringAuto = engine.tick(localMs(2026, 4, 15, 8, 0));
  assert.equal(engine.tick(localMs(2026, 4, 15, 8, 2, 59)).snapshot.ringingAlerts.length, 1);
  const stopped = engine.tick(localMs(2026, 4, 15, 8, 3));
  assert.equal(stopped.snapshot.ringingAlerts.length, 0);
  assert.equal(stopped.effects.some((e) => e.type === "dismissNotification" && e.alertId === ringAuto.snapshot.ringingAlerts[0].id), true);
  assert.equal(stopped.effects.some((e) => e.type === "syncAudio" && e.playing === false), true);
});

test("missed-alarm grace window, midnight/multi-day sleep, and DND bypass behave accurately", () => {
  const start = localMs(2026, 4, 15, 6, 30);

  // Within default 5m grace -> rings from wake timestamp
  const engGrace = createClockEngine({ nowMs: start });
  engGrace.dispatch({ type: "addAlarm", id: "g", hour: 7, minute: 0, label: "Standup" }, start);
  const wakeRes = engGrace.tick(localMs(2026, 4, 15, 7, 4, 30));
  assert.equal(wakeRes.snapshot.ringingAlerts.length, 1);
  assert.equal(wakeRes.snapshot.ringingAlerts[0].autoStopAtMs, localMs(2026, 4, 15, 7, 9, 30));

  // Past 5m grace -> Missed alarm notice, no audio, one-shot disabled, repeating stays enabled, never re-emits
  const engMiss = createClockEngine({ nowMs: start });
  engMiss.dispatch({ type: "addAlarm", id: "one", hour: 7, minute: 0, label: "Train" }, start);
  engMiss.dispatch({ type: "addAlarm", id: "daily", hour: 7, minute: 0, label: "Meds", weekdays: [0, 1, 2, 3, 4, 5, 6] }, start);
  const miss = engMiss.tick(localMs(2026, 4, 15, 7, 5, 1));
  assert.equal(miss.snapshot.ringingAlerts.length, 0);
  assert.equal(miss.effects.filter((e) => e.type === "showNotification" && e.title === "Missed alarm").length, 2);
  assert.equal(miss.snapshot.state.alarms.find((a) => a.id === "one").enabled, false);
  assert.equal(miss.snapshot.state.alarms.find((a) => a.id === "daily").enabled, true);
  assert.deepEqual(engMiss.tick(localMs(2026, 4, 15, 7, 6)).effects, []);

  // Midnight sleep (23:58 -> 00:02 rings; 00:15 misses) & multi-day sleep on one-shot misses
  const night = localMs(2026, 4, 15, 23, 30);
  const midRing = createClockEngine({ nowMs: night });
  midRing.dispatch({ type: "addAlarm", id: "m1", hour: 23, minute: 58 }, night);
  assert.equal(midRing.tick(localMs(2026, 4, 16, 0, 2)).snapshot.ringingAlerts.length, 1);

  const multiDay = createClockEngine({ nowMs: localMs(2026, 4, 15, 6, 0) });
  multiDay.dispatch({ type: "addAlarm", id: "md", hour: 7, minute: 0, label: "Flight" }, localMs(2026, 4, 15, 6, 0));
  const wakeLate = multiDay.tick(localMs(2026, 4, 18, 7, 2));
  assert.equal(wakeLate.snapshot.ringingAlerts.length, 0);
  assert.equal(wakeLate.effects.some((e) => e.type === "showNotification" && e.title === "Missed alarm"), true);

  // Grace 0 disables grace ringing; DND bypass defaults true and respects false
  const zeroGrace = createClockEngine({ nowMs: start, rawSettings: { missedAlarmGraceMinutes: 0 } });
  zeroGrace.dispatch({ type: "addAlarm", id: "z", hour: 7, minute: 0 }, start);
  assert.equal(zeroGrace.tick(localMs(2026, 4, 15, 7, 1)).snapshot.ringingAlerts.length, 0);

  const dndOn = createClockEngine({ nowMs: start, rawSettings: { alarmBypassDnd: true } });
  dndOn.dispatch({ type: "setDndState", enabled: true }, start);
  dndOn.dispatch({ type: "addAlarm", id: "a1", hour: 7, minute: 0 }, start);
  const bypassRes = dndOn.tick(localMs(2026, 4, 15, 7, 0));
  assert.equal(bypassRes.effects.find((e) => e.type === "showNotification").urgency, "critical");
  assert.equal(bypassRes.effects.some((e) => e.type === "syncAudio" && e.playing), true);

  const dndRespect = createClockEngine({ nowMs: start, rawSettings: { alarmBypassDnd: false } });
  dndRespect.dispatch({ type: "setDndState", enabled: true }, start);
  dndRespect.dispatch({ type: "addAlarm", id: "a2", hour: 7, minute: 0 }, start);
  const quietRes = dndRespect.tick(localMs(2026, 4, 15, 7, 0));
  assert.equal(quietRes.effects.find((e) => e.type === "showNotification").urgency, "normal");
  assert.equal(quietRes.effects.some((e) => e.type === "syncAudio" && e.playing), false);
});

test("restart hydration reconciles due, missed, and snoozed alarms; mutating/deleting ringing alarm syncs alerts", () => {
  const start = localMs(2026, 4, 15, 6, 50);
  const engineA = createClockEngine({ nowMs: start });
  engineA.dispatch({ type: "addAlarm", id: "due-grace", hour: 7, minute: 0, label: "Coffee" }, start);
  engineA.dispatch({ type: "addAlarm", id: "due-missed", hour: 6, minute: 52, label: "Stretch", weekdays: [1, 2, 3, 4, 5] }, start);
  engineA.dispatch({ type: "addAlarm", id: "snoozed", hour: 6, minute: 51, label: "Pill" }, start);
  const r = engineA.tick(localMs(2026, 4, 15, 6, 51));
  engineA.dispatch({ type: "handleAlertAction", alertId: r.snapshot.ringingAlerts[0].id, action: "snooze" }, localMs(2026, 4, 15, 6, 51, 30)); // due 07:01:30
  const saved = JSON.parse(JSON.stringify(engineA.serializeState()));

  // Restart at 07:03: due-grace (3m late) + snoozed (1m30s late) ring; due-missed (11m late) emits Missed alarm
  const hyd = createClockEngine({ nowMs: localMs(2026, 4, 15, 7, 3) }).hydrateState(saved, localMs(2026, 4, 15, 7, 3));
  assert.equal(hyd.snapshot.ringingAlerts.length, 2);
  assert.equal(hyd.effects.filter((e) => e.type === "showNotification" && e.title === "Missed alarm").length, 1);

  // Restart hours later misses overdue snooze without ringing
  const late = createClockEngine({ nowMs: localMs(2026, 4, 15, 10, 0) }).hydrateState(saved, localMs(2026, 4, 15, 10, 0));
  assert.equal(late.snapshot.ringingAlerts.length, 0);
  assert.equal(late.snapshot.state.alarms.find((a) => a.id === "snoozed").snoozeUntilMs, null);

  // Disabling or deleting a ringing alarm dismisses its alert and stops audio
  const live = createClockEngine({ nowMs: start });
  live.dispatch({ type: "addAlarm", id: "rep", hour: 7, minute: 0, weekdays: [1, 2, 3, 4, 5] }, start);
  live.tick(localMs(2026, 4, 15, 7, 0));
  const dis = live.dispatch({ type: "toggleAlarm", id: "rep", enabled: false }, localMs(2026, 4, 15, 7, 0, 10));
  assert.equal(dis.snapshot.ringingAlerts.length, 0);
  assert.equal(dis.effects.some((e) => e.type === "syncAudio" && !e.playing), true);

  live.dispatch({ type: "addAlarm", id: "del", hour: 7, minute: 5 }, localMs(2026, 4, 15, 7, 1));
  live.tick(localMs(2026, 4, 15, 7, 5));
  const del = live.dispatch({ type: "deleteAlarm", id: "del" }, localMs(2026, 4, 15, 7, 5, 5));
  assert.equal(del.snapshot.ringingAlerts.length, 0);
  assert.equal(del.effects.some((e) => e.type === "syncAudio" && !e.playing), true);
});

test("Sunday alarms normalize the spring gap and fire once across the autumn fold", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    for (const [month, day, hour, dueHour] of [[3, 8, 2, 3], [11, 1, 1, 1]]) {
      const start = localMs(2026, month, day, 0);
      const engine = createClockEngine({ nowMs: start });
      engine.dispatch({ type: "addAlarm", hour, minute: 30, weekdays: [0] }, start);
      const due = localMs(2026, month, day, dueHour, 30);
      assert.equal(getNextUpcomingAlarm(engine.serializeState().alarms, start).nextRingMs, due);
      assert.equal(engine.tick(due).snapshot.ringingAlerts.length, 1);
      engine.dispatch({ type: "dismissAllAlerts" }, due);
      assert.equal(engine.tick(due + 3600000).snapshot.ringingAlerts.length, 0);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test("localized weekday order and long relative labels preserve schedule data", () => {
  const tr = text => ({ Sun: "Sonntag", Mon: "Montag", "In %1": "Klingelt in ungefähr %1", "%1h": "%1 Stunden" }[text] ?? text);
  assert.equal(formatWeekdaySummary([1, 0], tr, 0), "Sonntag, Montag");
  const now = localMs(2026, 4, 15, 6);
  const engine = createClockEngine({ nowMs: now });
  const { snapshot } = engine.dispatch({ type: "addAlarm", hour: 9, minute: 0 }, now);
  assert.equal(formatNextRingPreview(snapshot.state.alarms[0], now, true, tr).relativeLabel, "Klingelt in ungefähr 3 Stunden");
});
