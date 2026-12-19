import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine } from "../engine/engine.mjs";

const BASE_NOW = Date.UTC(2025, 11, 18, 17, 5, 30);
const LONDON = { id: "london", city: "London", country: "UK", iana: "Europe/London", offsetMinutes: 0, abbr: "GMT" };

test("surface projection cascades deterministically through active, snoozed, paused, alarm, and world clock tiers", () => {
  const now = new Date(2025, 11, 18, 10, 0, 0).getTime(), t1 = now + 5_000;
  const engine = createClockEngine({ nowMs: now });
  const send = (cmd, at = t1) => engine.dispatch(cmd, at);
  for (const cmd of [
    { type: "addWorldClock", city: LONDON },
    { type: "addAlarm", id: "alm-1", hour: 15, minute: 0, label: "Meeting", enabled: true },
    { type: "stopwatchStart" },
    { type: "pomodoroStart" },
    { type: "startTimer", id: "tmr-1", durationMs: 5 * 60_000, label: "Coffee" },
    { type: "enqueueAlert", id: "al-1", sourceType: "timer", sourceId: "tmr-done", label: "Done", startedAtMs: now },
  ]) send(cmd, now);

  const check = (kind, pLabel, sLabel, paused = false) => {
    const p = engine.getSurfaceProjection(t1, true);
    assert.equal(p.kind, kind);
    assert.equal(p.primaryAction?.label ?? null, pLabel);
    assert.equal(p.secondaryAction?.label ?? null, sLabel);
    if (paused) assert.equal(p.isPaused, true);
    return p;
  };

  // 1. Ringing -> 2. Timer -> 3. Pomodoro -> 4. Stopwatch -> 6. Paused cascade -> 7. Alarm -> 8. World clock
  check("ringing", "Dismiss", "+1 min");
  send({ type: "dismissAllAlerts" }); check("timer", "Pause", "+1 min");
  send({ type: "pauseTimer", id: "tmr-1" }); check("pomodoro", "Pause", "Skip");
  send({ type: "pomodoroPause" }); check("stopwatch", "Pause", "Lap");
  send({ type: "stopwatchPause" });
  const pausedTimer = check("timer", "Resume", "+1 min", true);
  assert.equal(pausedTimer.icon, "pause");
  assert.deepEqual(pausedTimer.primaryAction.command, { type: "resumeTimer", id: "tmr-1" });
  send({ type: "deleteTimer", id: "tmr-1" }); check("pomodoro", "Resume", "Reset", true);
  send({ type: "pomodoroReset", resetCycle: true }); check("stopwatch", "Resume", "Reset", true);
  send({ type: "stopwatchReset" }); check("alarm", null, null);
  send({ type: "toggleAlarm", id: "alm-1", enabled: false }); check("worldClock", null, null);
});

test("projection owns ringing rows, overtime toggle, timer tie-breaks, snoozed alarm priority, and hidden-tab routing", () => {
  const now = new Date(2025, 11, 18, 10, 0, 0).getTime();
  const engine = createClockEngine({ nowMs: now, rawSettings: { showWorldClockTab: false, showPomodoroTab: false } });
  const send = (cmd, at) => engine.dispatch(cmd, at);
  const proj = (at, use24 = true, opts) => engine.getSurfaceProjection(at, use24, opts);

  const utcOpts = { localOffsetMinutes: 0, localTimezoneAbbr: "UTC" };
  const emptyProj = proj(BASE_NOW, false, utcOpts);
  assert.equal(emptyProj.primaryText, "5:05 PM");
  assert.equal(emptyProj.targetSubTab, "alarm");
  engine.updateSettings({ timeFormatOverride: "24h", showPomodoroTab: false }, now);
  assert.equal(proj(BASE_NOW, false, utcOpts).primaryText, "17:05");

  send({ type: "pomodoroStart" }, now);
  send({ type: "pomodoroPause" }, now + 1000);
  const hiddenPausedPomo = proj(now + 1000);
  assert.equal(hiddenPausedPomo.isPaused, true);
  assert.equal(hiddenPausedPomo.targetSubTab, "alarm");
  assert.equal(hiddenPausedPomo.quickItems[0].targetSubTab, "alarm");

  // Snoozed alarm beats paused work and carries Cancel Snooze action
  send({ type: "addAlarm", id: "early", hour: 11, minute: 15, label: "Standup", enabled: true }, now);
  const at1115 = new Date(2025, 11, 18, 11, 15, 0).getTime();
  engine.tick(at1115);
  send({ type: "snoozeAlarm", id: "early", durationMinutes: 10 }, at1115);
  send({ type: "addAlarm", id: "sooner", hour: 11, minute: 18, enabled: true }, at1115);
  const snoozed = proj(at1115 + 60_000);
  send({ type: "deleteAlarm", id: "sooner" }, at1115 + 60_000);
  assert.equal(snoozed.kind, "alarm");
  assert.equal(snoozed.alarmIsSnoozed, true);
  assert.equal(snoozed.icon, "snooze");
  assert.equal(snoozed.isActive, true);
  assert.equal(snoozed.primaryAction.label, "Cancel Snooze");
  assert.deepEqual(snoozed.primaryAction.command, { type: "cancelAlarmSnooze", id: "early" });
  assert.equal(snoozed.quickItems.find((row) => row.id === "alarm:early")?.primary.label, "Cancel Snooze");

  // Shortest running timer wins; equal remaining breaks by shorter total duration then id
  send({ type: "pomodoroReset", resetCycle: true }, at1115 + 60_000);
  send({ type: "startTimer", id: "t-long", durationMs: 10 * 60_000, label: "Pasta" }, at1115 + 60_000);
  send({ type: "startTimer", id: "t-b", durationMs: 9 * 60_000, label: "B" }, at1115 + 120_000);
  send({ type: "startTimer", id: "t-a", durationMs: 9 * 60_000, label: "A" }, at1115 + 120_000);
  assert.equal(proj(at1115 + 120_000).timerId, "t-a");

  // Ringing timer formats overtime; alarm preempts timer > pomodoro; hidden pomodoro falls back to "alarm"
  send({ type: "startTimer", id: "t-done", durationMs: 10_000, label: "Eggs" }, at1115 + 120_000);
  const atOver = at1115 + 142_000;
  engine.tick(atOver);
  const overProj = proj(atOver);
  assert.equal(overProj.primaryText, "-00:12");
  assert.equal(overProj.ringingRows[0].subtitle, "Timer • -00:12");
  assert.equal(overProj.ringingRows[0].secondary.label, "+1 min");

  engine.updateSettings({ timerOvertimeEnabled: false, showPomodoroTab: false }, atOver);
  const noOverProj = proj(atOver);
  assert.equal(noOverProj.primaryText, "00:00");
  assert.equal(noOverProj.ringingRows[0].subtitle, "Timer finished");

  send({ type: "enqueueAlert", id: "al-p", sourceType: "pomodoro", sourceId: "pomodoro", label: "", startedAtMs: atOver }, atOver);
  send({ type: "enqueueAlert", id: "al-a", sourceType: "alarm", sourceId: "early", label: "Wake", startedAtMs: atOver }, atOver);
  const multi = proj(atOver);
  assert.equal(multi.alertSourceType, "alarm");
  assert.equal(multi.primaryAction.label, "Dismiss");
  assert.equal(multi.secondaryAction.label, "Snooze");
  assert.equal(multi.ringingRows.length, 3);
  assert.equal(multi.ringingRows.find((r) => r.id === "al-a").icon, "alarm");
  assert.equal(multi.ringingRows.find((r) => r.id === "al-p").secondary, null);

  send({ type: "dismissAlert", alertId: "al-a" }, atOver);
  send({ type: "dismissAlert", alertId: proj(atOver).alertId }, atOver);
  const hiddenPomo = proj(atOver);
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

  for (const [start, pause, reset, dt] of [
    [{ type: "pomodoroStart" }, { type: "pomodoroPause" }, { type: "pomodoroReset", resetCycle: true }, 1000],
    [{ type: "stopwatchStart" }, { type: "stopwatchPause" }, { type: "stopwatchReset" }, 2000],
  ]) {
    engine.dispatch(start, BASE_NOW + dt - 1000);
    engine.dispatch(pause, BASE_NOW + dt);
    assert.equal(vis(BASE_NOW + dt), true);
    engine.dispatch(reset, BASE_NOW + dt);
    assert.equal(vis(BASE_NOW + dt), false);
  }
});

test("middle-click follows capsule priority independently of popup order", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  let now = BASE_NOW;
  const rows = () => engine.getSurfaceProjection(now, true).quickItems;
  const action = () => engine.getSurfaceProjection(now, true).primaryAction;
  const click = () => engine.dispatch(action().command, now);

  assert.deepEqual(rows(), []);
  for (const cmd of [
    { type: "stopwatchStart" },
    { type: "pomodoroStart" },
    { type: "startTimer", id: "long", durationMs: 5000 },
    { type: "startTimer", id: "short", durationMs: 1000 },
  ]) engine.dispatch(cmd, now);
  engine.tick(now += 1200);

  assert.equal(rows()[0].isRinging, true);
  assert.equal(action().label, "Dismiss");
  assert.equal(rows()[0].secondary.label, "+1 min");
  click(); assert.equal(action().label, "Pause"); assert.deepEqual(action().command, { type: "pauseTimer", id: "long" });
  click(); assert.equal(action().command.type, "pomodoroPause");
  click(); assert.equal(action().command.type, "stopwatchPause");
  click(); assert.equal(rows()[0].isPaused, true); assert.equal(action().label, "Resume");
  assert.deepEqual(action().command, { type: "resumeTimer", id: "long" });
  click(); assert.equal(engine.getSurfaceProjection(now, true).timerId, "long");
});

test("surface projection routes default titles and statuses through translate while preserving user labels", () => {
  const now = new Date(2025, 11, 18, 10, 0, 0).getTime();
  const translate = (s) => `[${s}]`;
  const engine = createClockEngine({ nowMs: now });
  const proj = (at = now, extra = {}) => engine.getSurfaceProjection(at, true, { translate, ...extra });

  assert.equal(proj().title, "[Local Time]");

  engine.dispatch({ type: "addWorldClock", city: LONDON }, now);
  const worldProj = proj(now, { localOffsetMinutes: 0 });
  assert.equal(worldProj.title, "[World Clock]");
  assert.equal(worldProj.worldClocks[0].dayDeltaLabel, "[Today]");
  assert.equal(worldProj.worldClocks[0].relativeOffsetLabel, "[Same time]");

  engine.dispatch({ type: "addAlarm", id: "a1", hour: 15, minute: 0, label: "", enabled: true }, now);
  assert.equal(proj().title, "[Next Alarm]");

  engine.dispatch({ type: "stopwatchStart" }, now);
  assert.equal(proj(now + 1000).quickItems[0].title, "[Stopwatch]");

  engine.dispatch({ type: "enqueueAlert", id: "al-user", sourceType: "alarm", sourceId: "a1", label: "Wake Up", startedAtMs: now }, now);
  engine.dispatch({ type: "enqueueAlert", id: "al-anon", sourceType: "timer", sourceId: "t1", label: "", startedAtMs: now }, now);
  const ringProj = proj(now + 1000);
  assert.equal(ringProj.title, "Wake Up");
  assert.equal(ringProj.subtitle, "[[Alarm ringing] · +1 more]");
  assert.equal(ringProj.ringingRows[0].title, "Wake Up");
  assert.equal(ringProj.ringingRows[0].subtitle, "[Alarm ringing]");
  assert.equal(ringProj.ringingRows[1].title, "[Timer]");
  assert.equal(ringProj.ringingRows[1].subtitle, "[Timer] • -00:01");
});

test("deleting a paused timer from the pill removes only that countdown across restarts", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  const projection = () => engine.getSurfaceProjection(BASE_NOW, true);
  const presets = structuredClone(engine.serializeState().timerPresets);
  for (const [id, durationMs] of [["long", 60000], ["short", 5000]])
    engine.dispatch({ type: "startTimer", id, label: "Tea", durationMs }, BASE_NOW);
  const before = projection().quickItems.map((row) => row.id);
  assert.deepEqual(before, ["timer:long", "timer:short"]);
  assert.equal(projection().timerId, "short");
  const short = projection().quickItems[1];
  assert.equal(short.secondary.label, "+1 min");
  engine.dispatch(short.primary.command, BASE_NOW);
  assert.equal(projection().timerId, "long");
  assert.deepEqual(projection().quickItems.map((row) => row.id), before);
  const [running, paused] = projection().quickItems;
  assert.equal(running.id, "timer:long");
  assert.equal(paused.primary.label, "Resume");
  assert.equal(paused.secondary.label, "Delete");
  assert.equal(paused.secondary.danger, true);
  assert.ok(engine.dispatch(paused.secondary.command, BASE_NOW).effects.some((e) => e.type === "persistState"));
  const saved = engine.serializeState();
  assert.deepEqual(saved.timers.map((t) => t.id), ["long"]);
  assert.deepEqual(saved.timerPresets, presets);
  const { state } = createClockEngine({ nowMs: BASE_NOW, rawState: saved }).tick(BASE_NOW + 6000).snapshot;
  assert.equal(state.activeAlerts.length, 0);
  assert.equal(state.timers[0].status, "running");
});

test("capsule reports lap count while running and paused, then clears it on reset", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  const row = () => engine.getSurfaceProjection(BASE_NOW + 3000, true).quickItems[0];
  engine.dispatch({ type: "stopwatchStart" }, BASE_NOW);
  assert.equal(row()?.title, "Stopwatch");
  assert.equal(row()?.secondary?.label, "Lap");
  engine.dispatch({ type: "stopwatchLap" }, BASE_NOW + 1000);
  assert.equal(row()?.title, "Stopwatch · 1 lap");
  engine.dispatch({ type: "stopwatchLap" }, BASE_NOW + 2000);
  engine.dispatch({ type: "stopwatchPause" }, BASE_NOW + 3000);
  assert.equal(row()?.title, "Stopwatch · 2 laps");
  assert.equal(row()?.primary.label, "Resume");
  assert.equal(row()?.secondary?.label, "Reset");
  assert.equal(row()?.secondary?.danger, true);
  assert.ok(engine.dispatch(row().secondary.command, BASE_NOW + 3000).effects.some((e) => e.type === "persistState"));
  assert.equal(row(), undefined);
  assert.equal(engine.getSnapshot(BASE_NOW + 3000).barVisible, false);
  const restored = createClockEngine({ nowMs: BASE_NOW + 4000, rawState: engine.serializeState() });
  assert.equal(restored.getSnapshot(BASE_NOW + 4000).state.stopwatch.accumulatedMs, 0);
  assert.equal(restored.getSnapshot(BASE_NOW + 4000).state.stopwatch.laps.length, 0);
});

test("resetting a paused Pomodoro from the pill clears the paused phase while preserving cycle progress", () => {
  const engine = createClockEngine({ nowMs: BASE_NOW });
  const row = (t) => engine.getSurfaceProjection(t, true).quickItems[0];
  engine.dispatch({ type: "pomodoroSkip" }, BASE_NOW); // advance to Short Break (1 completed work session)
  engine.dispatch({ type: "pomodoroStart" }, BASE_NOW);
  assert.equal(row(BASE_NOW + 1000)?.secondary?.label, "Skip");
  engine.dispatch({ type: "pomodoroPause" }, BASE_NOW + 5000);
  const paused = row(BASE_NOW + 5000);
  assert.equal(paused?.primary.label, "Resume");
  assert.equal(paused?.secondary?.label, "Reset");
  assert.equal(paused?.secondary?.danger, true);
  assert.ok(engine.dispatch(paused.secondary.command, BASE_NOW + 5000).effects.some((e) => e.type === "persistState"));
  assert.equal(row(BASE_NOW + 5000), undefined);
  assert.equal(engine.getSnapshot(BASE_NOW + 5000).barVisible, false);
  const restored = createClockEngine({ nowMs: BASE_NOW + 6000, rawState: engine.serializeState() }).getSnapshot(BASE_NOW + 6000).state.pomodoro;
  assert.equal(restored.status, "idle");
  assert.equal(restored.phase, "shortBreak");
  assert.equal(restored.completedWorkSessions, 1);
  assert.equal(restored.remainingMs, restored.durationMs);
});
