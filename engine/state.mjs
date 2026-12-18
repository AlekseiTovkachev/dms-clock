import { createDefaultSettings, resolveVisibleSubTab } from "./settings.mjs";
import { isValidIanaTimezone } from "./worldClock.mjs";
export const STATE_SCHEMA_VERSION = 1;
export function createDefaultTimerPresets() {
    return [
        { id: "preset-1m", label: "1 min", durationMs: 60 * 1000 },
        { id: "preset-5m", label: "5 min", durationMs: 5 * 60 * 1000 },
        { id: "preset-10m", label: "10 min", durationMs: 10 * 60 * 1000 },
        { id: "preset-15m", label: "15 min", durationMs: 15 * 60 * 1000 },
        { id: "preset-30m", label: "30 min", durationMs: 30 * 60 * 1000 },
    ];
}
export function createDefaultState(settings) {
    const effectiveSettings = settings || createDefaultSettings();
    const workMs = effectiveSettings.pomodoroWorkMinutes * 60 * 1000;
    return {
        schemaVersion: STATE_SCHEMA_VERSION,
        activeSubTab: "alarm",
        alarms: [],
        worldClocks: [],
        timerPresets: createDefaultTimerPresets(),
        timers: [],
        stopwatch: {
            running: false,
            startedAtMs: null,
            accumulatedMs: 0,
            laps: [],
        },
        pomodoro: {
            phase: "work",
            status: "idle",
            completedWorkSessions: 0,
            durationMs: workMs,
            remainingMs: workMs,
            endAtMs: null,
            priorDndState: null,
        },
        activeAlerts: [],
    };
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readNullableNumber(value) {
    return typeof value === "number" && isFinite(value) ? value : null;
}
function readNonNegativeNumber(value, fallback) {
    return typeof value === "number" && isFinite(value) && value >= 0 ? value : fallback;
}
function readPositiveNumber(value, fallback) {
    return typeof value === "number" && isFinite(value) && value > 0 ? value : fallback;
}
function readSubTabId(value) {
    if (value === "alarm" ||
        value === "worldClock" ||
        value === "timer" ||
        value === "stopwatch" ||
        value === "pomodoro") {
        return value;
    }
    return "alarm";
}
function sanitizeAlarms(raw) {
    if (!Array.isArray(raw)) {
        return [];
    }
    const result = [];
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!isRecord(item) || typeof item["id"] !== "string" || !item["id"]) {
            continue;
        }
        const hour = typeof item["hour"] === "number" && isFinite(item["hour"]) ? Math.floor(item["hour"]) : 0;
        const minute = typeof item["minute"] === "number" && isFinite(item["minute"]) ? Math.floor(item["minute"]) : 0;
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
            continue;
        }
        const rawDays = Array.isArray(item["weekdays"]) ? item["weekdays"] : [];
        const weekdays = [];
        for (let d = 0; d < rawDays.length; d++) {
            const day = rawDays[d];
            if (typeof day === "number" && isFinite(day)) {
                const normalizedDay = Math.floor(day);
                if (normalizedDay >= 0 && normalizedDay <= 6 && weekdays.indexOf(normalizedDay) === -1) {
                    weekdays.push(normalizedDay);
                }
            }
        }
        weekdays.sort((a, b) => a - b);
        result.push({
            id: item["id"],
            label: typeof item["label"] === "string" ? item["label"] : "",
            hour: hour,
            minute: minute,
            weekdays: weekdays,
            enabled: item["enabled"] === true,
            snoozeUntilMs: readNullableNumber(item["snoozeUntilMs"]),
            lastTriggeredDateKey: typeof item["lastTriggeredDateKey"] === "string" ? item["lastTriggeredDateKey"] : null,
        });
    }
    return result;
}
function sanitizeWorldClocks(raw) {
    if (!Array.isArray(raw)) {
        return [];
    }
    const result = [];
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!isRecord(item) ||
            typeof item["id"] !== "string" ||
            !item["id"] ||
            typeof item["city"] !== "string" ||
            typeof item["iana"] !== "string" ||
            !isValidIanaTimezone(item["iana"])) {
            continue;
        }
        result.push({
            id: item["id"],
            city: item["city"],
            country: typeof item["country"] === "string" ? item["country"] : "",
            iana: item["iana"],
            offsetMinutes: readNullableNumber(item["offsetMinutes"]),
            abbr: typeof item["abbr"] === "string" ? item["abbr"] : "",
        });
    }
    return result;
}
function sanitizeTimerPresets(raw) {
    if (!Array.isArray(raw)) {
        return createDefaultTimerPresets();
    }
    const result = [];
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!isRecord(item) || typeof item["id"] !== "string" || !item["id"]) {
            continue;
        }
        const durationMs = readPositiveNumber(item["durationMs"], 0);
        if (durationMs <= 0) {
            continue;
        }
        result.push({
            id: item["id"],
            label: typeof item["label"] === "string" ? item["label"] : "",
            durationMs: Math.round(durationMs),
        });
    }
    return result;
}
function readTimerStatus(value) {
    if (value === "idle" || value === "running" || value === "paused" || value === "ringing") {
        return value;
    }
    return "idle";
}
function sanitizeTimers(raw) {
    if (!Array.isArray(raw)) {
        return [];
    }
    const result = [];
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!isRecord(item) || typeof item["id"] !== "string" || !item["id"]) {
            continue;
        }
        const durationMs = readPositiveNumber(item["durationMs"], 0);
        if (durationMs <= 0) {
            continue;
        }
        result.push({
            id: item["id"],
            label: typeof item["label"] === "string" ? item["label"] : "",
            durationMs: Math.round(durationMs),
            remainingMs: readNonNegativeNumber(item["remainingMs"], Math.round(durationMs)),
            status: readTimerStatus(item["status"]),
            endAtMs: readNullableNumber(item["endAtMs"]),
            expiredAtMs: readNullableNumber(item["expiredAtMs"]),
        });
    }
    return result;
}
function sanitizeStopwatch(raw) {
    if (!isRecord(raw)) {
        return {
            running: false,
            startedAtMs: null,
            accumulatedMs: 0,
            laps: [],
        };
    }
    const laps = [];
    if (Array.isArray(raw["laps"])) {
        for (let i = 0; i < raw["laps"].length; i++) {
            const lap = raw["laps"][i];
            if (!isRecord(lap)) {
                continue;
            }
            const fallbackIndex = laps.length + 1;
            const rawIndex = Math.floor(readPositiveNumber(lap["index"], fallbackIndex));
            laps.push({
                index: rawIndex > 0 ? rawIndex : fallbackIndex,
                splitMs: readNonNegativeNumber(lap["splitMs"], 0),
                totalMs: readNonNegativeNumber(lap["totalMs"], 0),
            });
        }
    }
    const startedAtMs = readNullableNumber(raw["startedAtMs"]);
    const running = raw["running"] === true && startedAtMs !== null;
    return {
        running: running,
        startedAtMs: running ? startedAtMs : null,
        accumulatedMs: readNonNegativeNumber(raw["accumulatedMs"], 0),
        laps: laps,
    };
}
function readPomodoroPhase(value) {
    if (value === "work" || value === "shortBreak" || value === "longBreak") {
        return value;
    }
    return "work";
}
function readPomodoroStatus(value) {
    if (value === "idle" || value === "running" || value === "paused" || value === "ringing") {
        return value;
    }
    return "idle";
}
function sanitizePomodoro(raw, settings) {
    const defaultWorkMs = settings.pomodoroWorkMinutes * 60 * 1000;
    if (!isRecord(raw)) {
        return {
            phase: "work",
            status: "idle",
            completedWorkSessions: 0,
            durationMs: defaultWorkMs,
            remainingMs: defaultWorkMs,
            endAtMs: null,
            priorDndState: null,
        };
    }
    const phase = readPomodoroPhase(raw["phase"]);
    const defaultPhaseMs = phase === "shortBreak"
        ? settings.pomodoroShortBreakMinutes * 60 * 1000
        : phase === "longBreak"
            ? settings.pomodoroLongBreakMinutes * 60 * 1000
            : defaultWorkMs;
    const durationMs = readPositiveNumber(raw["durationMs"], defaultPhaseMs);
    const status = readPomodoroStatus(raw["status"]);
    const endAtMs = readNullableNumber(raw["endAtMs"]);
    const priorDndState = typeof raw["priorDndState"] === "boolean" ? raw["priorDndState"] : null;
    return {
        phase: phase,
        status: status === "running" && endAtMs === null ? "paused" : status,
        completedWorkSessions: Math.floor(readNonNegativeNumber(raw["completedWorkSessions"], 0)),
        durationMs: Math.round(durationMs),
        remainingMs: readNonNegativeNumber(raw["remainingMs"], Math.round(durationMs)),
        endAtMs: status === "running" ? endAtMs : null,
        priorDndState: priorDndState,
    };
}
function sanitizeActiveAlerts(raw) {
    if (!Array.isArray(raw)) {
        return [];
    }
    const result = [];
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!isRecord(item) ||
            typeof item["id"] !== "string" ||
            !item["id"] ||
            typeof item["sourceId"] !== "string" ||
            !item["sourceId"]) {
            continue;
        }
        const sourceType = item["sourceType"];
        if (sourceType !== "alarm" && sourceType !== "timer" && sourceType !== "pomodoro") {
            continue;
        }
        const ringMode = item["ringMode"];
        const urgency = item["urgency"];
        const alert = {
            id: item["id"],
            sourceType: sourceType,
            sourceId: item["sourceId"],
            label: typeof item["label"] === "string" ? item["label"] : "",
            startedAtMs: readNonNegativeNumber(item["startedAtMs"], 0),
            autoStopAtMs: readNullableNumber(item["autoStopAtMs"]),
            ringMode: ringMode === "loop" || ringMode === "chime" || ringMode === "silent" ? ringMode : "loop",
            sound: typeof item["sound"] === "string" ? item["sound"] : "alarm-clock-elapsed",
            urgency: urgency === "low" || urgency === "normal" || urgency === "critical" ? urgency : "normal",
            bypassDnd: item["bypassDnd"] === true,
            interactiveActions: item["interactiveActions"] !== false,
        };
        if (alert.ringMode === "chime" && item["chimeCompleted"] === true) {
            alert.chimeCompleted = true;
        }
        result.push(alert);
    }
    return result;
}
export function hydratePersistedState(raw, settings) {
    if (!isRecord(raw)) {
        return createDefaultState(settings);
    }
    const activeSubTab = resolveVisibleSubTab(readSubTabId(raw["activeSubTab"]), settings);
    return {
        schemaVersion: STATE_SCHEMA_VERSION,
        activeSubTab: activeSubTab,
        alarms: sanitizeAlarms(raw["alarms"]),
        worldClocks: sanitizeWorldClocks(raw["worldClocks"]),
        timerPresets: sanitizeTimerPresets(raw["timerPresets"]),
        timers: sanitizeTimers(raw["timers"]),
        stopwatch: sanitizeStopwatch(raw["stopwatch"]),
        pomodoro: sanitizePomodoro(raw["pomodoro"], settings),
        activeAlerts: sanitizeActiveAlerts(raw["activeAlerts"]),
    };
}
export function clonePersistedState(state) {
    return JSON.parse(JSON.stringify(state));
}
