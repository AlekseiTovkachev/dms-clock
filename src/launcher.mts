import { addAlarmItem, formatNextRingPreview } from "./alarms.mjs";
import { formatStopwatchDuration, getStopwatchElapsedMs } from "./stopwatch.mjs";
import { getPomodoroPhaseLabel, getPomodoroRemainingMs } from "./pomodoro.mjs";
import type { ClockPersistedState, ClockSnapshot, EngineCommand } from "./types.mjs";
import { MAX_TIMER_INPUT_MS, formatTimerDuration, getTimerRemainingMs, parseTimerDurationMs } from "./timers.mjs";

type SessionMode = "stopwatch" | "pomodoro";

type AlarmQuery = { kind: "alarm"; hour: number; minute: number };

export type LauncherQuery =
  | AlarmQuery
  | { kind: "alarms"; control?: "snooze" | "dismiss" }
  | { kind: "invalidAlarm" }
  | { kind: SessionMode }
  | { kind: "timers" | "home" | "invalid" | "unhandled" }
  | { kind: "timer"; durationMs: number; label: string };

export function parseLauncherQuery(query: string): LauncherQuery {
  // DMS passes the full global query or the text after the dedicated trigger.
  const trimmed = query.trim();
  const mode = trimmed.toLowerCase();
  if (mode === "stopwatch" || mode === "pomodoro") return { kind: mode };
  if (mode === "alarm") return { kind: "alarms" };
  if (/^alarm\s/.test(mode)) {
    const control = mode.slice(5).trim();
    if (control === "snooze" || control === "dismiss") return { kind: "alarms", control };
    const normalized = mode.replace(/^alarm\s+(\d{2})(\d{2})$/, "alarm $1:$2");
    const match = /^alarm\s+(\d{1,2}):([0-5]\d)(?:\s*(am|pm))?$/.exec(normalized);
    if (!match) return { kind: "invalidAlarm" };
    let hour = Number(match[1]);
    if (match[3]) {
      if (hour < 1 || hour > 12) return { kind: "invalidAlarm" };
      hour = hour % 12 + (match[3] === "pm" ? 12 : 0);
    } else if (match[1]!.length !== 2 || hour > 23) {
      return { kind: "invalidAlarm" };
    }
    return { kind: "alarm", hour, minute: Number(match[2]) };
  }
  const text = trimmed.replace(/^timer(?:\s+|$)/i, "");
  if (!text) return { kind: trimmed ? "timers" : "home" };
  if (!/^[+-]?\d/.test(text)) return { kind: text === trimmed ? "unhandled" : "invalid" };

  // Consume a complete unit word only after a whole number. Everything
  // following the duration is a literal label, including internal spaces.
  const words = /^(\d+)\s+(hours?|hrs?|minutes?|mins?|seconds?|secs?|[hms])(?=\s|$)/i.exec(text);
  const duration = words?.[0] ?? text.split(/\s/, 1)[0]!;
  const token = words ? words[1]! + words[2]![0]! : duration;

  // The shared duration parser also accepts overflow and repeated units for IPC.
  const clock = /^(?:\d{1,2}:[0-5]\d|[0-5]?\d):[0-5]\d$/.test(token);
  const compact = /^(?:\d+h)?(?:\d+m)?(?:\d+s)?$/i.test(token);
  if (!clock && !compact && !/^\d+$/.test(token)) {
    // Numeric application names such as 1Password must not generate timer hints.
    if (text === trimmed && !/^[+\-\d.:hms]+$/i.test(token)
        && !/^\d+(?:hours?|hrs?|minutes?|mins?|seconds?|secs?)$/i.test(token)) return { kind: "unhandled" };
    return { kind: "invalid" };
  }

  const durationMs = parseTimerDurationMs(token);
  if (!durationMs || durationMs > MAX_TIMER_INPUT_MS) return { kind: "invalid" };
  return { kind: "timer", durationMs, label: text.slice(duration.length).trim() };
}

export function ringingAlarms(state: ClockPersistedState, tr: (text: string) => string) {
  const alarms = state.activeAlerts.filter(alert => alert.sourceType === "alarm");
  const labels = alarms.map(alert => alert.label || tr("Alarm"));
  return alarms.map((alert, index) => {
    const label = labels[index]!;
    const duplicate = labels.indexOf(label) !== labels.lastIndexOf(label);
    return { alert, title: duplicate ? label + " #" + (index + 1) : label };
  });
}

export function timerControlId(timer: ClockPersistedState["timers"][number]): string {
  return (timer.status === "running" ? "pause:" : "resume:") + timer.id;
}

interface TimerChoice {
  id: string;
  label: string;
  detail: string;
  command: Extract<EngineCommand, { type: "dismissAlert" | "pauseTimer" | "resumeTimer" | "startTimerFromPreset" }>;
  presetVersion?: string;
}

export function timerChoices(state: ClockPersistedState, now: number, tr: (text: string) => string): TimerChoice[] {
  const choices: TimerChoice[] = [];
  const alerts = state.activeAlerts.filter(alert => alert.sourceType === "timer");
  const active = state.timers.filter(timer => timer.status === "running" || timer.status === "paused");
  const entries = [...alerts, ...active];
  const names = entries.map(item => item.label || tr("Timer"));
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);

  function title(index: number): string {
    const name = names[index]!;
    return counts.get(name)! > 1 || !entries[index]!.label ? `${name} #${index + 1}` : name;
  }

  alerts.forEach((alert, index) => {
    choices.push({
      id: "dismiss:" + alert.id, label: title(index), detail: tr("Ringing"),
      command: { type: "dismissAlert", alertId: alert.id },
    });
  });
  active.forEach((timer, index) => {
    const remaining = getTimerRemainingMs(timer, now);
    if (remaining <= 0) return;
    const running = timer.status === "running";
    choices.push({
      id: timerControlId(timer),
      label: title(alerts.length + index),
      detail: formatTimerDuration(remaining, true),
      command: { type: running ? "pauseTimer" : "resumeTimer", id: timer.id },
    });
  });
  for (const preset of state.timerPresets) {
    choices.push({
      id: "preset:" + preset.id, label: preset.label || tr("Timer"),
      detail: formatTimerDuration(preset.durationMs, true),
      presetVersion: JSON.stringify([preset.durationMs, preset.label]),
      command: { type: "startTimerFromPreset", presetId: preset.id },
    });
  }
  return choices;
}

interface SessionChoice {
  title: string;
  detail: string;
  version: string;
  command: EngineCommand;
}

export function sessionChoice(
  mode: SessionMode, snapshot: ClockSnapshot, now: number, tr: (text: string) => string,
): SessionChoice | null {
  if (!snapshot.visibleSubTabs.includes(mode)) return null;

  // Compare stored timing anchors on activation. Displayed seconds change while searching.
  if (mode === "stopwatch") {
    const sw = snapshot.state.stopwatch;
    const started = sw.accumulatedMs > 0 || sw.laps.length > 0;
    return {
      title: tr(sw.running ? "Pause stopwatch" : started ? "Resume stopwatch" : "Start stopwatch"),
      detail: formatStopwatchDuration(getStopwatchElapsedMs(sw, now)),
      version: JSON.stringify([sw.running, sw.startedAtMs, sw.accumulatedMs, !sw.running && started]),
      command: { type: sw.running ? "stopwatchPause" : "stopwatchStart" },
    };
  }

  const p = snapshot.state.pomodoro;
  const remaining = getPomodoroRemainingMs(p, now);
  const running = p.status === "running";
  const finished = p.status === "ringing" || (running && remaining === 0);
  const title = finished ? "Open Pomodoro" : running ? "Pause Pomodoro"
    : p.status === "paused" ? "Resume Pomodoro" : "Start Pomodoro";
  return {
    title: tr(title),
    detail: tr(getPomodoroPhaseLabel(p.phase)) + " · " + formatTimerDuration(remaining),
    version: JSON.stringify([p.phase, p.status, p.completedWorkSessions, p.endAtMs, p.remainingMs, finished]),
    command: finished ? { type: "openTab", subTab: "pomodoro" }
      : { type: running ? "pomodoroPause" : "pomodoroStart" },
  };
}


export function alarmPreview(input: AlarmQuery, now: number, use24Hour: boolean, tr: (text: string) => string) {
  // Build an isolated draft with the same date watermark as a newly saved alarm.
  const draft = addAlarmItem([], { id: "preview", hour: input.hour, minute: input.minute }, now);
  return draft && formatNextRingPreview(draft, now, use24Hour, tr);
}

export function upcomingAlarms(state: ClockPersistedState, now: number, use24Hour: boolean, tr: (text: string) => string) {
  const rows = [];
  for (const alarm of state.alarms) {
    const preview = formatNextRingPreview(alarm, now, use24Hour, tr);
    if (preview) rows.push({ id: alarm.id, label: alarm.label, ...preview });
  }
  return rows.sort((a, b) => a.nextRingMs - b.nextRingMs);
}
