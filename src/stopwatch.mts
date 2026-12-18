import type { StopwatchLap, StopwatchState } from "./types.mjs";

export interface StopwatchTransitionResult {
  state: StopwatchState;
  changed: boolean;
}

export interface StopwatchFormatOptions {
  precision?: "ms" | "centis" | "seconds";
}

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

export function getStopwatchElapsedMs(stopwatch: StopwatchState | null | undefined, nowMs: number): number {
  if (!stopwatch) return 0;
  const acc = typeof stopwatch.accumulatedMs === "number" && isFinite(stopwatch.accumulatedMs) ? Math.max(0, stopwatch.accumulatedMs) : 0;
  if (!stopwatch.running || stopwatch.startedAtMs === null || !isFinite(stopwatch.startedAtMs)) return acc;
  const now = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : stopwatch.startedAtMs;
  return acc + Math.max(0, now - stopwatch.startedAtMs);
}

export function getCurrentLapSplitMs(stopwatch: StopwatchState | null | undefined, nowMs: number): number {
  if (!stopwatch) return 0;
  const prevTotal = stopwatch.laps[stopwatch.laps.length - 1]?.totalMs ?? 0;
  return Math.max(0, getStopwatchElapsedMs(stopwatch, nowMs) - prevTotal);
}

export function recordStopwatchLap(state: StopwatchState, nowMs: number): StopwatchTransitionResult {
  if (!state.running) return { state, changed: false };
  const totalMs = getStopwatchElapsedMs(state, nowMs);
  const prevTotal = state.laps[state.laps.length - 1]?.totalMs ?? 0;
  const lap: StopwatchLap = { index: state.laps.length + 1, splitMs: Math.max(0, totalMs - prevTotal), totalMs };
  return { state: { ...state, laps: [...state.laps, lap] }, changed: true };
}

export function startStopwatch(state: StopwatchState, nowMs: number): StopwatchTransitionResult {
  if (state.running) return { state, changed: false };
  return {
    state: { running: true, startedAtMs: nowMs, accumulatedMs: Math.max(0, state.accumulatedMs), laps: state.laps.slice() },
    changed: true,
  };
}

export function pauseStopwatch(state: StopwatchState, nowMs: number): StopwatchTransitionResult {
  if (!state.running) return { state, changed: false };
  return {
    state: { running: false, startedAtMs: null, accumulatedMs: getStopwatchElapsedMs(state, nowMs), laps: state.laps.slice() },
    changed: true,
  };
}

export const toggleStopwatch = (state: StopwatchState, nowMs: number): StopwatchTransitionResult =>
  state.running ? pauseStopwatch(state, nowMs) : startStopwatch(state, nowMs);

export function resetStopwatch(state: StopwatchState): StopwatchTransitionResult {
  if (!state.running && state.startedAtMs === null && state.accumulatedMs === 0 && state.laps.length === 0) {
    return { state, changed: false };
  }
  return { state: { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] }, changed: true };
}

export function formatStopwatchDuration(ms: number, options?: StopwatchFormatOptions): string {
  const safe = typeof ms === "number" && isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
  const precision = options?.precision ?? "ms";
  const totalSec = Math.floor(safe / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const base = `${h > 0 ? pad(h, 2) + ":" : ""}${pad(m, 2)}:${pad(s, 2)}`;
  if (precision === "seconds") return base;
  if (precision === "centis") return `${base}.${pad(Math.floor((safe % 1000) / 10), 2)}`;
  return `${base}.${pad(safe % 1000, 3)}`;
}

export function formatStopwatchLapsForClipboard(laps: StopwatchLap[] | null | undefined): string {
  if (!Array.isArray(laps) || laps.length === 0) return "";
  return laps
    .map((lap, i) => {
      const n = typeof lap.index === "number" && isFinite(lap.index) && lap.index > 0 ? Math.floor(lap.index) : i + 1;
      return `Lap ${n} | Split ${formatStopwatchDuration(lap.splitMs)} | Total ${formatStopwatchDuration(lap.totalMs)}`;
    })
    .join("\n");
}
