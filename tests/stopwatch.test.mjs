import test from "node:test";
import assert from "node:assert/strict";
import {
  createClockEngine,
  formatStopwatchDuration,
  getCurrentLapSplitMs,
  getStopwatchElapsedMs,
} from "../engine/engine.mjs";

const T0 = 1766077200000;

test("stopwatch tracks elapsed time, laps across pause/resume, reset, and clipboard export", () => {
  const engine = createClockEngine({ nowMs: T0 });

  // Idle no-ops
  assert.deepEqual(engine.dispatch({ type: "stopwatchLap" }, T0).effects, []);
  assert.deepEqual(engine.dispatch({ type: "stopwatchReset" }, T0).effects, []);
  assert.deepEqual(engine.dispatch({ type: "stopwatchCopyLaps" }, T0).effects, []);

  // Start, duplicate start no-op, lap 1
  const s1 = engine.dispatch({ type: "stopwatchStart" }, T0);
  assert.equal(s1.snapshot.hasActiveWork, true);
  assert.deepEqual(engine.dispatch({ type: "stopwatchStart" }, T0 + 250).effects, []);
  engine.dispatch({ type: "stopwatchLap" }, T0 + 5120);
  assert.equal(getCurrentLapSplitMs(engine.getSnapshot(T0 + 6500).state.stopwatch, T0 + 6500), 1380);

  // Pause banks elapsed; lap while paused is ignored
  engine.dispatch({ type: "stopwatchPause" }, T0 + 7000);
  assert.equal(getStopwatchElapsedMs(engine.getSnapshot(T0 + 9999).state.stopwatch, T0 + 9999), 7000);
  assert.deepEqual(engine.dispatch({ type: "stopwatchLap" }, T0 + 8000).effects, []);

  // Toggle resumes and records Lap 2 with split from Lap 1
  engine.dispatch({ type: "stopwatchToggle" }, T0 + 12000);
  const lap2 = engine.dispatch({ type: "stopwatchLap" }, T0 + 13570);
  assert.deepEqual(lap2.snapshot.state.stopwatch.laps, [
    { index: 1, splitMs: 5120, totalMs: 5120 },
    { index: 2, splitMs: 3450, totalMs: 8570 },
  ]);

  // Copy laps formats multi-line clipboard summary + toast
  const copied = engine.dispatch({ type: "stopwatchCopyLaps" }, T0 + 14000);
  assert.deepEqual(copied.effects, [{
    type: "copyClipboard",
    text: "Lap 1 | Split 00:05.120 | Total 00:05.120\nLap 2 | Split 00:03.450 | Total 00:08.570",
    toastMessage: "Copied 2 laps to clipboard",
  }]);

  // Reset clears everything and is idempotent
  const reset = engine.dispatch({ type: "stopwatchReset" }, T0 + 15000);
  assert.deepEqual(reset.snapshot.state.stopwatch, { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] });
  assert.deepEqual(engine.dispatch({ type: "stopwatchReset" }, T0 + 16000).effects, []);
});

test("formatStopwatchDuration handles ms, centis, seconds, hours, and invalid inputs", () => {
  assert.equal(formatStopwatchDuration(0), "00:00.000");
  assert.equal(formatStopwatchDuration(65432), "01:05.432");
  assert.equal(formatStopwatchDuration(3661009), "01:01:01.009");
  assert.equal(formatStopwatchDuration(-500), "00:00.000");
  assert.equal(formatStopwatchDuration(Number.NaN), "00:00.000");
  assert.equal(formatStopwatchDuration(65439, { precision: "centis" }), "01:05.43");
  assert.equal(formatStopwatchDuration(3661999, { precision: "seconds" }), "01:01:01");
});

test("stopwatch survives restart hydration while running or paused and sanitizes corrupt laps", () => {
  const before = createClockEngine({ nowMs: T0 });
  before.dispatch({ type: "stopwatchStart" }, T0);
  before.dispatch({ type: "stopwatchPause" }, T0 + 4000);
  before.dispatch({ type: "stopwatchStart" }, T0 + 10000);
  before.dispatch({ type: "stopwatchLap" }, T0 + 11500);

  const runningAfter = createClockEngine({ nowMs: T0 + 40000, rawState: JSON.parse(JSON.stringify(before.serializeState())) });
  assert.equal(getStopwatchElapsedMs(runningAfter.getSnapshot(T0 + 40000).state.stopwatch, T0 + 40000), 34000);
  const lap2 = runningAfter.dispatch({ type: "stopwatchLap" }, T0 + 40000);
  assert.deepEqual(lap2.snapshot.state.stopwatch.laps[1], { index: 2, splitMs: 28500, totalMs: 34000 });

  runningAfter.dispatch({ type: "stopwatchPause" }, T0 + 41250);
  const pausedAfter = createClockEngine({ nowMs: T0 + 101250, rawState: JSON.parse(JSON.stringify(runningAfter.serializeState())) });
  assert.equal(getStopwatchElapsedMs(pausedAfter.getSnapshot(T0 + 101250).state.stopwatch, T0 + 101250), 35250);

  const corrupt = createClockEngine({
    nowMs: T0,
    rawState: { schemaVersion: 1, stopwatch: { running: false, startedAtMs: null, accumulatedMs: 5000, laps: [null, { index: 1.9, splitMs: 2000, totalMs: 2000 }, { splitMs: 3000, totalMs: 5000 }] } },
  });
  assert.deepEqual(corrupt.getSnapshot(T0).state.stopwatch.laps, [
    { index: 1, splitMs: 2000, totalMs: 2000 },
    { index: 2, splitMs: 3000, totalMs: 5000 },
  ]);
});
