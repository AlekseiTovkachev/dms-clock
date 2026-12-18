import type { StopwatchLap, StopwatchState } from "./types.mjs";

export interface StopwatchTransitionResult {
  state: StopwatchState;
  changed: boolean;
}

export function getStopwatchElapsedMs(
  stopwatch: StopwatchState | null | undefined,
  nowMs: number,
): number {
  if (!stopwatch) {
    return 0;
  }
  const accumulated =
    typeof stopwatch.accumulatedMs === "number" && isFinite(stopwatch.accumulatedMs)
      ? Math.max(0, stopwatch.accumulatedMs)
      : 0;
  if (!stopwatch.running || stopwatch.startedAtMs === null || !isFinite(stopwatch.startedAtMs)) {
    return accumulated;
  }
  const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : stopwatch.startedAtMs;
  const delta = Math.max(0, effectiveNow - stopwatch.startedAtMs);
  return accumulated + delta;
}

export function getCurrentLapSplitMs(
  stopwatch: StopwatchState | null | undefined,
  nowMs: number,
): number {
  if (!stopwatch) {
    return 0;
  }
  const totalMs = getStopwatchElapsedMs(stopwatch, nowMs);
  const previousLap =
    stopwatch.laps.length > 0 ? stopwatch.laps[stopwatch.laps.length - 1] : undefined;
  const previousTotalMs = previousLap ? previousLap.totalMs : 0;
  return Math.max(0, totalMs - previousTotalMs);
}

export function recordStopwatchLap(
  state: StopwatchState,
  nowMs: number,
): StopwatchTransitionResult {
  if (!state.running) {
    return { state: state, changed: false };
  }
  const totalMs = getStopwatchElapsedMs(state, nowMs);
  const previousLap =
    state.laps.length > 0 ? state.laps[state.laps.length - 1] : undefined;
  const previousTotalMs = previousLap ? previousLap.totalMs : 0;
  const splitMs = Math.max(0, totalMs - previousTotalMs);
  const nextLap: StopwatchLap = {
    index: state.laps.length + 1,
    splitMs: splitMs,
    totalMs: totalMs,
  };
  const nextLaps = state.laps.slice();
  nextLaps.push(nextLap);
  return {
    state: {
      running: state.running,
      startedAtMs: state.startedAtMs,
      accumulatedMs: state.accumulatedMs,
      laps: nextLaps,
    },
    changed: true,
  };
}

export function startStopwatch(
  state: StopwatchState,
  nowMs: number,
): StopwatchTransitionResult {
  if (state.running) {
    return { state: state, changed: false };
  }
  return {
    state: {
      running: true,
      startedAtMs: nowMs,
      accumulatedMs: Math.max(0, state.accumulatedMs),
      laps: state.laps.slice(),
    },
    changed: true,
  };
}

export function pauseStopwatch(
  state: StopwatchState,
  nowMs: number,
): StopwatchTransitionResult {
  if (!state.running) {
    return { state: state, changed: false };
  }
  const elapsedMs = getStopwatchElapsedMs(state, nowMs);
  return {
    state: {
      running: false,
      startedAtMs: null,
      accumulatedMs: elapsedMs,
      laps: state.laps.slice(),
    },
    changed: true,
  };
}

export function toggleStopwatch(
  state: StopwatchState,
  nowMs: number,
): StopwatchTransitionResult {
  if (state.running) {
    return pauseStopwatch(state, nowMs);
  }
  return startStopwatch(state, nowMs);
}

export interface StopwatchFormatOptions {
  precision?: "ms" | "centis" | "seconds";
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}

export function formatStopwatchDuration(
  ms: number,
  options?: StopwatchFormatOptions,
): string {
  const safeMs = typeof ms === "number" && isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  const precision = options && options.precision ? options.precision : "ms";

  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const base =
    (hours > 0 ? pad(hours, 2) + ":" : "") + pad(minutes, 2) + ":" + pad(seconds, 2);

  if (precision === "seconds") {
    return base;
  }
  if (precision === "centis") {
    const centis = Math.floor((safeMs % 1000) / 10);
    return base + "." + pad(centis, 2);
  }
  const millis = safeMs % 1000;
  return base + "." + pad(millis, 3);
}

export function formatStopwatchLapsForClipboard(
  laps: StopwatchLap[] | null | undefined,
): string {
  if (!Array.isArray(laps) || laps.length === 0) {
    return "";
  }
  const lines: string[] = [];
  for (let i = 0; i < laps.length; i++) {
    const lap = laps[i];
    if (!lap) {
      continue;
    }
    const lapNum = typeof lap.index === "number" && isFinite(lap.index) && lap.index > 0
      ? Math.floor(lap.index)
      : i + 1;
    lines.push(
      "Lap " +
        String(lapNum) +
        " | Split " +
        formatStopwatchDuration(lap.splitMs) +
        " | Total " +
        formatStopwatchDuration(lap.totalMs),
    );
  }
  return lines.join("\n");
}

export function resetStopwatch(state: StopwatchState): StopwatchTransitionResult {
  if (
    !state.running &&
    state.startedAtMs === null &&
    state.accumulatedMs === 0 &&
    state.laps.length === 0
  ) {
    return { state: state, changed: false };
  }
  return {
    state: {
      running: false,
      startedAtMs: null,
      accumulatedMs: 0,
      laps: [],
    },
    changed: true,
  };
}
