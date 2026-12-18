const pad = (value, width) => String(value).padStart(width, "0");
export function getStopwatchElapsedMs(stopwatch, nowMs) {
    if (!stopwatch)
        return 0;
    const acc = typeof stopwatch.accumulatedMs === "number" && isFinite(stopwatch.accumulatedMs) ? Math.max(0, stopwatch.accumulatedMs) : 0;
    if (!stopwatch.running || stopwatch.startedAtMs === null || !isFinite(stopwatch.startedAtMs))
        return acc;
    const now = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : stopwatch.startedAtMs;
    return acc + Math.max(0, now - stopwatch.startedAtMs);
}
export function getCurrentLapSplitMs(stopwatch, nowMs) {
    var _a, _b;
    if (!stopwatch)
        return 0;
    const prevTotal = (_b = (_a = stopwatch.laps[stopwatch.laps.length - 1]) === null || _a === void 0 ? void 0 : _a.totalMs) !== null && _b !== void 0 ? _b : 0;
    return Math.max(0, getStopwatchElapsedMs(stopwatch, nowMs) - prevTotal);
}
export function recordStopwatchLap(state, nowMs) {
    var _a, _b;
    if (!state.running)
        return { state, changed: false };
    const totalMs = getStopwatchElapsedMs(state, nowMs);
    const prevTotal = (_b = (_a = state.laps[state.laps.length - 1]) === null || _a === void 0 ? void 0 : _a.totalMs) !== null && _b !== void 0 ? _b : 0;
    const lap = { index: state.laps.length + 1, splitMs: Math.max(0, totalMs - prevTotal), totalMs };
    return { state: Object.assign(Object.assign({}, state), { laps: [...state.laps, lap] }), changed: true };
}
export function startStopwatch(state, nowMs) {
    if (state.running)
        return { state, changed: false };
    return {
        state: { running: true, startedAtMs: nowMs, accumulatedMs: Math.max(0, state.accumulatedMs), laps: state.laps.slice() },
        changed: true,
    };
}
export function pauseStopwatch(state, nowMs) {
    if (!state.running)
        return { state, changed: false };
    return {
        state: { running: false, startedAtMs: null, accumulatedMs: getStopwatchElapsedMs(state, nowMs), laps: state.laps.slice() },
        changed: true,
    };
}
export const toggleStopwatch = (state, nowMs) => state.running ? pauseStopwatch(state, nowMs) : startStopwatch(state, nowMs);
export function resetStopwatch(state) {
    if (!state.running && state.startedAtMs === null && state.accumulatedMs === 0 && state.laps.length === 0) {
        return { state, changed: false };
    }
    return { state: { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] }, changed: true };
}
export function formatStopwatchDuration(ms, options) {
    var _a;
    const safe = typeof ms === "number" && isFinite(ms) && ms > 0 ? Math.floor(ms) : 0;
    const precision = (_a = options === null || options === void 0 ? void 0 : options.precision) !== null && _a !== void 0 ? _a : "ms";
    const totalSec = Math.floor(safe / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const base = `${h > 0 ? pad(h, 2) + ":" : ""}${pad(m, 2)}:${pad(s, 2)}`;
    if (precision === "seconds")
        return base;
    if (precision === "centis")
        return `${base}.${pad(Math.floor((safe % 1000) / 10), 2)}`;
    return `${base}.${pad(safe % 1000, 3)}`;
}
export function formatStopwatchLapsForClipboard(laps) {
    if (!Array.isArray(laps) || laps.length === 0)
        return "";
    return laps
        .map((lap, i) => {
        const n = typeof lap.index === "number" && isFinite(lap.index) && lap.index > 0 ? Math.floor(lap.index) : i + 1;
        return `Lap ${n} | Split ${formatStopwatchDuration(lap.splitMs)} | Total ${formatStopwatchDuration(lap.totalMs)}`;
    })
        .join("\n");
}
