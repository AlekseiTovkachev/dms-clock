import type { ClockSettings, PomodoroPhase, PomodoroState } from "./types.mjs";

export const POMODORO_SOURCE_ID = "pomodoro";

export interface PomodoroTransitionResult {
  state: PomodoroState;
  changed: boolean;
}

export interface PomodoroAutoDndResult {
  state: PomodoroState;
  dndEffect: boolean | null;
  nextDndActive: boolean;
  changed: boolean;
}

export interface PomodoroNextPhase {
  nextPhase: PomodoroPhase;
  nextCompletedWorkSessions: number;
  nextDurationMs: number;
}

export interface PomodoroCompletionResult {
  completed: boolean;
  completedPhase: PomodoroPhase;
  completedAtMs: number;
  completionLabel: string;
  state: PomodoroState;
}

export const getPomodoroPhaseLabel = (phase: PomodoroPhase): string =>
  phase === "shortBreak" ? "Short Break" : phase === "longBreak" ? "Long Break" : "Work";

export const getPomodoroCompletionLabel = (completed: PomodoroPhase, next: PomodoroPhase): string =>
  completed === "work"
    ? `Work complete — ${getPomodoroPhaseLabel(next)} next`
    : `${getPomodoroPhaseLabel(completed)} complete — Back to Work`;

export const getPomodoroPhaseDurationMs = (phase: PomodoroPhase, settings: ClockSettings): number =>
  Math.max(
    1,
    phase === "shortBreak" ? settings.pomodoroShortBreakMinutes
    : phase === "longBreak" ? settings.pomodoroLongBreakMinutes
    : settings.pomodoroWorkMinutes,
  ) * 60_000;

export function getPomodoroSessionNumber(pomodoro: PomodoroState | null | undefined, settings: ClockSettings): number {
  const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
  if (!pomodoro) return 1;
  const completed = Math.max(0, Math.floor(pomodoro.completedWorkSessions));
  if (pomodoro.phase === "work") return (completed % perCycle) + 1;
  if (pomodoro.phase === "longBreak") return perCycle;
  return completed % perCycle || perCycle;
}

export function getPomodoroCompletedInCycle(pomodoro: PomodoroState | null | undefined, settings: ClockSettings): number {
  const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
  if (!pomodoro) return 0;
  if (pomodoro.phase === "longBreak") return perCycle;
  return Math.max(0, Math.floor(pomodoro.completedWorkSessions)) % perCycle;
}

export function getNextPomodoroTransition(
  phase: PomodoroPhase,
  completedWorkSessions: number,
  settings: ClockSettings,
): PomodoroNextPhase {
  const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
  const safe = Math.max(0, Math.floor(completedWorkSessions));
  if (phase === "work") {
    const nextCompleted = safe + 1;
    const nextPhase: PomodoroPhase = nextCompleted % perCycle === 0 ? "longBreak" : "shortBreak";
    return { nextPhase, nextCompletedWorkSessions: nextCompleted, nextDurationMs: getPomodoroPhaseDurationMs(nextPhase, settings) };
  }
  return { nextPhase: "work", nextCompletedWorkSessions: safe, nextDurationMs: getPomodoroPhaseDurationMs("work", settings) };
}

export function completePomodoroIfExpired(
  state: PomodoroState,
  settings: ClockSettings,
  nowMs: number,
): PomodoroCompletionResult {
  if (state.status !== "running" || state.endAtMs === null || !isFinite(state.endAtMs) || nowMs < state.endAtMs) {
    return { completed: false, completedPhase: state.phase, completedAtMs: nowMs, completionLabel: "", state };
  }
  const auto = settings.pomodoroAutoAdvance;
  let completedPhase = state.phase;
  let completedAtMs = state.endAtMs;
  let sessions = state.completedWorkSessions;
  // Skip whole cycles first so even a long suspend needs at most one cycle of work.
  if (auto) {
    const count = settings.pomodoroSessionsPerCycle;
    const cycleMs = count * getPomodoroPhaseDurationMs("work", settings)
      + (count - 1) * getPomodoroPhaseDurationMs("shortBreak", settings)
      + getPomodoroPhaseDurationMs("longBreak", settings);
    const cycles = Math.floor((nowMs - completedAtMs) / cycleMs);
    sessions += cycles * count;
    completedAtMs += cycles * cycleMs;
  }
  let next = getNextPomodoroTransition(completedPhase, sessions, settings);
  while (auto && nowMs - completedAtMs >= next.nextDurationMs) {
    completedPhase = next.nextPhase;
    completedAtMs += next.nextDurationMs;
    next = getNextPomodoroTransition(completedPhase, next.nextCompletedWorkSessions, settings);
  }
  return {
    completed: true,
    completedPhase,
    completedAtMs,
    completionLabel: getPomodoroCompletionLabel(completedPhase, next.nextPhase),
    state: {
      phase: next.nextPhase,
      status: auto ? "running" : "ringing",
      completedWorkSessions: next.nextCompletedWorkSessions,
      durationMs: next.nextDurationMs,
      remainingMs: next.nextDurationMs,
      endAtMs: auto ? completedAtMs + next.nextDurationMs : null,
      priorDndState: state.priorDndState,
    },
  };
}

export function getPomodoroRemainingMs(pomodoro: PomodoroState | null | undefined, nowMs: number): number {
  if (!pomodoro) return 0;
  if (pomodoro.status === "running" && pomodoro.endAtMs !== null && isFinite(pomodoro.endAtMs)) {
    const now = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : pomodoro.endAtMs;
    return Math.max(0, pomodoro.endAtMs - now);
  }
  return typeof pomodoro.remainingMs === "number" && isFinite(pomodoro.remainingMs) ? Math.max(0, pomodoro.remainingMs) : 0;
}

export function getPomodoroProgress(pomodoro: PomodoroState | null | undefined, nowMs: number): number {
  if (!pomodoro || pomodoro.durationMs <= 0) return 0;
  return Math.min(1, Math.max(0, getPomodoroRemainingMs(pomodoro, nowMs) / pomodoro.durationMs));
}

export function startPomodoro(state: PomodoroState, settings: ClockSettings, nowMs: number): PomodoroTransitionResult {
  if (state.status === "running") return { state, changed: false };
  const phaseMs = getPomodoroPhaseDurationMs(state.phase, settings);
  const durationMs = state.status === "paused" && state.durationMs > 0 ? state.durationMs : phaseMs;
  const remainingMs = state.status === "paused" && state.remainingMs > 0 ? Math.min(state.remainingMs, durationMs) : durationMs;
  return {
    state: { ...state, status: "running", durationMs, remainingMs, endAtMs: nowMs + remainingMs },
    changed: true,
  };
}

export function pausePomodoro(state: PomodoroState, nowMs: number): PomodoroTransitionResult {
  if (state.status !== "running") return { state, changed: false };
  return {
    state: { ...state, status: "paused", remainingMs: getPomodoroRemainingMs(state, nowMs), endAtMs: null },
    changed: true,
  };
}

export function resetPomodoro(state: PomodoroState, settings: ClockSettings, resetCycle: boolean): PomodoroTransitionResult {
  const phase: PomodoroPhase = resetCycle ? "work" : state.phase;
  const completedWorkSessions = resetCycle ? 0 : state.completedWorkSessions;
  const durationMs = getPomodoroPhaseDurationMs(phase, settings);
  if (
    state.phase === phase && state.status === "idle" && state.completedWorkSessions === completedWorkSessions &&
    state.durationMs === durationMs && state.remainingMs === durationMs && state.endAtMs === null && state.priorDndState === null
  ) {
    return { state, changed: false };
  }
  return {
    state: { phase, status: "idle", completedWorkSessions, durationMs, remainingMs: durationMs, endAtMs: null, priorDndState: state.priorDndState },
    changed: true,
  };
}

export function skipPomodoroPhase(state: PomodoroState, settings: ClockSettings): PomodoroTransitionResult {
  const next = getNextPomodoroTransition(state.phase, state.completedWorkSessions, settings);
  return {
    state: {
      phase: next.nextPhase,
      status: "idle",
      completedWorkSessions: next.nextCompletedWorkSessions,
      durationMs: next.nextDurationMs,
      remainingMs: next.nextDurationMs,
      endAtMs: null,
      priorDndState: state.priorDndState,
    },
    changed: true,
  };
}

export function reconcilePomodoroAutoDnd(
  state: PomodoroState,
  settings: ClockSettings,
  currentDnd: boolean,
): PomodoroAutoDndResult {
  const shouldHold = state.status === "running" && state.phase === "work" && settings.pomodoroAutoDnd === true;

  if (state.dndOverridden) {
    if (shouldHold) return { state, dndEffect: null, nextDndActive: currentDnd, changed: false };
    const { dndOverridden, ...released } = state;
    return { state: released, dndEffect: null, nextDndActive: currentDnd, changed: true };
  }

  if (shouldHold) {
    if (state.priorDndState === null) {
      return {
        state: { ...state, priorDndState: currentDnd },
        dndEffect: currentDnd ? null : true,
        nextDndActive: true,
        changed: true,
      };
    }
    return { state, dndEffect: currentDnd ? null : true, nextDndActive: true, changed: false };
  }

  if (state.priorDndState !== null) {
    const restoreFalse = state.priorDndState === false && currentDnd !== false;
    return {
      state: { ...state, priorDndState: null },
      dndEffect: restoreFalse ? false : null,
      nextDndActive: restoreFalse ? false : currentDnd,
      changed: true,
    };
  }

  return { state, dndEffect: null, nextDndActive: currentDnd, changed: false };
}
