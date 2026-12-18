import { resolveSoundPath } from "./settings.mjs";
export const SILENT_AUDIO_STREAM = {
    playing: false,
    mode: "silent",
    sound: "",
    alertId: null,
};
function getModeSettings(sourceType, settings) {
    if (sourceType === "alarm") {
        return settings.alerts.alarm;
    }
    if (sourceType === "pomodoro") {
        return settings.alerts.pomodoro;
    }
    return settings.alerts.timer;
}
function getAutoStopMs(sourceType, settings) {
    const minutes = sourceType === "alarm" ? settings.alarmAutoStopMinutes : settings.timerAutoStopMinutes;
    return Math.max(1, minutes) * 60 * 1000;
}
function computeEffectiveUrgency(urgency, bypassDnd, dndActive) {
    if (!dndActive) {
        return urgency;
    }
    if (bypassDnd) {
        return "critical";
    }
    return urgency === "critical" ? "normal" : urgency;
}
export function resolveAlertPolicy(sourceType, settings, dndActive) {
    const modeSettings = getModeSettings(sourceType, settings);
    const soundPath = resolveSoundPath(modeSettings, sourceType);
    const effectiveAudioMode = modeSettings.ringMode === "silent" || (dndActive && !modeSettings.bypassDnd)
        ? "silent"
        : modeSettings.ringMode;
    return {
        ringMode: modeSettings.ringMode,
        effectiveAudioMode: effectiveAudioMode,
        soundPath: soundPath,
        urgency: modeSettings.urgency,
        effectiveUrgency: computeEffectiveUrgency(modeSettings.urgency, modeSettings.bypassDnd, dndActive),
        bypassDnd: modeSettings.bypassDnd,
        interactiveActions: modeSettings.interactiveActions,
        autoStopMs: getAutoStopMs(sourceType, settings),
    };
}
export function createRingingAlert(input, settings, nowMs) {
    const policy = resolveAlertPolicy(input.sourceType, settings, false);
    const startedAtMs = typeof input.startedAtMs === "number" && isFinite(input.startedAtMs)
        ? input.startedAtMs
        : nowMs;
    return {
        id: input.id,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        label: typeof input.label === "string" ? input.label.trim() : "",
        startedAtMs: startedAtMs,
        autoStopAtMs: startedAtMs + policy.autoStopMs,
        ringMode: policy.ringMode,
        sound: policy.soundPath,
        urgency: policy.urgency,
        bypassDnd: policy.bypassDnd,
        interactiveActions: policy.interactiveActions,
    };
}
export function getAlertNotificationTitle(sourceType) {
    if (sourceType === "alarm") {
        return "Alarm";
    }
    if (sourceType === "pomodoro") {
        return "Pomodoro complete";
    }
    return "Timer finished";
}
export function getAlertNotificationBody(alert) {
    if (alert.label && alert.label.trim().length > 0) {
        return alert.label.trim();
    }
    if (alert.sourceType === "alarm") {
        return "Alarm ringing";
    }
    if (alert.sourceType === "pomodoro") {
        return "Session finished";
    }
    return "Countdown reached 00:00";
}
export function getAlertNotificationActions(alert) {
    if (!alert.interactiveActions) {
        return [];
    }
    if (alert.sourceType === "timer") {
        return [
            { id: "addMinute", label: "+1 min" },
            { id: "dismiss", label: "Dismiss" },
        ];
    }
    if (alert.sourceType === "alarm") {
        return [
            { id: "snooze", label: "Snooze" },
            { id: "dismiss", label: "Dismiss" },
        ];
    }
    return [{ id: "dismiss", label: "Dismiss" }];
}
export function buildNotificationEffect(alert, dndActive) {
    return {
        type: "showNotification",
        alertId: alert.id,
        title: getAlertNotificationTitle(alert.sourceType),
        body: getAlertNotificationBody(alert),
        urgency: computeEffectiveUrgency(alert.urgency, alert.bypassDnd, dndActive),
        actions: getAlertNotificationActions(alert),
    };
}
function getSourceRank(sourceType) {
    if (sourceType === "alarm") {
        return 0;
    }
    if (sourceType === "timer") {
        return 1;
    }
    return 2;
}
function compareAlerts(a, b) {
    return getSourceRank(a.sourceType) - getSourceRank(b.sourceType) ||
        a.startedAtMs - b.startedAtMs ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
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
function getRingModeAudioRank(ringMode) {
    if (ringMode === "loop") {
        return 0;
    }
    if (ringMode === "chime") {
        return 1;
    }
    return 2;
}
export function resolveAudioStream(alerts, dndActive, completedChimeIds, pomodoroAutoDndOwned) {
    let best = null;
    for (let i = 0; i < alerts.length; i++) {
        const alert = alerts[i];
        if (!alert) {
            continue;
        }
        if (alert.ringMode === "silent") {
            continue;
        }
        if (dndActive &&
            !alert.bypassDnd &&
            !(pomodoroAutoDndOwned === true && alert.sourceType === "pomodoro")) {
            continue;
        }
        if (alert.ringMode === "chime" && (alert.chimeCompleted || (completedChimeIds === null || completedChimeIds === void 0 ? void 0 : completedChimeIds[alert.id]) === true)) {
            continue;
        }
        if (!best) {
            best = alert;
            continue;
        }
        const modeDiff = getRingModeAudioRank(alert.ringMode) - getRingModeAudioRank(best.ringMode);
        if (modeDiff < 0 || (modeDiff === 0 && compareAlerts(alert, best) < 0)) {
            best = alert;
        }
    }
    if (!best) {
        return {
            playing: false,
            mode: "silent",
            sound: "",
            alertId: null,
        };
    }
    return {
        playing: true,
        mode: best.ringMode,
        sound: resolveSoundPath({ sound: best.sound, customSoundPath: "" }, best.sourceType),
        alertId: best.id,
    };
}
export function areAudioStreamsEqual(a, b) {
    return (a.playing === b.playing &&
        a.mode === b.mode &&
        a.sound === b.sound &&
        a.alertId === b.alertId);
}
export function collectExpiredAutoStopAlerts(alerts, nowMs) {
    const expired = [];
    for (let i = 0; i < alerts.length; i++) {
        const alert = alerts[i];
        if (alert && alert.autoStopAtMs !== null && nowMs >= alert.autoStopAtMs) {
            expired.push(alert);
        }
    }
    return expired;
}
export function findAlertIndexById(alerts, alertId) {
    for (let i = 0; i < alerts.length; i++) {
        const alert = alerts[i];
        if (alert && alert.id === alertId) {
            return i;
        }
    }
    return -1;
}
export function findAlertBySource(alerts, sourceType, sourceId) {
    for (let i = 0; i < alerts.length; i++) {
        const alert = alerts[i];
        if (alert && alert.sourceType === sourceType && alert.sourceId === sourceId) {
            return alert;
        }
    }
    return null;
}
