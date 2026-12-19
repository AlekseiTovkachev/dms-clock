import { computeWorldClockDisplay, exactCatalogCities, formatRelativeOffset, getLocalOffsetMinutes, searchWorldClockCatalog, } from "./worldClock.mjs";
function comparison(text, exact) {
    const parts = text.split(" ");
    const cities = new Map();
    const pairs = new Map();
    for (let i = 1; i < parts.length; i++) {
        const left = exact(parts.slice(0, i).join(" "));
        if (!left.length)
            continue;
        const right = exact(parts.slice(i).join(" "));
        for (const a of left)
            for (const b of right) {
                cities.set(a.id, a);
                cities.set(b.id, b);
                pairs.set(a.id + ":" + b.id, [a.id, b.id]);
            }
    }
    if (!pairs.size)
        return { kind: "hint", message: "Enter two places, for example time difference TLV JFK" };
    return { kind: "difference", cities: [...cities.values()], pairs: [...pairs.values()] };
}
export function parseCityQuery(query, places) {
    var _a, _b;
    const text = query.trim().replace(/\s+/g, " ").replace(/\s*\?$/, "");
    if (!text || text.length > 128)
        return null;
    const difference = /^time difference(?: (.*))?$/i.exec(text);
    if (difference)
        return comparison((_a = difference[1]) !== null && _a !== void 0 ? _a : "", (_b = places === null || places === void 0 ? void 0 : places.exact) !== null && _b !== void 0 ? _b : exactCatalogCities);
    const phrase = /^(?:what time is it |time )in(?: (.*))?$/i.exec(text);
    const name = phrase ? phrase[1] : text;
    if (!name)
        return { kind: "hint", message: "Try time in New York" };
    // Bare launcher queries stay restricted to the small curated list.
    const exact = phrase && places ? places.exact(name) : exactCatalogCities(name, !!phrase);
    if (exact.length)
        return { kind: "cities", cities: exact };
    if (!phrase)
        return null;
    const cities = places ? places.search(name, 5) : searchWorldClockCatalog(name, { limit: 5 });
    return cities.length ? { kind: "cities", cities } : { kind: "hint", message: "City not found" };
}
export function worldResults(lookup, offsets, weather, now, use24Hour, tr) {
    const local = getLocalOffsetMinutes(now);
    const clocks = lookup.cities.map(city => {
        const zone = offsets[city.iana];
        return zone ? computeWorldClockDisplay(Object.assign(Object.assign({}, city), zone), now, local, use24Hour, tr) : null;
    });
    const short = (c) => c.id.startsWith("iata-") ? c.id.slice(5) : c.city;
    if (lookup.kind === "difference") {
        const byId = new Map(clocks.filter(c => c !== null).map(c => [c.id, c]));
        // Qualify only repeated names, keeping the other side and the offset easy to scan.
        const labels = new Map();
        for (const city of lookup.cities) {
            const name = short(city);
            const repeated = lookup.cities.some(other => other.id !== city.id && short(other) === name);
            labels.set(city.id, repeated ? name + ", " + city.country : name);
        }
        const results = [];
        for (const [left, right] of lookup.pairs) {
            const a = byId.get(left), b = byId.get(right);
            if (!a || !b)
                continue;
            const delta = formatRelativeOffset(b.resolvedOffsetMinutes - a.resolvedOffsetMinutes, tr);
            results.push({
                id: "difference:" + left + ":" + right, icon: "material:schedule",
                name: labels.get(left) + " → " + labels.get(right) + " · " + delta,
                comment: [a, b].map(c => {
                    const location = c.id.startsWith("iata-") ? short(c) + ", " + c.country : short(c);
                    return location + " " + c.displayTime + " (" + c.dayDeltaLabel + ")";
                }).join(" · "),
            });
        }
        return results;
    }
    return clocks.filter(c => c !== null).map(c => {
        const conditions = weather[c.id];
        const airport = c.id.startsWith("iata-") ? c.city.split(" · ").slice(1).join(" · ") : "";
        return {
            id: "city:" + c.id, icon: "material:" + ((conditions === null || conditions === void 0 ? void 0 : conditions.icon) || "public"),
            name: short(c) + ", " + c.country + " · " + c.displayTime,
            comment: [c.dayDeltaLabel, c.relativeOffsetLabel, conditions === null || conditions === void 0 ? void 0 : conditions.temp, airport].filter(Boolean).join(" · "),
        };
    });
}
