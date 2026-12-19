import test from "node:test";
import assert from "node:assert/strict";
import { buildDmsNotifyCommand, createNotificationCoordinator } from "../engine/notifications.mjs";
import { buildNotificationEffect, createRingingAlert } from "../engine/alerts.mjs";
import { createDefaultSettings } from "../engine/settings.mjs";

function createFakeHost() {
  const spawns = [], dismissed = [], actions = [];
  return {
    spawns, dismissed, actions,
    host: {
      getDmsBin: () => "dms",
      spawn(command, h) {
        const proc = { command, stopped: false, line: h.onLine, exit: h.onExit };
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
  const mk = (id, sourceType, sourceId, label) => buildNotificationEffect(createRingingAlert({ id, sourceType, sourceId, label }, settings, 1000), false);
  const alarmFx = mk("a1", "alarm", "alm", "Wake"), timerFx = mk("t1", "timer", "tmr", "Tea"), pomoFx = mk("p1", "pomodoro", "pomodoro", "Done");
  assert.deepEqual([alarmFx.icon, timerFx.icon, pomoFx.icon, alarmFx.transient], ["alarm", "chronometer", "appointment-soon", false]);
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
  const fake = createFakeHost(), coord = createNotificationCoordinator(fake.host);
  const effect = (alertId, transient = false) => ({
    type: "showNotification", alertId, title: "Timer", body: alertId, icon: "chronometer", transient, urgency: "normal",
    actions: transient ? [] : [{ id: "addMinute", label: "+1 min" }, { id: "dismiss", label: "Dismiss" }],
  });

  coord.show(effect("late")); coord.dismiss("late");
  assert.deepEqual([fake.spawns[0].stopped, fake.dismissed], [false, []]);
  fake.spawns[0].line("42\n");
  assert.deepEqual([fake.dismissed, fake.spawns[0].stopped], [[["late", 42]], true]);

  coord.show(effect("perm")); fake.spawns[1].line("51"); fake.spawns[1].exit(); coord.dismiss("perm");
  assert.deepEqual(fake.dismissed.at(-1), ["perm", 51]);

  coord.show(effect("missed-1", true)); fake.spawns[2].line("61"); fake.spawns[2].exit(); coord.dismiss("missed-1");
  assert.equal(fake.dismissed.length, 2);

  coord.show(effect("act")); fake.spawns[3].line("71"); fake.spawns[3].line("addMinute");
  assert.deepEqual(fake.actions, [["act", "addMinute"]]);

  coord.show(effect("dup")); fake.spawns[4].line("81"); coord.show(effect("dup"));
  assert.deepEqual([fake.dismissed.at(-1), fake.spawns[4].stopped], [["dup", 81], true]);

  fake.spawns[5].line("82"); coord.cleanupAll();
  assert.deepEqual([fake.dismissed.at(-1), fake.spawns[5].stopped], [["dup", 82], true]);
});
