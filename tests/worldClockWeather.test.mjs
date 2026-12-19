import test from "node:test";
import assert from "node:assert/strict";
import { createWorldClockWeatherCoordinator, parseWeatherResponse } from "../engine/worldClockWeather.mjs";

const TOKYO = { id: "tokyo", city: "Tokyo", country: "Japan", iana: "Asia/Tokyo", offsetMinutes: 540, abbr: "JST" };
const LONDON = { id: "london", city: "London", country: "UK", iana: "Europe/London", offsetMinutes: 0, abbr: "GMT" };
const UTC_CITY = { id: "utc", city: "UTC", country: "", iana: "UTC", offsetMinutes: 0, abbr: "UTC" };

function createFakeTransport(startMs = 1_000_000) {
  let now = startMs;
  let enabled = true;
  let seq = 0;
  const requests = [];
  const cancelled = [];
  return {
    requests,
    cancelled,
    setNow: (ms) => { now = ms; },
    setEnabled: (v) => { enabled = v; },
    transport: {
      canFetch: () => enabled,
      getProviders: () => ["open-meteo"],
      nowMs: () => now,
      sendRequest(params, onResponse) {
        const id = ++seq;
        requests.push({ id, params, respond: onResponse });
        return id;
      },
      cancelRequest: (id) => cancelled.push(id),
    },
  };
}

const okResp = (temp, code = 0, isDay = 1) => ({
  result: { forecast: { current: { temperature_2m: temp, weather_code: code, is_day: isDay } } },
});

test("weather coordinator drains serially, deduplicates in-flight cities, caches within TTL, and skips coord-less cities", () => {
  const fake = createFakeTransport(1_000_000);
  const snapshots = [];
  const coord = createWorldClockWeatherCoordinator(fake.transport, (c) => snapshots.push(c), { ttlMs: 60_000 });

  // Syncing Tokyo, London, and UTC (no coords): only Tokyo starts first (serial queue)
  coord.syncCities([TOKYO, LONDON, UTC_CITY]);
  assert.equal(fake.requests.length, 1);
  assert.ok(fake.requests[0].params.latitude > 35);

  // Calling syncCities again while Tokyo is in-flight does not duplicate Tokyo or London
  coord.syncCities([TOKYO, LONDON]);
  assert.equal(fake.requests.length, 1);

  // Tokyo responds -> cache updates & London starts automatically
  fake.requests[0].respond(okResp(11.4, 2, 1));
  assert.equal(coord.getCache().tokyo.tempC, 11);
  assert.equal(fake.requests.length, 2);

  // London responds -> both cached; syncing within TTL makes zero new requests
  fake.requests[1].respond(okResp(6.6, 61, 0));
  assert.equal(coord.getCache().london.tempC, 7);
  assert.equal(coord.getCache().london.isDay, false);
  fake.setNow(1_030_000);
  coord.syncCities([TOKYO, LONDON]);
  assert.equal(fake.requests.length, 2);

  // Past TTL -> re-enqueues stale cities
  fake.setNow(1_070_000);
  coord.syncCities([TOKYO, LONDON]);
  assert.equal(fake.requests.length, 3);
});

test("weather coordinator prunes removed cities, ignores stale responses on cancel/invalidate, and handles malformed payloads", () => {
  const fake = createFakeTransport(2_000_000);
  const coord = createWorldClockWeatherCoordinator(fake.transport, () => {});

  assert.equal(parseWeatherResponse({ error: "boom" }, 1000), null);
  assert.equal(parseWeatherResponse({ result: { forecast: { current: {} } } }, 1000), null);

  coord.syncCities([TOKYO, LONDON]);
  fake.requests[0].respond(okResp(12));
  assert.equal(fake.requests.length, 2); // London now in-flight

  // Provider change invalidates cache, cancels in-flight London request, and ignores its late response
  coord.invalidate([TOKYO, LONDON], true);
  assert.deepEqual(fake.cancelled, [2]);
  assert.deepEqual(coord.getCache(), {});
  fake.requests[1].respond(okResp(99)); // stale response ignored!
  assert.deepEqual(coord.getCache(), {});

  // Malformed response for Tokyo does not crash and still advances queue to London
  fake.requests[2].respond({ error: "timeout" });
  assert.equal(fake.requests.length, 4);
  fake.requests[3].respond(okResp(8));
  assert.equal(coord.getCache().london.tempC, 8);

  // Pruning removed cities works even when fetching is disabled
  fake.setEnabled(false);
  coord.syncCities([TOKYO]);
  assert.equal(coord.getCache().london, undefined);
});

test("weather coordinator applies retry backoff after failed fetches until cooldown expires or forced", () => {
  const fake = createFakeTransport(3_000_000);
  const coord = createWorldClockWeatherCoordinator(fake.transport, () => {}, { ttlMs: 300_000, retryCooldownMs: 60_000 });

  coord.syncCities([TOKYO]);
  assert.equal(fake.requests.length, 1);
  fake.requests[0].respond({ error: "offline" });

  // Syncing again within cooldown does not hammer the weather backend
  fake.setNow(3_030_000);
  coord.syncCities([TOKYO]);
  assert.equal(fake.requests.length, 1);

  // Forced refresh bypasses backoff immediately
  coord.syncCities([TOKYO], true);
  assert.equal(fake.requests.length, 2);
  fake.requests[1].respond({ error: "still offline" });

  // Still suppressed before cooldown expires
  fake.setNow(3_089_999);
  coord.syncCities([TOKYO]);
  assert.equal(fake.requests.length, 2);

  // Once cooldown expires, retries automatically and clears backoff on success
  fake.setNow(3_090_000);
  coord.syncCities([TOKYO]);
  assert.equal(fake.requests.length, 3);
  fake.requests[2].respond(okResp(15));
  assert.equal(coord.getCache().tokyo.tempC, 15);
});
