import test from "node:test";
import assert from "node:assert/strict";
import {
  createClockEngine,
  searchWorldClockCatalog,
  parseBatchedTimezoneOutput,
  buildBatchedTimezoneCommand,
  formatUtcOffset,
  resolveUse24HourClock,
  computeWorldClockDisplay,
  computeLocalClockDisplay,
  findCityCoordinates,
} from "../engine/engine.mjs";
import { WORLD_CLOCK_CATALOG, formatRelativeOffset, parseUtcOffsetString } from "../engine/worldClock.mjs";

test("curated catalog has valid unique cities, offline coordinates, and rich search", () => {
  assert.ok(WORLD_CLOCK_CATALOG.length >= 240 && WORLD_CLOCK_CATALOG.length <= 320);
  const ids = new Set();
  for (const e of WORLD_CLOCK_CATALOG) {
    assert.ok(e.id && !ids.has(e.id) && e.city && e.country && e.iana);
    ids.add(e.id);
    assert.ok(e.standardOffsetMinutes >= -720 && e.standardOffsetMinutes <= 840);
    if (e.id !== "utc") {
      assert.ok(typeof e.lat === "number" && e.lat >= -60 && e.lat <= 78);
      assert.ok(typeof e.lon === "number" && e.lon >= -180 && e.lon <= 180);
    }
  }

  // Coordinates: distinct cities in same IANA zone keep own coords; unknown id falls back to IANA
  const sf = findCityCoordinates("san-francisco", "America/Los_Angeles");
  const la = findCityCoordinates("los-angeles", "America/Los_Angeles");
  assert.ok(sf && la && Math.abs(sf.lat - la.lat) > 3);
  assert.ok(findCityCoordinates(null, "Asia/Jerusalem").lat > 31);

  // Search: prefix, diacritics, country, IANA, UTC offsets, multi-token, bounded empty query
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
  assert.equal(parseUtcOffsetString("+0530"), 330);
  assert.equal(parseUtcOffsetString("-0330"), -210);
  assert.equal(parseUtcOffsetString("+0545"), 345);
  assert.equal(parseUtcOffsetString("-0000"), 0);
  assert.equal(parseUtcOffsetString("+2500"), null);
  assert.equal(parseUtcOffsetString("invalid"), null);

  assert.equal(formatRelativeOffset(0), "Same time");
  assert.equal(formatRelativeOffset(330), "+5h 30m");
  assert.equal(formatRelativeOffset(-210), "-3h 30m");
  assert.equal(formatRelativeOffset(45), "+45m");
  assert.equal(formatUtcOffset(0), "UTC+0");
  assert.equal(formatUtcOffset(345), "UTC+5:45");
  assert.equal(resolveUse24HourClock("system", false), false);
  assert.equal(resolveUse24HourClock("24h", false), true);
  assert.equal(resolveUse24HourClock("12h", true), false);

  const parsed = parseBatchedTimezoneOutput("__LOCAL__\t+0200 IST\nAmerica/New_York\t-0400 EDT\nAsia/Kathmandu\t+0545 +0545\nBroken\t\n");
  assert.deepEqual(parsed["__LOCAL__"], { offsetMinutes: 120, abbr: "IST" });
  assert.deepEqual(parsed["America/New_York"], { offsetMinutes: -240, abbr: "EDT" });
  assert.equal(parsed["Broken"], undefined);

  const cmd = buildBatchedTimezoneCommand(["America/New_York", "Asia/Tokyo", "America/New_York", "../etc/passwd", "UTC; rm -rf /"]);
  assert.deepEqual(cmd.slice(0, 2), ["sh", "-c"]);
  assert.deepEqual(cmd.slice(4), ["America/New_York", "Asia/Tokyo"]);
});

test("computeWorldClockDisplay handles 12h/24h, DST shifts, midnight/year/date-line deltas, fallback offsets, and coords", () => {
  const winter = Date.UTC(2026, 11, 18, 17, 5, 9);
  assert.equal(computeLocalClockDisplay(winter, 120, "IST", true).displayTime, "19:05:09");
  assert.equal(computeLocalClockDisplay(winter, 120, "IST", false).displayTime, "7:05:09 PM");

  const tokyo = computeWorldClockDisplay({ id: "tokyo", city: "Tokyo", country: "Japan", iana: "Asia/Tokyo", offsetMinutes: 540, abbr: "JST" }, winter, 120, true);
  assert.equal(tokyo.displayTime, "02:05");
  assert.equal(tokyo.dayDeltaLabel, "Tomorrow");
  assert.equal(tokyo.relativeOffsetLabel, "+7h");
  assert.ok(tokyo.lat > 35 && tokyo.lon > 139);

  // DST shift + Year boundary + International Date Line (±2 days) + unresolved fallback offset
  const nyEdt = computeWorldClockDisplay({ id: "new-york", city: "New York", country: "US", iana: "America/New_York", offsetMinutes: -240, abbr: "EDT" }, winter, 120, false);
  assert.equal(nyEdt.displayTime, "1:05 PM");
  assert.equal(nyEdt.relativeOffsetLabel, "-6h");

  const parisNye = computeWorldClockDisplay({ id: "paris", city: "Paris", country: "France", iana: "Europe/Paris", offsetMinutes: 60, abbr: "CET" }, Date.UTC(2026, 11, 31, 23, 30, 0), 0, false);
  assert.equal(parisNye.displayTime, "12:30 AM");
  assert.equal(parisNye.dayDelta, 1);

  const dl = Date.UTC(2026, 11, 19, 10, 30, 0);
  assert.equal(computeWorldClockDisplay({ id: "kiritimati", city: "Kiritimati", country: "Kiribati", iana: "Pacific/Kiritimati", offsetMinutes: 840, abbr: "+14" }, dl, -660, true).dayDeltaLabel, "+2 days");
  assert.equal(computeWorldClockDisplay({ id: "pago-pago", city: "Pago Pago", country: "AS", iana: "Pacific/Pago_Pago", offsetMinutes: -660, abbr: "SST" }, dl, 840, true).dayDeltaLabel, "-2 days");

  const fallback = computeWorldClockDisplay({ id: "kathmandu", city: "Kathmandu", country: "Nepal", iana: "Asia/Kathmandu", offsetMinutes: null, abbr: "" }, winter, 120, true);
  assert.equal(fallback.isFallbackOffset, true);
  assert.equal(fallback.resolvedOffsetMinutes, 345);
  assert.equal(fallback.displayTime, "22:50");

  // Localized relative offset and day delta labels
  const tr = (s) => `L(${s})`;
  assert.equal(formatRelativeOffset(0, tr), "L(Same time)");
  const sameTz = computeWorldClockDisplay({ id: "kiritimati", city: "Kiritimati", country: "Kiribati", iana: "Pacific/Kiritimati", offsetMinutes: 840, abbr: "+14" }, dl, -660, true, tr);
  assert.equal(sameTz.dayDeltaLabel, "L(+%1 days)".replace("%1", "2"));
  const sameLocal = computeWorldClockDisplay({ id: "london", city: "London", country: "UK", iana: "Europe/London", offsetMinutes: 0, abbr: "GMT" }, winter, 0, true, tr);
  assert.equal(sameLocal.dayDeltaLabel, "L(Today)");
  assert.equal(sameLocal.relativeOffsetLabel, "L(Same time)");
});

test("ClockEngine world clock CRUD, reorder, and batched timezone refresh boundaries", () => {
  const t0 = Date.UTC(2026, 2, 8, 6, 59, 55);
  const engine = createClockEngine({ nowMs: t0 });

  // Add, deduplicate, share IANA in refreshTimezones, reorder, remove
  const addTokyo = engine.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, t0);
  assert.deepEqual(addTokyo.effects.map((e) => e.type), ["persistState", "refreshTimezones"]);
  assert.deepEqual(engine.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, t0).effects, []);

  engine.dispatch({ type: "addWorldClock", catalogId: "new-york" }, t0);
  const addMiami = engine.dispatch({ type: "addWorldClock", catalogId: "miami" }, t0);
  assert.deepEqual(addMiami.effects.find((e) => e.type === "refreshTimezones").ianas, ["Asia/Tokyo", "America/New_York"]);

  const moved = engine.dispatch({ type: "reorderWorldClock", fromIndex: 2, toIndex: 0 }, t0);
  assert.deepEqual(moved.snapshot.state.worldClocks.map((c) => c.id), ["miami", "tokyo", "new-york"]);
  assert.deepEqual(engine.dispatch({ type: "reorderWorldClock", fromIndex: 0, toIndex: 99 }, t0).effects, []);

  const removed = engine.dispatch({ type: "removeWorldClock", id: "miami" }, t0);
  assert.deepEqual(removed.snapshot.state.worldClocks.map((c) => c.id), ["tokyo", "new-york"]);

  // Per-second ticks emit no subprocesses; crossing 07:00:00Z emits 1 batched refresh; applying offsets deduplicates unchanged updates
  assert.deepEqual(engine.tick(t0 + 4000).effects, []);
  const boundary = engine.tick(t0 + 5000);
  assert.deepEqual(boundary.effects, [{ type: "refreshTimezones", ianas: ["Asia/Tokyo", "America/New_York"] }]);
  assert.deepEqual(engine.tick(t0 + 6000).effects, []);

  const offsets = { "America/New_York": { offsetMinutes: -240, abbr: "EDT" }, "Asia/Tokyo": { offsetMinutes: 540, abbr: "JST" } };
  const dst = engine.dispatch({ type: "applyTimezoneOffsets", offsets }, t0 + 6100);
  assert.equal(dst.snapshot.state.worldClocks[1].abbr, "EDT");
  assert.deepEqual(engine.dispatch({ type: "applyTimezoneOffsets", offsets }, t0 + 6200).effects, []);

  // Hourly refresh probes local zone even with zero saved cities
  const emptyEng = createClockEngine({ nowMs: t0 + 4000 });
  assert.deepEqual(emptyEng.tick(t0 + 5000).effects, [{ type: "refreshTimezones", ianas: [] }]);

  // Live local timezone offset change triggers immediate refresh within the same 30-minute bucket
  const origGetTzOffset = Date.prototype.getTimezoneOffset;
  let fakeOffset = -120;
  Date.prototype.getTimezoneOffset = () => fakeOffset;
  try {
    const tzEng = createClockEngine({ nowMs: t0 });
    tzEng.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, t0);
    assert.equal(tzEng.tickIfChanged(t0 + 1000), null);
    fakeOffset = 300; // switched to UTC-5 mid-bucket
    const changed = tzEng.tickIfChanged(t0 + 2000);
    assert.ok(changed);
    assert.deepEqual(changed.effects, [{ type: "refreshTimezones", ianas: ["Asia/Tokyo"] }]);
    assert.equal(tzEng.tickIfChanged(t0 + 3000), null);
  } finally {
    Date.prototype.getTimezoneOffset = origGetTzOffset;
  }
});
