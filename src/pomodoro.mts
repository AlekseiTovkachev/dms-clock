import type { ClockSettings, PomodoroPhase, PomodoroState } from "./types.mjs";

export const POMODORO_SOURCE_ID = "pomodoro";

const ONE_MINUTE_MS = 60 * 1000;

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

export function getPomodoroPhaseLabel(phase: PomodoroPhase): string {
  if (phase === "shortBreak") {
    return "Short Break";
  }
  if (phase === "longBreak") {
    return "Long Break";
  }
  return "Work";
}

export function getPomodoroCompletionLabel(
  completedPhase: PomodoroPhase,
  nextPhase: PomodoroPhase,
): string {
  if (completedPhase === "work") {
    return "Work complete — " + getPomodoroPhaseLabel(nextPhase) + " next";
  }
  return getPomodoroPhaseLabel(completedPhase) + " complete — Back to Work";
}

export function getPomodoroPhaseDurationMs(
  phase: PomodoroPhase,
  settings: ClockSettings,
): number {
  if (phase === "shortBreak") {
    return Math.max(1, settings.pomodoroShortBreakMinutes) * ONE_MINUTE_MS;
  }
  if (phase === "longBreak") {
    return Math.max(1, settings.pomodoroLongBreakMinutes) * ONE_MINUTE_MS;
  }
  return Math.max(1, settings.pomodoroWorkMinutes) * ONE_MINUTE_MS;
}

export function getPomodoroSessionNumber(
  pomodoro: PomodoroState | null | undefined,
  settings: ClockSettings,
): number {
  const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
  if (!pomodoro) {
    return 1;
  }
  const completed = Math.max(0, Math.floor(pomodoro.completedWorkSessions));
  if (pomodoro.phase === "work") {
    return (completed % perCycle) + 1;
  }
  if (pomodoro.phase === "longBreak") {
    return perCycle;
  }
  const mod = completed % perCycle;
  return mod === 0 ? perCycle : mod;
}

export function getPomodoroCompletedInCycle(
  pomodoro: PomodoroState | null | undefined,
  settings: ClockSettings,
): number {
  const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
  if (!pomodoro) {
    return 0;
  }
  const completed = Math.max(0, Math.floor(pomodoro.completedWorkSessions));
  if (pomodoro.phase === "longBreak") {
    return perCycle;
  }
  return completed % perCycle;
}

export function getNextPomodoroTransition(
  phase: PomodoroPhase,
  completedWorkSessions: number,
  settings: ClockSettings,
): PomodoroNextPhase {
  const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
  const safeCompleted = Math.max(0, Math.floor(completedWorkSessions));
  if (phase === "work") {
    const nextCompleted = safeCompleted + 1;
    const nextPhase: PomodoroPhase =
      nextCompleted % perCycle === 0 ? "longBreak" : "shortBreak";
    return {
      nextPhase: nextPhase,
      nextCompletedWorkSessions: nextCompleted,
      nextDurationMs: getPomodoroPhaseDurationMs(nextPhase, settings),
    };
  }
  return {
    nextPhase: "work",
    nextCompletedWorkSessions: safeCompleted,
    nextDurationMs: getPomodoroPhaseDurationMs("work", settings),
  };
}

export function completePomodoroIfExpired(
  state: PomodoroState,
  settings: ClockSettings,
  nowMs: number,
): PomodoroCompletionResult {
  if (
    state.status !== "running" ||
    state.endAtMs === null ||
    !isFinite(state.endAtMs) ||
    nowMs < state.endAtMs
  ) {
    return {
      completed: false,
      completedPhase: state.phase,
      completedAtMs: nowMs,
      completionLabel: "",
      state: state,
    };
  }
  const completedPhase = state.phase;
  const completedAtMs = state.endAtMs;
  const next = getNextPomodoroTransition(
    completedPhase,
    state.completedWorkSessions,
    settings,
  );
  const autoAdvance = settings.pomodoroAutoAdvance === true;
  return {
    completed: true,
    completedPhase: completedPhase,
    completedAtMs: completedAtMs,
    completionLabel: getPomodoroCompletionLabel(completedPhase, next.nextPhase),
    state: {
      phase: next.nextPhase,
      status: autoAdvance ? "running" : "ringing",
      completedWorkSessions: next.nextCompletedWorkSessions,
      durationMs: next.nextDurationMs,
      remainingMs: next.nextDurationMs,
      endAtMs: autoAdvance ? nowMs + next.nextDurationMs : null,
      priorDndState: state.priorDndState,
    },
  };
}

export function getPomodoroRemainingMs(
  pomodoro: PomodoroState | null | undefined,
  nowMs: number,
): number {
  if (!pomodoro) {
    return 0;
  }
  if (pomodoro.status === "running" && pomodoro.endAtMs !== null && isFinite(pomodoro.endAtMs)) {
    const effectiveNow = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : pomodoro.endAtMs;
    return Math.max(0, pomodoro.endAtMs - effectiveNow);
  }
  return typeof pomodoro.remainingMs === "number" && isFinite(pomodoro.remainingMs)
    ? Math.max(0, pomodoro.remainingMs)
    : 0;
}

export function getPomodoroProgress(
  pomodoro: PomodoroState | null | undefined,
  nowMs: number,
): number {
  if (!pomodoro || pomodoro.durationMs <= 0) {
    return 0;
  }
  const remaining = getPomodoroRemainingMs(pomodoro, nowMs);
  const ratio = remaining / pomodoro.durationMs;
  if (ratio < 0) {
    return 0;
  }
  if (ratio > 1) {
    return 1;
  }
  return ratio;
}

export function startPomodoro(
  state: PomodoroState,
  settings: ClockSettings,
  nowMs: number,
): PomodoroTransitionResult {
  if (state.status === "running") {
    return { state: state, changed: false };
  }
  const phaseDurationMs = getPomodoroPhaseDurationMs(state.phase, settings);
  const durationMs = state.status === "paused" && state.durationMs > 0 ? state.durationMs : phaseDurationMs;
  const remainingMs =
    state.status === "paused" && state.remainingMs > 0
      ? Math.min(state.remainingMs, durationMs)
      : durationMs;

  return {
    state: {
      phase: state.phase,
      status: "running",
      completedWorkSessions: state.completedWorkSessions,
      durationMs: durationMs,
      remainingMs: remainingMs,
      endAtMs: nowMs + remainingMs,
      priorDndState: state.priorDndState,
    },
    changed: true,
  };
}

export function pausePomodoro(
  state: PomodoroState,
  nowMs: number,
): PomodoroTransitionResult {
  if (state.status !== "running") {
    return { state: state, changed: false };
  }
  const remainingMs = getPomodoroRemainingMs(state, nowMs);
  return {
    state: {
      phase: state.phase,
      status: "paused",
      completedWorkSessions: state.completedWorkSessions,
      durationMs: state.durationMs,
      remainingMs: remainingMs,
      endAtMs: null,
      priorDndState: state.priorDndState,
    },
    changed: true,
  };
}

export function resetPomodoro(
  state: PomodoroState,
  settings: ClockSettings,
  resetCycle: boolean,
): PomodoroTransitionResult {
  const targetPhase: PomodoroPhase = resetCycle ? "work" : state.phase;
  const targetCompleted = resetCycle ? 0 : state.completedWorkSessions;
  const targetDurationMs = getPomodoroPhaseDurationMs(targetPhase, settings);

  if (
    state.phase === targetPhase &&
    state.status === "idle" &&
    state.completedWorkSessions === targetCompleted &&
    state.durationMs === targetDurationMs &&
    state.remainingMs === targetDurationMs &&
    state.endAtMs === null &&
    state.priorDndState === null
  ) {
    return { state: state, changed: false };
  }

  return {
    state: {
      phase: targetPhase,
      status: "idle",
      completedWorkSessions: targetCompleted,
      durationMs: targetDurationMs,
      remainingMs: targetDurationMs,
      endAtMs: null,
      priorDndState: state.priorDndState,
    },
    changed: true,
  };
}

export function skipPomodoroPhase(
  state: PomodoroState,
  settings: ClockSettings,
): PomodoroTransitionResult {
  const next = getNextPomodoroTransition(
    state.phase,
    state.completedWorkSessions,
    settings,
  );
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
  const shouldHoldDnd =
    state.status === "running" &&
    state.phase === "work" &&
    settings.pomodoroAutoDnd === true;

  if (shouldHoldDnd) {
    if (state.priorDndState === null) {
      const nextState: PomodoroState = {
        phase: state.phase,
        status: state.status,
        completedWorkSessions: state.completedWorkSessions,
        durationMs: state.durationMs,
        remainingMs: state.remainingMs,
        endAtMs: state.endAtMs,
        priorDndState: currentDnd,
      };
      if (!currentDnd) {
        return {
          state: nextState,
          dndEffect: true,
          nextDndActive: true,
          changed: true,
        };
      }
      return {
        state: nextState,
        dndEffect: null,
        nextDndActive: true,
        changed: true,
      };
    }

    if (!currentDnd) {
      return {
        state: state,
        dndEffect: true,
        nextDndActive: true,
        changed: false,
      };
    }

    return {
      state: state,
      dndEffect: null,
      nextDndActive: currentDnd,
      changed: false,
    };
  }

  if (state.priorDndState !== null) {
    const restoreTo = state.priorDndState;
    const nextState: PomodoroState = {
      phase: state.phase,
      status: state.status,
      completedWorkSessions: state.completedWorkSessions,
      durationMs: state.durationMs,
      remainingMs: state.remainingMs,
      endAtMs: state.endAtMs,
      priorDndState: null,
    };
    if (restoreTo === false && currentDnd !== false) {
      return {
        state: nextState,
        dndEffect: false,
        nextDndActive: false,
        changed: true,
      };
    }
    return {
      state: nextState,
      dndEffect: null,
      nextDndActive: currentDnd,
      changed: true,
    };
  }

  return {
    state: state,
    dndEffect: null,
    nextDndActive: currentDnd,
    changed: false,
  };
}
