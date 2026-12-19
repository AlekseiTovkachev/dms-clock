import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createClockEngine } from "../engine/engine.mjs";
import { createPlaceSearch } from "../engine/places.mjs";
import { parseCityQuery, worldResults } from "../engine/worldLauncher.mjs";
import { coordinatesForCity, isValidIanaTimezone } from "../engine/worldClock.mjs";

const read = () => readFileSync(new URL("../data/places.tsv", import.meta.url), "utf8");
const places = createPlaceSearch(read);
const query = text => parseCityQuery(text, places);

test("place data is sorted for binary search and has valid coordinates and zones", () => {
  let last = "";
  const cities = new Set(), airports = new Set();
  for (const row of read().trim().split("\n")) {
    const [key, id, name, , country, zone, offset, lat, lon] = row.split("\t");
    assert.ok(key >= last && id && name && country && isValidIanaTimezone(zone), row);
    assert.ok(Math.abs(+offset) <= 840 && Math.abs(+lat) <= 90 && Math.abs(+lon) <= 180, row);
    if (key.startsWith("@")) {
      assert.equal(id, "iata-" + key.slice(1).toUpperCase());
      assert.ok(!airports.has(id));
      airports.add(id);
    } else cities.add(id);
    last = key;
  }
  assert.ok(cities.size > 30000 && airports.size > 8000);
});

test("bare searches and empty picker do not load the extended index", () => {
  let reads = 0;
  const lazy = createPlaceSearch(() => { reads++; return read(); });
  for (const term of ["JFK", "Haifa", "firefox", "timer", "time tracker"])
    assert.equal(parseCityQuery(term, lazy), null);
  assert.equal(parseCityQuery("Tokyo", lazy).cities[0].id, "tokyo");
  assert.equal(lazy.search("", 1)[0].id, "new-york");
  assert.equal(reads, 0);
  assert.equal(lazy.search("haif", 1)[0].city, "Haifa");
  assert.equal(lazy.search("lhr", 5)[0].iana, "Europe/London");
  assert.equal(reads, 1);
});

test("cities and airports share explicit queries, preserve aliases and qualify ambiguous places", () => {
  assert.equal(query("time in Haifa").cities[0].iana, "Asia/Jerusalem");
  assert.equal(query("time in nyc").cities[0].id, "new-york");
  assert.equal(query("what time is it in jFk?").cities[0].iana, "America/New_York");
  const [heathrow] = worldResults(query("time in lhr"), { "Europe/London": { offsetMinutes: 0 } }, {}, 0, true, s => s);
  assert.equal(heathrow.name, "LHR, United Kingdom · 00:00");
  assert.match(heathrow.comment, /Heathrow/);
  assert.equal(query("time in QQQ").kind, "hint");
  assert.equal(query("time in Sao Jose dos Campos").cities[0].city, "São José dos Campos");
  assert.ok(query("time in London").cities.some(c => c.country === "Ontario, Canada"));
  assert.equal(query("time in London Canada").cities[0].iana, "America/Toronto");
  assert.equal(query("time difference Springfield Tokyo").pairs.length, query("time in Springfield").cities.length);
  assert.equal(query("time difference Springfield, Illinois Tokyo").cities[0].iana, "America/Chicago");
  assert.equal(query("time difference London England Tokyo").cities[0].id, "london");
  assert.deepEqual(query("time difference TLV JFK").cities.map(c => c.iana), ["Asia/Jerusalem", "America/New_York"]);
});

test("airport comparisons use resolved offsets on each side of a DST change", () => {
  const pair = query("time difference JFK KTM");
  const compare = (hour, east) => worldResults(pair, {
    "America/New_York": { offsetMinutes: east }, "Asia/Kathmandu": { offsetMinutes: 345 },
  }, {}, Date.UTC(2026, 2, 8, hour), true, s => s)[0];
  assert.match(compare(6, -300).name, /JFK → KTM · \+10h 45m/);
  assert.match(compare(7, -240).name, /JFK → KTM · \+9h 45m/);
});

test("saved cities and airport coordinates survive restart alongside legacy clocks", () => {
  const nowMs = Date.UTC(2026, 2, 1);
  const engine = createClockEngine({ nowMs });
  engine.dispatch({ type: "addWorldClock", catalogId: "new-york" }, nowMs);
  for (const name of ["JFK", "Haifa", "Springfield Illinois", "Springfield Missouri", "Haifa"])
    engine.dispatch({ type: "addWorldClock", city: places.exact(name)[0] }, nowMs);
  const restored = createClockEngine({ nowMs, rawState: JSON.parse(JSON.stringify(engine.serializeState())) });
  const cities = restored.serializeState().worldClocks;
  assert.equal(cities.length, 5);
  assert.equal(cities[0].id, "new-york");
  assert.equal(cities[1].id, "iata-JFK");
  assert.ok(Math.abs(coordinatesForCity(cities[1]).lat - 40.64) < .01);
  const haifa = restored.getSurfaceProjection(nowMs, true).worldClocks[2];
  assert.ok(Math.abs(haifa.lat - 32.81) < .01);
  assert.equal(haifa.resolvedOffsetMinutes, 120);
});

test("Haifa to Brest shows both countries and their own local times and offsets", () => {
  const lookup = query("time difference haifa brest");
  const now = Date.UTC(2026, 0, 1, 12);
  const offsets = {
    "Asia/Jerusalem": { offsetMinutes: 120 },
    "Europe/Minsk": { offsetMinutes: 180 },
    "Europe/Paris": { offsetMinutes: 60 },
  };
  const render = lookup => worldResults(lookup, offsets, {}, now, true, s => s);
  const rows = render(lookup);
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].id, rows[1].id);
  assert.match(rows.find(r => r.name === "Haifa → Brest, Belarus · +1h").comment, /14:00.*15:00/);
  assert.match(rows.find(r => r.name === "Haifa → Brest, Brittany, France · -1h").comment, /14:00.*13:00/);
  assert.equal(render(query("time difference Haifa Brest France")).length, 1);
  assert.equal(render(query("time difference Brest Brest")).length, 4);
  assert.equal(worldResults(lookup, { ...offsets, "Europe/Minsk": null }, {}, now, true, s => s).length, 1);
});

test("featured and extended cities with the same name and zone can both be saved", () => {
  const engine = createClockEngine({ nowMs: 1000 });
  const cities = places.exact("Austin");
  const minnesota = cities.find(c => c.country.includes("Minnesota"));
  assert.ok(minnesota);
  engine.dispatch({ type: "addWorldClock", catalogId: "austin" }, 1000);
  for (let i = 0; i < 2; i++) engine.dispatch({ type: "addWorldClock", city: minnesota }, 1000);
  assert.deepEqual(engine.serializeState().worldClocks.map(c => c.id), ["austin", minnesota.id]);
});

test("featured city qualifiers and airport countries are available in comparisons", () => {
  const pair = query("time difference New York United States Tokyo");
  assert.deepEqual(pair.cities.map(c => c.id), ["new-york", "tokyo"]);
  const [result] = worldResults(query("time difference TLV JFK"), {
    "Asia/Jerusalem": { offsetMinutes: 120 }, "America/New_York": { offsetMinutes: -300 },
  }, {}, 0, true, s => s);
  assert.match(result.comment, /Israel.*United States/);
});
