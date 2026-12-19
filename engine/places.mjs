import { exactCatalogCities, findCatalogCityById, normalizeSearchText, searchWorldClockCatalog } from "./worldClock.mjs";
const normalize = (s) => normalizeSearchText(s).replace(/,/g, "").trim().replace(/\s+/g, " ");
// The daemon shares one lazy index with the picker and launcher. Only decode matching rows.
export function createPlaceSearch(read) {
    let lines;
    function matches(key, prefix, limit, qualifier = "") {
        if (!key || limit <= 0)
            return [];
        if (!lines)
            lines = read().trim().split("\n");
        const start = prefix ? key : key + "\t";
        let low = 0, high = lines.length;
        while (low < high) {
            const mid = (low + high) >>> 1;
            if (lines[mid] < start)
                low = mid + 1;
            else
                high = mid;
        }
        const rows = [];
        for (let i = low; i < lines.length && lines[i].startsWith(start) && rows.length < limit; i++) {
            const [, id, city, region = "", country, iana, offset, lat, lon] = lines[i].split("\t");
            if (!id || !city || !country || !iana || !offset || !lat || !lon)
                continue;
            if (qualifier && ![region, country, region + " " + country].some(s => normalize(s) === qualifier))
                continue;
            const featured = findCatalogCityById(id);
            rows.push(featured !== null && featured !== void 0 ? featured : {
                id, city, country: region && region !== city ? region + ", " + country : country,
                iana, standardOffsetMinutes: Number(offset), lat: Number(lat), lon: Number(lon),
            });
        }
        return rows;
    }
    function exact(text) {
        const key = normalize(text);
        const airports = /^[a-z]{3}$/.test(key) ? matches("@" + key, false, 5) : [];
        const cities = matches(key, false, 40);
        const curated = exactCatalogCities(key);
        const result = [...airports, ...curated, ...cities];
        if (result.length)
            return unique(result);
        // Allow both "London, Ontario" and "London Canada" in comparisons.
        for (let split = key.lastIndexOf(" "); split > 0; split = key.lastIndexOf(" ", split - 1)) {
            const name = key.slice(0, split), qualifier = key.slice(split + 1);
            const qualified = matches(name, false, 40, qualifier);
            for (const city of exactCatalogCities(name)) {
                if (normalize(city.country) === qualifier)
                    qualified.push(city);
            }
            if (qualified.length)
                return unique(qualified);
        }
        return [];
    }
    function search(text, limit) {
        const key = normalize(text);
        const featured = searchWorldClockCatalog(text, { limit });
        if (key.length < 2 || key.startsWith("@"))
            return featured;
        return unique([...exact(key), ...featured, ...matches(key, true, limit)]).slice(0, limit);
    }
    return { exact, search };
}
function unique(rows) {
    return [...new Map(rows.map(row => [row.id, row])).values()];
}
