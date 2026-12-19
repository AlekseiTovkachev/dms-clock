import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine } from "../engine/engine.mjs";

const BASE_NOW = Date.UTC(2025, 11, 18, 17, 5, 30);

test("surface projection cascades deterministically through active, snoozed, paused, alarm, and world clock tiers", () => {
  const now = new Date(2025, 11, 18, 10, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: now });

  engine.dispatch({ type: "addWorldClock", city: { id: "london", city: "London", country: "UK", iana: "Europe/London", offsetMinutes: 0, abbr: "GMT" } }, now);
  engine.dispatch({ type: "addAlarm", id: "alm-1", hour: 15, minute: 0, label: "Meeting", enabled: true }, now);
  engine.dispatch({ type: "stopwatchStart" }, now);
  engine.dispatch({ type: "pomodoroStart" }, now);
  engine.dispatch({ type: "startTimer", id: "tmr-1", durationMs: 5 * 60_000, label: "Coffee" }, now);
  engine.dispatch({ type: "enqueueAlert", id: "al-1", sourceType: "timer", sourceId: "tmr-done", label: "Done", startedAtMs: now }, now);

  const t1 = now + 5_000;
  // 1. Ringing alert -> 2. Running timer -> 3. Active Pomodoro -> 4. Running stopwatch
  const pRing = engine.getSurfaceProjection(t1, true);
  assert.equal(pRing.kind, "ringing");
  assert.equal(pRing.primaryAction.label, "Dismiss");
  assert.equal(pRing.secondaryAction.label, "+1 min");

  engine.dispatch({ type: "dismissAllAlerts" }, t1);
  const pTimer = engine.getSurfaceProjection(t1, true);
  assert.equal(pTimer.kind, "timer");
  assert.equal(pTimer.primaryAction.label, "Pause");
  assert.equal(pTimer.secondaryAction.label, "+1 min");

  engine.dispatch({ type: "pauseTimer", id: "tmr-1" }, t1);
  const pPomo = engine.getSurfaceProjection(t1, true);
  assert.equal(pPomo.kind, "pomodoro");
  assert.equal(pPomo.primaryAction.label, "Pause");
  assert.equal(pPomo.secondaryAction.label, "Skip");

  engine.dispatch({ type: "pomodoroPause" }, t1);
  const pSw = engine.getSurfaceProjection(t1, true);
  assert.equal(pSw.kind, "stopwatch");
  assert.equal(pSw.primaryAction.label, "Pause");
  assert.equal(pSw.secondaryAction.label, "Lap");

  // 6. Paused work cascade: paused timer -> paused Pomodoro -> paused Stopwatch -> 7. Alarm -> 8. World clock
  engine.dispatch({ type: "stopwatchPause" }, t1);
  const pausedTimer = engine.getSurfaceProjection(t1, true);
  assert.equal(pausedTimer.kind, "timer");
  assert.equal(pausedTimer.isPaused, true);
  assert.equal(pausedTimer.icon, "pause");
  assert.equal(pausedTimer.primaryAction.label, "Resume");
  assert.deepEqual(pausedTimer.primaryAction.command, { type: "resumeTimer", id: "tmr-1" });

  engine.dispatch({ type: "deleteTimer", id: "tmr-1" }, t1);
  const pausedPomo = engine.getSurfaceProjection(t1, true);
  assert.equal(pausedPomo.kind, "pomodoro");
  assert.equal(pausedPomo.isPaused, true);
  assert.equal(pausedPomo.primaryAction.label, "Resume");
  assert.equal(pausedPomo.secondaryAction.label, "Skip");

  engine.dispatch({ type: "pomodoroReset", resetCycle: true }, t1);
  const pausedSw = engine.getSurfaceProjection(t1, true);
  assert.equal(pausedSw.kind, "stopwatch");
  assert.equal(pausedSw.isPaused, true);
  assert.equal(pausedSw.primaryAction.label, "Resume");
  assert.equal(pausedSw.secondaryAction, null);

  engine.dispatch({ type: "stopwatchReset" }, t1);
  const pAlarm = engine.getSurfaceProjection(t1, true);
  assert.equal(pAlarm.kind, "alarm");
  assert.equal(pAlarm.primaryAction, null);

  engine.dispatch({ type: "toggleAlarm", id: "alm-1", enabled: false }, t1);
  const pWorld = engine.getSurfaceProjection(t1, true);
  assert.equal(pWorld.kind, "worldClock");
  assert.equal(pWorld.primaryAction, null);
});

test("projection owns ringing rows, overtime toggle, timer tie-breaks, snoozed alarm priority, and hidden-tab routing", () => {
  const now = new Date(2025, 11, 18, 10, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: now, rawSettings: { showWorldClockTab: false, showPomodoroTab: false } });

  // Hidden worldClock tab falls back targetSubTab to "alarm", honors 12h/24h override
  const emptyProj = engine.getSurfaceProjection(BASE_NOW, false, { localOffsetMinutes: 0, localTimezoneAbbr: "UTC" });
  assert.equal(emptyProj.primaryText, "5:05 PM");
  assert.equal(emptyProj.targetSubTab, "alarm");
  engine.updateSettings({ timeFormatOverride: "24h", showPomodoroTab: false }, now);
  assert.equal(engine.getSurfaceProjection(BASE_NOW, false, { localOffsetMinutes: 0, localTimezoneAbbr: "UTC" }).primaryText, "17:05");

  // Paused Pomodoro when Pomodoro tab is hidden routes both projection and quickItems to "alarm"
  engine.dispatch({ type: "pomodoroStart" }, now);
  engine.dispatch({ type: "pomodoroPause" }, now + 1000);
  const hiddenPausedPomo = engine.getSurfaceProjection(now + 1000, true);
  assert.equal(hiddenPausedPomo.isPaused, true);
  assert.equal(hiddenPausedPomo.targetSubTab, "alarm");
  assert.equal(hiddenPausedPomo.quickItems[0].targetSubTab, "alarm");

  // Snoozed alarm beats paused work and carries Cancel Snooze action
  engine.dispatch({ type: "addAlarm", id: "early", hour: 11, minute: 15, label: "Standup", enabled: true }, now);
  const at1115 = new Date(2025, 11, 18, 11, 15, 0).getTime();
  engine.tick(at1115);
  engine.dispatch({ type: "snoozeAlarm", id: "early", durationMinutes: 10 }, at1115);
  engine.dispatch({ type: "addAlarm", id: "sooner", hour: 11, minute: 18, enabled: true }, at1115);
  const snoozed = engine.getSurfaceProjection(at1115 + 60_000, true);
  engine.dispatch({ type: "deleteAlarm", id: "sooner" }, at1115 + 60_000);
  assert.equal(snoozed.kind, "alarm");
  assert.equal(snoozed.alarmIsSnoozed, true);
  assert.equal(snoozed.icon, "snooze");
  assert.equal(snoozed.isActive, true);
  assert.equal(snoozed.primaryAction.label, "Cancel Snooze");
  assert.deepEqual(snoozed.primaryAction.command, { type: "cancelAlarmSnooze", id: "early" });
  assert.equal(snoozed.quickItems[0].id, "alarm:early");
  assert.equal(snoozed.quickItems[0].primary.label, "Cancel Snooze");
  engine.dispatch({ type: "pomodoroReset", resetCycle: true }, at1115 + 60_000);

  // Shortest running timer wins; equal remaining breaks by shorter total duration then id
  engine.dispatch({ type: "startTimer", id: "t-long", durationMs: 10 * 60_000, label: "Pasta" }, at1115 + 60_000);
  engine.dispatch({ type: "startTimer", id: "t-b", durationMs: 9 * 60_000, label: "B" }, at1115 + 120_000);
  engine.dispatch({ type: "startTimer", id: "t-a", durationMs: 9 * 60_000, label: "A" }, at1115 + 120_000);
  assert.equal(engine.getSurfaceProjection(at1115 + 120_000, true).timerId, "t-a");

  // Ringing timer formats overtime on both projection and ringingRows; alarm preempts timer > pomodoro
  engine.dispatch({ type: "startTimer", id: "t-done", durationMs: 10_000, label: "Eggs" }, at1115 + 120_000);
  const atOver = at1115 + 142_000;
  engine.tick(atOver);
  const overProj = engine.getSurfaceProjection(atOver, true);
  assert.equal(overProj.primaryText, "-00:12");
  assert.equal(overProj.ringingRows[0].subtitle, "Timer • -00:12");
  assert.equal(overProj.ringingRows[0].secondary.label, "+1 min");

  engine.updateSettings({ timerOvertimeEnabled: false, showPomodoroTab: false }, atOver);
  const noOverProj = engine.getSurfaceProjection(atOver, true);
  assert.equal(noOverProj.primaryText, "00:00");
  assert.equal(noOverProj.ringingRows[0].subtitle, "Timer finished");

  engine.dispatch({ type: "enqueueAlert", id: "al-p", sourceType: "pomodoro", sourceId: "pomodoro", label: "", startedAtMs: atOver }, atOver);
  engine.dispatch({ type: "enqueueAlert", id: "al-a", sourceType: "alarm", sourceId: "early", label: "Wake", startedAtMs: atOver }, atOver);
  const multi = engine.getSurfaceProjection(atOver, true);
  assert.equal(multi.alertSourceType, "alarm");
  assert.equal(multi.primaryAction.label, "Dismiss");
  assert.equal(multi.secondaryAction.label, "Snooze");
  assert.equal(multi.ringingRows.length, 3);
  assert.equal(multi.ringingRows.find((r) => r.id === "al-a").icon, "alarm");
  assert.equal(multi.ringingRows.find((r) => r.id === "al-p").secondary, null);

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

  engine.dispatch({ type: "startTimer", id: "tea", durationMs: 1000 }, BASE_NOW);
  engine.dispatch({ type: "pauseTimer", id: "tea" }, BASE_NOW);
  assert.equal(vis(), true);
  assert.equal(engine.getSurfaceProjection(BASE_NOW, true).isPaused, true);
  engine.updateSettings({ barVisibility: "hidden" }, BASE_NOW);
  assert.equal(vis(), false);
  engine.updateSettings({ barVisibility: "auto" }, BASE_NOW);
  engine.dispatch({ type: "deleteTimer", id: "tea" }, BASE_NOW);
  assert.equal(vis(), false);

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

test("projection quickItems puts the primary item first and drives middle-click pause/resume chain", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  let now = BASE_NOW;
  const rows = () => engine.getSurfaceProjection(now, true).quickItems;
  const click = () => engine.dispatch(rows()[0].primary.command, now);

  assert.deepEqual(rows(), []);
  engine.dispatch({ type: "stopwatchStart" }, now);
  engine.dispatch({ type: "pomodoroStart" }, now);
  engine.dispatch({ type: "startTimer", id: "long", durationMs: 5000 }, now);
  engine.dispatch({ type: "startTimer", id: "short", durationMs: 1000 }, now);
  now += 1200;
  engine.tick(now);

  assert.equal(rows()[0].isRinging, true);
  assert.equal(rows()[0].primary.label, "Dismiss");
  assert.equal(rows()[0].secondary.label, "+1 min");
  click();
  assert.equal(rows()[0].primary.label, "Pause");
  assert.deepEqual(rows()[0].primary.command, { type: "pauseTimer", id: "long" });
  click();
  assert.equal(rows()[0].primary.command.type, "pomodoroPause");
  click();
  assert.equal(rows()[0].primary.command.type, "stopwatchPause");
  click();
  assert.equal(rows()[0].isPaused, true);
  assert.equal(rows()[0].primary.label, "Resume");
  assert.deepEqual(rows()[0].primary.command, { type: "resumeTimer", id: "long" });
  click();
  assert.equal(engine.getSurfaceProjection(now, true).timerId, "long");
});

test("surface projection routes default titles and statuses through translate while preserving user labels", () => {
  const now = new Date(2025, 11, 18, 10, 0, 0).getTime();
  const translate = (s) => `[${s}]`;
  const engine = createClockEngine({ nowMs: now });

  assert.equal(engine.getSurfaceProjection(now, true, { translate }).title, "[Local Time]");

  engine.dispatch({ type: "addWorldClock", city: { id: "london", city: "London", country: "UK", iana: "Europe/London", offsetMinutes: 0, abbr: "GMT" } }, now);
  const worldProj = engine.getSurfaceProjection(now, true, { translate, localOffsetMinutes: 0 });
  assert.equal(worldProj.title, "[World Clock]");
  assert.equal(worldProj.worldClocks[0].dayDeltaLabel, "[Today]");
  assert.equal(worldProj.worldClocks[0].relativeOffsetLabel, "[Same time]");

  engine.dispatch({ type: "addAlarm", id: "a1", hour: 15, minute: 0, label: "", enabled: true }, now);
  assert.equal(engine.getSurfaceProjection(now, true, { translate }).title, "[Next Alarm]");

  engine.dispatch({ type: "stopwatchStart" }, now);
  assert.equal(engine.getSurfaceProjection(now + 1000, true, { translate }).quickItems[0].title, "[Stopwatch]");

  engine.dispatch({ type: "enqueueAlert", id: "al-user", sourceType: "alarm", sourceId: "a1", label: "Wake Up", startedAtMs: now }, now);
  engine.dispatch({ type: "enqueueAlert", id: "al-anon", sourceType: "timer", sourceId: "t1", label: "", startedAtMs: now }, now);
  const ringProj = engine.getSurfaceProjection(now + 1000, true, { translate });
  assert.equal(ringProj.title, "Wake Up");
  assert.equal(ringProj.subtitle, "[[Alarm ringing] · +1 more]");
  assert.equal(ringProj.ringingRows[0].title, "Wake Up");
  assert.equal(ringProj.ringingRows[0].subtitle, "[Alarm ringing]");
  assert.equal(ringProj.ringingRows[1].title, "[Timer]");
  assert.equal(ringProj.ringingRows[1].subtitle, "[Timer] • -00:01");
});
