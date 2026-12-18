import type {
  AlertModeSettings,
  AlertSourceType,
  BarVisibilityMode,
  ClockSettings,
  NotificationUrgency,
  RingMode,
  SubTabId,
  TimeFormatOverride,
} from "./types.mjs";

export interface SoundResolution {
  path: string;
  source: "custom" | "preset" | "fallback";
  customPathInvalid: boolean;
}

export interface SoundPresetOption {
  label: string;
  value: string;
  path: string;
}

const AUDIO_EXTENSION_RE = /\.(oga|ogg|wav|mp3|flac|opus)$/i;
const IGNORED_SYSTEM_SOUND_RE = /^(audio-channel-|audio-test-signal)/i;
const PREFERRED_PRESET_ORDER: readonly string[] = [
  "alarm-clock-elapsed",
  "complete",
  "bell",
  "phone-incoming-call",
  "dialog-warning",
  "dialog-information",
  "message",
  "message-new-instant",
];

export const ALL_SUB_TABS: readonly SubTabId[] = [
  "alarm",
  "worldClock",
  "timer",
  "stopwatch",
  "pomodoro",
];

export const FREEDESKTOP_SOUND_DIR = "/usr/share/sounds/freedesktop/stereo";

export const DEFAULT_SOUND_PRESETS: Record<string, string> = {
  "alarm-clock-elapsed": FREEDESKTOP_SOUND_DIR + "/alarm-clock-elapsed.oga",
  complete: FREEDESKTOP_SOUND_DIR + "/complete.oga",
  bell: FREEDESKTOP_SOUND_DIR + "/bell.oga",
  "dialog-information": FREEDESKTOP_SOUND_DIR + "/dialog-information.oga",
  "dialog-warning": FREEDESKTOP_SOUND_DIR + "/dialog-warning.oga",
  message: FREEDESKTOP_SOUND_DIR + "/message.oga",
  "message-new-instant": FREEDESKTOP_SOUND_DIR + "/message-new-instant.oga",
  "phone-incoming-call": FREEDESKTOP_SOUND_DIR + "/phone-incoming-call.oga",
};

export function createDefaultSettings(): ClockSettings {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function readClampedInt(value: unknown, fallback: number, min: number, max: number): number {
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

function readString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function readRingMode(value: unknown, fallback: RingMode): RingMode {
  if (value === "loop" || value === "chime" || value === "silent") {
    return value;
  }
  return fallback;
}

function readUrgency(value: unknown, fallback: NotificationUrgency): NotificationUrgency {
  if (value === "low" || value === "normal" || value === "critical") {
    return value;
  }
  return fallback;
}

function readTimeFormatOverride(value: unknown, fallback: TimeFormatOverride): TimeFormatOverride {
  if (value === "system" || value === "24h" || value === "12h") {
    return value;
  }
  return fallback;
}

function readBarVisibility(value: unknown, fallback: BarVisibilityMode): BarVisibilityMode {
  if (value === "auto" || value === "always" || value === "hidden") {
    return value;
  }
  return fallback;
}

function normalizeAlertMode(
  rawRoot: Record<string, unknown>,
  rawNested: unknown,
  prefix: "alarm" | "timer" | "pomodoro",
  defaults: AlertModeSettings,
): AlertModeSettings {
  const nested = isRecord(rawNested) ? rawNested : {};
  const ringModeRaw =
    rawRoot[prefix + "RingMode"] !== undefined ? rawRoot[prefix + "RingMode"] : nested["ringMode"];
  const soundRaw =
    rawRoot[prefix + "Sound"] !== undefined ? rawRoot[prefix + "Sound"] : nested["sound"];
  const customPathRaw =
    rawRoot[prefix + "CustomSoundPath"] !== undefined
      ? rawRoot[prefix + "CustomSoundPath"]
      : nested["customSoundPath"];
  const urgencyRaw =
    rawRoot[prefix + "Urgency"] !== undefined ? rawRoot[prefix + "Urgency"] : nested["urgency"];
  const interactiveRaw =
    rawRoot[prefix + "InteractiveActions"] !== undefined
      ? rawRoot[prefix + "InteractiveActions"]
      : nested["interactiveActions"];
  const bypassDndRaw =
    rawRoot[prefix + "BypassDnd"] !== undefined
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

export function normalizeSettings(raw: unknown): ClockSettings {
  const defaults = createDefaultSettings();
  if (!isRecord(raw)) {
    return defaults;
  }
  const nestedAlerts = isRecord(raw["alerts"]) ? raw["alerts"] : {};

  return {
    alerts: {
      alarm: normalizeAlertMode(raw, nestedAlerts["alarm"], "alarm", defaults.alerts.alarm),
      timer: normalizeAlertMode(raw, nestedAlerts["timer"], "timer", defaults.alerts.timer),
      pomodoro: normalizeAlertMode(
        raw,
        nestedAlerts["pomodoro"],
        "pomodoro",
        defaults.alerts.pomodoro,
      ),
    },
    snoozeDurationMinutes: readClampedInt(
      raw["snoozeDurationMinutes"],
      defaults.snoozeDurationMinutes,
      1,
      60,
    ),
    alarmAutoStopMinutes: readClampedInt(
      raw["alarmAutoStopMinutes"],
      defaults.alarmAutoStopMinutes,
      1,
      60,
    ),
    timerAutoStopMinutes: readClampedInt(
      raw["timerAutoStopMinutes"],
      defaults.timerAutoStopMinutes,
      1,
      60,
    ),
    missedAlarmGraceMinutes: readClampedInt(
      raw["missedAlarmGraceMinutes"],
      defaults.missedAlarmGraceMinutes,
      0,
      60,
    ),
    timerOvertimeEnabled: readBoolean(
      raw["timerOvertimeEnabled"],
      defaults.timerOvertimeEnabled,
    ),
    pomodoroWorkMinutes: readClampedInt(
      raw["pomodoroWorkMinutes"],
      defaults.pomodoroWorkMinutes,
      1,
      180,
    ),
    pomodoroShortBreakMinutes: readClampedInt(
      raw["pomodoroShortBreakMinutes"],
      defaults.pomodoroShortBreakMinutes,
      1,
      60,
    ),
    pomodoroLongBreakMinutes: readClampedInt(
      raw["pomodoroLongBreakMinutes"],
      defaults.pomodoroLongBreakMinutes,
      1,
      90,
    ),
    pomodoroSessionsPerCycle: readClampedInt(
      raw["pomodoroSessionsPerCycle"],
      defaults.pomodoroSessionsPerCycle,
      1,
      12,
    ),
    pomodoroAutoAdvance: readBoolean(raw["pomodoroAutoAdvance"], defaults.pomodoroAutoAdvance),
    pomodoroAutoDnd: readBoolean(raw["pomodoroAutoDnd"], defaults.pomodoroAutoDnd),
    timeFormatOverride: readTimeFormatOverride(
      raw["timeFormatOverride"],
      defaults.timeFormatOverride,
    ),
    barVisibility: readBarVisibility(raw["barVisibility"], defaults.barVisibility),
    showWorldClockTab: readBoolean(raw["showWorldClockTab"], defaults.showWorldClockTab),
    showPomodoroTab: readBoolean(raw["showPomodoroTab"], defaults.showPomodoroTab),
  };
}

export function getVisibleSubTabs(settings: ClockSettings): SubTabId[] {
  const tabs: SubTabId[] = ["alarm"];
  if (settings.showWorldClockTab) {
    tabs.push("worldClock");
  }
  tabs.push("timer", "stopwatch");
  if (settings.showPomodoroTab) {
    tabs.push("pomodoro");
  }
  return tabs;
}

export function resolveVisibleSubTab(requested: SubTabId, settings: ClockSettings): SubTabId {
  const visible = getVisibleSubTabs(settings);
  if (visible.indexOf(requested) !== -1) {
    return requested;
  }
  return visible[0] || "alarm";
}

export function getDefaultSoundPath(sourceType?: AlertSourceType): string {
  if (sourceType === "pomodoro") {
    return DEFAULT_SOUND_PRESETS["complete"] || FREEDESKTOP_SOUND_DIR + "/complete.oga";
  }
  return (
    DEFAULT_SOUND_PRESETS["alarm-clock-elapsed"] ||
    FREEDESKTOP_SOUND_DIR + "/alarm-clock-elapsed.oga"
  );
}

export function normalizeCustomSoundPath(raw: unknown): string {
  if (typeof raw !== "string") {
    return "";
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }
  if (trimmed.indexOf("file://") === 0) {
    let rest = trimmed.slice(7);
    if (rest.indexOf("localhost/") === 0) {
      rest = rest.slice(9);
    }
    try {
      return decodeURIComponent(rest);
    } catch (_err) {
      return rest;
    }
  }
  return trimmed;
}

export function isValidCustomSoundPath(raw: unknown): boolean {
  const normalized = normalizeCustomSoundPath(raw);
  if (normalized.length <= 1) {
    return false;
  }
  if (normalized.charAt(0) !== "/" || normalized.charAt(normalized.length - 1) === "/") {
    return false;
  }
  if (/[\0\r\n]/.test(normalized)) {
    return false;
  }
  if (/(^|\/)\.\.?(\/|$)/.test(normalized)) {
    return false;
  }
  return true;
}

export function inspectSoundResolution(
  config: Pick<AlertModeSettings, "sound" | "customSoundPath">,
  sourceType?: AlertSourceType,
): SoundResolution {
  const rawCustom = typeof config.customSoundPath === "string" ? config.customSoundPath.trim() : "";
  let customPathInvalid = false;
  if (rawCustom.length > 0) {
    if (isValidCustomSoundPath(rawCustom)) {
      return {
        path: normalizeCustomSoundPath(rawCustom),
        source: "custom",
        customPathInvalid: false,
      };
    }
    customPathInvalid = true;
  }

  const rawSound = typeof config.sound === "string" ? config.sound.trim() : "";
  if (rawSound.length > 0 && rawSound !== "custom") {
    const preset = DEFAULT_SOUND_PRESETS[rawSound];
    if (preset) {
      return {
        path: preset,
        source: "preset",
        customPathInvalid: customPathInvalid,
      };
    }
    if (
      (rawSound.indexOf("/") !== -1 || rawSound.indexOf("file://") === 0) &&
      isValidCustomSoundPath(rawSound)
    ) {
      return {
        path: normalizeCustomSoundPath(rawSound),
        source: "preset",
        customPathInvalid: customPathInvalid,
      };
    }
  }

  return {
    path: getDefaultSoundPath(sourceType),
    source: "fallback",
    customPathInvalid: customPathInvalid,
  };
}

export function resolveSoundPath(
  config: Pick<AlertModeSettings, "sound" | "customSoundPath">,
  sourceType?: AlertSourceType,
): string {
  return inspectSoundResolution(config, sourceType).path;
}

export function resolveTestSoundPath(
  modeOrPath: string,
  settings?: ClockSettings | null,
): string {
  const key = typeof modeOrPath === "string" ? modeOrPath.trim() : "";
  const effectiveSettings = settings || createDefaultSettings();
  if (key === "alarm" || key === "timer" || key === "pomodoro") {
    return resolveSoundPath(effectiveSettings.alerts[key], key);
  }
  return resolveSoundPath({ sound: key, customSoundPath: "" });
}

export function formatSoundPresetLabel(nameOrPath: string): string {
  if (typeof nameOrPath !== "string") {
    return "";
  }
  const trimmed = nameOrPath.trim();
  if (trimmed.length === 0) {
    return "";
  }
  const slashIdx = trimmed.lastIndexOf("/");
  const base = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  const stem = base.replace(AUDIO_EXTENSION_RE, "");
  const parts = stem.split(/[-_\s]+/);
  const words: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) {
      continue;
    }
    words.push(part.charAt(0).toUpperCase() + part.slice(1));
  }
  return words.join(" ") || base;
}

export function parseDiscoveredSoundsOutput(
  stdout: string,
  baseDir?: string,
): SoundPresetOption[] {
  if (typeof stdout !== "string" || stdout.trim().length === 0) {
    return [];
  }
  const dir =
    typeof baseDir === "string" && baseDir.trim().length > 0
      ? baseDir.trim().replace(/\/+$/, "")
      : FREEDESKTOP_SOUND_DIR;
  const lines = stdout.split(/\r?\n/);
  const seen: Record<string, boolean> = {};
  const entries: SoundPresetOption[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] || "").trim();
    if (line.length === 0) {
      continue;
    }
    const fullPath = line.charAt(0) === "/" ? line : dir + "/" + line;
    if (!isValidCustomSoundPath(fullPath)) {
      continue;
    }
    const slashIdx = fullPath.lastIndexOf("/");
    const fileName = slashIdx >= 0 ? fullPath.slice(slashIdx + 1) : fullPath;
    if (!AUDIO_EXTENSION_RE.test(fileName)) {
      continue;
    }
    const stem = fileName.replace(AUDIO_EXTENSION_RE, "");
    if (IGNORED_SYSTEM_SOUND_RE.test(stem)) {
      continue;
    }
    const knownPresetPath = DEFAULT_SOUND_PRESETS[stem];
    const value = knownPresetPath === fullPath ? stem : fullPath;
    if (seen[value]) {
      continue;
    }
    seen[value] = true;
    entries.push({
      label: formatSoundPresetLabel(stem),
      value: value,
      path: fullPath,
    });
  }

  entries.sort((a, b) => {
    const rankA = PREFERRED_PRESET_ORDER.indexOf(a.value);
    const rankB = PREFERRED_PRESET_ORDER.indexOf(b.value);
    if (rankA !== -1 && rankB !== -1) {
      return rankA - rankB;
    }
    if (rankA !== -1) {
      return -1;
    }
    if (rankB !== -1) {
      return 1;
    }
    return a.label.localeCompare(b.label);
  });

  return entries;
}

export function buildSoundOptions(
  discovered: SoundPresetOption[] | null | undefined,
  currentValue?: string,
): SoundPresetOption[] {
  const options: SoundPresetOption[] = [];
  const seen: Record<string, boolean> = {};

  const sourceList =
    Array.isArray(discovered) && discovered.length > 0 ? discovered : null;
  if (sourceList) {
    for (let i = 0; i < sourceList.length; i++) {
      const item = sourceList[i];
      if (!item || !item.value || seen[item.value]) {
        continue;
      }
      seen[item.value] = true;
      options.push({
        label: item.label || formatSoundPresetLabel(item.value),
        value: item.value,
        path: item.path || resolveSoundPath({ sound: item.value, customSoundPath: "" }),
      });
    }
  } else {
    for (let i = 0; i < PREFERRED_PRESET_ORDER.length; i++) {
      const key = PREFERRED_PRESET_ORDER[i];
      if (!key) {
        continue;
      }
      const presetPath = DEFAULT_SOUND_PRESETS[key];
      if (!presetPath || seen[key]) {
        continue;
      }
      seen[key] = true;
      options.push({
        label: formatSoundPresetLabel(key),
        value: key,
        path: presetPath,
      });
    }
  }

  const saved = typeof currentValue === "string" ? currentValue.trim() : "";
  if (saved.length > 0 && saved !== "custom" && !seen[saved]) {
    if (DEFAULT_SOUND_PRESETS[saved]) {
      options.push({
        label: formatSoundPresetLabel(saved),
        value: saved,
        path: DEFAULT_SOUND_PRESETS[saved],
      });
    } else if (isValidCustomSoundPath(saved)) {
      const norm = normalizeCustomSoundPath(saved);
      options.push({
        label: formatSoundPresetLabel(norm),
        value: norm,
        path: norm,
      });
    }
  }

  return options;
}
