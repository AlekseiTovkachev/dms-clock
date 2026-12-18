import type { AlertActionId, ShowNotificationEffect } from "./types.mjs";

export interface NotificationProcessHandle {
  stop(): void;
}

export interface NotificationHost {
  getDmsBin(): string;
  spawn(
    command: string[],
    handlers: { onLine: (line: string) => void; onExit: () => void },
  ): NotificationProcessHandle | null;
  dismissById(alertId: string, notifId: number): void;
  onAction(alertId: string, action: AlertActionId): void;
}

export interface NotificationCoordinator {
  show(effect: ShowNotificationEffect): void;
  dismiss(alertId: string): void;
  cleanupAll(): void;
}

interface TrackedNotification {
  handle: NotificationProcessHandle | null;
  notifId: number;
  transient: boolean;
}

const VALID_ACTIONS: readonly AlertActionId[] = ["dismiss", "addMinute", "snooze"];

export function buildDmsNotifyCommand(dmsBin: string, effect: ShowNotificationEffect): string[] {
  const actions = Array.isArray(effect.actions) ? effect.actions : [];
  const cmd = [
    dmsBin || "dms",
    "notify",
    "-a", "DMS Clock",
    "-i", effect.icon || "alarm",
    "-u", effect.urgency || "normal",
    "-t", effect.transient ? "-1" : "0",
    "-p",
  ];
  for (const act of actions) {
    if (act && act.id && act.label) cmd.push("-A", `${act.id}=${act.label}`);
  }
  cmd.push("--", effect.title || "DMS Clock", effect.body || "");
  return cmd;
}

export function buildDmsDismissCommand(dmsBin: string, notifId: number): string[] {
  return [dmsBin || "dms", "notify", "-r", String(notifId), "-t", "1", "-e", "-a", "DMS Clock", "--", "Dismissed", ""];
}

export function createNotificationCoordinator(host: NotificationHost): NotificationCoordinator {
  let active: Record<string, TrackedNotification> = {};

  const dismiss = (alertId: string): void => {
    const entry = active[alertId];
    if (!entry) return;
    delete active[alertId];
    // Leave a pending sender running until it prints its notification ID so we can close it cleanly.
    if (entry.notifId > 0) {
      entry.handle?.stop();
      host.dismissById(alertId, entry.notifId);
    }
  };

  const show = (effect: ShowNotificationEffect): void => {
    const alertId = effect.alertId;
    if (!alertId) return;
    if (active[alertId]) dismiss(alertId);

    const entry: TrackedNotification = {
      handle: null,
      notifId: 0,
      transient: effect.transient === true,
    };
    active[alertId] = entry;

    let procHandle: NotificationProcessHandle | null = null;
    const handle = host.spawn(buildDmsNotifyCommand(host.getDmsBin(), effect), {
      onLine(raw: string) {
        const line = (raw || "").trim();
        if (!line) return;
        if (active[alertId] !== entry) {
          // Dismissed or replaced while dms notify was still starting.
          if (/^\d+$/.test(line)) {
            host.dismissById(alertId, Number(line));
            procHandle?.stop();
          }
          return;
        }
        if (/^\d+$/.test(line) && entry.notifId === 0) {
          entry.notifId = parseInt(line, 10);
          return;
        }
        if ((VALID_ACTIONS as readonly string[]).includes(line)) {
          delete active[alertId];
          host.onAction(alertId, line as AlertActionId);
        }
      },
      onExit() {
        if (active[alertId] === entry) {
          if (entry.transient || !entry.notifId) delete active[alertId];
          else entry.handle = null;
        }
      },
    });

    if (!handle) {
      if (active[alertId] === entry) delete active[alertId];
      return;
    }
    procHandle = handle;
    entry.handle = handle;
  };

  const cleanupAll = (): void => {
    const snapshot = active;
    active = {};
    for (const key of Object.keys(snapshot)) {
      const entry = snapshot[key];
      if (!entry) continue;
      if (entry.notifId > 0) host.dismissById(key, entry.notifId);
      entry.handle?.stop();
    }
  };

  return { show, dismiss, cleanupAll };
}
