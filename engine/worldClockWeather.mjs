import { findCityCoordinates } from "./worldClock.mjs";
export const WEATHER_TTL_MS = 900000;
export const WEATHER_RETRY_COOLDOWN_MS = 60000;
export function parseWeatherResponse(response, nowMs) {
    if (!response || typeof response !== "object")
        return null;
    const resp = response;
    if (resp["error"])
        return null;
    const result = resp["result"];
    if (!result || typeof result !== "object")
        return null;
    const forecast = result["forecast"];
    if (!forecast || typeof forecast !== "object")
        return null;
    const cur = forecast["current"];
    if (!cur || typeof cur !== "object")
        return null;
    const current = cur;
    const temp = current["temperature_2m"];
    if (typeof temp !== "number" || !isFinite(temp))
        return null;
    const code = current["weather_code"];
    const isDay = current["is_day"];
    return {
        tempC: Math.round(temp),
        wCode: typeof code === "number" && isFinite(code) ? code : 0,
        isDay: isDay != null ? Boolean(isDay) : true,
        fetchedAtMs: nowMs,
    };
}
export function createWorldClockWeatherCoordinator(transport, onCacheChange, options) {
    var _a, _b;
    const ttlMs = (_a = options === null || options === void 0 ? void 0 : options.ttlMs) !== null && _a !== void 0 ? _a : WEATHER_TTL_MS;
    const retryCooldownMs = (_b = options === null || options === void 0 ? void 0 : options.retryCooldownMs) !== null && _b !== void 0 ? _b : WEATHER_RETRY_COOLDOWN_MS;
    const now = () => (transport.nowMs ? transport.nowMs() : Date.now());
    let cache = {};
    let failedUntil = {};
    let queue = [];
    let activeRequestId = null;
    let activeCityId = null;
    let serial = 0;
    const emitCache = () => {
        onCacheChange(Object.assign({}, cache));
    };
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
            let settledSynchronously = false;
            activeCityId = item.id;
            const reqId = transport.sendRequest({ latitude: item.lat, longitude: item.lon, providers: transport.getProviders() }, (response) => {
                if (token !== serial)
                    return;
                settledSynchronously = true;
                activeRequestId = null;
                activeCityId = null;
                const ts = now();
                const entry = parseWeatherResponse(response, ts);
                if (entry) {
                    delete failedUntil[item.id];
                    cache = Object.assign(Object.assign({}, cache), { [item.id]: entry });
                    emitCache();
                }
                else if (retryCooldownMs > 0) {
                    failedUntil[item.id] = ts + retryCooldownMs;
                }
                drain();
            });
            if (!settledSynchronously) {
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
        // Always prune removed cities from cache & queue
        const nextCache = {};
        let pruned = false;
        for (const key of Object.keys(cache)) {
            const entry = cache[key];
            if (entry && activeIds.has(key))
                nextCache[key] = entry;
            else
                pruned = true;
        }
        if (pruned) {
            cache = nextCache;
            emitCache();
        }
        for (const key of Object.keys(failedUntil)) {
            if (!activeIds.has(key))
                delete failedUntil[key];
        }
        queue = queue.filter((q) => activeIds.has(q.id));
        if (!transport.canFetch())
            return;
        if (force) {
            failedUntil = {};
            cancel();
        }
        const ts = now();
        const queued = new Set(queue.map((item) => item.id));
        if (activeCityId)
            queued.add(activeCityId);
        for (const city of list) {
            if (!(city === null || city === void 0 ? void 0 : city.id) || queued.has(city.id))
                continue;
            const cached = cache[city.id];
            if (!force && cached && ts - cached.fetchedAtMs < ttlMs)
                continue;
            const backoffUntil = failedUntil[city.id];
            if (!force && backoffUntil !== undefined && ts < backoffUntil)
                continue;
            const coords = findCityCoordinates(city.id, city.iana);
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
    return {
        syncCities,
        invalidate,
        cancel,
        getCache: () => (Object.assign({}, cache)),
    };
}
