import type { WorldClockCity } from "./types.mjs";
import { coordinatesForCity } from "./worldClock.mjs";

export const WEATHER_TTL_MS = 900_000;
export const WEATHER_RETRY_COOLDOWN_MS = 60_000;

export interface CityWeatherEntry { tempC: number; wCode: number; isDay: boolean; fetchedAtMs: number; }
export interface WeatherTransport {
  canFetch(): boolean;
  getProviders(): string[];
  sendRequest(params: { latitude: number; longitude: number; providers: string[] }, onResponse: (response: unknown) => void): string | number | null;
  cancelRequest(requestId: string | number): void;
  nowMs?(): number;
}
export interface WorldClockWeatherCoordinator {
  syncCities(cities: readonly WorldClockCity[], force?: boolean): void;
  invalidate(cities: readonly WorldClockCity[], refetch?: boolean): void;
  cancel(): void;
  getCache(): Record<string, CityWeatherEntry>;
}

const asObj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);

export function parseWeatherResponse(response: unknown, nowMs: number): CityWeatherEntry | null {
  const resp = asObj(response);
  if (!resp || resp["error"]) return null;
  const current = asObj(asObj(asObj(resp["result"])?.["forecast"])?.["current"]);
  const temp = current?.["temperature_2m"];
  if (typeof temp !== "number" || !isFinite(temp)) return null;
  const code = current!["weather_code"], isDay = current!["is_day"];
  return { tempC: Math.round(temp), wCode: typeof code === "number" && isFinite(code) ? code : 0, isDay: isDay != null ? Boolean(isDay) : true, fetchedAtMs: nowMs };
}

export function createWorldClockWeatherCoordinator(
  transport: WeatherTransport, onCacheChange: (cache: Record<string, CityWeatherEntry>) => void,
  options?: { ttlMs?: number; retryCooldownMs?: number },
): WorldClockWeatherCoordinator {
  const ttlMs = options?.ttlMs ?? WEATHER_TTL_MS, retryCooldownMs = options?.retryCooldownMs ?? WEATHER_RETRY_COOLDOWN_MS;
  const now = () => (transport.nowMs ? transport.nowMs() : Date.now());
  let cache: Record<string, CityWeatherEntry> = {}, failedUntil: Record<string, number> = {};
  let queue: { id: string; lat: number; lon: number }[] = [];
  let activeRequestId: string | number | null = null, activeCityId: string | null = null, serial = 0;

  const emitCache = () => onCacheChange({ ...cache });
  const cancel = () => {
    serial += 1; queue = []; activeCityId = null;
    if (activeRequestId !== null) { const id = activeRequestId; activeRequestId = null; transport.cancelRequest(id); }
  };

  const drain = () => {
    if (!transport.canFetch()) { queue = []; activeRequestId = null; activeCityId = null; return; }
    while (activeRequestId === null && queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      const token = ++serial;
      let settledSync = false;
      activeCityId = item.id;
      const reqId = transport.sendRequest({ latitude: item.lat, longitude: item.lon, providers: transport.getProviders() }, (response) => {
        if (token !== serial) return;
        settledSync = true; activeRequestId = null; activeCityId = null;
        const ts = now(), entry = parseWeatherResponse(response, ts);
        if (entry) { delete failedUntil[item.id]; cache = { ...cache, [item.id]: entry }; emitCache(); }
        else if (retryCooldownMs > 0) failedUntil[item.id] = ts + retryCooldownMs;
        drain();
      });
      if (!settledSync) {
        activeRequestId = reqId ?? null;
        if (activeRequestId === null) { activeCityId = null; if (retryCooldownMs > 0) failedUntil[item.id] = now() + retryCooldownMs; }
      }
    }
  };

  const syncCities = (cities: readonly WorldClockCity[], force = false) => {
    const list = Array.isArray(cities) ? cities : [];
    const activeIds = new Set(list.map((c) => c?.id).filter((id): id is string => typeof id === "string" && id.length > 0));
    const nextCache: Record<string, CityWeatherEntry> = {};
    let pruned = false;
    for (const key of Object.keys(cache)) {
      if (cache[key] && activeIds.has(key)) nextCache[key] = cache[key]!;
      else pruned = true;
    }
    if (pruned) { cache = nextCache; emitCache(); }
    for (const key of Object.keys(failedUntil)) if (!activeIds.has(key)) delete failedUntil[key];
    queue = queue.filter((q) => activeIds.has(q.id));
    if (!transport.canFetch()) return;
    if (force) { failedUntil = {}; cancel(); }

    const ts = now(), queued = new Set(queue.map((i) => i.id));
    if (activeCityId) queued.add(activeCityId);
    for (const city of list) {
      if (!city?.id || queued.has(city.id)) continue;
      if (!force && cache[city.id] && ts - cache[city.id]!.fetchedAtMs < ttlMs) continue;
      if (!force && failedUntil[city.id] !== undefined && ts < failedUntil[city.id]!) continue;
      const coords = coordinatesForCity(city);
      if (!coords) continue;
      queue.push({ id: city.id, lat: coords.lat, lon: coords.lon });
      queued.add(city.id);
    }
    if (activeRequestId === null && queue.length > 0) drain();
  };

  const invalidate = (cities: readonly WorldClockCity[], refetch = false) => {
    failedUntil = {}; cancel();
    if (Object.keys(cache).length > 0) { cache = {}; emitCache(); }
    if (refetch) syncCities(cities, true);
  };
  return { syncCities, invalidate, cancel, getCache: () => ({ ...cache }) };
}
