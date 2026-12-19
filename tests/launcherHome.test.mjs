import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine } from "../engine/engine.mjs";
import { launcherHome } from "../engine/launcherHome.mjs";

const now = new Date(2026, 2, 12, 12).getTime();
function fixture(rawSettings = {}) {
  const engine = createClockEngine({ nowMs: now, rawSettings });
  const send = cmd => engine.dispatch(cmd, now);
  const rows = () => launcherHome(engine.getSnapshot(now), now, true, s => s);
  return { engine, send, rows };
}

test("idle examples only navigate to visible tabs", () => {
  const { rows } = fixture({ showWorldClockTab: false, showPomodoroTab: false });
  assert.deepEqual(rows().map(row => row.command), ["alarm", "timer", "stopwatch"].map(subTab => ({ type: "openTab", subTab })));
  assert.ok(rows().some(row => row.comment.includes("timer 20m Pizza")));
  assert.ok(rows().some(row => row.comment.includes("alarm 7:30 am")));
});

test("home ranks ringing, running, snoozed and paused work and preserves the next alarm", () => {
  const { send, rows } = fixture();
  send({ type: "startTimer", id: "tea", durationMs: 30000 });
  send({ type: "pauseTimer", id: "tea" });
  send({ type: "stopwatchStart" });
  send({ type: "pomodoroStart" });
  send({ type: "addAlarm", id: "wake", hour: 7, minute: 0, label: "Wake" });
  send({ type: "addAlarm", id: "next", hour: 18, minute: 0, label: "Home" });
  send({ type: "enqueueAlert", sourceType: "alarm", id: "a", sourceId: "wake", label: "Wake" });
  assert.equal(rows()[0].command.type, "dismissAlert");
  send({ type: "snoozeAlarm", id: "wake" });
  assert.deepEqual(rows().slice(0, 4).map(r => r.command.type),
    ["pomodoroPause", "stopwatchPause", "cancelAlarmSnooze", "resumeTimer"]);
  assert.equal(rows().filter(r => r.name.includes("Wake") || r.comment.includes("Wake")).length, 1);
  assert.match(rows().find(r => r.id === "tab:alarm").comment, /Home.*Today 18:00/);
});

test("the overview bounds duplicate timers, preserves all shortcuts and uses the capsule tie-break", () => {
  const { engine, send, rows } = fixture();
  send({ type: "addAlarm", hour: 14, minute: 5 });
  for (let i = 9; i >= 0; i--) send({ type: "startTimer", id: String(i), durationMs: 50000, label: "Tea" });
  assert.equal(rows().length, 10);
  assert.equal(rows()[0].command.id, engine.getSurfaceProjection(now, true).timerId);
  assert.equal(new Set(rows().map(r => r.name)).size, 10);
  assert.equal(rows().filter(r => r.command.type === "openTab").length, 5);
  assert.ok(rows().some(r => r.comment.includes("Today 14:05")));
});

test("home omits hidden Pomodoro activity even while running or ringing", () => {
  const { send, rows } = fixture({ showPomodoroTab: false });
  send({ type: "pomodoroStart" });
  send({ type: "enqueueAlert", sourceType: "pomodoro", sourceId: "pomodoro", label: "Work" });
  assert.ok(rows().every(r => r.command.type === "openTab" && r.command.subTab !== "pomodoro"));
});

test("the overview distinguishes identically named ringing alarms", () => {
  const { rows, send } = fixture();
  for (const sourceId of ["a", "b"])
    send({ type: "enqueueAlert", id: sourceId, sourceId, sourceType: "alarm", label: "Wake" });
  assert.deepEqual(rows().slice(0, 2).map(r => r.name), ["Dismiss · Wake #1", "Dismiss · Wake #2"]);
});
