import test from "node:test";
import assert from "node:assert/strict";
import { createClockEngine, formatStopwatchDuration, getCurrentLapSplitMs, getStopwatchElapsedMs } from "../engine/engine.mjs";

const T0 = 1766077200000;

test("stopwatch tracks elapsed time, laps across pause/resume, reset, and clipboard export", () => {
  const engine = createClockEngine({ nowMs: T0 });
  for (const type of ["stopwatchLap", "stopwatchReset", "stopwatchCopyLaps"]) assert.deepEqual(engine.dispatch({ type }, T0).effects, []);

  assert.equal(engine.dispatch({ type: "stopwatchStart" }, T0).snapshot.hasActiveWork, true);
  assert.deepEqual(engine.dispatch({ type: "stopwatchStart" }, T0 + 250).effects, []);
  engine.dispatch({ type: "stopwatchLap" }, T0 + 5120);
  assert.equal(getCurrentLapSplitMs(engine.getSnapshot(T0 + 6500).state.stopwatch, T0 + 6500), 1380);

  engine.dispatch({ type: "stopwatchPause" }, T0 + 7000);
  assert.equal(getStopwatchElapsedMs(engine.getSnapshot(T0 + 9999).state.stopwatch, T0 + 9999), 7000);
  assert.deepEqual(engine.dispatch({ type: "stopwatchLap" }, T0 + 8000).effects, []);

  engine.dispatch({ type: "stopwatchToggle" }, T0 + 12000);
  assert.deepEqual(engine.dispatch({ type: "stopwatchLap" }, T0 + 13570).snapshot.state.stopwatch.laps, [
    { index: 1, splitMs: 5120, totalMs: 5120 }, { index: 2, splitMs: 3450, totalMs: 8570 },
  ]);
  assert.deepEqual(engine.dispatch({ type: "stopwatchCopyLaps" }, T0 + 14000).effects, [{
    type: "copyClipboard",
    text: "Lap 1 | Split 00:05.120 | Total 00:05.120\nLap 2 | Split 00:03.450 | Total 00:08.570",
    toastMessage: "Copied 2 laps to clipboard",
  }]);
  assert.deepEqual(engine.dispatch({ type: "stopwatchReset" }, T0 + 15000).snapshot.state.stopwatch, { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] });
  assert.deepEqual(engine.dispatch({ type: "stopwatchReset" }, T0 + 16000).effects, []);
});

test("formatStopwatchDuration handles ms, centis, seconds, hours, and invalid inputs", () => {
  for (const [ms, opts, exp] of [
    [0, undefined, "00:00.000"], [65432, undefined, "01:05.432"], [3661009, undefined, "01:01:01.009"],
    [-500, undefined, "00:00.000"], [Number.NaN, undefined, "00:00.000"],
    [65439, { precision: "centis" }, "01:05.43"], [3661999, { precision: "seconds" }, "01:01:01"],
  ]) assert.equal(formatStopwatchDuration(ms, opts), exp);
});

test("stopwatch survives restart hydration while running or paused and sanitizes corrupt laps", () => {
  const before = createClockEngine({ nowMs: T0 });
  for (const [type, dt] of [["stopwatchStart", 0], ["stopwatchPause", 4000], ["stopwatchStart", 10000], ["stopwatchLap", 11500]])
    before.dispatch({ type }, T0 + dt);

  const runningAfter = createClockEngine({ nowMs: T0 + 40000, rawState: structuredClone(before.serializeState()) });
  assert.equal(getStopwatchElapsedMs(runningAfter.getSnapshot(T0 + 40000).state.stopwatch, T0 + 40000), 34000);
  assert.deepEqual(runningAfter.dispatch({ type: "stopwatchLap" }, T0 + 40000).snapshot.state.stopwatch.laps[1], { index: 2, splitMs: 28500, totalMs: 34000 });

  runningAfter.dispatch({ type: "stopwatchPause" }, T0 + 41250);
  const pausedAfter = createClockEngine({ nowMs: T0 + 101250, rawState: structuredClone(runningAfter.serializeState()) });
  assert.equal(getStopwatchElapsedMs(pausedAfter.getSnapshot(T0 + 101250).state.stopwatch, T0 + 101250), 35250);

  const corrupt = createClockEngine({
    nowMs: T0,
    rawState: { schemaVersion: 1, stopwatch: { running: false, startedAtMs: null, accumulatedMs: 5000, laps: [null, { index: 1.9, splitMs: 2000, totalMs: 2000 }, { splitMs: 3000, totalMs: 5000 }] } },
  });
  assert.deepEqual(corrupt.getSnapshot(T0).state.stopwatch.laps, [
    { index: 1, splitMs: 2000, totalMs: 2000 }, { index: 2, splitMs: 3000, totalMs: 5000 },
  ]);
});
