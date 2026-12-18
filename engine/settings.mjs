export const ALL_SUB_TABS = [
    "alarm",
    "worldClock",
    "timer",
    "stopwatch",
    "pomodoro",
];
export const DEFAULT_SOUND_PRESETS = {
    "alarm-clock-elapsed": "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga",
    complete: "/usr/share/sounds/freedesktop/stereo/complete.oga",
    bell: "/usr/share/sounds/freedesktop/stereo/bell.oga",
    "dialog-information": "/usr/share/sounds/freedesktop/stereo/dialog-information.oga",
    "dialog-warning": "/usr/share/sounds/freedesktop/stereo/dialog-warning.oga",
    message: "/usr/share/sounds/freedesktop/stereo/message.oga",
    "phone-incoming-call": "/usr/share/sounds/freedesktop/stereo/phone-incoming-call.oga",
};
export function createDefaultSettings() {
    return {
        alerts: {
            alarm: {
                ringMode: "loop",
                sound: "alarm-clock-elapsed",
                customSoundPath: "",
                urgency: "critical",
                interactiveActions: true,
                bypassDnd: true,
            },
            timer: {
                ringMode: "loop",
                sound: "alarm-clock-elapsed",
                customSoundPath: "",
                urgency: "normal",
                interactiveActions: true,
                bypassDnd: false,
            },
            pomodoro: {
                ringMode: "chime",
                sound: "complete",
                customSoundPath: "",
                urgency: "normal",
                interactiveActions: true,
                bypassDnd: false,
            },
        },
        snoozeDurationMinutes: 10,
        alarmAutoStopMinutes: 5,
        timerAutoStopMinutes: 5,
        missedAlarmGraceMinutes: 5,
        timerOvertimeEnabled: true,
        pomodoroWorkMinutes: 25,
        pomodoroShortBreakMinutes: 5,
        pomodoroLongBreakMinutes: 15,
        pomodoroSessionsPerCycle: 4,
        pomodoroAutoAdvance: false,
        pomodoroAutoDnd: false,
        timeFormatOverride: "system",
        barVisibility: "auto",
        showWorldClockTab: true,
        showPomodoroTab: true,
    };
}
function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function readBoolean(value, fallback) {
    return typeof value === "boolean" ? value : fallback;
}
function readClampedInt(value, fallback, min, max) {
    if (typeof value !== "number" || !isFinite(value)) {
        return fallback;
    }
    const rounded = Math.round(value);
    if (rounded < min) {
        return min;
    }
    if (rounded > max) {
        return max;
    }
    return rounded;
}
function readString(value, fallback) {
    return typeof value === "string" ? value : fallback;
}
function readRingMode(value, fallback) {
    if (value === "loop" || value === "chime" || value === "silent") {
        return value;
    }
    return fallback;
}
function readUrgency(value, fallback) {
    if (value === "low" || value === "normal" || value === "critical") {
        return value;
    }
    return fallback;
}
function readTimeFormatOverride(value, fallback) {
    if (value === "system" || value === "24h" || value === "12h") {
        return value;
    }
    return fallback;
}
function readBarVisibility(value, fallback) {
    if (value === "auto" || value === "always" || value === "hidden") {
        return value;
    }
    return fallback;
}
function normalizeAlertMode(rawRoot, rawNested, prefix, defaults) {
    const nested = isRecord(rawNested) ? rawNested : {};
    const ringModeRaw = rawRoot[prefix + "RingMode"] !== undefined ? rawRoot[prefix + "RingMode"] : nested["ringMode"];
    const soundRaw = rawRoot[prefix + "Sound"] !== undefined ? rawRoot[prefix + "Sound"] : nested["sound"];
    const customPathRaw = rawRoot[prefix + "CustomSoundPath"] !== undefined
        ? rawRoot[prefix + "CustomSoundPath"]
        : nested["customSoundPath"];
    const urgencyRaw = rawRoot[prefix + "Urgency"] !== undefined ? rawRoot[prefix + "Urgency"] : nested["urgency"];
    const interactiveRaw = rawRoot[prefix + "InteractiveActions"] !== undefined
        ? rawRoot[prefix + "InteractiveActions"]
        : nested["interactiveActions"];
    const bypassDndRaw = rawRoot[prefix + "BypassDnd"] !== undefined
        ? rawRoot[prefix + "BypassDnd"]
        : nested["bypassDnd"];
    const sound = readString(soundRaw, defaults.sound).trim() || defaults.sound;
    return {
        ringMode: readRingMode(ringModeRaw, defaults.ringMode),
        sound: sound,
        customSoundPath: readString(customPathRaw, defaults.customSoundPath).trim(),
        urgency: readUrgency(urgencyRaw, defaults.urgency),
        interactiveActions: readBoolean(interactiveRaw, defaults.interactiveActions),
        bypassDnd: readBoolean(bypassDndRaw, defaults.bypassDnd),
    };
}
export function normalizeSettings(raw) {
    const defaults = createDefaultSettings();
    if (!isRecord(raw)) {
        return defaults;
    }
    const nestedAlerts = isRecord(raw["alerts"]) ? raw["alerts"] : {};
    return {
        alerts: {
            alarm: normalizeAlertMode(raw, nestedAlerts["alarm"], "alarm", defaults.alerts.alarm),
            timer: normalizeAlertMode(raw, nestedAlerts["timer"], "timer", defaults.alerts.timer),
            pomodoro: normalizeAlertMode(raw, nestedAlerts["pomodoro"], "pomodoro", defaults.alerts.pomodoro),
        },
        snoozeDurationMinutes: readClampedInt(raw["snoozeDurationMinutes"], defaults.snoozeDurationMinutes, 1, 60),
        alarmAutoStopMinutes: readClampedInt(raw["alarmAutoStopMinutes"], defaults.alarmAutoStopMinutes, 1, 60),
        timerAutoStopMinutes: readClampedInt(raw["timerAutoStopMinutes"], defaults.timerAutoStopMinutes, 1, 60),
        missedAlarmGraceMinutes: readClampedInt(raw["missedAlarmGraceMinutes"], defaults.missedAlarmGraceMinutes, 0, 60),
        timerOvertimeEnabled: readBoolean(raw["timerOvertimeEnabled"], defaults.timerOvertimeEnabled),
        pomodoroWorkMinutes: readClampedInt(raw["pomodoroWorkMinutes"], defaults.pomodoroWorkMinutes, 1, 180),
        pomodoroShortBreakMinutes: readClampedInt(raw["pomodoroShortBreakMinutes"], defaults.pomodoroShortBreakMinutes, 1, 60),
        pomodoroLongBreakMinutes: readClampedInt(raw["pomodoroLongBreakMinutes"], defaults.pomodoroLongBreakMinutes, 1, 90),
        pomodoroSessionsPerCycle: readClampedInt(raw["pomodoroSessionsPerCycle"], defaults.pomodoroSessionsPerCycle, 1, 12),
        pomodoroAutoAdvance: readBoolean(raw["pomodoroAutoAdvance"], defaults.pomodoroAutoAdvance),
        pomodoroAutoDnd: readBoolean(raw["pomodoroAutoDnd"], defaults.pomodoroAutoDnd),
        timeFormatOverride: readTimeFormatOverride(raw["timeFormatOverride"], defaults.timeFormatOverride),
        barVisibility: readBarVisibility(raw["barVisibility"], defaults.barVisibility),
        showWorldClockTab: readBoolean(raw["showWorldClockTab"], defaults.showWorldClockTab),
        showPomodoroTab: readBoolean(raw["showPomodoroTab"], defaults.showPomodoroTab),
    };
}
export function getVisibleSubTabs(settings) {
    const tabs = ["alarm"];
    if (settings.showWorldClockTab) {
        tabs.push("worldClock");
    }
    tabs.push("timer", "stopwatch");
    if (settings.showPomodoroTab) {
        tabs.push("pomodoro");
    }
    return tabs;
}
export function resolveVisibleSubTab(requested, settings) {
    const visible = getVisibleSubTabs(settings);
    if (visible.indexOf(requested) !== -1) {
        return requested;
    }
    return visible[0] || "alarm";
}
export function resolveSoundPath(config) {
    const custom = typeof config.customSoundPath === "string" ? config.customSoundPath.trim() : "";
    if (custom.length > 0) {
        return custom;
    }
    const sound = typeof config.sound === "string" ? config.sound.trim() : "";
    if (sound.indexOf("/") !== -1) {
        return sound;
    }
    const preset = DEFAULT_SOUND_PRESETS[sound];
    if (preset) {
        return preset;
    }
    return DEFAULT_SOUND_PRESETS["alarm-clock-elapsed"] || "/usr/share/sounds/freedesktop/stereo/alarm-clock-elapsed.oga";
}
