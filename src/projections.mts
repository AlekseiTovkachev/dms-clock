import { secondaryAlertAction, selectPrimaryAlert } from "./alerts.mjs";
import type {
  ClockPersistedState, ClockSettings, EngineCommand, RingingAlert, SubTabId, SurfaceAction,
  SurfaceAlertRow, SurfaceProjection, SurfaceProjectionOptions, SurfaceQuickItem, TimerItem, UpcomingAlarmInfo,
} from "./types.mjs";
import { resolveVisibleSubTab } from "./settings.mjs";
import { formatAlarmTime, formatNextRingPreview, getNextUpcomingAlarm } from "./alarms.mjs";
import { formatStopwatchDuration, getStopwatchElapsedMs } from "./stopwatch.mjs";
import { getPomodoroPhaseLabel, getPomodoroProgress, getPomodoroRemainingMs, getPomodoroSessionNumber } from "./pomodoro.mjs";
import { compareTimerPriority, formatOvertimeDuration, formatTimerDuration, getTimerProgress, getTimerRemainingMs } from "./timers.mjs";
import { computeLocalClockDisplay, computeWorldClockDisplay, getLocalOffsetMinutes, resolveUse24HourClock } from "./worldClock.mjs";

const ALERT_META = {
  alarm: ["alarm", "Alarm", "Alarm ringing"],
  timer: ["hourglass_bottom", "Timer", "Timer finished"],
  pomodoro: ["self_improvement", "Pomodoro", "Pomodoro complete"],
} as const;

function formatShortLocalTime(localClock: { timeDigits: string; period: string }, use24Hour: boolean): string {
  const parts = localClock.timeDigits.split(":");
  const hhmm = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : localClock.timeDigits;
  return use24Hour || !localClock.period ? hhmm : `${hhmm} ${localClock.period}`;
}

function findShortestTimer(timers: TimerItem[], status: "running" | "paused", nowMs: number) {
  let best: TimerItem | null = null, count = 0;
  for (const timer of timers) {
    if (timer.status !== status) continue;
    count += 1;
    if (!best || compareTimerPriority(timer, best, nowMs) < 0) best = timer;
  }
  return best ? { timer: best, remainingMs: getTimerRemainingMs(best, nowMs), count } : null;
}

const playPauseAction = (running: boolean, pauseCmd: EngineCommand, startCmd: EngineCommand): SurfaceAction =>
  running ? { label: "Pause", icon: "pause", command: pauseCmd } : { label: "Resume", icon: "play_arrow", command: startCmd };

function alertActions(alert: RingingAlert): { primary: SurfaceAction; secondary: SurfaceAction | null } {
  const extra = secondaryAlertAction(alert.sourceType);
  return {
    primary: { label: "Dismiss", icon: "notifications_off", danger: true, command: { type: "dismissAlert", alertId: alert.id } },
    secondary: extra ? { label: extra.label, icon: extra.icon, command: { type: "handleAlertAction", alertId: alert.id, action: extra.id } } : null,
  };
}

const timerActions = (timer: TimerItem) => ({
  primary: playPauseAction(timer.status === "running", { type: "pauseTimer", id: timer.id }, { type: "resumeTimer", id: timer.id }),
  secondary: { label: "+1 min", icon: "more_time", command: { type: "addTimerMinute", id: timer.id } } as SurfaceAction,
});

const pomodoroActions = (running: boolean) => ({
  primary: playPauseAction(running, { type: "pomodoroPause" }, { type: "pomodoroStart" }),
  secondary: running
    ? ({ label: "Skip", icon: "skip_next", command: { type: "pomodoroSkip" } } as SurfaceAction)
    : ({ label: "Reset", icon: "restart_alt", danger: true, command: { type: "pomodoroReset" } } as SurfaceAction),
});

const stopwatchActions = (running: boolean) => ({
  primary: playPauseAction(running, { type: "stopwatchPause" }, { type: "stopwatchStart" }),
  secondary: running
    ? ({ label: "Lap", icon: "flag", command: { type: "stopwatchLap" } } as SurfaceAction)
    : ({ label: "Reset", icon: "restart_alt", danger: true, command: { type: "stopwatchReset" } } as SurfaceAction),
});

function buildAlertRow(alert: RingingAlert, settings: ClockSettings, now: number, tr: (text: string) => string): SurfaceAlertRow {
  const [icon, fallbackTitle, fallbackSub] = ALERT_META[alert.sourceType];
  const subtitle = alert.sourceType === "timer" && settings.timerOvertimeEnabled
    ? `${tr("Timer")} • ${formatOvertimeDuration(Math.max(0, now - alert.startedAtMs))}`
    : tr(fallbackSub);
  return {
    id: alert.id, sourceType: alert.sourceType, icon,
    title: alert.label.trim() || tr(fallbackTitle), subtitle, ...alertActions(alert),
  };
}

const withLapCount = (label: string, count: number, tr: (text: string) => string): string =>
  count === 0 ? label : `${label} · ${count} ${tr(count === 1 ? "lap" : "laps")}`;

function buildQuickItems(
  state: ClockPersistedState, settings: ClockSettings, now: number, use24Hour: boolean, tr: (text: string) => string,
): SurfaceQuickItem[] {
  const items: SurfaceQuickItem[] = [];
  for (const alert of state.activeAlerts) {
    items.push({
      id: `alert:${alert.id}`,
      title: alert.label.trim() || tr(ALERT_META[alert.sourceType][1]),
      time: tr("Ringing"), isRinging: true, isPaused: false,
      targetSubTab: resolveVisibleSubTab(alert.sourceType, settings),
      ...alertActions(alert),
    });
  }
  // Preserve timer positions while the capsule switches to the next running timer.
  for (const timer of state.timers) {
    if (timer.status !== "running" && timer.status !== "paused") continue;
    const { primary, secondary } = timerActions(timer);
    items.push({
      id: `timer:${timer.id}`, title: timer.label.trim() || tr("Timer"),
      time: formatTimerDuration(getTimerRemainingMs(timer, now)),
      isRinging: false, isPaused: timer.status === "paused", targetSubTab: "timer", primary,
      secondary: timer.status === "paused"
        ? { label: "Delete", icon: "delete", danger: true, command: { type: "deleteTimer", id: timer.id } }
        : secondary,
    });
  }
  if (state.pomodoro.status === "running" || state.pomodoro.status === "paused") {
    const running = state.pomodoro.status === "running";
    items.push({
      id: "pomodoro", title: tr(getPomodoroPhaseLabel(state.pomodoro.phase)),
      time: formatTimerDuration(getPomodoroRemainingMs(state.pomodoro, now)),
      isRinging: false, isPaused: !running, targetSubTab: resolveVisibleSubTab("pomodoro", settings),
      ...pomodoroActions(running),
    });
  }
  const sw = state.stopwatch;
  if (sw.running || sw.accumulatedMs > 0 || sw.laps.length > 0) {
    items.push({
      id: "stopwatch", title: withLapCount(tr("Stopwatch"), sw.laps.length, tr),
      time: formatStopwatchDuration(getStopwatchElapsedMs(sw, now), { precision: "seconds" }),
      isRinging: false, isPaused: !sw.running, targetSubTab: "stopwatch", ...stopwatchActions(sw.running),
    });
  }
  for (const alarm of state.alarms) {
    if (typeof alarm.snoozeUntilMs !== "number" || !isFinite(alarm.snoozeUntilMs)) continue;
    const target = new Date(alarm.snoozeUntilMs);
    items.push({
      id: `alarm:${alarm.id}`, title: alarm.label.trim() || tr("Snoozed Alarm"),
      time: formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime,
      isRinging: false, isPaused: false, targetSubTab: "alarm",
      primary: { label: "Cancel Snooze", icon: "alarm_off", command: { type: "cancelAlarmSnooze", id: alarm.id } },
      secondary: null,
    });
  }
  return items;
}

export function computeSurfaceProjection(
  state: ClockPersistedState, settings: ClockSettings, nowMs: number,
  systemUse24Hour?: boolean, options?: SurfaceProjectionOptions,
): SurfaceProjection {
  const tr = options?.translate ?? ((text: string) => text);
  const now = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now();
  const use24Hour = resolveUse24HourClock(settings.timeFormatOverride, systemUse24Hour !== undefined ? systemUse24Hour : true);
  const localOffset = typeof options?.localOffsetMinutes === "number" && isFinite(options.localOffsetMinutes)
    ? options.localOffsetMinutes : getLocalOffsetMinutes(now);
  const localClock = computeLocalClockDisplay(now, localOffset, options?.localTimezoneAbbr ?? "", use24Hour);
  const worldClocks = state.worldClocks.map((c) => computeWorldClockDisplay(c, now, localOffset, use24Hour, tr));
  const shortLocalTime = formatShortLocalTime(localClock, use24Hour);
  const ringingRows = state.activeAlerts.map((a) => buildAlertRow(a, settings, now, tr));

  const finish = (
    patch: Partial<SurfaceProjection> & Pick<SurfaceProjection, "kind" | "targetSubTab" | "icon" | "title" | "subtitle" | "primaryText" | "compactText">,
  ): SurfaceProjection => ({
    isRinging: false, isActive: false, isPaused: false, progress: -1,
    alertId: null, alertSourceType: null, ringingCount: state.activeAlerts.length,
    timerId: null, runningTimerCount: 0, alarmId: null, alarmIsSnoozed: false, nextRingMs: null,
    pomodoroPhase: null, pomodoroPhaseLabel: "", pomodoroSessionNumber: 0,
    pomodoroSessionsPerCycle: settings.pomodoroSessionsPerCycle, stopwatchLapCount: state.stopwatch.laps.length,
    remainingMs: null, elapsedMs: null, primaryAction: null, secondaryAction: null,
    quickItems: buildQuickItems(state, settings, now, use24Hour, tr), ringingRows, localClock, worldClocks,
    ...patch,
  });

  // Tier 1: Ringing alert
  const primaryAlert = selectPrimaryAlert(state.activeAlerts);
  if (primaryAlert) {
    const extra = state.activeAlerts.length - 1;
    const [, defaultTitle, rawStatus] = ALERT_META[primaryAlert.sourceType];
    const statusLabel = tr(rawStatus);
    const { primary, secondary } = alertActions(primaryAlert);
    const isAlarm = primaryAlert.sourceType === "alarm", isTimer = primaryAlert.sourceType === "timer";
    const alarm = isAlarm ? state.alarms.find((a) => a.id === primaryAlert.sourceId) : undefined;
    const elapsedMs = isTimer ? Math.max(0, now - primaryAlert.startedAtMs) : null;
    const text = isAlarm
      ? (alarm ? formatAlarmTime(alarm.hour, alarm.minute, use24Hour).displayTime : tr("Alarm"))
      : (isTimer && settings.timerOvertimeEnabled ? formatOvertimeDuration(elapsedMs!) : "00:00");
    return finish({
      kind: "ringing", targetSubTab: resolveVisibleSubTab(primaryAlert.sourceType, settings),
      icon: "notifications_active", title: primaryAlert.label.trim() || tr(defaultTitle),
      subtitle: extra > 0 ? tr("%1 · +%2 more").replace("%1", statusLabel).replace("%2", String(extra)) : statusLabel,
      primaryText: text, compactText: text, isRinging: true, isActive: true, progress: 1,
      alertId: primaryAlert.id, alertSourceType: primaryAlert.sourceType,
      timerId: isTimer ? primaryAlert.sourceId : null, alarmId: isAlarm ? primaryAlert.sourceId : null,
      elapsedMs, primaryAction: primary, secondaryAction: secondary,
    });
  }

  const projectTimer = (item: NonNullable<ReturnType<typeof findShortestTimer>>) => {
    const { timer, remainingMs, count } = item, running = timer.status === "running", time = formatTimerDuration(remainingMs);
    const { primary, secondary } = timerActions(timer);
    return finish({
      kind: "timer", targetSubTab: "timer", icon: running ? "hourglass_bottom" : "pause",
      title: timer.label.trim() || tr("Timer"),
      subtitle: !running ? tr("Paused") : count > 1 ? tr("Running · +%1 more").replace("%1", String(count - 1)) : tr("Running"),
      primaryText: time, compactText: time, isActive: running, isPaused: !running,
      progress: getTimerProgress(timer, now), timerId: timer.id, runningTimerCount: running ? count : 0,
      remainingMs, primaryAction: primary, secondaryAction: secondary,
    });
  };

  const projectPomodoro = () => {
    const running = state.pomodoro.status !== "paused", remainingMs = getPomodoroRemainingMs(state.pomodoro, now);
    const phaseLabel = tr(getPomodoroPhaseLabel(state.pomodoro.phase));
    const sessionNumber = getPomodoroSessionNumber(state.pomodoro, settings), time = formatTimerDuration(remainingMs);
    const { primary, secondary } = pomodoroActions(running);
    return finish({
      kind: "pomodoro", targetSubTab: resolveVisibleSubTab("pomodoro", settings),
      icon: running ? "self_improvement" : "pause", title: phaseLabel,
      subtitle: running ? tr("Session %1 of %2").replace("%1", String(sessionNumber)).replace("%2", String(settings.pomodoroSessionsPerCycle)) : tr("Paused"),
      primaryText: time, compactText: time, isActive: running, isPaused: !running,
      progress: getPomodoroProgress(state.pomodoro, now), pomodoroPhase: state.pomodoro.phase,
      pomodoroPhaseLabel: phaseLabel, pomodoroSessionNumber: sessionNumber, remainingMs,
      primaryAction: primary, secondaryAction: secondary,
    });
  };

  const projectStopwatch = () => {
    const running = state.stopwatch.running, elapsedMs = getStopwatchElapsedMs(state.stopwatch, now);
    const { primary, secondary } = stopwatchActions(running);
    return finish({
      kind: "stopwatch", targetSubTab: "stopwatch", icon: running ? "timer" : "pause", title: tr("Stopwatch"),
      subtitle: withLapCount(tr(running ? "Running" : "Paused"), state.stopwatch.laps.length, tr),
      primaryText: formatStopwatchDuration(elapsedMs, { precision: "centis" }),
      compactText: formatStopwatchDuration(elapsedMs, { precision: "seconds" }),
      isActive: running, isPaused: !running, elapsedMs, primaryAction: primary, secondaryAction: secondary,
    });
  };

  const projectAlarm = (info: UpcomingAlarmInfo, snoozed: boolean) => {
    const target = new Date(info.nextRingMs);
    const time = formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime;
    const preview = formatNextRingPreview(info.alarm, now, use24Hour, tr);
    return finish({
      kind: "alarm", targetSubTab: "alarm", icon: snoozed ? "snooze" : "alarm",
      title: info.alarm.label.trim() || tr(snoozed ? "Snoozed Alarm" : "Next Alarm"),
      subtitle: preview ? preview.summary : time, primaryText: time, compactText: time,
      isActive: snoozed, alarmId: info.alarm.id, alarmIsSnoozed: snoozed, nextRingMs: info.nextRingMs,
      ...(snoozed ? { primaryAction: { label: "Cancel Snooze", icon: "alarm_off", command: { type: "cancelAlarmSnooze", id: info.alarm.id } } } : {}),
    });
  };

  // Tiers 2–4: active work
  const shortestRunning = findShortestTimer(state.timers, "running", now);
  if (shortestRunning) return projectTimer(shortestRunning);
  if (state.pomodoro.status === "running" || state.pomodoro.status === "ringing") return projectPomodoro();
  if (state.stopwatch.running) return projectStopwatch();

  // Tier 5: Snoozed alarm (actively counting down to re-ring)
  const snoozed = getNextUpcomingAlarm(state.alarms.filter(a => a.snoozeUntilMs !== null), now);
  if (snoozed?.isSnoozed) return projectAlarm(snoozed, true);

  // Tier 6: paused work
  const shortestPaused = findShortestTimer(state.timers, "paused", now);
  if (shortestPaused) return projectTimer(shortestPaused);
  if (state.pomodoro.status === "paused") return projectPomodoro();
  if (state.stopwatch.accumulatedMs > 0 || state.stopwatch.laps.length > 0) return projectStopwatch();

  // Tier 7: Next upcoming scheduled alarm
  const upcoming = getNextUpcomingAlarm(state.alarms, now);
  if (upcoming) return projectAlarm(upcoming, false);

  // Tier 8: World clocks / Local time fallback
  return finish({
    kind: "worldClock", targetSubTab: resolveVisibleSubTab("worldClock", settings),
    icon: worldClocks.length > 0 ? "public" : "schedule",
    title: worldClocks.length > 0 ? tr("World Clock") : tr("Local Time"),
    subtitle: localClock.abbr ? `${localClock.dateLabel} · ${localClock.abbr}` : localClock.dateLabel,
    primaryText: shortLocalTime, compactText: shortLocalTime,
  });
}
