import test from "node:test";
import assert from "node:assert/strict";
import {
  createClockEngine,
  formatStopwatchDuration,
  formatStopwatchLapsForClipboard,
  getCurrentLapSplitMs,
  getStopwatchElapsedMs,
} from "../engine/engine.mjs";

const T0 = 1766077200000; // 2025-12-18T17:00:00.000Z

test("stopwatch tracks millisecond elapsed time across start, pause, resume, and toggle cycles", () => {
  const engine = createClockEngine({ nowMs: T0 });

  assert.equal(getStopwatchElapsedMs(engine.getSnapshot(T0).state.stopwatch, T0), 0);

  // Start at T0
  const started = engine.dispatch({ type: "stopwatchStart" }, T0);
  assert.equal(started.snapshot.state.stopwatch.running, true);
  assert.equal(started.snapshot.state.stopwatch.startedAtMs, T0);
  assert.equal(started.snapshot.state.stopwatch.accumulatedMs, 0);
  assert.equal(started.snapshot.hasActiveWork, true);
  assert.equal(started.snapshot.barVisible, true);
  assert.deepEqual(
    started.effects.map((e) => e.type),
    ["persistState"],
  );

  // Duplicate start is a no-op (does not reset startedAtMs or emit persistState)
  const dupStart = engine.dispatch({ type: "stopwatchStart" }, T0 + 250);
  assert.equal(dupStart.snapshot.state.stopwatch.startedAtMs, T0);
  assert.deepEqual(dupStart.effects, []);

  // Elapsed after 1234ms while running
  assert.equal(
    getStopwatchElapsedMs(dupStart.snapshot.state.stopwatch, T0 + 1234),
    1234,
  );

  // Pause at T0 + 1234ms banks accumulated time
  const paused = engine.dispatch({ type: "stopwatchPause" }, T0 + 1234);
  assert.equal(paused.snapshot.state.stopwatch.running, false);
  assert.equal(paused.snapshot.state.stopwatch.startedAtMs, null);
  assert.equal(paused.snapshot.state.stopwatch.accumulatedMs, 1234);
  assert.equal(paused.snapshot.hasActiveWork, false);
  assert.deepEqual(
    paused.effects.map((e) => e.type),
    ["persistState"],
  );

  // Elapsed does not advance while paused
  assert.equal(
    getStopwatchElapsedMs(paused.snapshot.state.stopwatch, T0 + 9999),
    1234,
  );

  // Duplicate pause is a no-op
  const dupPause = engine.dispatch({ type: "stopwatchPause" }, T0 + 10000);
  assert.deepEqual(dupPause.effects, []);

  // Toggle resumes at T0 + 10000
  const resumed = engine.dispatch({ type: "stopwatchToggle" }, T0 + 10000);
  assert.equal(resumed.snapshot.state.stopwatch.running, true);
  assert.equal(resumed.snapshot.state.stopwatch.startedAtMs, T0 + 10000);
  assert.equal(resumed.snapshot.state.stopwatch.accumulatedMs, 1234);
  assert.equal(
    getStopwatchElapsedMs(resumed.snapshot.state.stopwatch, T0 + 12567),
    3801,
  );

  // Toggle pauses again at T0 + 12567
  const paused2 = engine.dispatch({ type: "stopwatchToggle" }, T0 + 12567);
  assert.equal(paused2.snapshot.state.stopwatch.running, false);
  assert.equal(paused2.snapshot.state.stopwatch.accumulatedMs, 3801);
});

test("stopwatch records laps with split deltas and cumulative totals across pause/resume cycles", () => {
  const engine = createClockEngine({ nowMs: T0 });

  // Recording a lap while idle is a no-op
  const idleLap = engine.dispatch({ type: "stopwatchLap" }, T0 + 100);
  assert.deepEqual(idleLap.snapshot.state.stopwatch.laps, []);
  assert.deepEqual(idleLap.effects, []);

  // Start at T0 and record Lap 1 at +5120ms
  engine.dispatch({ type: "stopwatchStart" }, T0);
  const lap1 = engine.dispatch({ type: "stopwatchLap" }, T0 + 5120);
  assert.deepEqual(
    lap1.effects.map((e) => e.type),
    ["persistState"],
  );
  assert.deepEqual(lap1.snapshot.state.stopwatch.laps, [
    { index: 1, splitMs: 5120, totalMs: 5120 },
  ]);

  // Live current lap split at +6500ms is 1380ms
  assert.equal(
    getCurrentLapSplitMs(lap1.snapshot.state.stopwatch, T0 + 6500),
    1380,
  );

  // Pause at +7000ms (total 7000ms); attempting a lap while paused is ignored
  engine.dispatch({ type: "stopwatchPause" }, T0 + 7000);
  const pausedLap = engine.dispatch({ type: "stopwatchLap" }, T0 + 8000);
  assert.equal(pausedLap.snapshot.state.stopwatch.laps.length, 1);
  assert.deepEqual(pausedLap.effects, []);

  // Resume at +12000ms and record Lap 2 at +13570ms (additional 1570ms => total 8570ms, split 3450ms)
  engine.dispatch({ type: "stopwatchStart" }, T0 + 12000);
  const lap2 = engine.dispatch({ type: "stopwatchLap" }, T0 + 13570);
  assert.deepEqual(lap2.snapshot.state.stopwatch.laps, [
    { index: 1, splitMs: 5120, totalMs: 5120 },
    { index: 2, splitMs: 3450, totalMs: 8570 },
  ]);

  // Record Lap 3 at +14000ms (additional 430ms => total 9000ms, split 430ms)
  const lap3 = engine.dispatch({ type: "stopwatchLap" }, T0 + 14000);
  assert.deepEqual(lap3.snapshot.state.stopwatch.laps, [
    { index: 1, splitMs: 5120, totalMs: 5120 },
    { index: 2, splitMs: 3450, totalMs: 8570 },
    { index: 3, splitMs: 430, totalMs: 9000 },
  ]);
});

test("stopwatchReset clears elapsed time, running state, and laps, and is idempotent when idle", () => {
  const engine = createClockEngine({ nowMs: T0 });

  // Already clean idle => no-op
  const noop = engine.dispatch({ type: "stopwatchReset" }, T0);
  assert.deepEqual(noop.effects, []);

  // Start, record a lap, then reset while running
  engine.dispatch({ type: "stopwatchStart" }, T0);
  engine.dispatch({ type: "stopwatchLap" }, T0 + 2500);

  const resetRes = engine.dispatch({ type: "stopwatchReset" }, T0 + 3000);
  assert.equal(resetRes.snapshot.state.stopwatch.running, false);
  assert.equal(resetRes.snapshot.state.stopwatch.startedAtMs, null);
  assert.equal(resetRes.snapshot.state.stopwatch.accumulatedMs, 0);
  assert.deepEqual(resetRes.snapshot.state.stopwatch.laps, []);
  assert.equal(resetRes.snapshot.hasActiveWork, false);
  assert.deepEqual(
    resetRes.effects.map((e) => e.type),
    ["persistState"],
  );

  // Subsequent reset is a no-op
  const secondReset = engine.dispatch({ type: "stopwatchReset" }, T0 + 4000);
  assert.deepEqual(secondReset.effects, []);
});

test("formatStopwatchDuration formats millisecond, centisecond, and second precision cleanly", () => {
  assert.equal(formatStopwatchDuration(0), "00:00.000");
  assert.equal(formatStopwatchDuration(7), "00:00.007");
  assert.equal(formatStopwatchDuration(65432), "01:05.432");
  assert.equal(formatStopwatchDuration(3661009), "01:01:01.009");
  assert.equal(formatStopwatchDuration(-500), "00:00.000");
  assert.equal(formatStopwatchDuration(Number.NaN), "00:00.000");

  assert.equal(formatStopwatchDuration(65439, { precision: "centis" }), "01:05.43");
  assert.equal(formatStopwatchDuration(65999, { precision: "seconds" }), "01:05");
  assert.equal(formatStopwatchDuration(3661999, { precision: "seconds" }), "01:01:01");
});

test("stopwatchCopyLaps formats lap summary and emits copyClipboard effect with toast confirmation", () => {
  const engine = createClockEngine({ nowMs: T0 });

  // Empty laps => empty formatted string and no effect
  assert.equal(formatStopwatchLapsForClipboard([]), "");
  const emptyCopy = engine.dispatch({ type: "stopwatchCopyLaps" }, T0);
  assert.deepEqual(emptyCopy.effects, []);

  // Single lap => singular toast message
  engine.dispatch({ type: "stopwatchStart" }, T0);
  engine.dispatch({ type: "stopwatchLap" }, T0 + 5120);
  const copyOne = engine.dispatch({ type: "stopwatchCopyLaps" }, T0 + 5200);
  assert.deepEqual(copyOne.effects, [
    {
      type: "copyClipboard",
      text: "Lap 1 | Split 00:05.120 | Total 00:05.120",
      toastMessage: "Copied 1 lap to clipboard",
    },
  ]);

  // Multiple laps => multi-line summary in lap order with plural toast message
  engine.dispatch({ type: "stopwatchLap" }, T0 + 8570);
  const copyTwo = engine.dispatch({ type: "stopwatchCopyLaps" }, T0 + 9000);
  assert.deepEqual(copyTwo.effects, [
    {
      type: "copyClipboard",
      text:
        "Lap 1 | Split 00:05.120 | Total 00:05.120\n" +
        "Lap 2 | Split 00:03.450 | Total 00:08.570",
      toastMessage: "Copied 2 laps to clipboard",
    },
  ]);
});

test("stopwatch survives restart hydration while running or paused and continues lap math", () => {
  // Running session with banked time + 1 lap before restart
  const engineBefore = createClockEngine({ nowMs: T0 });
  engineBefore.dispatch({ type: "stopwatchStart" }, T0);
  engineBefore.dispatch({ type: "stopwatchPause" }, T0 + 4000);
  engineBefore.dispatch({ type: "stopwatchStart" }, T0 + 10000);
  engineBefore.dispatch({ type: "stopwatchLap" }, T0 + 11500); // total 5500ms

  const persistedRunning = JSON.parse(JSON.stringify(engineBefore.serializeState()));

  // Restart 30 seconds later (at T0 + 40000): running stopwatch has 4000 + (40000 - 10000) = 34000ms
  const engineAfterRunning = createClockEngine({
    nowMs: T0 + 40000,
    rawState: persistedRunning,
  });
  const snapRunning = engineAfterRunning.getSnapshot(T0 + 40000);
  assert.equal(snapRunning.state.stopwatch.running, true);
  assert.equal(snapRunning.hasActiveWork, true);
  assert.equal(getStopwatchElapsedMs(snapRunning.state.stopwatch, T0 + 40000), 34000);

  // Recording Lap 2 after restart computes split from pre-restart Lap 1 (34000 - 5500 = 28500)
  const afterLap = engineAfterRunning.dispatch({ type: "stopwatchLap" }, T0 + 40000);
  assert.deepEqual(afterLap.snapshot.state.stopwatch.laps, [
    { index: 1, splitMs: 5500, totalMs: 5500 },
    { index: 2, splitMs: 28500, totalMs: 34000 },
  ]);

  // Pause and serialize -> restart 60s later -> stays frozen at paused total
  engineAfterRunning.dispatch({ type: "stopwatchPause" }, T0 + 41250); // total 35250ms
  const persistedPaused = JSON.parse(JSON.stringify(engineAfterRunning.serializeState()));

  const engineAfterPaused = createClockEngine({
    nowMs: T0 + 101250,
    rawState: persistedPaused,
  });
  const snapPaused = engineAfterPaused.getSnapshot(T0 + 101250);
  assert.equal(snapPaused.state.stopwatch.running, false);
  assert.equal(snapPaused.state.stopwatch.startedAtMs, null);
  assert.equal(snapPaused.hasActiveWork, false);
  assert.equal(getStopwatchElapsedMs(snapPaused.state.stopwatch, T0 + 101250), 35250);
  assert.equal(snapPaused.state.stopwatch.laps.length, 2);

  // Corrupted/partial lap entries sanitize with integer sequential indices
  const engineCorrupt = createClockEngine({
    nowMs: T0,
    rawState: {
      schemaVersion: 1,
      stopwatch: {
        running: false,
        startedAtMs: null,
        accumulatedMs: 5000,
        laps: [
          null,
          { index: 1.9, splitMs: 2000, totalMs: 2000 },
          { splitMs: 3000, totalMs: 5000 },
        ],
      },
    },
  });
  assert.deepEqual(engineCorrupt.getSnapshot(T0).state.stopwatch.laps, [
    { index: 1, splitMs: 2000, totalMs: 2000 },
    { index: 2, splitMs: 3000, totalMs: 5000 },
  ]);
});
