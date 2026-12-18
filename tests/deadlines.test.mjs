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
