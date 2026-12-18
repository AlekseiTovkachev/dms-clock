const AUDIO_EXTENSION_RE = /\.(oga|ogg|wav|mp3|flac|opus)$/i;
const IGNORED_SYSTEM_SOUND_RE = /^(audio-channel-|audio-test-signal)/i;
const PREFERRED_PRESET_ORDER = [
    "alarm-clock-elapsed",
    "complete",
    "bell",
    "phone-incoming-call",
    "dialog-warning",
    "dialog-information",
    "message",
    "message-new-instant",
];
export const ALL_SUB_TABS = [
    "alarm",
    "worldClock",
    "timer",
    "stopwatch",
    "pomodoro",
];
export const FREEDESKTOP_SOUND_DIR = "/usr/share/sounds/freedesktop/stereo";
export const DEFAULT_SOUND_PRESETS = PREFERRED_PRESET_ORDER.reduce((acc, name) => {
    acc[name] = `${FREEDESKTOP_SOUND_DIR}/${name}.oga`;
    return acc;
}, {});
export function createDefaultSettings() {
    return {
        alerts: {
            alarm: { ringMode: "loop", sound: "alarm-clock-elapsed", customSoundPath: "", urgency: "critical", interactiveActions: true, bypassDnd: true },
            timer: { ringMode: "loop", sound: "alarm-clock-elapsed", customSoundPath: "", urgency: "normal", interactiveActions: true, bypassDnd: false },
            pomodoro: { ringMode: "chime", sound: "complete", customSoundPath: "", urgency: "normal", interactiveActions: true, bypassDnd: false },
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
const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const readBool = (v, fb) => (typeof v === "boolean" ? v : fb);
const readStr = (v, fb) => (typeof v === "string" ? v : fb);
const readEnum = (v, allowed, fb) => typeof v === "string" && allowed.includes(v) ? v : fb;
const readClampedInt = (v, fb, min, max) => typeof v === "number" && isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fb;
function normalizeAlertMode(rawRoot, rawNested, prefix, defaults) {
    const nested = isRecord(rawNested) ? rawNested : {};
    const pick = (flatSuffix, nestedKey) => rawRoot[prefix + flatSuffix] !== undefined ? rawRoot[prefix + flatSuffix] : nested[nestedKey];
    return {
        ringMode: readEnum(pick("RingMode", "ringMode"), ["loop", "chime", "silent"], defaults.ringMode),
        sound: readStr(pick("Sound", "sound"), defaults.sound).trim() || defaults.sound,
        customSoundPath: readStr(pick("CustomSoundPath", "customSoundPath"), defaults.customSoundPath).trim(),
        urgency: readEnum(pick("Urgency", "urgency"), ["low", "normal", "critical"], defaults.urgency),
        interactiveActions: readBool(pick("InteractiveActions", "interactiveActions"), defaults.interactiveActions),
        bypassDnd: readBool(pick("BypassDnd", "bypassDnd"), defaults.bypassDnd),
    };
}
export function normalizeSettings(raw) {
    const d = createDefaultSettings();
    if (!isRecord(raw))
        return d;
    const nested = isRecord(raw["alerts"]) ? raw["alerts"] : {};
    return {
        alerts: {
            alarm: normalizeAlertMode(raw, nested["alarm"], "alarm", d.alerts.alarm),
            timer: normalizeAlertMode(raw, nested["timer"], "timer", d.alerts.timer),
            pomodoro: normalizeAlertMode(raw, nested["pomodoro"], "pomodoro", d.alerts.pomodoro),
        },
        snoozeDurationMinutes: readClampedInt(raw["snoozeDurationMinutes"], d.snoozeDurationMinutes, 1, 60),
        alarmAutoStopMinutes: readClampedInt(raw["alarmAutoStopMinutes"], d.alarmAutoStopMinutes, 1, 60),
        timerAutoStopMinutes: readClampedInt(raw["timerAutoStopMinutes"], d.timerAutoStopMinutes, 1, 60),
        missedAlarmGraceMinutes: readClampedInt(raw["missedAlarmGraceMinutes"], d.missedAlarmGraceMinutes, 0, 60),
        timerOvertimeEnabled: readBool(raw["timerOvertimeEnabled"], d.timerOvertimeEnabled),
        pomodoroWorkMinutes: readClampedInt(raw["pomodoroWorkMinutes"], d.pomodoroWorkMinutes, 1, 180),
        pomodoroShortBreakMinutes: readClampedInt(raw["pomodoroShortBreakMinutes"], d.pomodoroShortBreakMinutes, 1, 60),
        pomodoroLongBreakMinutes: readClampedInt(raw["pomodoroLongBreakMinutes"], d.pomodoroLongBreakMinutes, 1, 90),
        pomodoroSessionsPerCycle: readClampedInt(raw["pomodoroSessionsPerCycle"], d.pomodoroSessionsPerCycle, 1, 12),
        pomodoroAutoAdvance: readBool(raw["pomodoroAutoAdvance"], d.pomodoroAutoAdvance),
        pomodoroAutoDnd: readBool(raw["pomodoroAutoDnd"], d.pomodoroAutoDnd),
        timeFormatOverride: readEnum(raw["timeFormatOverride"], ["system", "24h", "12h"], d.timeFormatOverride),
        barVisibility: readEnum(raw["barVisibility"], ["auto", "always", "hidden"], d.barVisibility),
        showWorldClockTab: readBool(raw["showWorldClockTab"], d.showWorldClockTab),
        showPomodoroTab: readBool(raw["showPomodoroTab"], d.showPomodoroTab),
    };
}
export function getVisibleSubTabs(settings) {
    const tabs = ["alarm"];
    if (settings.showWorldClockTab)
        tabs.push("worldClock");
    tabs.push("timer", "stopwatch");
    if (settings.showPomodoroTab)
        tabs.push("pomodoro");
    return tabs;
}
export function resolveVisibleSubTab(requested, settings) {
    const visible = getVisibleSubTabs(settings);
    return visible.includes(requested) ? requested : (visible[0] || "alarm");
}
export function getDefaultSoundPath(sourceType) {
    const key = sourceType === "pomodoro" ? "complete" : "alarm-clock-elapsed";
    return DEFAULT_SOUND_PRESETS[key] || `${FREEDESKTOP_SOUND_DIR}/${key}.oga`;
}
export function normalizeCustomSoundPath(raw) {
    if (typeof raw !== "string")
        return "";
    const trimmed = raw.trim();
    if (!trimmed)
        return "";
    if (trimmed.startsWith("file://")) {
        let rest = trimmed.slice(7);
        if (rest.startsWith("localhost/"))
            rest = rest.slice(9);
        try {
            return decodeURIComponent(rest);
        }
        catch (_a) {
            return rest;
        }
    }
    return trimmed;
}
export function isValidCustomSoundPath(raw) {
    const n = normalizeCustomSoundPath(raw);
    return n.length > 1 && n.startsWith("/") && !n.endsWith("/") && !/[\0\r\n]/.test(n) && !/(^|\/)\.\.?(\/|$)/.test(n);
}
export function inspectSoundResolution(config, sourceType) {
    const rawCustom = typeof config.customSoundPath === "string" ? config.customSoundPath.trim() : "";
    let customPathInvalid = false;
    if (rawCustom) {
        if (isValidCustomSoundPath(rawCustom)) {
            return { path: normalizeCustomSoundPath(rawCustom), source: "custom", customPathInvalid: false };
        }
        customPathInvalid = true;
    }
    const rawSound = typeof config.sound === "string" ? config.sound.trim() : "";
    if (rawSound && rawSound !== "custom") {
        const preset = DEFAULT_SOUND_PRESETS[rawSound];
        if (preset)
            return { path: preset, source: "preset", customPathInvalid };
        if ((rawSound.includes("/") || rawSound.startsWith("file://")) && isValidCustomSoundPath(rawSound)) {
            return { path: normalizeCustomSoundPath(rawSound), source: "preset", customPathInvalid };
        }
    }
    return { path: getDefaultSoundPath(sourceType), source: "fallback", customPathInvalid };
}
export const resolveSoundPath = (config, sourceType) => inspectSoundResolution(config, sourceType).path;
export function resolveTestSoundPath(modeOrPath, settings) {
    const key = typeof modeOrPath === "string" ? modeOrPath.trim() : "";
    const effective = settings || createDefaultSettings();
    if (key === "alarm" || key === "timer" || key === "pomodoro") {
        return resolveSoundPath(effective.alerts[key], key);
    }
    return resolveSoundPath({ sound: key, customSoundPath: "" });
}
export function formatSoundPresetLabel(nameOrPath) {
    if (typeof nameOrPath !== "string")
        return "";
    const trimmed = nameOrPath.trim();
    if (!trimmed)
        return "";
    const base = trimmed.slice(trimmed.lastIndexOf("/") + 1);
    const stem = base.replace(AUDIO_EXTENSION_RE, "");
    return stem.split(/[-_\s]+/).filter(Boolean).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ") || base;
}
export function parseDiscoveredSoundsOutput(stdout, baseDir) {
    if (typeof stdout !== "string" || !stdout.trim())
        return [];
    const dir = typeof baseDir === "string" && baseDir.trim() ? baseDir.trim().replace(/\/+$/, "") : FREEDESKTOP_SOUND_DIR;
    const seen = new Set();
    const entries = [];
    for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line)
            continue;
        const fullPath = line.startsWith("/") ? line : `${dir}/${line}`;
        if (!isValidCustomSoundPath(fullPath))
            continue;
        const fileName = fullPath.slice(fullPath.lastIndexOf("/") + 1);
        if (!AUDIO_EXTENSION_RE.test(fileName))
            continue;
        const stem = fileName.replace(AUDIO_EXTENSION_RE, "");
        if (IGNORED_SYSTEM_SOUND_RE.test(stem))
            continue;
        const value = DEFAULT_SOUND_PRESETS[stem] === fullPath ? stem : fullPath;
        if (seen.has(value))
            continue;
        seen.add(value);
        entries.push({ label: formatSoundPresetLabel(stem), value, path: fullPath });
    }
    return entries.sort((a, b) => {
        const ra = PREFERRED_PRESET_ORDER.indexOf(a.value);
        const rb = PREFERRED_PRESET_ORDER.indexOf(b.value);
        if (ra !== -1 && rb !== -1)
            return ra - rb;
        if (ra !== -1)
            return -1;
        if (rb !== -1)
            return 1;
        return a.label.localeCompare(b.label);
    });
}
export function buildSoundOptions(discovered, currentValue) {
    const seen = new Set();
    const options = [];
    const push = (value, path, label) => {
        if (!value || seen.has(value))
            return;
        seen.add(value);
        options.push({ label: label || formatSoundPresetLabel(value), value, path });
    };
    if (Array.isArray(discovered) && discovered.length > 0) {
        for (const item of discovered) {
            if (item === null || item === void 0 ? void 0 : item.value) {
                push(item.value, item.path || resolveSoundPath({ sound: item.value, customSoundPath: "" }), item.label);
            }
        }
    }
    else {
        for (const key of PREFERRED_PRESET_ORDER) {
            const path = DEFAULT_SOUND_PRESETS[key];
            if (path)
                push(key, path);
        }
    }
    const saved = typeof currentValue === "string" ? currentValue.trim() : "";
    if (saved && saved !== "custom" && !seen.has(saved)) {
        const preset = DEFAULT_SOUND_PRESETS[saved];
        if (preset)
            push(saved, preset);
        else if (isValidCustomSoundPath(saved)) {
            const norm = normalizeCustomSoundPath(saved);
            push(norm, norm);
        }
    }
    return options;
}
