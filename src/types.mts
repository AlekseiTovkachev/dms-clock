export type SubTabId = "alarm" | "worldClock" | "timer" | "stopwatch" | "pomodoro";

export type AlertSourceType = "alarm" | "timer" | "pomodoro";

export type RingMode = "loop" | "chime" | "silent";

export type NotificationUrgency = "low" | "normal" | "critical";

export type TimeFormatOverride = "system" | "24h" | "12h";

export type BarVisibilityMode = "auto" | "always" | "hidden";

export interface AlertModeSettings {
  ringMode: RingMode;
  sound: string;
  customSoundPath: string;
  urgency: NotificationUrgency;
  interactiveActions: boolean;
  bypassDnd: boolean;
}

export interface ClockSettings {
  alerts: {
    alarm: AlertModeSettings;
    timer: AlertModeSettings;
    pomodoro: AlertModeSettings;
  };
  snoozeDurationMinutes: number;
  alarmAutoStopMinutes: number;
  timerAutoStopMinutes: number;
  missedAlarmGraceMinutes: number;
  timerOvertimeEnabled: boolean;
  pomodoroWorkMinutes: number;
  pomodoroShortBreakMinutes: number;
  pomodoroLongBreakMinutes: number;
  pomodoroSessionsPerCycle: number;
  pomodoroAutoAdvance: boolean;
  pomodoroAutoDnd: boolean;
  timeFormatOverride: TimeFormatOverride;
  barVisibility: BarVisibilityMode;
  showWorldClockTab: boolean;
  showPomodoroTab: boolean;
}

export interface AlarmItem {
  id: string;
  label: string;
  hour: number;
  minute: number;
  weekdays: number[];
  enabled: boolean;
  snoozeUntilMs: number | null;
  lastTriggeredDateKey: string | null;
}

export interface AlarmTimeDisplay {
  timeDigits: string;
  period: string;
  displayTime: string;
}

export interface AlarmNextRingPreview {
  nextRingMs: number;
  relativeLabel: string;
  scheduleLabel: string;
  summary: string;
  isSnoozed: boolean;
}

export interface UpcomingAlarmInfo {
  alarm: AlarmItem;
  nextRingMs: number;
  isSnoozed: boolean;
}

export interface WorldClockCity {
  id: string;
  city: string;
  country: string;
  iana: string;
  offsetMinutes: number | null;
  abbr: string;
}

export interface WorldClockCatalogEntry {
  id: string;
  city: string;
  country: string;
  iana: string;
  standardOffsetMinutes: number;
  lat?: number | null;
  lon?: number | null;
  aliases?: string[];
}

export interface WorldClockSearchOptions {
  limit?: number;
}

export interface ResolvedTimezoneInfo {
  offsetMinutes: number;
  abbr: string;
}

export interface WorldClockDisplay {
  id: string;
  city: string;
  country: string;
  iana: string;
  timeDigits: string;
  period: string;
  displayTime: string;
  dayDelta: number;
  dayDeltaLabel: string;
  relativeOffsetMinutes: number;
  relativeOffsetLabel: string;
  utcOffsetLabel: string;
  abbr: string;
  resolvedOffsetMinutes: number;
  isFallbackOffset: boolean;
  lat: number | null;
  lon: number | null;
}

export interface LocalClockDisplay {
  timeDigits: string;
  period: string;
  displayTime: string;
  dateLabel: string;
  utcOffsetLabel: string;
  abbr: string;
  offsetMinutes: number;
}

export interface TimerPreset {
  id: string;
  label: string;
  durationMs: number;
}

export type TimerStatus = "idle" | "running" | "paused" | "ringing";

export interface TimerItem {
  id: string;
  label: string;
  durationMs: number;
  remainingMs: number;
  status: TimerStatus;
  endAtMs: number | null;
  expiredAtMs: number | null;
}

export interface StopwatchLap {
  index: number;
  splitMs: number;
  totalMs: number;
}

export interface StopwatchState {
  running: boolean;
  startedAtMs: number | null;
  accumulatedMs: number;
  laps: StopwatchLap[];
}

export type PomodoroPhase = "work" | "shortBreak" | "longBreak";
export type PomodoroStatus = "idle" | "running" | "paused" | "ringing";

export interface PomodoroState {
  phase: PomodoroPhase;
  status: PomodoroStatus;
  completedWorkSessions: number;
  durationMs: number;
  remainingMs: number;
  endAtMs: number | null;
  priorDndState: boolean | null;
  dndOverridden?: boolean;
}

export interface RingingAlert {
  id: string;
  sourceType: AlertSourceType;
  sourceId: string;
  label: string;
  startedAtMs: number;
  autoStopAtMs: number | null;
  ringMode: RingMode;
  sound: string;
  urgency: NotificationUrgency;
  bypassDnd: boolean;
  interactiveActions: boolean;
  chimeCompleted?: boolean;
}

export interface ClockPersistedState {
  schemaVersion: number;
  activeSubTab: SubTabId;
  alarms: AlarmItem[];
  worldClocks: WorldClockCity[];
  timerPresets: TimerPreset[];
  timers: TimerItem[];
  stopwatch: StopwatchState;
  pomodoro: PomodoroState;
  activeAlerts: RingingAlert[];
}

export interface NotificationAction {
  id: string;
  label: string;
}

export interface ShowNotificationEffect {
  type: "showNotification";
  alertId: string;
  title: string;
  body: string;
  icon: string;
  transient: boolean;
  urgency: NotificationUrgency;
  actions: NotificationAction[];
}

export type EngineEffect =
  | { type: "persistState"; state: ClockPersistedState }
  | {
      type: "syncAudio";
      playing: boolean;
      mode: RingMode;
      sound: string;
      alertId: string | null;
    }
  | ShowNotificationEffect
  | { type: "dismissNotification"; alertId: string }
  | { type: "setDnd"; enabled: boolean }
  | { type: "refreshTimezones"; ianas: string[] }
  | { type: "copyClipboard"; text: string; toastMessage: string }
  | { type: "openTab"; subTab?: SubTabId }
  | {
      type: "toast";
      level: "info" | "warning" | "error";
      message: string;
      details?: string;
    };

export type AlertActionId = "dismiss" | "addMinute" | "snooze";

export interface AudioStreamState {
  playing: boolean;
  mode: RingMode;
  sound: string;
  alertId: string | null;
}

export interface ResolvedAlertPolicy {
  ringMode: RingMode;
  effectiveAudioMode: RingMode;
  soundPath: string;
  urgency: NotificationUrgency;
  effectiveUrgency: NotificationUrgency;
  bypassDnd: boolean;
  interactiveActions: boolean;
  autoStopMs: number;
}

export interface AddWorldClockInput {
  id?: string;
  city: string;
  country?: string;
  iana: string;
  offsetMinutes?: number | null;
  abbr?: string;
}

export type EngineCommand =
  | { type: "setActiveSubTab"; subTab: SubTabId }
  | { type: "openTab"; subTab?: SubTabId }
  // Timers (#3)
  | { type: "startTimer"; durationMs: number; label?: string; id?: string }
  | { type: "startTimerFromPreset"; presetId: string }
  | { type: "pauseTimer"; id: string }
  | { type: "resumeTimer"; id: string }
  | { type: "addTimerMinute"; id: string; deltaMs?: number }
  | { type: "resetTimer"; id: string }
  | { type: "deleteTimer"; id: string }
  | { type: "pauseAllTimers" }
  | { type: "addTimerPreset"; label?: string; durationMs: number; id?: string }
  | { type: "updateTimerPreset"; id: string; label?: string; durationMs?: number }
  | { type: "deleteTimerPreset"; id: string }
  // Shared Alert Engine (#3, reused by #6 & #7)
  | {
      type: "enqueueAlert";
      sourceType: AlertSourceType;
      sourceId: string;
      label: string;
      startedAtMs?: number;
      id?: string;
    }
  | { type: "dismissAlert"; alertId: string }
  | { type: "dismissAllAlerts" }
  | { type: "handleAlertAction"; alertId: string; action: AlertActionId }
  | { type: "alertChimeFinished"; alertId: string }
  | { type: "setDndState"; enabled: boolean }
  // World Clock (#5)
  | { type: "addWorldClock"; catalogId?: string; city?: AddWorldClockInput }
  | { type: "removeWorldClock"; id: string }
  | { type: "reorderWorldClock"; fromIndex: number; toIndex: number }
  | { type: "applyTimezoneOffsets"; offsets: Record<string, ResolvedTimezoneInfo> }
  // Alarms (#6)
  | {
      type: "addAlarm";
      id?: string;
      hour: number;
      minute: number;
      label?: string;
      weekdays?: number[];
      enabled?: boolean;
    }
  | {
      type: "updateAlarm";
      id: string;
      hour?: number;
      minute?: number;
      label?: string;
      weekdays?: number[];
      enabled?: boolean;
    }
  | { type: "toggleAlarm"; id: string; enabled?: boolean }
  | { type: "deleteAlarm"; id: string }
  | { type: "undoAlarmDelete"; id: string }
  | { type: "undoStopwatchReset" }
  | { type: "snoozeAlarm"; id: string; durationMinutes?: number }
  | { type: "cancelAlarmSnooze"; id: string }
  // Stopwatch (#4)
  | { type: "stopwatchStart" }
  | { type: "stopwatchPause" }
  | { type: "stopwatchToggle" }
  | { type: "stopwatchLap" }
  | { type: "stopwatchReset" }
  | { type: "stopwatchCopyLaps" }
  // Pomodoro (#7)
  | { type: "pomodoroStart" }
  | { type: "pomodoroPause" }
  | { type: "pomodoroToggle" }
  | { type: "pomodoroReset"; resetCycle?: boolean }
  | { type: "pomodoroSkip" };

export interface ClockSnapshot {
  nowMs: number;
  state: ClockPersistedState;
  settings: ClockSettings;
  visibleSubTabs: SubTabId[];
  activeSubTab: SubTabId;
  ringingAlerts: RingingAlert[];
  hasActiveWork: boolean;
  barVisible: boolean;
}

export interface EngineActionResult {
  snapshot: ClockSnapshot;
  effects: EngineEffect[];
}

export type IpcCommandName =
  | "openTab"
  | "timerStart"
  | "timerPauseAll"
  | "stopwatchToggle"
  | "stopwatchLap"
  | "stopwatchReset"
  | "pomodoroToggle"
  | "pomodoroSkip"
  | "snooze"
  | "dismiss"
  | "dismissAll"
  | "status";

export interface IpcActionResult extends EngineActionResult {
  ok: boolean;
  response: string;
}

export interface IpcStatusAlert {
  id: string;
  sourceType: AlertSourceType;
  sourceId: string;
  label: string;
  startedAtMs: number;
  autoStopAtMs: number | null;
  ringMode: RingMode;
  urgency: NotificationUrgency;
  bypassDnd: boolean;
}

export interface IpcStatusTimer {
  id: string;
  label: string;
  status: TimerStatus;
  durationMs: number;
  remainingMs: number;
  overtimeMs: number;
  formattedRemaining: string;
  formattedOvertime: string;
  progress: number;
  endAtMs: number | null;
  expiredAtMs: number | null;
}

export interface IpcStatusNextAlarm {
  id: string;
  label: string;
  hour: number;
  minute: number;
  displayTime: string;
  weekdays: number[];
  weekdaySummary: string;
  nextRingMs: number;
  relativeLabel: string;
  isSnoozed: boolean;
}

export interface IpcStatusPayload {
  pluginId: string;
  nowMs: number;
  activeSubTab: SubTabId;
  visibleSubTabs: SubTabId[];
  hasActiveWork: boolean;
  barVisible: boolean;
  use24Hour: boolean;
  ringingAlerts: IpcStatusAlert[];
  timers: {
    total: number;
    runningCount: number;
    pausedCount: number;
    ringingCount: number;
    items: IpcStatusTimer[];
  };
  stopwatch: {
    running: boolean;
    elapsedMs: number;
    formatted: string;
    currentLapSplitMs: number;
    lapCount: number;
    laps: StopwatchLap[];
  };
  pomodoro: {
    phase: PomodoroPhase;
    phaseLabel: string;
    status: PomodoroStatus;
    durationMs: number;
    remainingMs: number;
    formattedRemaining: string;
    progress: number;
    completedWorkSessions: number;
    sessionNumber: number;
    sessionsPerCycle: number;
    autoAdvance: boolean;
    autoDnd: boolean;
  };
  alarms: {
    total: number;
    enabledCount: number;
    snoozedCount: number;
  };
  nextAlarm: IpcStatusNextAlarm | null;
  worldClocks: WorldClockDisplay[];
}

export interface ClockEngineOptions {
  nowMs?: number;
  rawSettings?: unknown;
  rawState?: unknown;
}

export type SurfaceProjectionKind =
  | "ringing"
  | "timer"
  | "pomodoro"
  | "stopwatch"
  | "alarm"
  | "worldClock";

export interface SurfaceProjectionOptions {
  translate?: (text: string) => string;
  localOffsetMinutes?: number;
  localTimezoneAbbr?: string;
}

export interface SurfaceAction {
  label: string;
  icon: string;
  danger?: boolean;
  command: EngineCommand;
}

export interface SurfaceQuickItem {
  id: string;
  title: string;
  time: string;
  isRinging: boolean;
  isPaused: boolean;
  targetSubTab: SubTabId;
  primary: SurfaceAction;
  secondary: SurfaceAction | null;
}

export interface SurfaceAlertRow {
  id: string;
  sourceType: AlertSourceType;
  icon: string;
  title: string;
  subtitle: string;
  primary: SurfaceAction;
  secondary: SurfaceAction | null;
}

export interface SurfaceProjection {
  kind: SurfaceProjectionKind;
  targetSubTab: SubTabId;
  icon: string;
  title: string;
  subtitle: string;
  primaryText: string;
  compactText: string;
  isRinging: boolean;
  isActive: boolean;
  isPaused: boolean;
  progress: number;
  alertId: string | null;
  alertSourceType: AlertSourceType | null;
  ringingCount: number;
  timerId: string | null;
  runningTimerCount: number;
  alarmId: string | null;
  alarmIsSnoozed: boolean;
  nextRingMs: number | null;
  pomodoroPhase: PomodoroPhase | null;
  pomodoroPhaseLabel: string;
  pomodoroSessionNumber: number;
  pomodoroSessionsPerCycle: number;
  stopwatchLapCount: number;
  remainingMs: number | null;
  elapsedMs: number | null;
  primaryAction: SurfaceAction | null;
  secondaryAction: SurfaceAction | null;
  quickItems: SurfaceQuickItem[];
  ringingRows: SurfaceAlertRow[];
  localClock: LocalClockDisplay;
  worldClocks: WorldClockDisplay[];
}
