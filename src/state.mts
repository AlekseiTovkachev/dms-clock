import type {
  AlarmItem,
  ClockPersistedState,
  ClockSettings,
  PomodoroPhase,
  PomodoroState,
  PomodoroStatus,
  RingingAlert,
  StopwatchLap,
  StopwatchState,
  SubTabId,
  TimerItem,
  TimerPreset,
  TimerStatus,
  WorldClockCity,
} from "./types.mjs";
import { ALL_SUB_TABS, createDefaultSettings, resolveVisibleSubTab } from "./settings.mjs";
import { isValidAlarmTime, normalizeWeekdays } from "./alarms.mjs";
import { getPomodoroPhaseDurationMs } from "./pomodoro.mjs";
import { isValidIanaTimezone } from "./worldClock.mjs";

export const STATE_SCHEMA_VERSION = 1;

export const createDefaultTimerPresets = (): TimerPreset[] => [
  { id: "preset-1m", label: "1 min", durationMs: 60_000 },
  { id: "preset-5m", label: "5 min", durationMs: 300_000 },
  { id: "preset-10m", label: "10 min", durationMs: 600_000 },
  { id: "preset-15m", label: "15 min", durationMs: 900_000 },
  { id: "preset-30m", label: "30 min", durationMs: 1_800_000 },
];

export function createDefaultState(settings?: ClockSettings): ClockPersistedState {
  const workMs = getPomodoroPhaseDurationMs("work", settings || createDefaultSettings());
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    activeSubTab: "alarm",
    alarms: [],
    worldClocks: [],
    timerPresets: createDefaultTimerPresets(),
    timers: [],
    stopwatch: { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] },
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

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const nullableNum = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const nonNegNum = (v: unknown, fb: number): number => (typeof v === "number" && isFinite(v) && v >= 0 ? v : fb);
const posNum = (v: unknown, fb: number): number => (typeof v === "number" && isFinite(v) && v > 0 ? v : fb);
const strOr = (v: unknown, fb = ""): string => (typeof v === "string" ? v : fb);
const enumOr = <T extends string>(v: unknown, allowed: readonly T[], fb: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fb;

function sanitizeAlarms(raw: unknown): AlarmItem[] {
  if (!Array.isArray(raw)) return [];
  const out: AlarmItem[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item["id"] !== "string" || !item["id"]) continue;
    const hour = typeof item["hour"] === "number" && isFinite(item["hour"]) ? Math.floor(item["hour"]) : 0;
    const minute = typeof item["minute"] === "number" && isFinite(item["minute"]) ? Math.floor(item["minute"]) : 0;
    if (!isValidAlarmTime(hour, minute)) continue;
    out.push({
      id: item["id"],
      label: strOr(item["label"]),
      hour,
      minute,
      weekdays: normalizeWeekdays(item["weekdays"]),
      enabled: item["enabled"] === true,
      snoozeUntilMs: nullableNum(item["snoozeUntilMs"]),
      lastTriggeredDateKey: typeof item["lastTriggeredDateKey"] === "string" ? item["lastTriggeredDateKey"] : null,
    });
  }
  return out;
}

function sanitizeWorldClocks(raw: unknown): WorldClockCity[] {
  if (!Array.isArray(raw)) return [];
  const out: WorldClockCity[] = [];
  for (const item of raw) {
    if (
      !isRecord(item) ||
      typeof item["id"] !== "string" || !item["id"] ||
      typeof item["city"] !== "string" ||
      typeof item["iana"] !== "string" || !isValidIanaTimezone(item["iana"])
    ) continue;
    out.push({
      id: item["id"],
      city: item["city"],
      country: strOr(item["country"]),
      iana: item["iana"],
      offsetMinutes: nullableNum(item["offsetMinutes"]),
      abbr: strOr(item["abbr"]),
    });
  }
  return out;
}

function sanitizeTimerPresets(raw: unknown): TimerPreset[] {
  if (!Array.isArray(raw)) return createDefaultTimerPresets();
  const out: TimerPreset[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item["id"] !== "string" || !item["id"]) continue;
    const durationMs = posNum(item["durationMs"], 0);
    if (durationMs <= 0) continue;
    out.push({ id: item["id"], label: strOr(item["label"]), durationMs: Math.round(durationMs) });
  }
  return out;
}

function sanitizeTimers(raw: unknown): TimerItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TimerItem[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item["id"] !== "string" || !item["id"]) continue;
    const durationMs = Math.round(posNum(item["durationMs"], 0));
    if (durationMs <= 0) continue;
    const status = enumOr<TimerStatus>(item["status"], ["idle", "running", "paused", "ringing"], "idle");
    const endAtMs = nullableNum(item["endAtMs"]);
    out.push({
      id: item["id"],
      label: strOr(item["label"]),
      durationMs,
      remainingMs: nonNegNum(item["remainingMs"], durationMs),
      status: status === "running" && endAtMs === null ? "paused" : status,
      endAtMs: status === "running" ? endAtMs : null,
      expiredAtMs: nullableNum(item["expiredAtMs"]),
    });
  }
  return out;
}

function sanitizeStopwatch(raw: unknown): StopwatchState {
  if (!isRecord(raw)) return { running: false, startedAtMs: null, accumulatedMs: 0, laps: [] };
  const laps: StopwatchLap[] = [];
  if (Array.isArray(raw["laps"])) {
    for (const lap of raw["laps"]) {
      if (!isRecord(lap)) continue;
      const idx = Math.floor(posNum(lap["index"], laps.length + 1));
      laps.push({
        index: idx > 0 ? idx : laps.length + 1,
        splitMs: nonNegNum(lap["splitMs"], 0),
        totalMs: nonNegNum(lap["totalMs"], 0),
      });
    }
  }
  const startedAtMs = nullableNum(raw["startedAtMs"]);
  const running = raw["running"] === true && startedAtMs !== null;
  return { running, startedAtMs: running ? startedAtMs : null, accumulatedMs: nonNegNum(raw["accumulatedMs"], 0), laps };
}

function sanitizePomodoro(raw: unknown, settings: ClockSettings): PomodoroState {
  const workMs = getPomodoroPhaseDurationMs("work", settings);
  if (!isRecord(raw)) {
    return { phase: "work", status: "idle", completedWorkSessions: 0, durationMs: workMs, remainingMs: workMs, endAtMs: null, priorDndState: null };
  }
  const phase = enumOr<PomodoroPhase>(raw["phase"], ["work", "shortBreak", "longBreak"], "work");
  const defaultMs = getPomodoroPhaseDurationMs(phase, settings);
  const durationMs = Math.round(posNum(raw["durationMs"], defaultMs));
  const status = enumOr<PomodoroStatus>(raw["status"], ["idle", "running", "paused", "ringing"], "idle");
  const endAtMs = nullableNum(raw["endAtMs"]);
  return {
    phase,
    status: status === "running" && endAtMs === null ? "paused" : status,
    completedWorkSessions: Math.floor(nonNegNum(raw["completedWorkSessions"], 0)),
    durationMs,
    remainingMs: nonNegNum(raw["remainingMs"], durationMs),
    endAtMs: status === "running" ? endAtMs : null,
    ...(raw["dndOverridden"] === true ? { dndOverridden: true } : {}),
    priorDndState: typeof raw["priorDndState"] === "boolean" ? raw["priorDndState"] : null,
  };
}

function sanitizeActiveAlerts(raw: unknown): RingingAlert[] {
  if (!Array.isArray(raw)) return [];
  const defaultAlerts = createDefaultSettings().alerts;
  const out: RingingAlert[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item["id"] !== "string" || !item["id"] || typeof item["sourceId"] !== "string" || !item["sourceId"]) continue;
    const sourceType = item["sourceType"];
    if (sourceType !== "alarm" && sourceType !== "timer" && sourceType !== "pomodoro") continue;
    const ringMode = enumOr(item["ringMode"], ["loop", "chime", "silent"] as const, "loop");
    const alert: RingingAlert = {
      id: item["id"],
      sourceType,
      sourceId: item["sourceId"],
      label: strOr(item["label"]),
      startedAtMs: nonNegNum(item["startedAtMs"], 0),
      autoStopAtMs: nullableNum(item["autoStopAtMs"]),
      ringMode,
      sound: strOr(item["sound"], defaultAlerts[sourceType].sound),
      urgency: enumOr(item["urgency"], ["low", "normal", "critical"] as const, "normal"),
      bypassDnd: item["bypassDnd"] === true,
      interactiveActions: item["interactiveActions"] !== false,
    };
    if (ringMode === "chime" && item["chimeCompleted"] === true) alert.chimeCompleted = true;
    out.push(alert);
  }
  return out;
}

export function hydratePersistedState(raw: unknown, settings: ClockSettings): ClockPersistedState {
  if (!isRecord(raw)) return createDefaultState(settings);
  return {
    schemaVersion: STATE_SCHEMA_VERSION,
    activeSubTab: resolveVisibleSubTab(enumOr<SubTabId>(raw["activeSubTab"], ALL_SUB_TABS, "alarm"), settings),
    alarms: sanitizeAlarms(raw["alarms"]),
    worldClocks: sanitizeWorldClocks(raw["worldClocks"]),
    timerPresets: sanitizeTimerPresets(raw["timerPresets"]),
    timers: sanitizeTimers(raw["timers"]),
    stopwatch: sanitizeStopwatch(raw["stopwatch"]),
    pomodoro: sanitizePomodoro(raw["pomodoro"], settings),
    activeAlerts: sanitizeActiveAlerts(raw["activeAlerts"]),
  };
}

export const clonePersistedState = (state: ClockPersistedState): ClockPersistedState =>
  JSON.parse(JSON.stringify(state)) as ClockPersistedState;
