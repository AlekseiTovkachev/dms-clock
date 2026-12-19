import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBatchedTimezoneCommand, computeLocalClockDisplay, computeWorldClockDisplay, createClockEngine,
  findCityCoordinates, formatUtcOffset, parseBatchedTimezoneOutput, resolveUse24HourClock, searchWorldClockCatalog,
} from "../engine/engine.mjs";
import { WORLD_CLOCK_CATALOG, formatRelativeOffset, parseUtcOffsetString } from "../engine/worldClock.mjs";

const city = (id, name, country, iana, offsetMinutes, abbr) => ({ id, city: name, country, iana, offsetMinutes, abbr });

test("curated catalog has valid unique cities, offline coordinates, and rich search", () => {
  assert.ok(WORLD_CLOCK_CATALOG.length >= 240 && WORLD_CLOCK_CATALOG.length <= 320);
  const ids = new Set();
  for (const e of WORLD_CLOCK_CATALOG) {
    assert.ok(e.id && !ids.has(e.id) && e.city && e.country && e.iana);
    ids.add(e.id);
    assert.ok(e.standardOffsetMinutes >= -720 && e.standardOffsetMinutes <= 840);
    if (e.id !== "utc") assert.ok(typeof e.lat === "number" && e.lat >= -60 && e.lat <= 78 && typeof e.lon === "number" && e.lon >= -180 && e.lon <= 180);
  }
  const sf = findCityCoordinates("san-francisco", "America/Los_Angeles"), la = findCityCoordinates("los-angeles", "America/Los_Angeles");
  assert.ok(sf && la && Math.abs(sf.lat - la.lat) > 3);
  assert.ok(findCityCoordinates(null, "Asia/Jerusalem").lat > 31);

  assert.equal(searchWorldClockCatalog("tokyo")[0].iana, "Asia/Tokyo");
  assert.ok(searchWorldClockCatalog("sao paulo").some((c) => c.iana === "America/Sao_Paulo"));
  assert.ok(searchWorldClockCatalog("Japan").some((c) => c.city === "Osaka"));
  assert.ok(searchWorldClockCatalog("Asia/Kolkata").every((c) => c.iana === "Asia/Kolkata"));
  assert.ok(searchWorldClockCatalog("+5:45").some((c) => c.city === "Kathmandu"));
  assert.ok(searchWorldClockCatalog("UTC-5").some((c) => c.city === "New York"));
  assert.equal(searchWorldClockCatalog("paris france")[0].city, "Paris");
  assert.equal(searchWorldClockCatalog("", { limit: 12 }).length, 12);
});

test("offset parsing, formatting, 24h resolution, and safe batched timezone command work cleanly", () => {
  for (const [s, exp] of [["+0530", 330], ["-0330", -210], ["+0545", 345], ["-0000", 0], ["+2500", null], ["invalid", null]])
    assert.equal(parseUtcOffsetString(s), exp);
  for (const [m, exp] of [[0, "Same time"], [330, "+5h 30m"], [-210, "-3h 30m"], [45, "+45m"]])
    assert.equal(formatRelativeOffset(m), exp);
  assert.equal(formatUtcOffset(0), "UTC+0");
  assert.equal(formatUtcOffset(345), "UTC+5:45");
  for (const [ov, sys, exp] of [["system", false, false], ["24h", false, true], ["12h", true, false]])
    assert.equal(resolveUse24HourClock(ov, sys), exp);

  const parsed = parseBatchedTimezoneOutput("__LOCAL__\t+0200 IST\nAmerica/New_York\t-0400 EDT\nAsia/Kathmandu\t+0545 +0545\nBroken\t\n");
  assert.deepEqual(parsed.__LOCAL__, { offsetMinutes: 120, abbr: "IST" });
  assert.deepEqual(parsed["America/New_York"], { offsetMinutes: -240, abbr: "EDT" });
  assert.equal(parsed.Broken, undefined);

  const cmd = buildBatchedTimezoneCommand(["America/New_York", "Asia/Tokyo", "America/New_York", "../etc/passwd", "UTC; rm -rf /"]);
  assert.deepEqual(cmd.slice(0, 2), ["sh", "-c"]);
  assert.deepEqual(cmd.slice(4), ["America/New_York", "Asia/Tokyo"]);
});

test("computeWorldClockDisplay handles 12h/24h, DST shifts, midnight/year/date-line deltas, fallback offsets, and coords", () => {
  const winter = Date.UTC(2026, 11, 18, 17, 5, 9), dl = Date.UTC(2026, 11, 19, 10, 30, 0);
  assert.equal(computeLocalClockDisplay(winter, 120, "IST", true).displayTime, "19:05:09");
  assert.equal(computeLocalClockDisplay(winter, 120, "IST", false).displayTime, "7:05:09 PM");

  const tokyo = computeWorldClockDisplay(city("tokyo", "Tokyo", "Japan", "Asia/Tokyo", 540, "JST"), winter, 120, true);
  assert.deepEqual([tokyo.displayTime, tokyo.dayDeltaLabel, tokyo.relativeOffsetLabel], ["02:05", "Tomorrow", "+7h"]);
  assert.ok(tokyo.lat > 35 && tokyo.lon > 139);

  const nyEdt = computeWorldClockDisplay(city("new-york", "New York", "US", "America/New_York", -240, "EDT"), winter, 120, false);
  assert.deepEqual([nyEdt.displayTime, nyEdt.relativeOffsetLabel], ["1:05 PM", "-6h"]);

  const parisNye = computeWorldClockDisplay(city("paris", "Paris", "France", "Europe/Paris", 60, "CET"), Date.UTC(2026, 11, 31, 23, 30, 0), 0, false);
  assert.deepEqual([parisNye.displayTime, parisNye.dayDelta], ["12:30 AM", 1]);

  const kiritimati = city("kiritimati", "Kiritimati", "Kiribati", "Pacific/Kiritimati", 840, "+14");
  assert.equal(computeWorldClockDisplay(kiritimati, dl, -660, true).dayDeltaLabel, "+2 days");
  assert.equal(computeWorldClockDisplay(city("pago-pago", "Pago Pago", "AS", "Pacific/Pago_Pago", -660, "SST"), dl, 840, true).dayDeltaLabel, "-2 days");

  const fallback = computeWorldClockDisplay(city("kathmandu", "Kathmandu", "Nepal", "Asia/Kathmandu", null, ""), winter, 120, true);
  assert.deepEqual([fallback.isFallbackOffset, fallback.resolvedOffsetMinutes, fallback.displayTime], [true, 345, "22:50"]);

  const tr = (s) => `L(${s})`;
  assert.equal(formatRelativeOffset(0, tr), "L(Same time)");
  assert.equal(computeWorldClockDisplay(kiritimati, dl, -660, true, tr).dayDeltaLabel, "L(+%1 days)".replace("%1", "2"));
  const sameLocal = computeWorldClockDisplay(city("london", "London", "UK", "Europe/London", 0, "GMT"), winter, 0, true, tr);
  assert.deepEqual([sameLocal.dayDeltaLabel, sameLocal.relativeOffsetLabel], ["L(Today)", "L(Same time)"]);
});

test("ClockEngine world clock CRUD, reorder, and batched timezone refresh boundaries", () => {
  const t0 = Date.UTC(2026, 2, 8, 6, 59, 55);
  const engine = createClockEngine({ nowMs: t0 });

  assert.deepEqual(engine.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, t0).effects.map((e) => e.type), ["persistState", "refreshTimezones"]);
  assert.deepEqual(engine.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, t0).effects, []);
  engine.dispatch({ type: "addWorldClock", catalogId: "new-york" }, t0);
  const addMiami = engine.dispatch({ type: "addWorldClock", catalogId: "miami" }, t0);
  assert.deepEqual(addMiami.effects.find((e) => e.type === "refreshTimezones").ianas, ["Asia/Tokyo", "America/New_York"]);

  assert.deepEqual(engine.dispatch({ type: "reorderWorldClock", fromIndex: 2, toIndex: 0 }, t0).snapshot.state.worldClocks.map((c) => c.id), ["miami", "tokyo", "new-york"]);
  assert.deepEqual(engine.dispatch({ type: "reorderWorldClock", fromIndex: 0, toIndex: 99 }, t0).effects, []);
  assert.deepEqual(engine.dispatch({ type: "removeWorldClock", id: "miami" }, t0).snapshot.state.worldClocks.map((c) => c.id), ["tokyo", "new-york"]);

  assert.deepEqual(engine.tick(t0 + 4000).effects, []);
  assert.deepEqual(engine.tick(t0 + 5000).effects, [{ type: "refreshTimezones", ianas: ["Asia/Tokyo", "America/New_York"] }]);
  assert.deepEqual(engine.tick(t0 + 6000).effects, []);

  const offsets = { "America/New_York": { offsetMinutes: -240, abbr: "EDT" }, "Asia/Tokyo": { offsetMinutes: 540, abbr: "JST" } };
  assert.equal(engine.dispatch({ type: "applyTimezoneOffsets", offsets }, t0 + 6100).snapshot.state.worldClocks[1].abbr, "EDT");
  assert.deepEqual(engine.dispatch({ type: "applyTimezoneOffsets", offsets }, t0 + 6200).effects, []);
  assert.deepEqual(createClockEngine({ nowMs: t0 + 4000 }).tick(t0 + 5000).effects, [{ type: "refreshTimezones", ianas: [] }]);

  const origGetTzOffset = Date.prototype.getTimezoneOffset;
  let fakeOffset = -120;
  Date.prototype.getTimezoneOffset = () => fakeOffset;
  try {
    const tzEng = createClockEngine({ nowMs: t0 });
    tzEng.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, t0);
    assert.equal(tzEng.tickIfChanged(t0 + 1000), null);
    fakeOffset = 300;
    const changed = tzEng.tickIfChanged(t0 + 2000);
    assert.deepEqual(changed?.effects, [{ type: "refreshTimezones", ianas: ["Asia/Tokyo"] }]);
    assert.equal(tzEng.tickIfChanged(t0 + 3000), null);
  } finally {
    Date.prototype.getTimezoneOffset = origGetTzOffset;
  }
});
