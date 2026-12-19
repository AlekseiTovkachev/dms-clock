import type { WorldClockCity } from "./types.mjs";
import { findCityCoordinates } from "./worldClock.mjs";

export const WEATHER_TTL_MS = 900_000;
export const WEATHER_RETRY_COOLDOWN_MS = 60_000;

export interface CityWeatherEntry {
  tempC: number;
  wCode: number;
  isDay: boolean;
  fetchedAtMs: number;
}

export interface WeatherTransport {
  canFetch(): boolean;
  getProviders(): string[];
  sendRequest(
    params: { latitude: number; longitude: number; providers: string[] },
    onResponse: (response: unknown) => void,
  ): string | number | null;
  cancelRequest(requestId: string | number): void;
  nowMs?(): number;
}

export interface WorldClockWeatherCoordinator {
  syncCities(cities: readonly WorldClockCity[], force?: boolean): void;
  invalidate(cities: readonly WorldClockCity[], refetch?: boolean): void;
  cancel(): void;
  getCache(): Record<string, CityWeatherEntry>;
}

interface QueuedCity {
  id: string;
  lat: number;
  lon: number;
}

export function parseWeatherResponse(response: unknown, nowMs: number): CityWeatherEntry | null {
  if (!response || typeof response !== "object") return null;
  const resp = response as Record<string, unknown>;
  if (resp["error"]) return null;
  const result = resp["result"];
  if (!result || typeof result !== "object") return null;
  const forecast = (result as Record<string, unknown>)["forecast"];
  if (!forecast || typeof forecast !== "object") return null;
  const cur = (forecast as Record<string, unknown>)["current"];
  if (!cur || typeof cur !== "object") return null;
  const current = cur as Record<string, unknown>;
  const temp = current["temperature_2m"];
  if (typeof temp !== "number" || !isFinite(temp)) return null;
  const code = current["weather_code"];
  const isDay = current["is_day"];
  return {
    tempC: Math.round(temp),
    wCode: typeof code === "number" && isFinite(code) ? code : 0,
    isDay: isDay != null ? Boolean(isDay) : true,
    fetchedAtMs: nowMs,
  };
}

export function createWorldClockWeatherCoordinator(
  transport: WeatherTransport,
  onCacheChange: (cache: Record<string, CityWeatherEntry>) => void,
  options?: { ttlMs?: number; retryCooldownMs?: number },
): WorldClockWeatherCoordinator {
  const ttlMs = options?.ttlMs ?? WEATHER_TTL_MS;
  const retryCooldownMs = options?.retryCooldownMs ?? WEATHER_RETRY_COOLDOWN_MS;
  const now = (): number => (transport.nowMs ? transport.nowMs() : Date.now());

  let cache: Record<string, CityWeatherEntry> = {};
  let failedUntil: Record<string, number> = {};
  let queue: QueuedCity[] = [];
  let activeRequestId: string | number | null = null;
  let activeCityId: string | null = null;
  let serial = 0;

  const emitCache = (): void => {
    onCacheChange({ ...cache });
  };

  const cancel = (): void => {
    serial += 1;
    queue = [];
    activeCityId = null;
    if (activeRequestId !== null) {
      const id = activeRequestId;
      activeRequestId = null;
      transport.cancelRequest(id);
    }
  };

  const drain = (): void => {
    if (!transport.canFetch()) {
      queue = [];
      activeRequestId = null;
      activeCityId = null;
      return;
    }
    while (activeRequestId === null && queue.length > 0) {
      const item = queue.shift();
      if (!item) break;
      const token = ++serial;
      let settledSynchronously = false;
      activeCityId = item.id;
      const reqId = transport.sendRequest(
        { latitude: item.lat, longitude: item.lon, providers: transport.getProviders() },
        (response) => {
          if (token !== serial) return;
          settledSynchronously = true;
          activeRequestId = null;
          activeCityId = null;
          const ts = now();
          const entry = parseWeatherResponse(response, ts);
          if (entry) {
            delete failedUntil[item.id];
            cache = { ...cache, [item.id]: entry };
            emitCache();
          } else if (retryCooldownMs > 0) {
            failedUntil[item.id] = ts + retryCooldownMs;
          }
          drain();
        },
      );
      if (!settledSynchronously) {
        activeRequestId = reqId ?? null;
        if (activeRequestId === null) {
          activeCityId = null;
          if (retryCooldownMs > 0) failedUntil[item.id] = now() + retryCooldownMs;
        }
      }
    }
  };

  const syncCities = (cities: readonly WorldClockCity[], force = false): void => {
    const list = Array.isArray(cities) ? cities : [];
    const activeIds = new Set(list.map((c) => c?.id).filter((id): id is string => typeof id === "string" && id.length > 0));

    // Always prune removed cities from cache & queue
    const nextCache: Record<string, CityWeatherEntry> = {};
    let pruned = false;
    for (const key of Object.keys(cache)) {
      const entry = cache[key];
      if (entry && activeIds.has(key)) nextCache[key] = entry;
      else pruned = true;
    }
    if (pruned) {
      cache = nextCache;
      emitCache();
    }
    for (const key of Object.keys(failedUntil)) {
      if (!activeIds.has(key)) delete failedUntil[key];
    }
    queue = queue.filter((q) => activeIds.has(q.id));

    if (!transport.canFetch()) return;

    if (force) {
      failedUntil = {};
      cancel();
    }
    const ts = now();
    const queued = new Set(queue.map((item) => item.id));
    if (activeCityId) queued.add(activeCityId);

    for (const city of list) {
      if (!city?.id || queued.has(city.id)) continue;
      const cached = cache[city.id];
      if (!force && cached && ts - cached.fetchedAtMs < ttlMs) continue;
      const backoffUntil = failedUntil[city.id];
      if (!force && backoffUntil !== undefined && ts < backoffUntil) continue;
      const coords = findCityCoordinates(city.id, city.iana);
      if (!coords) continue;
      queue.push({ id: city.id, lat: coords.lat, lon: coords.lon });
      queued.add(city.id);
    }

    if (activeRequestId === null && queue.length > 0) drain();
  };

  const invalidate = (cities: readonly WorldClockCity[], refetch = false): void => {
    failedUntil = {};
    cancel();
    if (Object.keys(cache).length > 0) {
      cache = {};
      emitCache();
    }
    if (refetch) syncCities(cities, true);
  };

  return {
    syncCities,
    invalidate,
    cancel,
    getCache: () => ({ ...cache }),
  };
}
