import type {
  AlertModeSettings,
  AlertSourceType,
  AudioStreamState,
  ClockSettings,
  EngineEffect,
  NotificationAction,
  NotificationUrgency,
  ResolvedAlertPolicy,
  RingMode,
  RingingAlert,
} from "./types.mjs";
import { resolveSoundPath } from "./settings.mjs";

export const SILENT_AUDIO_STREAM: AudioStreamState = {
  playing: false,
  mode: "silent",
  sound: "",
  alertId: null,
};

function getModeSettings(sourceType: AlertSourceType, settings: ClockSettings): AlertModeSettings {
  if (sourceType === "alarm") {
    return settings.alerts.alarm;
  }
  if (sourceType === "pomodoro") {
    return settings.alerts.pomodoro;
  }
  return settings.alerts.timer;
}

function getAutoStopMs(sourceType: AlertSourceType, settings: ClockSettings): number {
  const minutes =
    sourceType === "alarm" ? settings.alarmAutoStopMinutes : settings.timerAutoStopMinutes;
  return Math.max(1, minutes) * 60 * 1000;
}

function computeEffectiveUrgency(
  urgency: NotificationUrgency,
  bypassDnd: boolean,
  dndActive: boolean,
): NotificationUrgency {
  if (!dndActive) {
    return urgency;
  }
  if (bypassDnd) {
    return "critical";
  }
  return urgency === "critical" ? "normal" : urgency;
}

export function resolveAlertPolicy(
  sourceType: AlertSourceType,
  settings: ClockSettings,
  dndActive: boolean,
): ResolvedAlertPolicy {
  const modeSettings = getModeSettings(sourceType, settings);
  const soundPath = resolveSoundPath(modeSettings, sourceType);
  const effectiveAudioMode: RingMode =
    modeSettings.ringMode === "silent" || (dndActive && !modeSettings.bypassDnd)
      ? "silent"
      : modeSettings.ringMode;

  return {
    ringMode: modeSettings.ringMode,
    effectiveAudioMode: effectiveAudioMode,
    soundPath: soundPath,
    urgency: modeSettings.urgency,
    effectiveUrgency: computeEffectiveUrgency(
      modeSettings.urgency,
      modeSettings.bypassDnd,
      dndActive,
    ),
    bypassDnd: modeSettings.bypassDnd,
    interactiveActions: modeSettings.interactiveActions,
    autoStopMs: getAutoStopMs(sourceType, settings),
  };
}

export function createRingingAlert(
  input: {
    id: string;
    sourceType: AlertSourceType;
    sourceId: string;
    label: string;
    startedAtMs?: number;
  },
  settings: ClockSettings,
  nowMs: number,
): RingingAlert {
  const policy = resolveAlertPolicy(input.sourceType, settings, false);
  const startedAtMs =
    typeof input.startedAtMs === "number" && isFinite(input.startedAtMs)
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

export function getAlertNotificationTitle(sourceType: AlertSourceType): string {
  if (sourceType === "alarm") {
    return "Alarm";
  }
  if (sourceType === "pomodoro") {
    return "Pomodoro complete";
  }
  return "Timer finished";
}

export function getAlertNotificationBody(alert: RingingAlert): string {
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

export function getAlertNotificationActions(alert: RingingAlert): NotificationAction[] {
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

export function buildNotificationEffect(alert: RingingAlert, dndActive: boolean): EngineEffect {
  return {
    type: "showNotification",
    alertId: alert.id,
    title: getAlertNotificationTitle(alert.sourceType),
    body: getAlertNotificationBody(alert),
    urgency: computeEffectiveUrgency(alert.urgency, alert.bypassDnd, dndActive),
    actions: getAlertNotificationActions(alert),
  };
}

function getSourceRank(sourceType: AlertSourceType): number {
  if (sourceType === "alarm") {
    return 0;
  }
  if (sourceType === "timer") {
    return 1;
  }
  return 2;
}

function compareAlerts(a: RingingAlert, b: RingingAlert): number {
  return getSourceRank(a.sourceType) - getSourceRank(b.sourceType) ||
    a.startedAtMs - b.startedAtMs ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function selectPrimaryAlert(
  alerts: RingingAlert[],
  sourceFilter?: AlertSourceType,
): RingingAlert | null {
  let best: RingingAlert | null = null;
  for (const alert of alerts) {
    if (sourceFilter && alert.sourceType !== sourceFilter) continue;
    if (!best || compareAlerts(alert, best) < 0) best = alert;
  }
  return best;
}

function getRingModeAudioRank(ringMode: RingMode): number {
  if (ringMode === "loop") {
    return 0;
  }
  if (ringMode === "chime") {
    return 1;
  }
  return 2;
}

export function resolveAudioStream(
  alerts: RingingAlert[],
  dndActive: boolean,
  completedChimeIds?: Record<string, boolean>,
  pomodoroAutoDndOwned?: boolean,
): AudioStreamState {
  let best: RingingAlert | null = null;
  for (let i = 0; i < alerts.length; i++) {
    const alert = alerts[i];
    if (!alert) {
      continue;
    }
    if (alert.ringMode === "silent") {
      continue;
    }
    if (
      dndActive &&
      !alert.bypassDnd &&
      !(pomodoroAutoDndOwned === true && alert.sourceType === "pomodoro")
    ) {
      continue;
    }
    if (alert.ringMode === "chime" && (alert.chimeCompleted || completedChimeIds?.[alert.id] === true)) {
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

export function areAudioStreamsEqual(a: AudioStreamState, b: AudioStreamState): boolean {
  return (
    a.playing === b.playing &&
    a.mode === b.mode &&
    a.sound === b.sound &&
    a.alertId === b.alertId
  );
}

export function collectExpiredAutoStopAlerts(alerts: RingingAlert[], nowMs: number): RingingAlert[] {
  const expired: RingingAlert[] = [];
  for (let i = 0; i < alerts.length; i++) {
    const alert = alerts[i];
    if (alert && alert.autoStopAtMs !== null && nowMs >= alert.autoStopAtMs) {
      expired.push(alert);
    }
  }
  return expired;
}

export function findAlertIndexById(alerts: RingingAlert[], alertId: string): number {
  for (let i = 0; i < alerts.length; i++) {
    const alert = alerts[i];
    if (alert && alert.id === alertId) {
      return i;
    }
  }
  return -1;
}

export function findAlertBySource(
  alerts: RingingAlert[],
  sourceType: AlertSourceType,
  sourceId: string,
): RingingAlert | null {
  for (let i = 0; i < alerts.length; i++) {
    const alert = alerts[i];
    if (alert && alert.sourceType === sourceType && alert.sourceId === sourceId) {
      return alert;
    }
  }
  return null;
}
