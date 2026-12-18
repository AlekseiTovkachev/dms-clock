import { resolveSoundPath } from "./settings.mjs";
export const SILENT_AUDIO_STREAM = {
    playing: false,
    mode: "silent",
    sound: "",
    alertId: null,
};
const SOURCE_RANK = { alarm: 0, timer: 1, pomodoro: 2 };
const RING_MODE_RANK = { loop: 0, chime: 1, silent: 2 };
const computeEffectiveUrgency = (urgency, bypassDnd, dndActive) => !dndActive ? urgency : bypassDnd ? "critical" : urgency === "critical" ? "normal" : urgency;
export function resolveAlertPolicy(sourceType, settings, dndActive) {
    const mode = settings.alerts[sourceType];
    const autoStopMinutes = sourceType === "alarm" ? settings.alarmAutoStopMinutes : settings.timerAutoStopMinutes;
    return {
        ringMode: mode.ringMode,
        effectiveAudioMode: mode.ringMode === "silent" || (dndActive && !mode.bypassDnd) ? "silent" : mode.ringMode,
        soundPath: resolveSoundPath(mode, sourceType),
        urgency: mode.urgency,
        effectiveUrgency: computeEffectiveUrgency(mode.urgency, mode.bypassDnd, dndActive),
        bypassDnd: mode.bypassDnd,
        interactiveActions: mode.interactiveActions,
        autoStopMs: Math.max(1, autoStopMinutes) * 60000,
    };
}
export function createRingingAlert(input, settings, nowMs) {
    const policy = resolveAlertPolicy(input.sourceType, settings, false);
    const startedAtMs = typeof input.startedAtMs === "number" && isFinite(input.startedAtMs) ? input.startedAtMs : nowMs;
    return {
        id: input.id,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        label: typeof input.label === "string" ? input.label.trim() : "",
        startedAtMs,
        autoStopAtMs: startedAtMs + policy.autoStopMs,
        ringMode: policy.ringMode,
        sound: policy.soundPath,
        urgency: policy.urgency,
        bypassDnd: policy.bypassDnd,
        interactiveActions: policy.interactiveActions,
    };
}
export const getAlertNotificationTitle = (sourceType) => sourceType === "alarm" ? "Alarm" : sourceType === "pomodoro" ? "Pomodoro complete" : "Timer finished";
export const getAlertNotificationBody = (alert) => alert.label.trim() ||
    (alert.sourceType === "alarm" ? "Alarm ringing" : alert.sourceType === "pomodoro" ? "Session finished" : "Countdown reached 00:00");
export function secondaryAlertAction(source) {
    if (source === "timer")
        return { id: "addMinute", label: "+1 min", icon: "more_time" };
    if (source === "alarm")
        return { id: "snooze", label: "Snooze", icon: "snooze" };
    return null;
}
export function getAlertNotificationActions(alert) {
    if (!alert.interactiveActions)
        return [];
    const extra = secondaryAlertAction(alert.sourceType);
    const actions = [{ id: "dismiss", label: "Dismiss" }];
    if (extra)
        actions.unshift({ id: extra.id, label: extra.label });
    return actions;
}
export const getAlertNotificationIcon = (sourceType) => sourceType === "alarm" ? "alarm" : sourceType === "pomodoro" ? "appointment-soon" : "chronometer";
export const buildNotificationEffect = (alert, dndActive) => ({
    type: "showNotification",
    alertId: alert.id,
    title: getAlertNotificationTitle(alert.sourceType),
    body: getAlertNotificationBody(alert),
    icon: getAlertNotificationIcon(alert.sourceType),
    transient: false,
    urgency: computeEffectiveUrgency(alert.urgency, alert.bypassDnd, dndActive),
    actions: getAlertNotificationActions(alert),
});
const compareAlerts = (a, b) => SOURCE_RANK[a.sourceType] - SOURCE_RANK[b.sourceType] ||
    a.startedAtMs - b.startedAtMs ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export function selectPrimaryAlert(alerts, sourceFilter) {
    let best = null;
    for (const alert of alerts) {
        if (sourceFilter && alert.sourceType !== sourceFilter)
            continue;
        if (!best || compareAlerts(alert, best) < 0)
            best = alert;
    }
    return best;
}
export function resolveAudioStream(alerts, dndActive, completedChimeIds, pomodoroAutoDndOwned) {
    let best = null;
    for (const alert of alerts) {
        if (alert.ringMode === "silent")
            continue;
        if (dndActive && !alert.bypassDnd && !(pomodoroAutoDndOwned === true && alert.sourceType === "pomodoro"))
            continue;
        if (alert.ringMode === "chime" && (alert.chimeCompleted || (completedChimeIds === null || completedChimeIds === void 0 ? void 0 : completedChimeIds[alert.id]) === true))
            continue;
        if (!best) {
            best = alert;
            continue;
        }
        const modeDiff = RING_MODE_RANK[alert.ringMode] - RING_MODE_RANK[best.ringMode];
        if (modeDiff < 0 || (modeDiff === 0 && compareAlerts(alert, best) < 0))
            best = alert;
    }
    if (!best)
        return Object.assign({}, SILENT_AUDIO_STREAM);
    return {
        playing: true,
        mode: best.ringMode,
        sound: resolveSoundPath({ sound: best.sound, customSoundPath: "" }, best.sourceType),
        alertId: best.id,
    };
}
export const areAudioStreamsEqual = (a, b) => a.playing === b.playing && a.mode === b.mode && a.sound === b.sound && a.alertId === b.alertId;
export const collectExpiredAutoStopAlerts = (alerts, nowMs) => alerts.filter((a) => a.autoStopAtMs !== null && nowMs >= a.autoStopAtMs);
export const findAlertIndexById = (alerts, alertId) => alerts.findIndex((a) => a.id === alertId);
export const findAlertBySource = (alerts, sourceType, sourceId) => { var _a; return (_a = alerts.find((a) => a.sourceType === sourceType && a.sourceId === sourceId)) !== null && _a !== void 0 ? _a : null; };
