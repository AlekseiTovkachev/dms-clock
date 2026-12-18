import type {
  AlarmItem,
  AlarmNextRingPreview,
  AlarmTimeDisplay,
  UpcomingAlarmInfo,
} from "./types.mjs";

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DISPLAY_WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  const v = Math.floor(Math.abs(n));
  return v < 10 ? "0" + String(v) : String(v);
}

function pad4(n: number): string {
  const s = String(Math.floor(Math.abs(n)));
  if (s.length >= 4) {
    return s;
  }
  return ("0000" + s).slice(-4);
}

export function formatLocalDateKey(ms: number): string {
  const d = new Date(ms);
  return pad4(d.getFullYear()) + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
}

export function parseLocalDateKey(
  dateKey: string,
): { year: number; month: number; day: number } | null {
  if (typeof dateKey !== "string") {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) {
    return null;
  }
  const year = parseInt(match[1] || "0", 10);
  const month = parseInt(match[2] || "0", 10);
  const day = parseInt(match[3] || "0", 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year: year, month: month - 1, day: day };
}

function getLocalDayNumber(d: Date): number {
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / MS_PER_DAY);
}

export function isValidAlarmTime(hour: unknown, minute: unknown): boolean {
  if (typeof hour !== "number" || !isFinite(hour) || typeof minute !== "number" || !isFinite(minute)) {
    return false;
  }
  const h = Math.floor(hour);
  const m = Math.floor(minute);
  return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

export function normalizeWeekdays(raw: unknown): number[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const day = raw[i];
    if (typeof day === "number" && isFinite(day)) {
      const normalized = Math.floor(day);
      if (normalized >= 0 && normalized <= 6 && out.indexOf(normalized) === -1) {
        out.push(normalized);
      }
    }
  }
  out.sort((a, b) => a - b);
  return out;
}

function areWeekdaysEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function computeInitialDateKeyWatermark(
  hour: number,
  minute: number,
  nowMs: number,
): string {
  const now = new Date(nowMs);
  const todayTargetMs = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    hour,
    minute,
    0,
    0,
  ).getTime();
  if (todayTargetMs <= nowMs) {
    return formatLocalDateKey(nowMs);
  }
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12, 0, 0, 0);
  return formatLocalDateKey(yesterday.getTime());
}

export function formatAlarmTime(
  hour: number,
  minute: number,
  use24Hour: boolean,
): AlarmTimeDisplay {
  const safeHour = Math.max(0, Math.min(23, Math.floor(hour)));
  const safeMinute = Math.max(0, Math.min(59, Math.floor(minute)));
  const mm = pad2(safeMinute);
  if (use24Hour) {
    const digits = pad2(safeHour) + ":" + mm;
    return {
      timeDigits: digits,
      period: "",
      displayTime: digits,
    };
  }
  const period = safeHour >= 12 ? "PM" : "AM";
  const hour12 = safeHour % 12 === 0 ? 12 : safeHour % 12;
  const digits = String(hour12) + ":" + mm;
  return {
    timeDigits: digits,
    period: period,
    displayTime: digits + " " + period,
  };
}

export function formatWeekdaySummary(weekdays: number[]): string {
  const normalized = normalizeWeekdays(weekdays);
  if (normalized.length === 0) {
    return "One-time";
  }
  if (normalized.length === 7) {
    return "Every day";
  }
  if (
    normalized.length === 5 &&
    normalized[0] === 1 &&
    normalized[1] === 2 &&
    normalized[2] === 3 &&
    normalized[3] === 4 &&
    normalized[4] === 5
  ) {
    return "Weekdays";
  }
  if (normalized.length === 2 && normalized[0] === 0 && normalized[1] === 6) {
    return "Weekends";
  }
  const labels: string[] = [];
  for (let i = 0; i < DISPLAY_WEEKDAY_ORDER.length; i++) {
    const day = DISPLAY_WEEKDAY_ORDER[i];
    if (day !== undefined && normalized.indexOf(day) !== -1) {
      const name = SHORT_WEEKDAYS[day];
      if (name) {
        labels.push(name);
      }
    }
  }
  return labels.join(", ");
}

export function computeNextAlarmRingMs(alarm: AlarmItem, nowMs: number): number | null {
  if (!alarm) {
    return null;
  }
  if (typeof alarm.snoozeUntilMs === "number" && isFinite(alarm.snoozeUntilMs)) {
    return alarm.snoozeUntilMs;
  }
  if (!alarm.enabled) {
    return null;
  }
  const now = new Date(nowMs);
  const baseYear = now.getFullYear();
  const baseMonth = now.getMonth();
  const baseDay = now.getDate();

  for (let offset = 0; offset <= 8; offset++) {
    const candidate = new Date(
      baseYear,
      baseMonth,
      baseDay + offset,
      alarm.hour,
      alarm.minute,
      0,
      0,
    );
    const candidateMs = candidate.getTime();
    if (candidateMs <= nowMs) {
      continue;
    }
    const candidateKey = formatLocalDateKey(candidateMs);
    if (alarm.lastTriggeredDateKey !== null && candidateKey <= alarm.lastTriggeredDateKey) {
      continue;
    }
    if (alarm.weekdays.length > 0 && alarm.weekdays.indexOf(candidate.getDay()) === -1) {
      continue;
    }
    return candidateMs;
  }
  return null;
}

function formatRelativeDuration(diffMs: number): string {
  const safeDiff = diffMs > 0 ? diffMs : 0;
  if (safeDiff < 60 * 1000) {
    return "In less than 1m";
  }
  const totalMinutes = Math.floor(safeDiff / (60 * 1000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    if (hours > 0) {
      return "In " + String(days) + "d " + String(hours) + "h";
    }
    if (minutes > 0) {
      return "In " + String(days) + "d " + String(minutes) + "m";
    }
    return "In " + String(days) + "d";
  }
  if (hours > 0) {
    if (minutes > 0) {
      return "In " + String(hours) + "h " + String(minutes) + "m";
    }
    return "In " + String(hours) + "h";
  }
  return "In " + String(minutes) + "m";
}

export function formatNextRingPreview(
  alarm: AlarmItem,
  nowMs: number,
  use24Hour: boolean,
): AlarmNextRingPreview | null {
  const nextRingMs = computeNextAlarmRingMs(alarm, nowMs);
  if (nextRingMs === null) {
    return null;
  }
  const isSnoozed = typeof alarm.snoozeUntilMs === "number" && isFinite(alarm.snoozeUntilMs);
  const target = new Date(nextRingMs);
  const now = new Date(nowMs);
  const timeStr = formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime;
  const relativeLabel = formatRelativeDuration(nextRingMs - nowMs);
  const dayDiff = getLocalDayNumber(target) - getLocalDayNumber(now);

  let scheduleLabel: string;
  if (dayDiff === 0) {
    scheduleLabel = "Today " + timeStr;
  } else if (dayDiff === 1) {
    scheduleLabel = "Tomorrow " + timeStr;
  } else {
    const weekday = SHORT_WEEKDAYS[target.getDay()] || "";
    scheduleLabel = weekday + " " + timeStr;
  }

  const summary = isSnoozed
    ? "Snoozed · " + relativeLabel + " (" + timeStr + ")"
    : relativeLabel + " · " + scheduleLabel;

  return {
    nextRingMs: nextRingMs,
    relativeLabel: relativeLabel,
    scheduleLabel: scheduleLabel,
    summary: summary,
    isSnoozed: isSnoozed,
  };
}

export function getNextUpcomingAlarm(
  alarms: AlarmItem[],
  nowMs: number,
): UpcomingAlarmInfo | null {
  let best: UpcomingAlarmInfo | null = null;
  for (let i = 0; i < alarms.length; i++) {
    const alarm = alarms[i];
    if (!alarm) {
      continue;
    }
    const nextMs = computeNextAlarmRingMs(alarm, nowMs);
    if (nextMs === null) {
      continue;
    }
    if (!best || nextMs < best.nextRingMs) {
      best = {
        alarm: alarm,
        nextRingMs: nextMs,
        isSnoozed: typeof alarm.snoozeUntilMs === "number" && isFinite(alarm.snoozeUntilMs),
      };
    }
  }
  return best;
}

export function findAlarmIndex(alarms: AlarmItem[], id: string): number {
  for (let i = 0; i < alarms.length; i++) {
    const item = alarms[i];
    if (item && item.id === id) {
      return i;
    }
  }
  return -1;
}

export function addAlarmItem(
  alarms: AlarmItem[],
  params: {
    id: string;
    hour: number;
    minute: number;
    label?: string;
    weekdays?: number[];
    enabled?: boolean;
  },
  nowMs: number,
): AlarmItem | null {
  if (!isValidAlarmTime(params.hour, params.minute)) {
    return null;
  }
  const hour = Math.floor(params.hour);
  const minute = Math.floor(params.minute);
  const enabled = params.enabled !== false;
  const weekdays = normalizeWeekdays(params.weekdays);
  const label = typeof params.label === "string" ? params.label.trim() : "";

  const item: AlarmItem = {
    id: params.id,
    label: label,
    hour: hour,
    minute: minute,
    weekdays: weekdays,
    enabled: enabled,
    snoozeUntilMs: null,
    lastTriggeredDateKey: enabled ? computeInitialDateKeyWatermark(hour, minute, nowMs) : null,
  };
  alarms.push(item);
  return item;
}

export function updateAlarmItem(
  alarms: AlarmItem[],
  params: {
    id: string;
    hour?: number;
    minute?: number;
    label?: string;
    weekdays?: number[];
    enabled?: boolean;
  },
  nowMs: number,
): { changed: boolean; shouldDismissAlert: boolean } {
  const idx = findAlarmIndex(alarms, params.id);
  if (idx === -1) {
    return { changed: false, shouldDismissAlert: false };
  }
  const alarm = alarms[idx];
  if (!alarm) {
    return { changed: false, shouldDismissAlert: false };
  }

  const nextHour = params.hour !== undefined ? params.hour : alarm.hour;
  const nextMinute = params.minute !== undefined ? params.minute : alarm.minute;
  if (!isValidAlarmTime(nextHour, nextMinute)) {
    return { changed: false, shouldDismissAlert: false };
  }

  const normalizedHour = Math.floor(nextHour);
  const normalizedMinute = Math.floor(nextMinute);
  const nextWeekdays =
    params.weekdays !== undefined ? normalizeWeekdays(params.weekdays) : alarm.weekdays;
  const nextLabel =
    params.label !== undefined
      ? typeof params.label === "string"
        ? params.label.trim()
        : ""
      : alarm.label;
  const nextEnabled = params.enabled !== undefined ? params.enabled === true : alarm.enabled;

  const timeChanged = normalizedHour !== alarm.hour || normalizedMinute !== alarm.minute;
  const weekdaysChanged = !areWeekdaysEqual(nextWeekdays, alarm.weekdays);
  const enabledChanged = nextEnabled !== alarm.enabled;
  const labelChanged = nextLabel !== alarm.label;

  if (!timeChanged && !weekdaysChanged && !enabledChanged && !labelChanged) {
    return { changed: false, shouldDismissAlert: false };
  }

  alarm.hour = normalizedHour;
  alarm.minute = normalizedMinute;
  alarm.weekdays = nextWeekdays;
  alarm.label = nextLabel;
  alarm.enabled = nextEnabled;

  const scheduleChanged = timeChanged || weekdaysChanged || enabledChanged;
  if (scheduleChanged) {
    alarm.snoozeUntilMs = null;
    if (nextEnabled) {
      alarm.lastTriggeredDateKey = computeInitialDateKeyWatermark(
        normalizedHour,
        normalizedMinute,
        nowMs,
      );
    }
  }

  return {
    changed: true,
    shouldDismissAlert: timeChanged || (enabledChanged && !nextEnabled),
  };
}

export function toggleAlarmItem(
  alarms: AlarmItem[],
  id: string,
  nowMs: number,
  explicitEnabled?: boolean,
): { changed: boolean; shouldDismissAlert: boolean } {
  const idx = findAlarmIndex(alarms, id);
  if (idx === -1) {
    return { changed: false, shouldDismissAlert: false };
  }
  const alarm = alarms[idx];
  if (!alarm) {
    return { changed: false, shouldDismissAlert: false };
  }

  const nextEnabled = explicitEnabled !== undefined ? explicitEnabled === true : !alarm.enabled;
  if (nextEnabled === alarm.enabled) {
    if (!nextEnabled && alarm.snoozeUntilMs !== null) {
      alarm.snoozeUntilMs = null;
      return { changed: true, shouldDismissAlert: true };
    }
    return { changed: false, shouldDismissAlert: false };
  }

  alarm.enabled = nextEnabled;
  alarm.snoozeUntilMs = null;
  if (nextEnabled) {
    alarm.lastTriggeredDateKey = computeInitialDateKeyWatermark(alarm.hour, alarm.minute, nowMs);
  }
  return {
    changed: true,
    shouldDismissAlert: !nextEnabled,
  };
}

export function deleteAlarmItem(alarms: AlarmItem[], id: string): boolean {
  const idx = findAlarmIndex(alarms, id);
  if (idx === -1) {
    return false;
  }
  alarms.splice(idx, 1);
  return true;
}

export function setAlarmSnoozeUntil(
  alarms: AlarmItem[],
  id: string,
  snoozeUntilMs: number,
): boolean {
  const idx = findAlarmIndex(alarms, id);
  if (idx === -1) {
    return false;
  }
  const alarm = alarms[idx];
  if (!alarm) {
    return false;
  }
  alarm.snoozeUntilMs = snoozeUntilMs;
  return true;
}

export function cancelAlarmSnoozeItem(alarms: AlarmItem[], id: string): boolean {
  const idx = findAlarmIndex(alarms, id);
  if (idx === -1) {
    return false;
  }
  const alarm = alarms[idx];
  if (!alarm || alarm.snoozeUntilMs === null) {
    return false;
  }
  alarm.snoozeUntilMs = null;
  return true;
}

export interface DueAlarmEvent {
  alarm: AlarmItem;
  dueMs: number;
  fromSnooze: boolean;
}

export interface EvaluatedAlarmsResult {
  mutated: boolean;
  ringing: DueAlarmEvent[];
  missed: DueAlarmEvent[];
}

function resolveGraceMs(graceMinutes: number): number {
  if (typeof graceMinutes !== "number" || !isFinite(graceMinutes) || graceMinutes <= 0) {
    return 5 * 1000;
  }
  return Math.round(graceMinutes) * 60 * 1000;
}

function findDueRegularOccurrence(
  alarm: AlarmItem,
  nowMs: number,
  graceMs: number,
): { dueMs: number; dateKey: string } | null {
  const now = new Date(nowMs);
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth();
  const nowDay = now.getDate();

  // One-shot alarm with watermark: exact target date is the day immediately after watermark
  if (alarm.weekdays.length === 0 && alarm.lastTriggeredDateKey !== null) {
    const parsed = parseLocalDateKey(alarm.lastTriggeredDateKey);
    if (parsed) {
      const target = new Date(
        parsed.year,
        parsed.month,
        parsed.day + 1,
        alarm.hour,
        alarm.minute,
        0,
        0,
      );
      const targetMs = target.getTime();
      if (targetMs <= nowMs) {
        return {
          dueMs: targetMs,
          dateKey: formatLocalDateKey(targetMs),
        };
      }
      return null;
    }
  }

  // Repeating alarm with watermark: find most recent occurrence <= nowMs strictly after watermark
  if (alarm.lastTriggeredDateKey !== null) {
    for (let offset = 0; offset >= -7; offset--) {
      const candidate = new Date(
        nowYear,
        nowMonth,
        nowDay + offset,
        alarm.hour,
        alarm.minute,
        0,
        0,
      );
      const candidateMs = candidate.getTime();
      if (candidateMs > nowMs) {
        continue;
      }
      const candidateKey = formatLocalDateKey(candidateMs);
      if (candidateKey <= alarm.lastTriggeredDateKey) {
        break;
      }
      if (alarm.weekdays.length > 0 && alarm.weekdays.indexOf(candidate.getDay()) === -1) {
        continue;
      }
      return { dueMs: candidateMs, dateKey: candidateKey };
    }
    return null;
  }

  // Legacy / null watermark: check today, or yesterday if within midnight wake grace window
  const todayCandidate = new Date(nowYear, nowMonth, nowDay, alarm.hour, alarm.minute, 0, 0);
  const todayMs = todayCandidate.getTime();
  if (
    todayMs <= nowMs &&
    (alarm.weekdays.length === 0 || alarm.weekdays.indexOf(todayCandidate.getDay()) !== -1)
  ) {
    return { dueMs: todayMs, dateKey: formatLocalDateKey(todayMs) };
  }

  const yesterdayCandidate = new Date(
    nowYear,
    nowMonth,
    nowDay - 1,
    alarm.hour,
    alarm.minute,
    0,
    0,
  );
  const yesterdayMs = yesterdayCandidate.getTime();
  if (
    yesterdayMs <= nowMs &&
    nowMs - yesterdayMs <= graceMs &&
    (alarm.weekdays.length === 0 || alarm.weekdays.indexOf(yesterdayCandidate.getDay()) !== -1)
  ) {
    return { dueMs: yesterdayMs, dateKey: formatLocalDateKey(yesterdayMs) };
  }

  return null;
}

export function evaluateDueAlarms(
  alarms: AlarmItem[],
  nowMs: number,
  graceMinutes: number,
): EvaluatedAlarmsResult {
  const graceMs = resolveGraceMs(graceMinutes);
  const ringing: DueAlarmEvent[] = [];
  const missed: DueAlarmEvent[] = [];
  let mutated = false;

  for (let i = 0; i < alarms.length; i++) {
    const alarm = alarms[i];
    if (!alarm) {
      continue;
    }

    // Active snooze takes precedence (works even if a one-shot alarm auto-disabled)
    if (typeof alarm.snoozeUntilMs === "number" && isFinite(alarm.snoozeUntilMs)) {
      if (nowMs >= alarm.snoozeUntilMs) {
        const dueMs = alarm.snoozeUntilMs;
        alarm.snoozeUntilMs = null;
        mutated = true;
        const delayMs = nowMs - dueMs;
        if (delayMs <= graceMs) {
          ringing.push({ alarm: alarm, dueMs: dueMs, fromSnooze: true });
        } else {
          missed.push({ alarm: alarm, dueMs: dueMs, fromSnooze: true });
        }
      }
      continue;
    }

    if (!alarm.enabled) {
      continue;
    }

    const due = findDueRegularOccurrence(alarm, nowMs, graceMs);
    if (!due) {
      continue;
    }

    alarm.lastTriggeredDateKey = due.dateKey;
    if (alarm.weekdays.length === 0) {
      alarm.enabled = false;
    }
    mutated = true;

    const delayMs = nowMs - due.dueMs;
    if (delayMs <= graceMs) {
      ringing.push({ alarm: alarm, dueMs: due.dueMs, fromSnooze: false });
    } else {
      missed.push({ alarm: alarm, dueMs: due.dueMs, fromSnooze: false });
    }
  }

  return {
    mutated: mutated,
    ringing: ringing,
    missed: missed,
  };
}

export function formatAlarmDisplayLabel(alarm: AlarmItem, use24Hour: boolean): string {
  const label = typeof alarm.label === "string" ? alarm.label.trim() : "";
  if (label.length > 0) {
    return label;
  }
  return formatAlarmTime(alarm.hour, alarm.minute, use24Hour).displayTime;
}

export function formatMissedAlarmBody(
  alarm: AlarmItem,
  dueMs: number,
  fromSnooze: boolean,
  use24Hour: boolean,
): string {
  const target = fromSnooze ? new Date(dueMs) : null;
  const timeStr = target
    ? formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime
    : formatAlarmTime(alarm.hour, alarm.minute, use24Hour).displayTime;
  const label = typeof alarm.label === "string" ? alarm.label.trim() : "";
  if (label.length > 0) {
    return label + " (" + timeStr + ")";
  }
  return timeStr;
}
