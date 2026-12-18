import test from "node:test";
import assert from "node:assert/strict";
import { buildDmsNotifyCommand, createNotificationCoordinator } from "../engine/notifications.mjs";
import { buildNotificationEffect, createRingingAlert } from "../engine/alerts.mjs";
import { createDefaultSettings } from "../engine/settings.mjs";

function createFakeHost() {
  const spawns = [];
  const dismissed = [];
  const actions = [];
  return {
    spawns,
    dismissed,
    actions,
    host: {
      getDmsBin: () => "dms",
      spawn(command, handlers) {
        const proc = { command, stopped: false, line: handlers.onLine, exit: handlers.onExit };
        spawns.push(proc);
        return { stop: () => { proc.stopped = true; } };
      },
      dismissById: (alertId, notifId) => dismissed.push([alertId, notifId]),
      onAction: (alertId, action) => actions.push([alertId, action]),
    },
  };
}

test("showNotification effects carry explicit icon and transient fields and build exact dms notify commands", () => {
  const settings = createDefaultSettings();
  const alarmFx = buildNotificationEffect(createRingingAlert({ id: "a1", sourceType: "alarm", sourceId: "alm", label: "Wake" }, settings, 1000), false);
  const timerFx = buildNotificationEffect(createRingingAlert({ id: "t1", sourceType: "timer", sourceId: "tmr", label: "Tea" }, settings, 1000), false);
  const pomoFx = buildNotificationEffect(createRingingAlert({ id: "p1", sourceType: "pomodoro", sourceId: "pomodoro", label: "Done" }, settings, 1000), false);

  assert.equal(alarmFx.icon, "alarm");
  assert.equal(timerFx.icon, "chronometer");
  assert.equal(pomoFx.icon, "appointment-soon");
  assert.equal(alarmFx.transient, false);

  assert.deepEqual(buildDmsNotifyCommand("/usr/bin/dms", alarmFx), [
    "/usr/bin/dms", "notify", "-a", "DMS Clock", "-i", "alarm", "-u", "critical", "-t", "0", "-p",
    "-A", "snooze=Snooze", "-A", "dismiss=Dismiss", "--", "Alarm", "Wake",
  ]);
  assert.deepEqual(
    buildDmsNotifyCommand("dms", { type: "showNotification", alertId: "missed-1", title: "Missed alarm", body: "Tea (07:00)", icon: "alarm", transient: true, urgency: "normal", actions: [] }),
    ["dms", "notify", "-a", "DMS Clock", "-i", "alarm", "-u", "normal", "-t", "-1", "-p", "--", "Missed alarm", "Tea (07:00)"],
  );
});

test("NotificationCoordinator closes late-arriving IDs after dismiss, handles duplicate replacement, actions, and cleanupAll", () => {
  const fake = createFakeHost();
  const coord = createNotificationCoordinator(fake.host);
  const effect = (alertId, transient = false) => ({
    type: "showNotification",
    alertId,
    title: "Timer",
    body: alertId,
    icon: "chronometer",
    transient,
    urgency: "normal",
    actions: transient ? [] : [{ id: "addMinute", label: "+1 min" }, { id: "dismiss", label: "Dismiss" }],
  });

  // 1. Late-ID race: dismiss before dms notify prints its numeric ID -> late ID triggers immediate close + stop
  coord.show(effect("late"));
  coord.dismiss("late");
  assert.equal(fake.spawns[0].stopped, false);
  assert.deepEqual(fake.dismissed, []);
  fake.spawns[0].line("42\n");
  assert.deepEqual(fake.dismissed, [["late", 42]]);
  assert.equal(fake.spawns[0].stopped, true);

  // 2. Permanent notification outlives process exit (non-interactive) and still closes on later dismiss
  coord.show(effect("perm"));
  fake.spawns[1].line("51");
  fake.spawns[1].exit();
  coord.dismiss("perm");
  assert.deepEqual(fake.dismissed.at(-1), ["perm", 51]);

  // 3. Transient notification removes itself on exit so later dismiss is a no-op
  coord.show(effect("missed-1", true));
  fake.spawns[2].line("61");
  fake.spawns[2].exit();
  coord.dismiss("missed-1");
  assert.equal(fake.dismissed.length, 2);

  // 4. Interactive action stdout dispatches callback and removes entry; duplicate show replaces prior
  coord.show(effect("act"));
  fake.spawns[3].line("71");
  fake.spawns[3].line("addMinute");
  assert.deepEqual(fake.actions, [["act", "addMinute"]]);

  coord.show(effect("dup"));
  fake.spawns[4].line("81");
  coord.show(effect("dup"));
  assert.deepEqual(fake.dismissed.at(-1), ["dup", 81]);
  assert.equal(fake.spawns[4].stopped, true);

  // 5. cleanupAll dismisses active IDs and stops running processes
  fake.spawns[5].line("82");
  coord.cleanupAll();
  assert.deepEqual(fake.dismissed.at(-1), ["dup", 82]);
  assert.equal(fake.spawns[5].stopped, true);
});
