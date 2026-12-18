const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const identity = (text) => text;
const MS_PER_DAY = 86400000;
const pad2 = (n) => String(Math.floor(Math.abs(n))).padStart(2, "0");
const localDayNumber = (d) => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / MS_PER_DAY);
const isSnoozed = (a) => typeof a.snoozeUntilMs === "number" && isFinite(a.snoozeUntilMs);
export function formatLocalDateKey(ms) {
    const d = new Date(ms);
    return `${String(d.getFullYear()).padStart(4, "0")}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
export function parseLocalDateKey(dateKey) {
    if (typeof dateKey !== "string")
        return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
    if (!m)
        return null;
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? { year, month: month - 1, day } : null;
}
export function isValidAlarmTime(hour, minute) {
    if (typeof hour !== "number" || !isFinite(hour) || typeof minute !== "number" || !isFinite(minute))
        return false;
    const h = Math.floor(hour);
    const m = Math.floor(minute);
    return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}
export function normalizeWeekdays(raw) {
    if (!Array.isArray(raw))
        return [];
    const days = new Set();
    for (const d of raw) {
        if (typeof d === "number" && isFinite(d)) {
            const n = Math.floor(d);
            if (n >= 0 && n <= 6)
                days.add(n);
        }
    }
    return Array.from(days).sort((a, b) => a - b);
}
export function computeInitialDateKeyWatermark(hour, minute, nowMs) {
    const now = new Date(nowMs);
    const todayTarget = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute, 0, 0).getTime();
    if (todayTarget <= nowMs)
        return formatLocalDateKey(nowMs);
    return formatLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 12).getTime());
}
export function formatAlarmTime(hour, minute, use24Hour) {
    const h = Math.max(0, Math.min(23, Math.floor(hour)));
    const mm = pad2(Math.max(0, Math.min(59, Math.floor(minute))));
    if (use24Hour) {
        const digits = `${pad2(h)}:${mm}`;
        return { timeDigits: digits, period: "", displayTime: digits };
    }
    const period = h >= 12 ? "PM" : "AM";
    const digits = `${h % 12 || 12}:${mm}`;
    return { timeDigits: digits, period, displayTime: `${digits} ${period}` };
}
export function formatWeekdaySummary(weekdays, tr = identity, firstDay = 1) {
    const n = normalizeWeekdays(weekdays);
    if (n.length === 0)
        return tr("One-time");
    if (n.length === 7)
        return tr("Every day");
    const key = n.join(",");
    if (key === "1,2,3,4,5")
        return tr("Weekdays");
    if (key === "0,6")
        return tr("Weekends");
    const order = (day) => (day - firstDay + 7) % 7;
    return n.sort((a, b) => order(a) - order(b)).map(d => tr(SHORT_WEEKDAYS[d])).join(", ");
}
export function computeNextAlarmRingMs(alarm, nowMs) {
    if (!alarm)
        return null;
    if (isSnoozed(alarm))
        return alarm.snoozeUntilMs;
    if (!alarm.enabled)
        return null;
    const now = new Date(nowMs);
    for (let offset = 0; offset <= 8; offset++) {
        const c = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, alarm.hour, alarm.minute, 0, 0);
        const ms = c.getTime();
        if (ms <= nowMs)
            continue;
        if (alarm.lastTriggeredDateKey !== null && formatLocalDateKey(ms) <= alarm.lastTriggeredDateKey)
            continue;
        if (alarm.weekdays.length > 0 && !alarm.weekdays.includes(c.getDay()))
            continue;
        return ms;
    }
    return null;
}
function formatRelativeDuration(diffMs, tr) {
    if (diffMs < 60000)
        return tr("In less than 1m");
    const totalMin = Math.floor(diffMs / 60000);
    const d = Math.floor(totalMin / 1440);
    const h = Math.floor((totalMin % 1440) / 60);
    const m = totalMin % 60;
    const parts = [];
    if (d)
        parts.push(tr("%1d").replace("%1", String(d)));
    if (h)
        parts.push(tr("%1h").replace("%1", String(h)));
    if (m)
        parts.push(tr("%1m").replace("%1", String(m)));
    return tr("In %1").replace("%1", parts.join(" "));
}
export function formatNextRingPreview(alarm, nowMs, use24Hour, tr = identity) {
    const nextRingMs = computeNextAlarmRingMs(alarm, nowMs);
    if (nextRingMs === null)
        return null;
    const snoozed = isSnoozed(alarm);
    const target = new Date(nextRingMs);
    const timeStr = formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime;
    const relativeLabel = formatRelativeDuration(nextRingMs - nowMs, tr);
    const dayDiff = localDayNumber(target) - localDayNumber(new Date(nowMs));
    const prefix = dayDiff === 0 ? "Today" : dayDiff === 1 ? "Tomorrow" : (SHORT_WEEKDAYS[target.getDay()] || "");
    const scheduleLabel = `${tr(prefix)} ${timeStr}`;
    const summary = snoozed ? `${tr("Snoozed")} · ${relativeLabel} (${timeStr})` : `${relativeLabel} · ${scheduleLabel}`;
    return { nextRingMs, relativeLabel, scheduleLabel, summary, isSnoozed: snoozed };
}
export function getNextUpcomingAlarm(alarms, nowMs) {
    let best = null;
    for (const alarm of alarms) {
        const nextRingMs = computeNextAlarmRingMs(alarm, nowMs);
        if (nextRingMs !== null && (!best || nextRingMs < best.nextRingMs)) {
            best = { alarm, nextRingMs, isSnoozed: isSnoozed(alarm) };
        }
    }
    return best;
}
export const findAlarmIndex = (alarms, id) => alarms.findIndex((a) => a.id === id);
export function addAlarmItem(alarms, params, nowMs) {
    if (!isValidAlarmTime(params.hour, params.minute))
        return null;
    const hour = Math.floor(params.hour);
    const minute = Math.floor(params.minute);
    const enabled = params.enabled !== false;
    const item = {
        id: params.id,
        label: typeof params.label === "string" ? params.label.trim() : "",
        hour,
        minute,
        weekdays: normalizeWeekdays(params.weekdays),
        enabled,
        snoozeUntilMs: null,
        lastTriggeredDateKey: enabled ? computeInitialDateKeyWatermark(hour, minute, nowMs) : null,
    };
    alarms.push(item);
    return item;
}
export function updateAlarmItem(alarms, params, nowMs) {
    var _a, _b;
    const alarm = alarms.find((a) => a.id === params.id);
    if (!alarm)
        return { changed: false, shouldDismissAlert: false };
    const rawHour = (_a = params.hour) !== null && _a !== void 0 ? _a : alarm.hour;
    const rawMin = (_b = params.minute) !== null && _b !== void 0 ? _b : alarm.minute;
    if (!isValidAlarmTime(rawHour, rawMin))
        return { changed: false, shouldDismissAlert: false };
    const hour = Math.floor(rawHour);
    const minute = Math.floor(rawMin);
    const weekdays = params.weekdays !== undefined ? normalizeWeekdays(params.weekdays) : alarm.weekdays;
    const label = params.label !== undefined ? (typeof params.label === "string" ? params.label.trim() : "") : alarm.label;
    const enabled = params.enabled !== undefined ? params.enabled === true : alarm.enabled;
    const timeChanged = hour !== alarm.hour || minute !== alarm.minute;
    const weekdaysChanged = weekdays.join(",") !== alarm.weekdays.join(",");
    const enabledChanged = enabled !== alarm.enabled;
    if (!timeChanged && !weekdaysChanged && !enabledChanged && label === alarm.label) {
        return { changed: false, shouldDismissAlert: false };
    }
    alarm.hour = hour;
    alarm.minute = minute;
    alarm.weekdays = weekdays;
    alarm.label = label;
    alarm.enabled = enabled;
    if (timeChanged || weekdaysChanged || enabledChanged) {
        alarm.snoozeUntilMs = null;
        if (enabled)
            alarm.lastTriggeredDateKey = computeInitialDateKeyWatermark(hour, minute, nowMs);
    }
    return { changed: true, shouldDismissAlert: timeChanged || (enabledChanged && !enabled) };
}
export function toggleAlarmItem(alarms, id, nowMs, explicitEnabled) {
    const alarm = alarms.find((a) => a.id === id);
    if (!alarm)
        return { changed: false, shouldDismissAlert: false };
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
    if (nextEnabled)
        alarm.lastTriggeredDateKey = computeInitialDateKeyWatermark(alarm.hour, alarm.minute, nowMs);
    return { changed: true, shouldDismissAlert: !nextEnabled };
}
export function deleteAlarmItem(alarms, id) {
    const idx = findAlarmIndex(alarms, id);
    if (idx === -1)
        return false;
    alarms.splice(idx, 1);
    return true;
}
export function setAlarmSnoozeUntil(alarms, id, snoozeUntilMs) {
    const alarm = alarms.find((a) => a.id === id);
    if (!alarm)
        return false;
    alarm.snoozeUntilMs = snoozeUntilMs;
    return true;
}
export function cancelAlarmSnoozeItem(alarms, id) {
    const alarm = alarms.find((a) => a.id === id);
    if (!alarm || alarm.snoozeUntilMs === null)
        return false;
    alarm.snoozeUntilMs = null;
    return true;
}
function findDueRegularOccurrence(alarm, nowMs, graceMs) {
    const now = new Date(nowMs);
    const y = now.getFullYear(), mo = now.getMonth(), d = now.getDate();
    if (alarm.weekdays.length === 0 && alarm.lastTriggeredDateKey !== null) {
        const parsed = parseLocalDateKey(alarm.lastTriggeredDateKey);
        if (parsed) {
            const ms = new Date(parsed.year, parsed.month, parsed.day + 1, alarm.hour, alarm.minute, 0, 0).getTime();
            return ms <= nowMs ? { dueMs: ms, dateKey: formatLocalDateKey(ms) } : null;
        }
    }
    if (alarm.lastTriggeredDateKey !== null) {
        for (let offset = 0; offset >= -7; offset--) {
            const c = new Date(y, mo, d + offset, alarm.hour, alarm.minute, 0, 0);
            const ms = c.getTime();
            if (ms > nowMs)
                continue;
            const key = formatLocalDateKey(ms);
            if (key <= alarm.lastTriggeredDateKey)
                break;
            if (alarm.weekdays.length > 0 && !alarm.weekdays.includes(c.getDay()))
                continue;
            return { dueMs: ms, dateKey: key };
        }
        return null;
    }
    for (const offset of [0, -1]) {
        const c = new Date(y, mo, d + offset, alarm.hour, alarm.minute, 0, 0);
        const ms = c.getTime();
        if (ms > nowMs)
            continue;
        if (offset === -1 && nowMs - ms > graceMs)
            continue;
        if (alarm.weekdays.length > 0 && !alarm.weekdays.includes(c.getDay()))
            continue;
        return { dueMs: ms, dateKey: formatLocalDateKey(ms) };
    }
    return null;
}
export function evaluateDueAlarms(alarms, nowMs, graceMinutes) {
    const graceMs = typeof graceMinutes === "number" && isFinite(graceMinutes) && graceMinutes > 0
        ? Math.round(graceMinutes) * 60000
        : 5000;
    const ringing = [];
    const missed = [];
    let mutated = false;
    for (const alarm of alarms) {
        if (isSnoozed(alarm)) {
            if (nowMs >= alarm.snoozeUntilMs) {
                const dueMs = alarm.snoozeUntilMs;
                alarm.snoozeUntilMs = null;
                mutated = true;
                (nowMs - dueMs <= graceMs ? ringing : missed).push({ alarm, dueMs, fromSnooze: true });
            }
            continue;
        }
        if (!alarm.enabled)
            continue;
        const due = findDueRegularOccurrence(alarm, nowMs, graceMs);
        if (!due)
            continue;
        alarm.lastTriggeredDateKey = due.dateKey;
        if (alarm.weekdays.length === 0)
            alarm.enabled = false;
        mutated = true;
        (nowMs - due.dueMs <= graceMs ? ringing : missed).push({ alarm, dueMs: due.dueMs, fromSnooze: false });
    }
    return { mutated, ringing, missed };
}
export const formatAlarmDisplayLabel = (alarm, use24Hour) => alarm.label.trim() || formatAlarmTime(alarm.hour, alarm.minute, use24Hour).displayTime;
export function formatMissedAlarmBody(alarm, dueMs, fromSnooze, use24Hour) {
    const t = fromSnooze ? new Date(dueMs) : null;
    const timeStr = formatAlarmTime(t ? t.getHours() : alarm.hour, t ? t.getMinutes() : alarm.minute, use24Hour).displayTime;
    const label = alarm.label.trim();
    return label ? `${label} (${timeStr})` : timeStr;
}
