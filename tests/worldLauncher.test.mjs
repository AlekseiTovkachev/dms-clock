import test from "node:test";
import assert from "node:assert/strict";
import { parseCityQuery, worldResults } from "../engine/worldLauncher.mjs";

const identity = text => text;
const ids = query => parseCityQuery(query).cities.map(c => c.id);

test("city queries match whole city names, explicit phrases, aliases and bounded suggestions", () => {
  assert.deepEqual(ids("Tokyo"), ["tokyo"]);
  assert.deepEqual(ids(" WHAT time IS it in   New York? "), ["new-york"]);
  assert.deepEqual(ids("time in nyc"), ["new-york"]);
  assert.deepEqual(ids("time in New York"), ["new-york"]);
  assert.deepEqual(ids("time in San").slice(0, 2), ["san-francisco", "san-diego"]);
  assert.equal(ids("time in San").length, 5);
  for (const query of ["firefox", "time tracker", "new", "timer 20m", "alarm 07:30", "IST", ""])
    assert.equal(parseCityQuery(query), null);
  for (const query of ["time in", "time in nowhereville", "time difference Tokyo", "time difference Atlantis Tokyo"])
    assert.equal(parseCityQuery(query).kind, "hint");
});

test("comparisons retain all matching pairs of catalog names or aliases", () => {
  assert.deepEqual(ids("time difference New York New Delhi"), ["new-york", "new-delhi"]);
  assert.deepEqual(ids("TIME DIFFERENCE NYC Los Angeles"), ["new-york", "los-angeles"]);
  assert.ok(parseCityQuery("time difference IST Tokyo").pairs.length > 1);
  assert.equal(parseCityQuery("time difference Lon Tok").kind, "hint");
});

test("city results use resolved offsets, display preferences and only matching cached weather", () => {
  const query = parseCityQuery("time in NYC");
  const now = Date.UTC(2026, 6, 1, 17, 30);
  const offsets = { "America/New_York": { offsetMinutes: -240, abbr: "EDT" } };
  const weather = { "new-york": { temp: "82°F", icon: "sunny" } };
  const [city] = worldResults(query, offsets, weather, now, false, identity);
  assert.match(city.name, /New York, United States · 1:30 PM/);
  assert.match(city.comment, /82°F/);
  assert.equal(city.icon, "material:sunny");
  const [dry] = worldResults(query, offsets, {}, now, true, identity);
  assert.match(dry.name, /13:30/);
  assert.ok(!dry.comment.includes("°"));
  assert.deepEqual(worldResults(query, {}, weather, now, true, identity), []);
});

test("compare both clocks at one instant across DST, fractional offsets and date boundaries", () => {
  const lookup = parseCityQuery("time difference New York Kathmandu");
  const compare = (now, east) => worldResults(lookup, {
    "America/New_York": { offsetMinutes: east },
    "Asia/Kathmandu": { offsetMinutes: 345 },
  }, {}, now, true, identity)[0];
  const before = compare(Date.UTC(2026, 2, 8, 6, 59), -300);
  const after = compare(Date.UTC(2026, 2, 8, 7), -240);
  assert.match(before.name, /\+10h 45m/);
  assert.match(after.name, /\+9h 45m/);
  assert.match(before.comment, /01:59.*12:44/);
  assert.match(after.comment, /03:00.*12:45/);
  const midnight = compare(Date.UTC(2026, 2, 8, 0), -300);
  assert.match(midnight.comment, /19:00.*05:45/);
  assert.match(midnight.comment, /Yesterday|Tomorrow/);
  const equal = worldResults(parseCityQuery("time difference Tokyo Osaka"),
    { "Asia/Tokyo": { offsetMinutes: 540 } }, {}, 0, true, identity);
  assert.match(equal[0].name, /Same time/);
  assert.deepEqual(worldResults(lookup, {}, {}, 0, true, identity), []);
});
