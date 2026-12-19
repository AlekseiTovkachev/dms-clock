# Offline World Clock index

The 2026-12-19 snapshot in [places.tsv](places.tsv) contains 34,298 distinct city IDs and 9,020 IATA codes. The original featured cities stay available without reading the file. The launcher and Add city picker share a lazy, sorted index. No query leaves the device. Weather requests for saved places still follow the DMS weather setting.

## Sources and attribution

- City names, administrative regions, coordinates and IANA zones come from [GeoNames](https://www.geonames.org/), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [cities15000 extract](https://download.geonames.org/export/dump/readme.txt) includes cities with populations above 15,000 and capitals. Smaller towns may be absent. The build adds normalized local and ASCII search keys, region and country names, and stable IDs for matches to the featured list.
- Airport names, codes and coordinates come from [OurAirports](https://ourairports.com/data/) (public domain). The build skips closed facilities and entries without a three-letter IATA code.
- Airport zones use the airport coordinates and [geo-tz/all](https://github.com/evansiroky/node-geo-tz) with [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The derived database is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Entries with multiple candidate zones or only an ocean zone are skipped. The plugin code remains MIT licensed.

The generator sorts by search key, then descending population. Each tab-separated row holds key, ID, display name, region, country, IANA zone, standard offset in minutes, latitude and longitude. Airport keys start with `@` internally. The standard offset is a preview fallback. The host's timezone database determines the current time and daylight saving offset.

## Refresh the snapshot

From the repository root, use Node.js, npm, Python 3.10+ with system tzdata, and curl. Only maintainers rebuilding the index need these tools. The input URLs track upstream updates.

```sh
set -e
npm ci
npm run build
work=$(mktemp -d)
for file in cities15000.zip admin1CodesASCII.txt countryInfo.txt; do
    curl -fsSL "https://download.geonames.org/export/dump/$file" -o "$work/$file"
done
curl -fsSL https://davidmegginson.github.io/ourairports-data/airports.csv -o "$work/airports.csv"
npm install --prefix "$work" --ignore-scripts --no-audit --no-fund geo-tz@8.1.11
python3 scripts/build-places.py "$work"
npm run check
bash tests/surfaces/run.sh
```

Review the generated changes, update the date and counts above, and include the TSV with the plugin. Check the pinned timezone boundary package for updates when refreshing the data.
