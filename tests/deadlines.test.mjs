import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine } from "../engine/engine.mjs";

for (const type of ["pauseTimer", "pauseAllTimers", "pomodoroPause", "pomodoroToggle"]) {
  test(type + " respects deadlines between ticks", () => {
    for (const delta of [-1, 0, 100]) {
      const engine = createClockEngine({ nowMs: 0, rawSettings: { pomodoroWorkMinutes: 1 } });
      const pomo = type.startsWith("pomodoro");
      let id;
      if (pomo) engine.dispatch({ type: "pomodoroStart" }, 0);
      else {
        id = engine.dispatch({ type: "startTimer", durationMs: 60000 }, 0).snapshot.state.timers[0].id;
        engine.dispatch({ type: "startTimer", durationMs: 90000 }, 0);
      }
      const { snapshot, effects } = engine.dispatch({ type, id }, 60000 + delta);
      const item = pomo ? snapshot.state.pomodoro : snapshot.state.timers[0];
      assert.equal(item.status, delta < 0 ? "paused" : "ringing");
      if (delta < 0) assert.equal(item.remainingMs, 1);
      if (!pomo) assert.equal(snapshot.state.timers[1].status, type === "pauseTimer" ? "running" : "paused");
      assert.equal(effects.filter(e => e.type === "showNotification").length, delta < 0 ? 0 : 1);
      assert.equal(engine.tick(60250).effects.some(e => e.type === "showNotification"), false);
    }
  });
}

test("a timer missing its deadline recovers as paused", () => {
  const engine = createClockEngine();
  const timer = { id: "bad", durationMs: 5000, remainingMs: 3000, status: "running", endAtMs: null };
  const { snapshot } = engine.hydrateState({ timers: [timer] }, 5000);
  assert.equal(snapshot.state.timers[0].status, "paused");
  assert.equal(snapshot.state.timers[0].remainingMs, 3000);
});

test("automatic phases keep scheduled boundaries and emit only the latest completion", () => {
  const rawSettings = { pomodoroWorkMinutes: 5, pomodoroShortBreakMinutes: 2,
    pomodoroLongBreakMinutes: 4, pomodoroSessionsPerCycle: 2, pomodoroAutoAdvance: true };
  const engine = createClockEngine({ nowMs: 0, rawSettings });
  engine.dispatch({ type: "pomodoroStart" }, 0);
  const saved = engine.serializeState();
  const minute = 60000;
  assert.equal(engine.tick(6 * minute).snapshot.state.pomodoro.endAtMs, 7 * minute);
  const { snapshot, effects } = engine.tick(29 * minute);
  assert.equal(snapshot.state.pomodoro.phase, "longBreak");
  assert.equal(snapshot.state.pomodoro.completedWorkSessions, 4);
  assert.equal(snapshot.state.pomodoro.endAtMs, 32 * minute);
  assert.equal(effects.filter(e => e.type === "showNotification").length, 1);
  const restored = createClockEngine({ rawSettings }).hydrateState(saved, 29 * minute);
  assert.equal(restored.snapshot.state.pomodoro.status, "idle");
  assert.equal(restored.snapshot.ringingAlerts.length, 0);
});
