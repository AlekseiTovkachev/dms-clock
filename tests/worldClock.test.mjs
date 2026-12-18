import test from "node:test";
import assert from "node:assert/strict";
import {
  createClockEngine,
  WORLD_CLOCK_CATALOG,
  searchWorldClockCatalog,
  parseUtcOffsetString,
  parseBatchedTimezoneOutput,
  buildBatchedTimezoneCommand,
  formatRelativeOffset,
  formatUtcOffset,
  resolveUse24HourClock,
  computeWorldClockDisplay,
  computeLocalClockDisplay,
  findCityCoordinates,
} from "../engine/engine.mjs";

test("offline curated catalog has ~250 unique major world cities with valid metadata and diverse offsets", () => {
  assert.ok(
    WORLD_CLOCK_CATALOG.length >= 240 && WORLD_CLOCK_CATALOG.length <= 320,
    `Expected ~250+ cities, got ${WORLD_CLOCK_CATALOG.length}`,
  );

  const ids = new Set();
  for (const entry of WORLD_CLOCK_CATALOG) {
    assert.ok(typeof entry.id === "string" && entry.id.length > 0);
    assert.equal(ids.has(entry.id), false, `Duplicate catalog id: ${entry.id}`);
    ids.add(entry.id);
    assert.ok(typeof entry.city === "string" && entry.city.length > 0);
    assert.ok(typeof entry.country === "string" && entry.country.length > 0);
    assert.ok(typeof entry.iana === "string" && entry.iana.length > 0);
    assert.ok(
      typeof entry.standardOffsetMinutes === "number" &&
        entry.standardOffsetMinutes >= -720 &&
        entry.standardOffsetMinutes <= 840,
      `Invalid offset for ${entry.city}: ${entry.standardOffsetMinutes}`,
    );
  }

  // Spot-check key global cities & half-hour / quarter-hour / extreme date-line offsets
  const byIana = new Map();
  for (const entry of WORLD_CLOCK_CATALOG) {
    if (!byIana.has(entry.iana)) {
      byIana.set(entry.iana, []);
    }
    byIana.get(entry.iana).push(entry);
  }
  assert.ok(byIana.has("America/New_York"));
  assert.ok(byIana.has("Europe/London"));
  assert.ok(byIana.has("Asia/Tokyo"));
  assert.ok(byIana.has("Asia/Kolkata"));
  assert.ok(byIana.has("Asia/Kathmandu"));
  assert.ok(byIana.has("America/St_Johns"));
  assert.ok(byIana.has("Pacific/Chatham"));
  assert.ok(byIana.has("Pacific/Kiritimati"));
  assert.ok(byIana.has("Pacific/Pago_Pago"));
  assert.ok(byIana.has("UTC"));
});

test("searchWorldClockCatalog matches by city name, diacritics, country, IANA zone, alias, and UTC offset", () => {
  // Exact & prefix city match ranked first
  const tokyoMatches = searchWorldClockCatalog("tokyo");
  assert.ok(tokyoMatches.length > 0);
  assert.equal(tokyoMatches[0].city, "Tokyo");
  assert.equal(tokyoMatches[0].iana, "Asia/Tokyo");

  // Diacritic-insensitive matching
  const zurichMatches = searchWorldClockCatalog("zurich");
  assert.ok(zurichMatches.some((c) => c.iana === "Europe/Zurich"));

  const saoPauloMatches = searchWorldClockCatalog("sao paulo");
  assert.ok(saoPauloMatches.some((c) => c.iana === "America/Sao_Paulo"));

  // Country search
  const japanMatches = searchWorldClockCatalog("Japan");
  assert.ok(japanMatches.some((c) => c.city === "Tokyo"));
  assert.ok(japanMatches.some((c) => c.city === "Osaka"));

  // IANA timezone search
  const kolkataMatches = searchWorldClockCatalog("Asia/Kolkata");
  assert.ok(kolkataMatches.length > 0);
  assert.ok(kolkataMatches.every((c) => c.iana === "Asia/Kolkata"));

  // Offset search (whole hour, half hour, quarter hour, negative)
  const utcPlus9 = searchWorldClockCatalog("UTC+9");
  assert.ok(utcPlus9.some((c) => c.city === "Tokyo"));
  assert.ok(utcPlus9.some((c) => c.city === "Seoul"));

  const plus530 = searchWorldClockCatalog("+5:30");
  assert.ok(plus530.some((c) => c.iana === "Asia/Kolkata"));

  const plus545 = searchWorldClockCatalog("+5:45");
  assert.ok(plus545.some((c) => c.city === "Kathmandu"));

  const minus5 = searchWorldClockCatalog("UTC-5");
  assert.ok(minus5.some((c) => c.city === "New York"));

  // Multi-token search (city + country)
  const parisFrance = searchWorldClockCatalog("paris france");
  assert.ok(parisFrance.length > 0);
  assert.equal(parisFrance[0].city, "Paris");
  assert.equal(parisFrance[0].country, "France");

  // Empty query returns a bounded featured list
  const emptyResults = searchWorldClockCatalog("", { limit: 12 });
  assert.equal(emptyResults.length, 12);
});

test("parseUtcOffsetString and parseBatchedTimezoneOutput parse TZ date output cleanly", () => {
  assert.equal(parseUtcOffsetString("+0900"), 540);
  assert.equal(parseUtcOffsetString("-0500"), -300);
  assert.equal(parseUtcOffsetString("+0530"), 330);
  assert.equal(parseUtcOffsetString("-0330"), -210);
  assert.equal(parseUtcOffsetString("+0545"), 345);
  assert.equal(parseUtcOffsetString("+1345"), 825);
  assert.equal(parseUtcOffsetString("+0000"), 0);
  assert.equal(parseUtcOffsetString("-0000"), 0);
  assert.equal(parseUtcOffsetString("+09:30"), 570);
  assert.equal(parseUtcOffsetString("invalid"), null);
  assert.equal(parseUtcOffsetString("+2500"), null);
  assert.equal(parseUtcOffsetString("+0599"), null);

  const rawStdout = [
    "__LOCAL__\t+0200 IST",
    "America/New_York\t-0400 EDT",
    "Asia/Tokyo\t+0900 JST",
    "Asia/Kolkata\t+0530 IST",
    "Asia/Kathmandu\t+0545 +0545",
    "Broken/Zone\t",
    "NotEvenTabSeparated",
    "",
  ].join("\n");

  const parsed = parseBatchedTimezoneOutput(rawStdout);
  assert.deepEqual(parsed["__LOCAL__"], { offsetMinutes: 120, abbr: "IST" });
  assert.deepEqual(parsed["America/New_York"], { offsetMinutes: -240, abbr: "EDT" });
  assert.deepEqual(parsed["Asia/Tokyo"], { offsetMinutes: 540, abbr: "JST" });
  assert.deepEqual(parsed["Asia/Kolkata"], { offsetMinutes: 330, abbr: "IST" });
  assert.deepEqual(parsed["Asia/Kathmandu"], { offsetMinutes: 345, abbr: "+0545" });
  assert.equal(parsed["Broken/Zone"], undefined);
});

test("formatRelativeOffset and formatUtcOffset handle whole, half-hour, quarter-hour, and zero deltas", () => {
  assert.equal(formatRelativeOffset(0), "Same time");
  assert.equal(formatRelativeOffset(180), "+3h");
  assert.equal(formatRelativeOffset(-420), "-7h");
  assert.equal(formatRelativeOffset(330), "+5h 30m");
  assert.equal(formatRelativeOffset(-210), "-3h 30m");
  assert.equal(formatRelativeOffset(45), "+45m");
  assert.equal(formatRelativeOffset(-30), "-30m");
  assert.equal(formatRelativeOffset(345), "+5h 45m");

  assert.equal(formatUtcOffset(0), "UTC+0");
  assert.equal(formatUtcOffset(540), "UTC+9");
  assert.equal(formatUtcOffset(-300), "UTC-5");
  assert.equal(formatUtcOffset(330), "UTC+5:30");
  assert.equal(formatUtcOffset(-210), "UTC-3:30");
  assert.equal(formatUtcOffset(345), "UTC+5:45");
});

test("resolveUse24HourClock follows system setting by default and honors 24h/12h overrides", () => {
  assert.equal(resolveUse24HourClock("system", true), true);
  assert.equal(resolveUse24HourClock("system", false), false);
  assert.equal(resolveUse24HourClock("24h", false), true);
  assert.equal(resolveUse24HourClock("12h", true), false);
});

test("computeWorldClockDisplay computes accurate wall-clock time, DST shift, 12h/24h, and day deltas across midnight and date line", () => {
  // 2026-12-18T17:05:09Z
  const nowWinter = Date.UTC(2026, 11, 18, 17, 5, 9);

  // Local = UTC+2 (Tel Aviv, 19:05 on Dec 18)
  const localTelAviv = computeLocalClockDisplay(nowWinter, 120, "IST", true);
  assert.equal(localTelAviv.timeDigits, "19:05:09");
  assert.equal(localTelAviv.period, "");
  assert.equal(localTelAviv.displayTime, "19:05:09");
  assert.equal(localTelAviv.dateLabel, "Fri, Dec 18");
  assert.equal(localTelAviv.abbr, "IST");
  assert.equal(localTelAviv.utcOffsetLabel, "UTC+2");

  const localTelAviv12 = computeLocalClockDisplay(nowWinter, 120, "IST", false);
  assert.equal(localTelAviv12.timeDigits, "7:05:09");
  assert.equal(localTelAviv12.period, "PM");
  assert.equal(localTelAviv12.displayTime, "7:05:09 PM");

  // Tokyo (UTC+9): 2026-12-19 02:05 -> Tomorrow, +7h relative to UTC+2
  const tokyoCity = {
    id: "tokyo",
    city: "Tokyo",
    country: "Japan",
    iana: "Asia/Tokyo",
    offsetMinutes: 540,
    abbr: "JST",
  };
  const tokyo24 = computeWorldClockDisplay(tokyoCity, nowWinter, 120, true);
  assert.equal(tokyo24.timeDigits, "02:05");
  assert.equal(tokyo24.period, "");
  assert.equal(tokyo24.displayTime, "02:05");
  assert.equal(tokyo24.dayDelta, 1);
  assert.equal(tokyo24.dayDeltaLabel, "Tomorrow");
  assert.equal(tokyo24.relativeOffsetMinutes, 420);
  assert.equal(tokyo24.relativeOffsetLabel, "+7h");
  assert.equal(tokyo24.utcOffsetLabel, "UTC+9");
  assert.equal(tokyo24.abbr, "JST");

  const tokyo12 = computeWorldClockDisplay(tokyoCity, nowWinter, 120, false);
  assert.equal(tokyo12.timeDigits, "2:05");
  assert.equal(tokyo12.period, "AM");
  assert.equal(tokyo12.displayTime, "2:05 AM");

  // New York winter (EST, UTC-5): 12:05 on Dec 18 -> Today, -7h relative to UTC+2
  const nyWinter = computeWorldClockDisplay(
    { id: "new-york", city: "New York", country: "United States", iana: "America/New_York", offsetMinutes: -300, abbr: "EST" },
    nowWinter,
    120,
    false,
  );
  assert.equal(nyWinter.displayTime, "12:05 PM");
  assert.equal(nyWinter.dayDelta, 0);
  assert.equal(nyWinter.dayDeltaLabel, "Today");
  assert.equal(nyWinter.relativeOffsetLabel, "-7h");

  // New York summer (EDT, UTC-4): DST shift moves time forward by 1h and relative offset changes to -6h
  const nySummer = computeWorldClockDisplay(
    { id: "new-york", city: "New York", country: "United States", iana: "America/New_York", offsetMinutes: -240, abbr: "EDT" },
    nowWinter,
    120,
    false,
  );
  assert.equal(nySummer.displayTime, "1:05 PM");
  assert.equal(nySummer.relativeOffsetLabel, "-6h");
  assert.equal(nySummer.abbr, "EDT");

  // Midnight edge (00:05 in 12h mode -> 12:05 AM) & Yesterday across midnight
  // Local = Tokyo (UTC+9, 2026-12-19 02:05), Honolulu (UTC-10, 2026-12-18 07:05) -> Yesterday, -19h
  const honoluluFromTokyo = computeWorldClockDisplay(
    { id: "honolulu", city: "Honolulu", country: "United States", iana: "Pacific/Honolulu", offsetMinutes: -600, abbr: "HST" },
    nowWinter,
    540,
    true,
  );
  assert.equal(honoluluFromTokyo.displayTime, "07:05");
  assert.equal(honoluluFromTokyo.dayDelta, -1);
  assert.equal(honoluluFromTokyo.dayDeltaLabel, "Yesterday");
  assert.equal(honoluluFromTokyo.relativeOffsetLabel, "-19h");

  // Year boundary: 2026-12-31T23:30:00Z, local UTC+0 (Dec 31 23:30), Paris UTC+1 (Jan 1 00:30)
  const newYearsEve = Date.UTC(2026, 11, 31, 23, 30, 0);
  const parisNye12 = computeWorldClockDisplay(
    { id: "paris", city: "Paris", country: "France", iana: "Europe/Paris", offsetMinutes: 60, abbr: "CET" },
    newYearsEve,
    0,
    false,
  );
  assert.equal(parisNye12.displayTime, "12:30 AM");
  assert.equal(parisNye12.dayDelta, 1);
  assert.equal(parisNye12.dayDeltaLabel, "Tomorrow");

  // International Date Line extreme: 2026-12-19T10:30:00Z
  // Local = Pago Pago (UTC-11 -> 2026-12-18 23:30)
  // City = Kiritimati (UTC+14 -> 2026-12-20 00:30) -> +2 days, +25h
  const dateLineNow = Date.UTC(2026, 11, 19, 10, 30, 0);
  const kiritimatiFromPagoPago = computeWorldClockDisplay(
    { id: "kiritimati", city: "Kiritimati", country: "Kiribati", iana: "Pacific/Kiritimati", offsetMinutes: 840, abbr: "+14" },
    dateLineNow,
    -660,
    true,
  );
  assert.equal(kiritimatiFromPagoPago.displayTime, "00:30");
  assert.equal(kiritimatiFromPagoPago.dayDelta, 2);
  assert.equal(kiritimatiFromPagoPago.dayDeltaLabel, "+2 days");
  assert.equal(kiritimatiFromPagoPago.relativeOffsetLabel, "+25h");

  // Reverse Date Line: Local = Kiritimati (UTC+14), City = Pago Pago (UTC-11) -> -2 days, -25h
  const pagoPagoFromKiritimati = computeWorldClockDisplay(
    { id: "pago-pago", city: "Pago Pago", country: "American Samoa", iana: "Pacific/Pago_Pago", offsetMinutes: -660, abbr: "SST" },
    dateLineNow,
    840,
    true,
  );
  assert.equal(pagoPagoFromKiritimati.displayTime, "23:30");
  assert.equal(pagoPagoFromKiritimati.dayDelta, -2);
  assert.equal(pagoPagoFromKiritimati.dayDeltaLabel, "-2 days");
  assert.equal(pagoPagoFromKiritimati.relativeOffsetLabel, "-25h");

  // Unresolved offset fallback: uses catalog standardOffsetMinutes when offsetMinutes is null
  const unresolvedKathmandu = computeWorldClockDisplay(
    { id: "kathmandu", city: "Kathmandu", country: "Nepal", iana: "Asia/Kathmandu", offsetMinutes: null, abbr: "" },
    nowWinter,
    120,
    true,
  );
  assert.equal(unresolvedKathmandu.resolvedOffsetMinutes, 345);
  assert.equal(unresolvedKathmandu.isFallbackOffset, true);
  assert.equal(unresolvedKathmandu.displayTime, "22:50");
  assert.equal(unresolvedKathmandu.relativeOffsetLabel, "+3h 45m");
  assert.equal(unresolvedKathmandu.utcOffsetLabel, "UTC+5:45");
});

test("ClockEngine supports adding, deduplicating, removing, and reordering world clock cities", () => {
  const t0 = Date.UTC(2026, 11, 18, 17, 10, 0);
  const engine = createClockEngine({ nowMs: t0 });

  // Add Tokyo from catalogId
  const addTokyo = engine.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, t0 + 1000);
  assert.equal(addTokyo.snapshot.state.worldClocks.length, 1);
  assert.equal(addTokyo.snapshot.state.worldClocks[0].id, "tokyo");
  assert.equal(addTokyo.snapshot.state.worldClocks[0].city, "Tokyo");
  assert.equal(addTokyo.snapshot.state.worldClocks[0].iana, "Asia/Tokyo");
  assert.deepEqual(
    addTokyo.effects.map((e) => e.type),
    ["persistState", "refreshTimezones"],
  );
  assert.deepEqual(addTokyo.effects[1].ianas, ["Asia/Tokyo"]);

  // Adding duplicate Tokyo is a no-op
  const dupTokyo = engine.dispatch({ type: "addWorldClock", catalogId: "tokyo" }, t0 + 2000);
  assert.equal(dupTokyo.snapshot.state.worldClocks.length, 1);
  assert.deepEqual(dupTokyo.effects, []);

  // Add New York and Miami (both share America/New_York -> deduplicated in refreshTimezones)
  engine.dispatch({ type: "addWorldClock", catalogId: "new-york" }, t0 + 3000);
  const addMiami = engine.dispatch({ type: "addWorldClock", catalogId: "miami" }, t0 + 4000);
  assert.deepEqual(
    addMiami.snapshot.state.worldClocks.map((c) => c.id),
    ["tokyo", "new-york", "miami"],
  );
  const refreshEffect = addMiami.effects.find((e) => e.type === "refreshTimezones");
  assert.ok(refreshEffect);
  assert.deepEqual(refreshEffect.ianas, ["Asia/Tokyo", "America/New_York"]);

  // Reorder: move index 2 ("miami") to index 0
  const moveFirst = engine.dispatch(
    { type: "reorderWorldClock", fromIndex: 2, toIndex: 0 },
    t0 + 5000,
  );
  assert.deepEqual(
    moveFirst.snapshot.state.worldClocks.map((c) => c.id),
    ["miami", "tokyo", "new-york"],
  );
  assert.deepEqual(
    moveFirst.effects.map((e) => e.type),
    ["persistState"],
  );

  // Reorder: move index 0 ("miami") to index 1
  const moveDown = engine.dispatch(
    { type: "reorderWorldClock", fromIndex: 0, toIndex: 1 },
    t0 + 6000,
  );
  assert.deepEqual(
    moveDown.snapshot.state.worldClocks.map((c) => c.id),
    ["tokyo", "miami", "new-york"],
  );

  // Invalid or same-index reorder is a no-op
  assert.deepEqual(
    engine.dispatch({ type: "reorderWorldClock", fromIndex: 1, toIndex: 1 }, t0 + 7000).effects,
    [],
  );
  assert.deepEqual(
    engine.dispatch({ type: "reorderWorldClock", fromIndex: -1, toIndex: 0 }, t0 + 7000).effects,
    [],
  );
  assert.deepEqual(
    engine.dispatch({ type: "reorderWorldClock", fromIndex: 0, toIndex: 99 }, t0 + 7000).effects,
    [],
  );

  // Remove middle city ("miami")
  const removeMiami = engine.dispatch({ type: "removeWorldClock", id: "miami" }, t0 + 8000);
  assert.deepEqual(
    removeMiami.snapshot.state.worldClocks.map((c) => c.id),
    ["tokyo", "new-york"],
  );
  assert.deepEqual(
    removeMiami.effects.map((e) => e.type),
    ["persistState"],
  );

  // Removing nonexistent id is a no-op
  assert.deepEqual(
    engine.dispatch({ type: "removeWorldClock", id: "unknown" }, t0 + 9000).effects,
    [],
  );
});

test("ClockEngine applies batched timezone offsets and schedules refreshes only on startup, city change, and DST/hourly boundaries", () => {
  const t0 = Date.UTC(2026, 2, 8, 6, 59, 55); // 5s before 07:00:00Z (US DST boundary)
  const engine = createClockEngine({ nowMs: t0 });

  // Hydrating saved cities triggers a single batched refreshTimezones effect
  const hydrated = engine.hydrateState(
    {
      schemaVersion: 1,
      worldClocks: [
        { id: "new-york", city: "New York", country: "United States", iana: "America/New_York", offsetMinutes: -300, abbr: "EST" },
        { id: "boston", city: "Boston", country: "United States", iana: "America/New_York", offsetMinutes: -300, abbr: "EST" },
        { id: "tokyo", city: "Tokyo", country: "Japan", iana: "Asia/Tokyo", offsetMinutes: 540, abbr: "JST" },
      ],
    },
    t0,
  );
  assert.equal(hydrated.effects.length, 1);
  assert.equal(hydrated.effects[0].type, "refreshTimezones");
  assert.deepEqual(hydrated.effects[0].ianas, ["America/New_York", "Asia/Tokyo"]);

  // Normal per-second ticks within the same boundary emit ZERO subprocess effects
  for (let s = 1; s <= 4; s++) {
    const tickRes = engine.tick(t0 + s * 1000);
    assert.deepEqual(tickRes.effects, []);
  }

  // Crossing 07:00:00Z emits exactly ONE batched refreshTimezones effect
  const boundaryTick = engine.tick(t0 + 5000);
  assert.equal(boundaryTick.effects.length, 1);
  assert.equal(boundaryTick.effects[0].type, "refreshTimezones");
  assert.deepEqual(boundaryTick.effects[0].ianas, ["America/New_York", "Asia/Tokyo"]);

  // Next second at 07:00:01Z emits ZERO effects
  assert.deepEqual(engine.tick(t0 + 6000).effects, []);

  // Applying updated DST offsets updates all cities sharing America/New_York and persists state
  const dstUpdate = engine.dispatch(
    {
      type: "applyTimezoneOffsets",
      offsets: {
        "America/New_York": { offsetMinutes: -240, abbr: "EDT" },
        "Asia/Tokyo": { offsetMinutes: 540, abbr: "JST" },
      },
    },
    t0 + 6100,
  );
  assert.equal(dstUpdate.snapshot.state.worldClocks[0].offsetMinutes, -240);
  assert.equal(dstUpdate.snapshot.state.worldClocks[0].abbr, "EDT");
  assert.equal(dstUpdate.snapshot.state.worldClocks[1].offsetMinutes, -240);
  assert.equal(dstUpdate.snapshot.state.worldClocks[1].abbr, "EDT");
  assert.equal(dstUpdate.snapshot.state.worldClocks[2].offsetMinutes, 540);
  assert.deepEqual(
    dstUpdate.effects.map((e) => e.type),
    ["persistState"],
  );

  // Re-applying identical offsets emits NO redundant persistState
  const unchanged = engine.dispatch(
    {
      type: "applyTimezoneOffsets",
      offsets: {
        "America/New_York": { offsetMinutes: -240, abbr: "EDT" },
        "Asia/Tokyo": { offsetMinutes: 540, abbr: "JST" },
      },
    },
    t0 + 6200,
  );
  assert.deepEqual(unchanged.effects, []);
});

test("buildBatchedTimezoneCommand constructs a safe single-process batched command and filters invalid IANA IDs", () => {
  const cmd = buildBatchedTimezoneCommand([
    "America/New_York",
    "Asia/Tokyo",
    "America/New_York",
    "../etc/passwd",
    "UTC; rm -rf /",
  ]);
  assert.equal(cmd[0], "sh");
  assert.equal(cmd[1], "-c");
  assert.equal(cmd[3], "_");
  assert.deepEqual(cmd.slice(4), ["America/New_York", "Asia/Tokyo"]);
});

test("hourly refresh probes the local zone even without saved cities", () => {
  const now = Date.UTC(2026, 2, 8, 6, 59, 59);
  const engine = createClockEngine({ nowMs: now });
  assert.deepEqual(engine.tick(now + 1000).effects, [{ type: "refreshTimezones", ianas: [] }]);
  assert.deepEqual(engine.tick(now + 2000).effects, []);
});

test("catalog entries expose offline coordinates and computeWorldClockDisplay includes lat/lon", () => {
  for (const entry of WORLD_CLOCK_CATALOG) {
    if (entry.id === "utc") {
      assert.equal(entry.lat, null);
      assert.equal(entry.lon, null);
      continue;
    }
    assert.ok(
      typeof entry.lat === "number" && entry.lat >= -60 && entry.lat <= 78,
      `Invalid lat for ${entry.id}: ${entry.lat}`,
    );
    assert.ok(
      typeof entry.lon === "number" && entry.lon >= -180 && entry.lon <= 180,
      `Invalid lon for ${entry.id}: ${entry.lon}`,
    );
  }

  // Distinct cities sharing an IANA zone resolve to their own coordinates
  const sf = findCityCoordinates("san-francisco", "America/Los_Angeles");
  const la = findCityCoordinates("los-angeles", "America/Los_Angeles");
  assert.ok(sf && la && Math.abs(sf.lat - la.lat) > 3);

  // Unknown id falls back to IANA zone lookup
  const byIana = findCityCoordinates(null, "Asia/Jerusalem");
  assert.ok(byIana && byIana.lat > 31 && byIana.lon > 34);

  // Display projection carries coordinates
  const display = computeWorldClockDisplay(
    {
      id: "tokyo",
      city: "Tokyo",
      country: "Japan",
      iana: "Asia/Tokyo",
      offsetMinutes: 540,
      abbr: "JST",
    },
    Date.UTC(2026, 5, 1, 12, 0, 0),
    0,
    true,
  );
  assert.ok(display.lat > 35 && display.lon > 139);
});
