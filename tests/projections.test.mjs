import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine, quickItems } from "../engine/engine.mjs";

const BASE_NOW = Date.UTC(2025, 11, 18, 17, 5, 30);

test("surface projection cascades deterministically through all 6 priority tiers", () => {
  const now = new Date(2025, 11, 18, 10, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: now });

  engine.dispatch({ type: "addWorldClock", city: { id: "london", city: "London", country: "UK", iana: "Europe/London", offsetMinutes: 0, abbr: "GMT" } }, now);
  engine.dispatch({ type: "addAlarm", id: "alm-1", hour: 15, minute: 0, label: "Meeting", enabled: true }, now);
  engine.dispatch({ type: "stopwatchStart" }, now);
  engine.dispatch({ type: "pomodoroStart" }, now);
  engine.dispatch({ type: "startTimer", id: "tmr-1", durationMs: 5 * 60_000, label: "Coffee" }, now);
  engine.dispatch({ type: "enqueueAlert", id: "al-1", sourceType: "timer", sourceId: "tmr-done", label: "Done", startedAtMs: now }, now);

  const t1 = now + 5_000;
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

test("projection handles multi-alert priority, overtime toggle, timer tie-breaks, snoozed alarm, and hidden-tab fallback", () => {
  const now = new Date(2025, 11, 18, 10, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: now, rawSettings: { showWorldClockTab: false, showPomodoroTab: false } });

  // Hidden worldClock tab falls back targetSubTab to "alarm", honors 12h/24h override
  const emptyProj = engine.getSurfaceProjection(BASE_NOW, false, { localOffsetMinutes: 0, localTimezoneAbbr: "UTC" });
  assert.equal(emptyProj.primaryText, "5:05 PM");
  assert.equal(emptyProj.targetSubTab, "alarm");
  engine.updateSettings({ timeFormatOverride: "24h", showPomodoroTab: false }, now);
  assert.equal(engine.getSurfaceProjection(BASE_NOW, false, { localOffsetMinutes: 0, localTimezoneAbbr: "UTC" }).primaryText, "17:05");

  // Snoozed alarm wins over later enabled alarms and sets isActive=true + snooze icon
  engine.dispatch({ type: "addAlarm", id: "late", hour: 14, minute: 30, enabled: true }, now);
  engine.dispatch({ type: "addAlarm", id: "early", hour: 11, minute: 15, label: "Standup", enabled: true }, now);
  const at1115 = new Date(2025, 11, 18, 11, 15, 0).getTime();
  engine.tick(at1115);
  engine.dispatch({ type: "snoozeAlarm", id: "early", durationMinutes: 10 }, at1115);
  const snoozed = engine.getSurfaceProjection(at1115 + 60_000, true);
  assert.equal(snoozed.alarmIsSnoozed, true);
  assert.equal(snoozed.icon, "snooze");
  assert.equal(snoozed.isActive, true);

  // Shortest running timer wins; equal remaining breaks by shorter total duration then id
  engine.dispatch({ type: "startTimer", id: "t-long", durationMs: 10 * 60_000, label: "Pasta" }, at1115 + 60_000);
  engine.dispatch({ type: "startTimer", id: "t-b", durationMs: 9 * 60_000, label: "B" }, at1115 + 120_000);
  engine.dispatch({ type: "startTimer", id: "t-a", durationMs: 9 * 60_000, label: "A" }, at1115 + 120_000);
  assert.equal(engine.getSurfaceProjection(at1115 + 120_000, true).timerId, "t-a");

  // Ringing timer formats negative overtime (or 00:00 when disabled) and alarm preempts timer > pomodoro
  engine.dispatch({ type: "startTimer", id: "t-done", durationMs: 10_000, label: "Eggs" }, at1115 + 120_000);
  const atOver = at1115 + 142_000;
  engine.tick(atOver);
  assert.equal(engine.getSurfaceProjection(atOver, true).primaryText, "-00:12");
  engine.updateSettings({ timerOvertimeEnabled: false, showPomodoroTab: false }, atOver);
  assert.equal(engine.getSurfaceProjection(atOver, true).primaryText, "00:00");

  engine.dispatch({ type: "enqueueAlert", id: "al-p", sourceType: "pomodoro", sourceId: "pomodoro", label: "", startedAtMs: atOver }, atOver);
  engine.dispatch({ type: "enqueueAlert", id: "al-a", sourceType: "alarm", sourceId: "early", label: "Wake", startedAtMs: atOver }, atOver);
  const multi = engine.getSurfaceProjection(atOver, true);
  assert.equal(multi.alertSourceType, "alarm");
  assert.equal(multi.ringingCount, 3);

  // Hidden pomodoro tab falls back to "alarm" even when pomodoro is ringing
  engine.dispatch({ type: "dismissAlert", alertId: "al-a" }, atOver);
  engine.dispatch({ type: "dismissAlert", alertId: engine.getSurfaceProjection(atOver, true).alertId }, atOver);
  const hiddenPomo = engine.getSurfaceProjection(atOver, true);
  assert.equal(hiddenPomo.alertSourceType, "pomodoro");
  assert.equal(hiddenPomo.targetSubTab, "alarm");
});

test("barVisible shows active and paused work in Auto mode, hides when idle, and honors Always/Hidden", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  const vis = (t = BASE_NOW) => engine.getSnapshot(t).barVisible;
  assert.equal(vis(), false);
  engine.updateSettings({ barVisibility: "always" }, BASE_NOW);
  assert.equal(vis(), true);
  engine.updateSettings({ barVisibility: "auto" }, BASE_NOW);

  // Timer stays visible when paused, hidden by barVisibility="hidden", hidden when deleted
  engine.dispatch({ type: "startTimer", id: "tea", durationMs: 1000 }, BASE_NOW);
  engine.dispatch({ type: "pauseTimer", id: "tea" }, BASE_NOW);
  assert.equal(vis(), true);
  assert.equal(engine.getSurfaceProjection(BASE_NOW, true, { pausedTimerId: "tea" }).isPaused, true);
  engine.updateSettings({ barVisibility: "hidden" }, BASE_NOW);
  assert.equal(vis(), false);
  engine.updateSettings({ barVisibility: "auto" }, BASE_NOW);
  engine.dispatch({ type: "deleteTimer", id: "tea" }, BASE_NOW);
  assert.equal(vis(), false);

  // Pomodoro & stopwatch stay visible when paused, hide on reset
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  engine.dispatch({ type: "pomodoroPause" }, BASE_NOW + 1000);
  assert.equal(vis(BASE_NOW + 1000), true);
  engine.dispatch({ type: "pomodoroReset", resetCycle: true }, BASE_NOW + 1000);
  assert.equal(vis(BASE_NOW + 1000), false);

  engine.dispatch({ type: "stopwatchStart" }, BASE_NOW + 1000);
  engine.dispatch({ type: "stopwatchPause" }, BASE_NOW + 2000);
  assert.equal(vis(BASE_NOW + 2000), true);
  engine.dispatch({ type: "stopwatchReset" }, BASE_NOW + 2000);
  assert.equal(vis(BASE_NOW + 2000), false);
});

test("quickItems middle-click targets the projected item and then resumes paused work", () => {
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
