import type {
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

const SOURCE_RANK: Record<AlertSourceType, number> = { alarm: 0, timer: 1, pomodoro: 2 };
const RING_MODE_RANK: Record<RingMode, number> = { loop: 0, chime: 1, silent: 2 };

const computeEffectiveUrgency = (
  urgency: NotificationUrgency,
  bypassDnd: boolean,
  dndActive: boolean,
): NotificationUrgency =>
  !dndActive ? urgency : bypassDnd ? "critical" : urgency === "critical" ? "normal" : urgency;

export function resolveAlertPolicy(
  sourceType: AlertSourceType,
  settings: ClockSettings,
  dndActive: boolean,
): ResolvedAlertPolicy {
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
    autoStopMs: Math.max(1, autoStopMinutes) * 60_000,
  };
}

export function createRingingAlert(
  input: { id: string; sourceType: AlertSourceType; sourceId: string; label: string; startedAtMs?: number },
  settings: ClockSettings,
  nowMs: number,
): RingingAlert {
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

export const getAlertNotificationTitle = (sourceType: AlertSourceType): string =>
  sourceType === "alarm" ? "Alarm" : sourceType === "pomodoro" ? "Pomodoro complete" : "Timer finished";

export const getAlertNotificationBody = (alert: RingingAlert): string =>
  alert.label.trim() ||
  (alert.sourceType === "alarm" ? "Alarm ringing" : alert.sourceType === "pomodoro" ? "Session finished" : "Countdown reached 00:00");

export function secondaryAlertAction(source: AlertSourceType) {
  if (source === "timer") return { id: "addMinute", label: "+1 min", icon: "more_time" } as const;
  if (source === "alarm") return { id: "snooze", label: "Snooze", icon: "snooze" } as const;
  return null;
}

export function getAlertNotificationActions(alert: RingingAlert): NotificationAction[] {
  if (!alert.interactiveActions) return [];
  const extra = secondaryAlertAction(alert.sourceType);
  const actions: NotificationAction[] = [{ id: "dismiss", label: "Dismiss" }];
  if (extra) actions.unshift({ id: extra.id, label: extra.label });
  return actions;
}

export const getAlertNotificationIcon = (sourceType: AlertSourceType): string =>
  sourceType === "alarm" ? "alarm" : sourceType === "pomodoro" ? "appointment-soon" : "chronometer";

export const buildNotificationEffect = (alert: RingingAlert, dndActive: boolean): EngineEffect => ({
  type: "showNotification",
  alertId: alert.id,
  title: getAlertNotificationTitle(alert.sourceType),
  body: getAlertNotificationBody(alert),
  icon: getAlertNotificationIcon(alert.sourceType),
  transient: false,
  urgency: computeEffectiveUrgency(alert.urgency, alert.bypassDnd, dndActive),
  actions: getAlertNotificationActions(alert),
});

const compareAlerts = (a: RingingAlert, b: RingingAlert): number =>
  SOURCE_RANK[a.sourceType] - SOURCE_RANK[b.sourceType] ||
  a.startedAtMs - b.startedAtMs ||
  (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function selectPrimaryAlert(alerts: RingingAlert[], sourceFilter?: AlertSourceType): RingingAlert | null {
  let best: RingingAlert | null = null;
  for (const alert of alerts) {
    if (sourceFilter && alert.sourceType !== sourceFilter) continue;
    if (!best || compareAlerts(alert, best) < 0) best = alert;
  }
  return best;
}

export function resolveAudioStream(
  alerts: RingingAlert[],
  dndActive: boolean,
  completedChimeIds?: Record<string, boolean>,
  pomodoroAutoDndOwned?: boolean,
): AudioStreamState {
  let best: RingingAlert | null = null;
  for (const alert of alerts) {
    if (alert.ringMode === "silent") continue;
    if (dndActive && !alert.bypassDnd && !(pomodoroAutoDndOwned === true && alert.sourceType === "pomodoro")) continue;
    if (alert.ringMode === "chime" && (alert.chimeCompleted || completedChimeIds?.[alert.id] === true)) continue;
    if (!best) {
      best = alert;
      continue;
    }
    const modeDiff = RING_MODE_RANK[alert.ringMode] - RING_MODE_RANK[best.ringMode];
    if (modeDiff < 0 || (modeDiff === 0 && compareAlerts(alert, best) < 0)) best = alert;
  }
  if (!best) return { ...SILENT_AUDIO_STREAM };
  return {
    playing: true,
    mode: best.ringMode,
    sound: resolveSoundPath({ sound: best.sound, customSoundPath: "" }, best.sourceType),
    alertId: best.id,
  };
}

export const areAudioStreamsEqual = (a: AudioStreamState, b: AudioStreamState): boolean =>
  a.playing === b.playing && a.mode === b.mode && a.sound === b.sound && a.alertId === b.alertId;

export const collectExpiredAutoStopAlerts = (alerts: RingingAlert[], nowMs: number): RingingAlert[] =>
  alerts.filter((a) => a.autoStopAtMs !== null && nowMs >= a.autoStopAtMs);

export const findAlertIndexById = (alerts: RingingAlert[], alertId: string): number =>
  alerts.findIndex((a) => a.id === alertId);

export const findAlertBySource = (
  alerts: RingingAlert[],
  sourceType: AlertSourceType,
  sourceId: string,
): RingingAlert | null =>
  alerts.find((a) => a.sourceType === sourceType && a.sourceId === sourceId) ?? null;
