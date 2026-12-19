import type { ClockSnapshot, EngineCommand, SubTabId } from "./types.mjs";
import { compareAlerts } from "./alerts.mjs";
import { compareTimerPriority } from "./timers.mjs";
import { ringingAlarms, sessionChoice, timerChoices, timerControlId, upcomingAlarms } from "./launcher.mjs";

const tabs: Record<SubTabId, [string, string, string]> = {
  alarm: ["Open alarms", "alarm", "alarm 7:30 am"],
  worldClock: ["Open World Clock", "public", "time in New York"],
  timer: ["Open Timer", "timer", "timer 20m Pizza"],
  stopwatch: ["Open Stopwatch", "timer", "stopwatch"],
  pomodoro: ["Open Pomodoro", "self_improvement", "pomodoro"],
};

interface HomeRow {
  id: string;
  name: string;
  comment: string;
  icon: string;
  command: EngineCommand;
  version?: string;
}

export function launcherHome(snapshot: ClockSnapshot, now: number, use24Hour: boolean, tr: (s: string) => string): HomeRow[] {
  const { state, visibleSubTabs } = snapshot;
  const active: HomeRow[] = [];
  const paused: HomeRow[] = [];
  const alarmTitles = new Map(ringingAlarms(state, tr).map(({ alert, title }) => [alert.id, title]));
  const timers = new Map(timerChoices(state, now, tr).map(choice => [choice.id, choice]));

  for (const alert of state.activeAlerts.slice().sort(compareAlerts)) {
    if (!visibleSubTabs.includes(alert.sourceType)) continue;
    const id = "dismiss:" + alert.id;
    const label = timers.get(id)?.label || alarmTitles.get(alert.id) || alert.label || tr("Pomodoro");
    active.push({
      id, name: tr("Dismiss") + " · " + label, comment: tr("Ringing"), icon: tabs[alert.sourceType][1],
      command: { type: "dismissAlert", alertId: alert.id },
    });
  }

  for (const timer of state.timers.slice().sort((a, b) => compareTimerPriority(a, b, now))) {
    const running = timer.status === "running";
    const choice = timers.get(timerControlId(timer));
    if (!choice) continue;
    (running ? active : paused).push({
      id: choice.id, name: tr(running ? "Pause" : "Resume") + " · " + choice.label,
      comment: choice.detail, icon: "timer", command: choice.command,
    });
  }

  for (const mode of ["pomodoro", "stopwatch"] as const) {
    const choice = sessionChoice(mode, snapshot, now, tr);
    if (!choice) continue;
    const running = mode === "pomodoro" ? state.pomodoro.status === "running" : state.stopwatch.running;
    const resumable = mode === "pomodoro" ? state.pomodoro.status === "paused"
      : state.stopwatch.accumulatedMs > 0 || state.stopwatch.laps.length > 0;
    if ((!running && !resumable) || choice.command.type === "openTab") continue;
    (running ? active : paused).push({
      id: mode, name: choice.title, comment: choice.detail, icon: tabs[mode][1],
      command: choice.command, version: choice.version,
    });
  }

  const alarms = upcomingAlarms(state, now, use24Hour, tr);
  for (const alarm of alarms) {
    if (!alarm.isSnoozed || alarm.nextRingMs <= now) continue;
    active.push({
      id: "snooze:" + alarm.id, name: tr("Cancel Snooze") + " · " + (alarm.label || tr("Alarm")),
      comment: alarm.summary, icon: "snooze", version: String(alarm.nextRingMs),
      command: { type: "cancelAlarmSnooze", id: alarm.id },
    });
  }

  const rows = active.concat(paused).slice(0, 5);
  // A snooze outside the action limit still belongs in the next-alarm preview.
  const next = alarms.find(a => a.nextRingMs > now && !rows.some(row => row.id === "snooze:" + a.id)
    && !state.activeAlerts.some(alert => alert.sourceType === "alarm" && alert.sourceId === a.id));
  const idle = rows.length === 0;
  for (const tab of visibleSubTabs) {
    const [title, icon, example] = tabs[tab];
    let comment = idle ? tr("Try %1").replace("%1", example) : "";
    if (tab === "alarm" && next) comment = [next.label, next.summary].filter(Boolean).join(" · ");
    rows.push({ id: "tab:" + tab, name: tr(title), comment, icon, command: { type: "openTab", subTab: tab } });
  }
  return rows;
}
