import { coordinatesForCity } from "./worldClock.mjs";
export const WEATHER_TTL_MS = 900000;
export const WEATHER_RETRY_COOLDOWN_MS = 60000;
const asObj = (v) => (v && typeof v === "object" ? v : null);
export function parseWeatherResponse(response, nowMs) {
    var _a, _b;
    const resp = asObj(response);
    if (!resp || resp["error"])
        return null;
    const current = asObj((_b = asObj((_a = asObj(resp["result"])) === null || _a === void 0 ? void 0 : _a["forecast"])) === null || _b === void 0 ? void 0 : _b["current"]);
    const temp = current === null || current === void 0 ? void 0 : current["temperature_2m"];
    if (typeof temp !== "number" || !isFinite(temp))
        return null;
    const code = current["weather_code"], isDay = current["is_day"];
    return { tempC: Math.round(temp), wCode: typeof code === "number" && isFinite(code) ? code : 0, isDay: isDay != null ? Boolean(isDay) : true, fetchedAtMs: nowMs };
}
export function createWorldClockWeatherCoordinator(transport, onCacheChange, options) {
    var _a, _b;
    const ttlMs = (_a = options === null || options === void 0 ? void 0 : options.ttlMs) !== null && _a !== void 0 ? _a : WEATHER_TTL_MS, retryCooldownMs = (_b = options === null || options === void 0 ? void 0 : options.retryCooldownMs) !== null && _b !== void 0 ? _b : WEATHER_RETRY_COOLDOWN_MS;
    const now = () => (transport.nowMs ? transport.nowMs() : Date.now());
    let cache = {}, failedUntil = {};
    let queue = [];
    let activeRequestId = null, activeCityId = null, serial = 0;
    const emitCache = () => onCacheChange(Object.assign({}, cache));
    const cancel = () => {
        serial += 1;
        queue = [];
        activeCityId = null;
        if (activeRequestId !== null) {
            const id = activeRequestId;
            activeRequestId = null;
            transport.cancelRequest(id);
        }
    };
    const drain = () => {
        if (!transport.canFetch()) {
            queue = [];
            activeRequestId = null;
            activeCityId = null;
            return;
        }
        while (activeRequestId === null && queue.length > 0) {
            const item = queue.shift();
            if (!item)
                break;
            const token = ++serial;
            let settledSync = false;
            activeCityId = item.id;
            const reqId = transport.sendRequest({ latitude: item.lat, longitude: item.lon, providers: transport.getProviders() }, (response) => {
                if (token !== serial)
                    return;
                settledSync = true;
                activeRequestId = null;
                activeCityId = null;
                const ts = now(), entry = parseWeatherResponse(response, ts);
                if (entry) {
                    delete failedUntil[item.id];
                    cache = Object.assign(Object.assign({}, cache), { [item.id]: entry });
                    emitCache();
                }
                else if (retryCooldownMs > 0)
                    failedUntil[item.id] = ts + retryCooldownMs;
                drain();
            });
            if (!settledSync) {
                activeRequestId = reqId !== null && reqId !== void 0 ? reqId : null;
                if (activeRequestId === null) {
                    activeCityId = null;
                    if (retryCooldownMs > 0)
                        failedUntil[item.id] = now() + retryCooldownMs;
                }
            }
        }
    };
    const syncCities = (cities, force = false) => {
        const list = Array.isArray(cities) ? cities : [];
        const activeIds = new Set(list.map((c) => c === null || c === void 0 ? void 0 : c.id).filter((id) => typeof id === "string" && id.length > 0));
        const nextCache = {};
        let pruned = false;
        for (const key of Object.keys(cache)) {
            if (cache[key] && activeIds.has(key))
                nextCache[key] = cache[key];
            else
                pruned = true;
        }
        if (pruned) {
            cache = nextCache;
            emitCache();
        }
        for (const key of Object.keys(failedUntil))
            if (!activeIds.has(key))
                delete failedUntil[key];
        queue = queue.filter((q) => activeIds.has(q.id));
        if (!transport.canFetch())
            return;
        if (force) {
            failedUntil = {};
            cancel();
        }
        const ts = now(), queued = new Set(queue.map((i) => i.id));
        if (activeCityId)
            queued.add(activeCityId);
        for (const city of list) {
            if (!(city === null || city === void 0 ? void 0 : city.id) || queued.has(city.id))
                continue;
            if (!force && cache[city.id] && ts - cache[city.id].fetchedAtMs < ttlMs)
                continue;
            if (!force && failedUntil[city.id] !== undefined && ts < failedUntil[city.id])
                continue;
            const coords = coordinatesForCity(city);
            if (!coords)
                continue;
            queue.push({ id: city.id, lat: coords.lat, lon: coords.lon });
            queued.add(city.id);
        }
        if (activeRequestId === null && queue.length > 0)
            drain();
    };
    const invalidate = (cities, refetch = false) => {
        failedUntil = {};
        cancel();
        if (Object.keys(cache).length > 0) {
            cache = {};
            emitCache();
        }
        if (refetch)
            syncCities(cities, true);
    };
    return { syncCities, invalidate, cancel, getCache: () => (Object.assign({}, cache)) };
}
