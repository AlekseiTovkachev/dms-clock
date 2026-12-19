import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine } from "../engine/engine.mjs";
import { alarmPreview, parseLauncherQuery, sessionChoice, timerChoices, upcomingAlarms } from "../engine/launcher.mjs";
import { parseTimerDurationMs } from "../engine/timers.mjs";

const idTr = (s) => s;

test("launcher parses one duration and preserves the remaining label", () => {
  for (const [token, seconds] of [
    ["1", 1], ["359999", 359999], ["5m", 300], ["90s", 90], ["1H30m", 5400],
    ["1h2m3s", 3723], ["07:30", 450], ["1:30", 90], ["00:01:30", 90], ["99:59:59", 359999],
  ]) assert.deepEqual(parseLauncherQuery("  " + token + "  Pizza  & Tea  "), { kind: "timer", durationMs: seconds * 1000, label: "Pizza  & Tea" });
  assert.deepEqual(parseLauncherQuery("20m"), { kind: "timer", durationMs: 1200000, label: "" });
});

test("launcher hints are distinct from timer actions and reserved commands", () => {
  assert.equal(parseLauncherQuery("  ").kind, "home");
  for (const query of ["1Password", "7zip", "3D Builder", "firefox", "alarms app", "timers", "timerapp 5m", "time in New York", "WORLD", "stopwatches", "pomodoro timer"])
    assert.equal(parseLauncherQuery(query).kind, "unhandled", query);
  for (const query of ["0", "00:00", "0s", "-1", "1.5h", "1h30", "2m2m", "1s2h", "20min",
    "1:", "1:3", "1:2:03", "60:00", "00:60:00", "00:01:68", "100:00:00", "100h", "360000", "9".repeat(400)])
    assert.equal(parseLauncherQuery(query).kind, "invalid", query);
  assert.equal(parseTimerDurationMs("00:01:68"), 128000);
});

test("global timer commands and dedicated duration queries share one parser", () => {
  for (const [query, seconds, label] of [
    ["timer 120s", 120, ""], ["timer 2m", 120, ""], ["timer 1m30s", 90, ""],
    ["timer 20m Pizza", 1200, "Pizza"], [" TIMER   20 Minutes  Green  Tea ", 1200, "Green  Tea"],
    ["timer 20 min Pasta", 1200, "Pasta"], ["timer 2 h", 7200, ""], ["timer 1 hour", 3600, ""],
    ["timer 2 hours Work", 7200, "Work"], ["timer 1 minute", 60, ""], ["timer 1 second", 1, ""],
    ["timer 90 seconds", 90, ""], ["timer 07:30", 450, ""], ["timer 1h30m Laundry", 5400, "Laundry"],
    ["20 minutes Pizza", 1200, "Pizza"], ["timer 20m minutes left", 1200, "minutes left"], ["timer 30 MinuteHand", 30, "MinuteHand"],
  ]) assert.deepEqual(parseLauncherQuery(query), { kind: "timer", durationMs: seconds * 1000, label }, query);
  assert.equal(parseLauncherQuery("Timer").kind, "timers");
  for (const bad of ["timer Pizza", "timer 100 hours", "timer 0 seconds", "timer 1h30", "timer 07:68"])
    assert.equal(parseLauncherQuery(bad).kind, "invalid", bad);
});

test("timer choices distinguish unlabeled timers and keep action identity as deadlines advance", () => {
  const now = 100000, engine = createClockEngine({ nowMs: now });
  const list = (time) => timerChoices(engine.getSnapshot(time).state, time, idTr);
  for (const id of ["one", "two"]) engine.dispatch({ type: "startTimer", id, durationMs: 60000 }, now);
  const [first, second] = list(now);
  assert.notEqual(first.label, second.label);
  assert.equal(first.detail, "00:01:00");
  assert.deepEqual([list(now + 1000)[0].detail, list(now + 1000)[0].id], ["00:00:59", first.id]);
  engine.dispatch(second.command, now + 1000);
  const paused = list(now + 2000)[1];
  assert.notEqual(paused.id, second.id);
  assert.deepEqual([paused.command, paused.detail], [{ type: "resumeTimer", id: "two" }, "00:00:59"]);
  assert.ok(!list(now + 60000).some((item) => item.id === first.id));
});

test("timer choices include all countdowns ahead of presets and exclude non-timer alerts", () => {
  const now = 100000, engine = createClockEngine({ nowMs: now });
  engine.dispatch({ type: "enqueueAlert", sourceType: "alarm", sourceId: "alarm", label: "Wake" }, now);
  for (let i = 0; i < 12; i++) engine.dispatch({ type: "startTimer", label: "Tea", durationMs: 60000 }, now);
  const state = engine.getSnapshot(now).state, choices = timerChoices(state, now, idTr);
  assert.equal(choices.length, 12 + state.timerPresets.length);
  assert.equal(new Set(choices.slice(0, 12).map((item) => item.label)).size, 12);
  assert.ok(choices.slice(0, 12).every((item) => item.command.type === "pauseTimer"));
  assert.deepEqual(choices.slice(12).map((item) => item.command.presetId), state.timerPresets.map((p) => p.id));
});

test("session commands match whole words and stopwatch previews follow the same run across laps", () => {
  for (const mode of ["stopwatch", "pomodoro"]) {
    assert.deepEqual(parseLauncherQuery(" " + mode.toUpperCase() + " "), { kind: mode });
    assert.equal(parseLauncherQuery(mode + " settings").kind, "unhandled");
  }
  const engine = createClockEngine({ nowMs: 1000 });
  const choice = (now) => sessionChoice("stopwatch", engine.getSnapshot(now), now, idTr);
  engine.dispatch(choice(1000).command, 1000);
  const pause = choice(1100);
  engine.dispatch({ type: "stopwatchLap" }, 2100);
  assert.deepEqual([choice(2200).version, choice(2200).detail], [pause.version, "00:01.200"]);
  engine.dispatch(pause.command, 2200);
  const resume = choice(3000);
  assert.equal(resume.title, "Resume stopwatch");
  engine.dispatch(resume.command, 3000);
  assert.notEqual(choice(3100).version, pause.version);
  assert.equal(choice(3100).detail, "00:01.300");
});

test("Pomodoro previews expire at the phase deadline even before the daemon ticks", () => {
  for (const auto of [false, true]) {
    const engine = createClockEngine({ nowMs: 1000, rawSettings: { pomodoroWorkMinutes: 1, pomodoroAutoAdvance: auto } });
    const choice = (now) => sessionChoice("pomodoro", engine.getSnapshot(now), now, idTr);
    engine.dispatch(choice(1000).command, 1000);
    const pause = choice(60000);
    assert.equal(pause.detail, "Work · 00:01");
    assert.notEqual(choice(61000).version, pause.version);
    assert.equal(choice(61000).command.type, "openTab");
    engine.tick(61000);
    const next = choice(62000);
    assert.notEqual(next.version, pause.version);
    assert.match(next.detail, /Short Break/);
    assert.equal(next.command.type, auto ? "pomodoroPause" : "openTab");
    if (auto) {
      engine.dispatch(next.command, 62000);
      const resumed = engine.dispatch(choice(63000).command, 63000).snapshot.state.pomodoro;
      assert.deepEqual([resumed.completedWorkSessions, resumed.phase, resumed.remainingMs], [1, "shortBreak", 299000]);
    }
    engine.updateSettings({ showPomodoroTab: false }, 64000);
    assert.equal(choice(64000), null);
  }
});

test("alarm controls require an explicit verb and never parse as a time", () => {
  for (const control of ["snooze", "dismiss"]) {
    assert.deepEqual(parseLauncherQuery(" ALARM  " + control.toUpperCase()), { kind: "alarms", control });
    assert.equal(parseLauncherQuery("alarm " + control + " all").kind, "invalidAlarm");
    assert.equal(parseLauncherQuery(control).kind, "unhandled");
  }
});

test("alarm syntax requires an explicit keyword, valid minutes and an unambiguous hour", () => {
  assert.equal(parseLauncherQuery(" ALARM ").kind, "alarms");
  for (const [text, hour, minute] of [
    ["0730", 7, 30], ["0000", 0, 0], ["2359", 23, 59], ["00:00", 0, 0], ["23:59", 23, 59],
    ["12:00 AM", 0, 0], ["12:00 pm", 12, 0], ["7:30 am", 7, 30], ["07:30Pm", 19, 30], ["1:05 PM", 13, 5],
  ]) assert.deepEqual(parseLauncherQuery("Alarm " + text), { kind: "alarm", hour, minute });
  for (const time of ["2400", "0768", "07300", "7:30", "07:", "00:60", "24:00", "13:00 PM", "00:00 am", "7:3pm", "07:30 extra", "20m"])
    assert.equal(parseLauncherQuery("alarm " + time).kind, "invalidAlarm", time);
  for (const text of ["07:30", "timer 07:30"])
    assert.deepEqual(parseLauncherQuery(text), { kind: "timer", durationMs: 450000, label: "" });
});

test("alarm preview rolls over at the exact minute and handles midnight and noon", () => {
  const preview = (time, now, use24 = false) => alarmPreview(parseLauncherQuery("alarm " + time), now, use24, idTr);
  const noon = new Date(2026, 0, 1, 12).getTime();
  const first = preview("12:00", noon - 1000);
  assert.deepEqual([first.scheduleLabel, first.relativeLabel, first.nextRingMs], ["Today 12:00 PM", "In less than 1m", noon]);
  const next = preview("12:00 pm", noon, true);
  assert.equal(next.scheduleLabel, "Tomorrow 12:00");
  assert.notEqual(next.nextRingMs, first.nextRingMs);
  assert.equal(preview("00:00", noon).summary, "In 12h · Tomorrow 12:00 AM");
});

test("upcoming alarm results sort by actual ring time and omit disabled alarms", () => {
  const now = new Date(2026, 0, 1, 12).getTime(), engine = createClockEngine({ nowMs: now });
  for (const hour of [8, 13, 14]) engine.dispatch({ type: "addAlarm", hour, minute: 0, enabled: hour !== 14, label: String(hour) }, now);
  const rows = upcomingAlarms(engine.serializeState(), now, true, idTr);
  assert.deepEqual(rows.map((r) => [r.label, r.scheduleLabel]), [["13", "Today 13:00"], ["8", "Tomorrow 08:00"]]);
});

test("one-time launcher previews match actual firing across DST gaps and folds", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/New_York";
    for (const [month, day, text, utcHour, display] of [[2, 8, "02:30", 7, "Today 03:30"], [10, 1, "01:30", 5, "Today 01:30"]]) {
      const now = new Date(2026, month, day).getTime(), input = parseLauncherQuery("alarm " + text);
      const preview = alarmPreview(input, now, true, idTr);
      assert.deepEqual([preview.scheduleLabel, preview.nextRingMs], [display, Date.UTC(2026, month, day, utcHour, 30)]);
      const engine = createClockEngine({ nowMs: now });
      engine.dispatch({ type: "addAlarm", hour: input.hour, minute: input.minute }, now);
      assert.equal(engine.tick(preview.nextRingMs - 1).snapshot.ringingAlerts.length, 0);
      assert.equal(engine.tick(preview.nextRingMs).snapshot.ringingAlerts.length, 1);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
