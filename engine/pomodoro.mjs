var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
export const POMODORO_SOURCE_ID = "pomodoro";
export const getPomodoroPhaseLabel = (phase) => phase === "shortBreak" ? "Short Break" : phase === "longBreak" ? "Long Break" : "Work";
export const getPomodoroCompletionLabel = (completed, next) => completed === "work"
    ? `Work complete — ${getPomodoroPhaseLabel(next)} next`
    : `${getPomodoroPhaseLabel(completed)} complete — Back to Work`;
export const getPomodoroPhaseDurationMs = (phase, settings) => Math.max(1, phase === "shortBreak" ? settings.pomodoroShortBreakMinutes
    : phase === "longBreak" ? settings.pomodoroLongBreakMinutes
        : settings.pomodoroWorkMinutes) * 60000;
export function getPomodoroSessionNumber(pomodoro, settings) {
    const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
    if (!pomodoro)
        return 1;
    const completed = Math.max(0, Math.floor(pomodoro.completedWorkSessions));
    if (pomodoro.phase === "work")
        return (completed % perCycle) + 1;
    if (pomodoro.phase === "longBreak")
        return perCycle;
    return completed % perCycle || perCycle;
}
export function getPomodoroCompletedInCycle(pomodoro, settings) {
    const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
    if (!pomodoro)
        return 0;
    if (pomodoro.phase === "longBreak")
        return perCycle;
    return Math.max(0, Math.floor(pomodoro.completedWorkSessions)) % perCycle;
}
export function getNextPomodoroTransition(phase, completedWorkSessions, settings) {
    const perCycle = Math.max(1, settings.pomodoroSessionsPerCycle);
    const safe = Math.max(0, Math.floor(completedWorkSessions));
    if (phase === "work") {
        const nextCompleted = safe + 1;
        const nextPhase = nextCompleted % perCycle === 0 ? "longBreak" : "shortBreak";
        return { nextPhase, nextCompletedWorkSessions: nextCompleted, nextDurationMs: getPomodoroPhaseDurationMs(nextPhase, settings) };
    }
    return { nextPhase: "work", nextCompletedWorkSessions: safe, nextDurationMs: getPomodoroPhaseDurationMs("work", settings) };
}
export function completePomodoroIfExpired(state, settings, nowMs) {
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
export function getPomodoroRemainingMs(pomodoro, nowMs) {
    if (!pomodoro)
        return 0;
    if (pomodoro.status === "running" && pomodoro.endAtMs !== null && isFinite(pomodoro.endAtMs)) {
        const now = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : pomodoro.endAtMs;
        return Math.max(0, pomodoro.endAtMs - now);
    }
    return typeof pomodoro.remainingMs === "number" && isFinite(pomodoro.remainingMs) ? Math.max(0, pomodoro.remainingMs) : 0;
}
export function getPomodoroProgress(pomodoro, nowMs) {
    if (!pomodoro || pomodoro.durationMs <= 0)
        return 0;
    return Math.min(1, Math.max(0, getPomodoroRemainingMs(pomodoro, nowMs) / pomodoro.durationMs));
}
export function startPomodoro(state, settings, nowMs) {
    if (state.status === "running")
        return { state, changed: false };
    const phaseMs = getPomodoroPhaseDurationMs(state.phase, settings);
    const durationMs = state.status === "paused" && state.durationMs > 0 ? state.durationMs : phaseMs;
    const remainingMs = state.status === "paused" && state.remainingMs > 0 ? Math.min(state.remainingMs, durationMs) : durationMs;
    return {
        state: Object.assign(Object.assign({}, state), { status: "running", durationMs, remainingMs, endAtMs: nowMs + remainingMs }),
        changed: true,
    };
}
export function pausePomodoro(state, nowMs) {
    if (state.status !== "running")
        return { state, changed: false };
    return {
        state: Object.assign(Object.assign({}, state), { status: "paused", remainingMs: getPomodoroRemainingMs(state, nowMs), endAtMs: null }),
        changed: true,
    };
}
export function resetPomodoro(state, settings, resetCycle) {
    const phase = resetCycle ? "work" : state.phase;
    const completedWorkSessions = resetCycle ? 0 : state.completedWorkSessions;
    const durationMs = getPomodoroPhaseDurationMs(phase, settings);
    if (state.phase === phase && state.status === "idle" && state.completedWorkSessions === completedWorkSessions &&
        state.durationMs === durationMs && state.remainingMs === durationMs && state.endAtMs === null && state.priorDndState === null) {
        return { state, changed: false };
    }
    return {
        state: { phase, status: "idle", completedWorkSessions, durationMs, remainingMs: durationMs, endAtMs: null, priorDndState: state.priorDndState },
        changed: true,
    };
}
export function skipPomodoroPhase(state, settings) {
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
export function reconcilePomodoroAutoDnd(state, settings, currentDnd) {
    const shouldHold = state.status === "running" && state.phase === "work" && settings.pomodoroAutoDnd === true;
    if (state.dndOverridden) {
        if (shouldHold)
            return { state, dndEffect: null, nextDndActive: currentDnd, changed: false };
        const { dndOverridden } = state, released = __rest(state, ["dndOverridden"]);
        return { state: released, dndEffect: null, nextDndActive: currentDnd, changed: true };
    }
    if (shouldHold) {
        if (state.priorDndState === null) {
            return {
                state: Object.assign(Object.assign({}, state), { priorDndState: currentDnd }),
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
            state: Object.assign(Object.assign({}, state), { priorDndState: null }),
            dndEffect: restoreFalse ? false : null,
            nextDndActive: restoreFalse ? false : currentDnd,
            changed: true,
        };
    }
    return { state, dndEffect: null, nextDndActive: currentDnd, changed: false };
}
