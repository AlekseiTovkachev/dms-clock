import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine, formatAlarmTime, formatNextRingPreview, formatWeekdaySummary, getNextUpcomingAlarm } from "../engine/engine.mjs";
import { computeNextAlarmRingMs } from "../engine/alarms.mjs";

const localMs = (y, m, d, h, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s, 0).getTime();
const missedCount = (res) => res.effects.filter((e) => e.type === "showNotification" && e.title === "Missed alarm").length;
const hasAudio = (res, playing, mode) => res.effects.some((e) => e.type === "syncAudio" && e.playing === playing && (!mode || e.mode === mode));
const alarmById = (res, id) => res.snapshot.state.alarms.find((a) => a.id === id);

test("alarm CRUD, 12h/24h formatting, weekday summary, and next-ring scheduling", () => {
  const now = localMs(2026, 4, 15, 6, 0); // Wed 06:00
  const engine = createClockEngine({ nowMs: now });

  for (const [h, m, use24, exp] of [[7, 5, true, "07:05"], [0, 0, false, "12:00 AM"], [19, 45, false, "7:45 PM"]])
    assert.equal(formatAlarmTime(h, m, use24).displayTime, exp);
  for (const [days, exp] of [[[], "One-time"], [[0, 1, 2, 3, 4, 5, 6], "Every day"], [[1, 2, 3, 4, 5], "Weekdays"], [[0, 6], "Weekends"], [[1, 3, 5], "Mon, Wed, Fri"]])
    assert.equal(formatWeekdaySummary(days), exp);

  const s1 = engine.dispatch({ type: "addAlarm", id: "alm-1", hour: 7, minute: 30, label: "Wake up" }, now).snapshot;
  const s2 = engine.dispatch({ type: "addAlarm", id: "alm-2", hour: 5, minute: 15, label: "Early" }, now).snapshot;
  assert.equal(formatNextRingPreview(s1.state.alarms[0], now, true).summary, "In 1h 30m · Today 07:30");
  assert.equal(formatNextRingPreview(s1.state.alarms[0], now, false).scheduleLabel, "Today 7:30 AM");
  assert.equal(computeNextAlarmRingMs(s2.state.alarms[1], now), localMs(2026, 4, 16, 5, 15));
  assert.deepEqual(engine.tick(localMs(2026, 4, 15, 6, 1)).effects, []);
  assert.equal(getNextUpcomingAlarm(s2.state.alarms, now).alarm.id, "alm-1");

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
  assert.equal(alarmById(wed, "once").enabled, false);
  assert.equal(alarmById(wed, "mwf").enabled, true);
  assert.equal(hasAudio(wed, true, "loop"), true);

  engine.dispatch({ type: "dismissAllAlerts" }, localMs(2026, 4, 15, 7, 0, 15));
  assert.equal(engine.tick(localMs(2026, 4, 15, 7, 0, 30)).snapshot.ringingAlerts.length, 0);
  assert.equal(engine.tick(localMs(2026, 4, 16, 7, 0)).snapshot.ringingAlerts.length, 0);

  const fri = engine.tick(localMs(2026, 4, 17, 7, 0));
  assert.deepEqual(fri.snapshot.ringingAlerts.map((a) => a.sourceId), ["mwf"]);
  engine.dispatch({ type: "dismissAllAlerts" }, localMs(2026, 4, 17, 7, 0, 20));
  assert.equal(computeNextAlarmRingMs(engine.getSnapshot().state.alarms[1], localMs(2026, 4, 17, 7, 0, 20)), localMs(2026, 4, 20, 7, 0));
  assert.equal(engine.tick(localMs(2026, 4, 20, 7, 0)).snapshot.ringingAlerts.length, 1);

  const nye = localMs(2026, 12, 31, 23, 55);
  for (const [use24, exp] of [[true, "00:05"], [false, "12:05 AM"]]) {
    const e = createClockEngine({ nowMs: nye });
    if (!use24) e.setSystemUse24Hour(false);
    e.dispatch({ type: "addAlarm", id: "ny", hour: 0, minute: 5, label: "" }, nye);
    const ring = e.tick(localMs(2027, 1, 1, 0, 5));
    assert.equal(ring.snapshot.ringingAlerts[0].label, exp);
    assert.equal(ring.snapshot.state.alarms[0].enabled, false);
  }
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

  const ring2 = engine.tick(snoozeAt + 7 * 60_000);
  assert.equal(ring2.snapshot.ringingAlerts.length, 1);
  assert.equal(ring2.snapshot.state.alarms[0].snoozeUntilMs, null);

  engine.dispatch({ type: "snoozeAlarm", id: "wake" }, snoozeAt + 7 * 60_000 + 10_000);
  assert.equal(engine.dispatch({ type: "cancelAlarmSnooze", id: "wake" }, snoozeAt + 7 * 60_000 + 15_000).snapshot.hasActiveWork, false);
  assert.equal(engine.tick(snoozeAt + 15 * 60_000).snapshot.ringingAlerts.length, 0);

  engine.dispatch({ type: "addAlarm", id: "auto", hour: 8, minute: 0, label: "Meet" }, localMs(2026, 4, 15, 7, 50));
  const ringAuto = engine.tick(localMs(2026, 4, 15, 8, 0));
  assert.equal(engine.tick(localMs(2026, 4, 15, 8, 2, 59)).snapshot.ringingAlerts.length, 1);
  const stopped = engine.tick(localMs(2026, 4, 15, 8, 3));
  assert.equal(stopped.snapshot.ringingAlerts.length, 0);
  assert.equal(stopped.effects.some((e) => e.type === "dismissNotification" && e.alertId === ringAuto.snapshot.ringingAlerts[0].id), true);
  assert.equal(hasAudio(stopped, false), true);
});

test("missed-alarm grace window, midnight/multi-day sleep, and DND bypass behave accurately", () => {
  const start = localMs(2026, 4, 15, 6, 30);

  const engGrace = createClockEngine({ nowMs: start });
  engGrace.dispatch({ type: "addAlarm", id: "g", hour: 7, minute: 0, label: "Standup" }, start);
  const wakeRes = engGrace.tick(localMs(2026, 4, 15, 7, 4, 30));
  assert.equal(wakeRes.snapshot.ringingAlerts.length, 1);
  assert.equal(wakeRes.snapshot.ringingAlerts[0].autoStopAtMs, localMs(2026, 4, 15, 7, 9, 30));

  const engMiss = createClockEngine({ nowMs: start });
  engMiss.dispatch({ type: "addAlarm", id: "one", hour: 7, minute: 0, label: "Train" }, start);
  engMiss.dispatch({ type: "addAlarm", id: "daily", hour: 7, minute: 0, label: "Meds", weekdays: [0, 1, 2, 3, 4, 5, 6] }, start);
  const miss = engMiss.tick(localMs(2026, 4, 15, 7, 5, 1));
  assert.equal(miss.snapshot.ringingAlerts.length, 0);
  assert.equal(missedCount(miss), 2);
  assert.equal(alarmById(miss, "one").enabled, false);
  assert.equal(alarmById(miss, "daily").enabled, true);
  assert.deepEqual(engMiss.tick(localMs(2026, 4, 15, 7, 6)).effects, []);

  const night = localMs(2026, 4, 15, 23, 30);
  const midRing = createClockEngine({ nowMs: night });
  midRing.dispatch({ type: "addAlarm", id: "m1", hour: 23, minute: 58 }, night);
  assert.equal(midRing.tick(localMs(2026, 4, 16, 0, 2)).snapshot.ringingAlerts.length, 1);

  const multiDay = createClockEngine({ nowMs: localMs(2026, 4, 15, 6, 0) });
  multiDay.dispatch({ type: "addAlarm", id: "md", hour: 7, minute: 0, label: "Flight" }, localMs(2026, 4, 15, 6, 0));
  const wakeLate = multiDay.tick(localMs(2026, 4, 18, 7, 2));
  assert.equal(wakeLate.snapshot.ringingAlerts.length, 0);
  assert.equal(missedCount(wakeLate), 1);

  const zeroGrace = createClockEngine({ nowMs: start, rawSettings: { missedAlarmGraceMinutes: 0 } });
  zeroGrace.dispatch({ type: "addAlarm", id: "z", hour: 7, minute: 0 }, start);
  assert.equal(zeroGrace.tick(localMs(2026, 4, 15, 7, 1)).snapshot.ringingAlerts.length, 0);

  for (const [alarmBypassDnd, urgency, audio] of [[true, "critical", true], [false, "normal", false]]) {
    const e = createClockEngine({ nowMs: start, rawSettings: { alarmBypassDnd } });
    e.dispatch({ type: "setDndState", enabled: true }, start);
    e.dispatch({ type: "addAlarm", id: "a", hour: 7, minute: 0 }, start);
    const res = e.tick(localMs(2026, 4, 15, 7, 0));
    assert.equal(res.effects.find((x) => x.type === "showNotification").urgency, urgency);
    assert.equal(hasAudio(res, true), audio);
  }
});

test("restart hydration reconciles due, missed, and snoozed alarms; mutating/deleting ringing alarm syncs alerts", () => {
  const start = localMs(2026, 4, 15, 6, 50);
  const engineA = createClockEngine({ nowMs: start });
  engineA.dispatch({ type: "addAlarm", id: "due-grace", hour: 7, minute: 0, label: "Coffee" }, start);
  engineA.dispatch({ type: "addAlarm", id: "due-missed", hour: 6, minute: 52, label: "Stretch", weekdays: [1, 2, 3, 4, 5] }, start);
  engineA.dispatch({ type: "addAlarm", id: "snoozed", hour: 6, minute: 51, label: "Pill" }, start);
  const r = engineA.tick(localMs(2026, 4, 15, 6, 51));
  engineA.dispatch({ type: "handleAlertAction", alertId: r.snapshot.ringingAlerts[0].id, action: "snooze" }, localMs(2026, 4, 15, 6, 51, 30));
  const saved = structuredClone(engineA.serializeState());

  const hyd = createClockEngine({ nowMs: localMs(2026, 4, 15, 7, 3) }).hydrateState(saved, localMs(2026, 4, 15, 7, 3));
  assert.equal(hyd.snapshot.ringingAlerts.length, 2);
  assert.equal(missedCount(hyd), 1);

  const late = createClockEngine({ nowMs: localMs(2026, 4, 15, 10, 0) }).hydrateState(saved, localMs(2026, 4, 15, 10, 0));
  assert.equal(late.snapshot.ringingAlerts.length, 0);
  assert.equal(alarmById(late, "snoozed").snoozeUntilMs, null);

  const live = createClockEngine({ nowMs: start });
  for (const [add, ringAt, mut, mutAt] of [
    [{ type: "addAlarm", id: "rep", hour: 7, minute: 0, weekdays: [1, 2, 3, 4, 5] }, localMs(2026, 4, 15, 7, 0), { type: "toggleAlarm", id: "rep", enabled: false }, localMs(2026, 4, 15, 7, 0, 10)],
    [{ type: "addAlarm", id: "del", hour: 7, minute: 5 }, localMs(2026, 4, 15, 7, 5), { type: "deleteAlarm", id: "del" }, localMs(2026, 4, 15, 7, 5, 5)],
  ]) {
    live.dispatch(add, ringAt - 60_000);
    live.tick(ringAt);
    const res = live.dispatch(mut, mutAt);
    assert.equal(res.snapshot.ringingAlerts.length, 0);
    assert.equal(hasAudio(res, false), true);
  }
});

test("Sunday alarms normalize the spring gap and fire once across the autumn fold", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    for (const [month, day, hour, dueHour] of [[3, 8, 2, 3], [11, 1, 1, 1]]) {
      const start = localMs(2026, month, day, 0), due = localMs(2026, month, day, dueHour, 30);
      const engine = createClockEngine({ nowMs: start });
      engine.dispatch({ type: "addAlarm", hour, minute: 30, weekdays: [0] }, start);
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
  const tr = (text) => ({ Sun: "Sonntag", Mon: "Montag", "In %1": "Klingelt in ungefähr %1", "%1h": "%1 Stunden" }[text] ?? text);
  assert.equal(formatWeekdaySummary([1, 0], tr, 0), "Sonntag, Montag");
  const now = localMs(2026, 4, 15, 6);
  const { snapshot } = createClockEngine({ nowMs: now }).dispatch({ type: "addAlarm", hour: 9, minute: 0 }, now);
  assert.equal(formatNextRingPreview(snapshot.state.alarms[0], now, true, tr).relativeLabel, "Klingelt in ungefähr 3 Stunden");
});
