import { selectPrimaryAlert } from "./alerts.mjs";
import type {
  ClockPersistedState,
  ClockSettings,
  EngineCommand,
  SubTabId,
  SurfaceProjection,
  SurfaceProjectionOptions,
  TimerItem,
} from "./types.mjs";
import { resolveVisibleSubTab } from "./settings.mjs";
import { formatAlarmTime, formatNextRingPreview, getNextUpcomingAlarm } from "./alarms.mjs";
import { formatStopwatchDuration, getStopwatchElapsedMs } from "./stopwatch.mjs";
import {
  getPomodoroPhaseLabel,
  getPomodoroProgress,
  getPomodoroRemainingMs,
  getPomodoroSessionNumber,
} from "./pomodoro.mjs";
import { formatOvertimeDuration, formatTimerDuration, getTimerProgress, getTimerRemainingMs } from "./timers.mjs";
import {
  computeLocalClockDisplay,
  computeWorldClockDisplay,
  getLocalOffsetMinutes,
  resolveUse24HourClock,
} from "./worldClock.mjs";

function formatShortLocalTime(localClock: { timeDigits: string; period: string }, use24Hour: boolean): string {
  const parts = localClock.timeDigits.split(":");
  const hhmm = parts.length >= 2 ? `${parts[0]}:${parts[1]}` : localClock.timeDigits;
  return use24Hour || !localClock.period ? hhmm : `${hhmm} ${localClock.period}`;
}

function findShortestRunningTimer(
  timers: TimerItem[],
  nowMs: number,
): { timer: TimerItem; remainingMs: number; runningCount: number } | null {
  let best: TimerItem | null = null;
  let bestRem = 0;
  let runningCount = 0;
  for (const timer of timers) {
    if (timer.status !== "running") continue;
    runningCount += 1;
    const rem = getTimerRemainingMs(timer, nowMs);
    if (
      !best ||
      rem < bestRem ||
      (rem === bestRem && (timer.durationMs < best.durationMs || (timer.durationMs === best.durationMs && timer.id < best.id)))
    ) {
      best = timer;
      bestRem = rem;
    }
  }
  return best ? { timer: best, remainingMs: bestRem, runningCount } : null;
}

export function computeSurfaceProjection(
  state: ClockPersistedState,
  settings: ClockSettings,
  nowMs: number,
  systemUse24Hour?: boolean,
  options?: SurfaceProjectionOptions,
): SurfaceProjection {
  const now = typeof nowMs === "number" && isFinite(nowMs) ? nowMs : Date.now();
  const use24Hour = resolveUse24HourClock(settings.timeFormatOverride, systemUse24Hour !== undefined ? systemUse24Hour : true);
  const localOffset = typeof options?.localOffsetMinutes === "number" && isFinite(options.localOffsetMinutes)
    ? options.localOffsetMinutes
    : getLocalOffsetMinutes(now);
  const localClock = computeLocalClockDisplay(now, localOffset, options?.localTimezoneAbbr ?? "", use24Hour);
  const worldClocks = state.worldClocks.map((c) => computeWorldClockDisplay(c, now, localOffset, use24Hour));
  const shortLocalTime = formatShortLocalTime(localClock, use24Hour);

  const base = {
    isRinging: false,
    isActive: false,
    isPaused: false,
    progress: -1,
    alertId: null as string | null,
    alertSourceType: null as SurfaceProjection["alertSourceType"],
    ringingCount: state.activeAlerts.length,
    timerId: null as string | null,
    runningTimerCount: 0,
    alarmId: null as string | null,
    alarmIsSnoozed: false,
    nextRingMs: null as number | null,
    pomodoroPhase: null as SurfaceProjection["pomodoroPhase"],
    pomodoroPhaseLabel: "",
    pomodoroSessionNumber: 0,
    pomodoroSessionsPerCycle: settings.pomodoroSessionsPerCycle,
    stopwatchLapCount: state.stopwatch.laps.length,
    remainingMs: null as number | null,
    elapsedMs: null as number | null,
    localClock,
    worldClocks,
  };

  // Tier 1: Ringing alert
  const primaryAlert = selectPrimaryAlert(state.activeAlerts);
  if (primaryAlert) {
    const extra = state.activeAlerts.length - 1;
    let rawTab: SubTabId = "pomodoro";
    let defaultTitle = "Pomodoro";
    let statusLabel = "Pomodoro complete";
    let text = "00:00";
    let timerId: string | null = null;
    let alarmId: string | null = null;
    let elapsedMs: number | null = null;

    if (primaryAlert.sourceType === "alarm") {
      rawTab = "alarm";
      defaultTitle = "Alarm";
      statusLabel = "Alarm ringing";
      alarmId = primaryAlert.sourceId;
      const alarm = state.alarms.find((a) => a.id === primaryAlert.sourceId);
      text = alarm ? formatAlarmTime(alarm.hour, alarm.minute, use24Hour).displayTime : "Alarm";
    } else if (primaryAlert.sourceType === "timer") {
      rawTab = "timer";
      defaultTitle = "Timer";
      statusLabel = "Timer finished";
      timerId = primaryAlert.sourceId;
      elapsedMs = Math.max(0, now - primaryAlert.startedAtMs);
      text = settings.timerOvertimeEnabled ? formatOvertimeDuration(elapsedMs) : "00:00";
    }

    return {
      ...base,
      kind: "ringing",
      targetSubTab: resolveVisibleSubTab(rawTab, settings),
      icon: "notifications_active",
      title: primaryAlert.label.trim() || defaultTitle,
      subtitle: extra > 0 ? `${statusLabel} · +${extra} more` : statusLabel,
      primaryText: text,
      compactText: text,
      isRinging: true,
      isActive: true,
      progress: 1,
      alertId: primaryAlert.id,
      alertSourceType: primaryAlert.sourceType,
      timerId,
      alarmId,
      elapsedMs,
    };
  }

  // Tier 2: Shortest running timer
  const shortest = findShortestRunningTimer(state.timers, now);
  if (shortest) {
    const time = formatTimerDuration(shortest.remainingMs);
    const extra = shortest.runningCount - 1;
    return {
      ...base,
      kind: "timer",
      targetSubTab: "timer",
      icon: "hourglass_bottom",
      title: shortest.timer.label.trim() || "Timer",
      subtitle: extra > 0 ? `Running · +${extra} more` : "Running",
      primaryText: time,
      compactText: time,
      isActive: true,
      progress: getTimerProgress(shortest.timer, now),
      timerId: shortest.timer.id,
      runningTimerCount: shortest.runningCount,
      remainingMs: shortest.remainingMs,
    };
  }

  // Tier 3: Active Pomodoro
  if (state.pomodoro.status === "running" || state.pomodoro.status === "ringing") {
    const remainingMs = getPomodoroRemainingMs(state.pomodoro, now);
    const phaseLabel = getPomodoroPhaseLabel(state.pomodoro.phase);
    const sessionNumber = getPomodoroSessionNumber(state.pomodoro, settings);
    const time = formatTimerDuration(remainingMs);
    return {
      ...base,
      kind: "pomodoro",
      targetSubTab: resolveVisibleSubTab("pomodoro", settings),
      icon: "self_improvement",
      title: phaseLabel,
      subtitle: `Session ${sessionNumber} of ${settings.pomodoroSessionsPerCycle}`,
      primaryText: time,
      compactText: time,
      isActive: true,
      progress: getPomodoroProgress(state.pomodoro, now),
      pomodoroPhase: state.pomodoro.phase,
      pomodoroPhaseLabel: phaseLabel,
      pomodoroSessionNumber: sessionNumber,
      remainingMs,
    };
  }

  // Tier 4: Running stopwatch
  if (state.stopwatch.running) {
    const elapsedMs = getStopwatchElapsedMs(state.stopwatch, now);
    const laps = state.stopwatch.laps.length;
    return {
      ...base,
      kind: "stopwatch",
      targetSubTab: "stopwatch",
      icon: "timer",
      title: "Stopwatch",
      subtitle: laps === 0 ? "Running" : `Running · ${laps} ${laps === 1 ? "lap" : "laps"}`,
      primaryText: formatStopwatchDuration(elapsedMs, { precision: "centis" }),
      compactText: formatStopwatchDuration(elapsedMs, { precision: "seconds" }),
      isActive: true,
      elapsedMs,
    };
  }

  // Keep Resume available after pausing from the card, without overriding running work.
  const paused = options?.pausedTimerId
    ? state.timers.find((t) => t.id === options.pausedTimerId && t.status === "paused")
    : undefined;
  if (paused) {
    const remainingMs = getTimerRemainingMs(paused, now);
    const time = formatTimerDuration(remainingMs);
    return {
      ...base,
      kind: "timer",
      targetSubTab: "timer",
      icon: "pause",
      title: paused.label.trim() || "Timer",
      subtitle: "Paused",
      isPaused: true,
      primaryText: time,
      compactText: time,
      timerId: paused.id,
      remainingMs,
      progress: getTimerProgress(paused, now),
    };
  }

  // Tier 5: Next upcoming alarm
  const upcoming = getNextUpcomingAlarm(state.alarms, now);
  if (upcoming) {
    const target = new Date(upcoming.nextRingMs);
    const time = formatAlarmTime(target.getHours(), target.getMinutes(), use24Hour).displayTime;
    const preview = formatNextRingPreview(upcoming.alarm, now, use24Hour);
    return {
      ...base,
      kind: "alarm",
      targetSubTab: "alarm",
      icon: upcoming.isSnoozed ? "snooze" : "alarm",
      title: upcoming.alarm.label.trim() || (upcoming.isSnoozed ? "Snoozed Alarm" : "Next Alarm"),
      subtitle: preview ? preview.summary : time,
      primaryText: time,
      compactText: time,
      isActive: upcoming.isSnoozed,
      alarmId: upcoming.alarm.id,
      alarmIsSnoozed: upcoming.isSnoozed,
      nextRingMs: upcoming.nextRingMs,
    };
  }

  // Tier 6: World clocks / Local time fallback
  return {
    ...base,
    kind: "worldClock",
    targetSubTab: resolveVisibleSubTab("worldClock", settings),
    icon: worldClocks.length > 0 ? "public" : "schedule",
    title: worldClocks.length > 0 ? "World Clock" : "Local Time",
    subtitle: localClock.abbr ? `${localClock.dateLabel} · ${localClock.abbr}` : localClock.dateLabel,
    primaryText: shortLocalTime,
    compactText: shortLocalTime,
  };
}

interface QuickItem {
  title: string;
  time: string;
  primary: EngineCommand;
  secondary?: EngineCommand;
}

export function quickItems(state: ClockPersistedState, projection: SurfaceProjection, now: number): QuickItem[] {
  const items: QuickItem[] = [];
  for (const alert of state.activeAlerts) {
    const item: QuickItem = {
      title: alert.label || (alert.sourceType === "alarm" ? "Alarm" : alert.sourceType === "timer" ? "Timer" : "Pomodoro"),
      time: "Ringing",
      primary: { type: "dismissAlert", alertId: alert.id },
    };
    if (alert.sourceType !== "pomodoro") {
      item.secondary = { type: "handleAlertAction", alertId: alert.id, action: alert.sourceType === "alarm" ? "snooze" : "addMinute" };
    }
    items.push(item);
  }
  for (const timer of state.timers) {
    if (timer.status !== "running" && timer.status !== "paused") continue;
    items.push({
      title: timer.label || "Timer",
      time: formatTimerDuration(getTimerRemainingMs(timer, now)),
      primary: { type: timer.status === "running" ? "pauseTimer" : "resumeTimer", id: timer.id },
      secondary: { type: "addTimerMinute", id: timer.id },
    });
  }
  if (state.pomodoro.status === "running" || state.pomodoro.status === "paused") {
    items.push({
      title: getPomodoroPhaseLabel(state.pomodoro.phase),
      time: formatTimerDuration(getPomodoroRemainingMs(state.pomodoro, now)),
      primary: { type: state.pomodoro.status === "running" ? "pomodoroPause" : "pomodoroStart" },
      secondary: { type: "pomodoroSkip" },
    });
  }
  const sw = state.stopwatch;
  if (sw.running || sw.accumulatedMs > 0 || sw.laps.length > 0) {
    items.push({
      title: "Stopwatch",
      time: formatStopwatchDuration(getStopwatchElapsedMs(sw, now), { precision: "seconds" }),
      primary: { type: sw.running ? "stopwatchPause" : "stopwatchStart" },
      secondary: sw.running ? { type: "stopwatchLap" } : undefined,
    });
  }
  const idx = items.findIndex(({ primary }) =>
    (primary.type === "dismissAlert" && primary.alertId === projection.alertId) ||
    (primary.type === "pauseTimer" && primary.id === projection.timerId) ||
    (primary.type === "pomodoroPause" && projection.kind === "pomodoro") ||
    (primary.type === "stopwatchPause" && projection.kind === "stopwatch"));
  if (idx > 0) items.unshift(...items.splice(idx, 1));
  return items;
}
