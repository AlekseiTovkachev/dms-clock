import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

test("plugin manifest declares all Clock surfaces and ships their entry points", () => {
  const root = new URL("../", import.meta.url);
  const plugin = JSON.parse(readFileSync(new URL("plugin.json", root), "utf8"));
  assert.equal(plugin.id, "dmsClock");
  assert.equal(plugin.type, "composite");
  assert.equal(plugin.requires_dms, ">=2.1.1");
  assert.equal(plugin.license, "MIT");
  assert.deepEqual(Object.keys(plugin.components).sort(), ["daemon", "dash", "dashCard", "launcher", "widget"]);
  assert.equal(plugin.trigger, "clock");
  for (const name of ["launcher", "daemon", "dash-tab", "dash-card", "dankbar-widget", "ipc"]) {
    assert.ok(plugin.capabilities.includes(name), name);
  }
  for (const permission of ["settings_read", "settings_write", "process"]) {
    assert.ok(plugin.permissions.includes(permission), permission);
  }
  for (const file of [...Object.values(plugin.components), plugin.settings, "LICENSE", "engine/engine.mjs"]) {
    assert.ok(statSync(new URL(file, root)).isFile(), file);
  }
});
