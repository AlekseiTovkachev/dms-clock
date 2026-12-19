"""Build the offline city and airport index. See data/README.md for inputs."""
import csv
from datetime import datetime
from functools import lru_cache
import json
from pathlib import Path
import re
import subprocess
import sys
import unicodedata
from zipfile import ZipFile
from zoneinfo import ZoneInfo

root = Path(__file__).resolve().parents[1]
source = Path(sys.argv[1]).resolve()


def node(code, payload=None, cwd=root):
    return json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", code], cwd=cwd, input=json.dumps(payload), text=True))


def key(text):
    return re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", text.lower())).replace(",", "")


def table(path, column):
    with (source / path).open(encoding="utf8") as f:
        return {r[0]: r[column] for r in csv.reader(f, delimiter="\t") if r and not r[0].startswith("#")}


@lru_cache(None)
def standard(zone):
    # Used only for picker previews and until the host resolves the current offset.
    winter = datetime(2026, 1, 1, tzinfo=ZoneInfo(zone))
    return int((winter.utcoffset() - winter.dst()).total_seconds() / 60)


countries = table("countryInfo.txt", 4)
regions = table("admin1CodesASCII.txt", 1)
featured = node('import {WORLD_CLOCK_CATALOG} from "./engine/worldClockCatalog.mjs"; console.log(JSON.stringify(WORLD_CLOCK_CATALOG))')
rows = []


def add(name, rank, ident, city, region, country, zone, lat, lon):
    fields = [name, ident, city, region, country, zone, str(standard(zone)), str(round(lat, 5)), str(round(lon, 5))]
    assert all(not set(field).intersection("\t\r\n") for field in fields)
    rows.append((name, -rank, "\t".join(fields)))


with ZipFile(source / "cities15000.zip") as archive:
    for line in archive.read("cities15000.txt").decode().splitlines():
        r = line.split("\t")
        ident, city, ascii_name, cc, zone = r[0], r[1], r[2], r[8], r[17]
        lat, lon = float(r[4]), float(r[5])
        region = regions.get(cc + "." + r[10], "")
        names = {key(city), key(ascii_name)}
        # Preserve existing IDs, including the featured New York / New York City spelling.
        for entry in featured:
            if entry["lat"] is None or abs(entry["lat"] - lat) > .2 or abs(entry["lon"] - lon) > .2:
                continue
            if key(entry["city"]) in names or (entry["id"] == "new-york" and ident == "5128581"):
                ident = entry["id"]
                break
        else:
            ident = "geo-" + ident
        for name in names:
            if name:
                add(name, int(r[14]), ident, city, region, countries[cc], zone, lat, lon)

with (source / "airports.csv").open(encoding="utf8") as f:
    airports = [r for r in csv.DictReader(f) if r["type"] != "closed" and re.fullmatch("[A-Z]{3}", r["iata_code"])]
points = [(float(r["latitude_deg"]), float(r["longitude_deg"])) for r in airports]
zones = node('''import {find} from "geo-tz/all";
import {readFileSync} from "node:fs";
console.log(JSON.stringify(JSON.parse(readFileSync(0,"utf8")).map(([lat,lon]) => find(lat,lon))))''', points, source)
count = 0
for airport, (lat, lon), matches in zip(airports, points, zones, strict=True):
    if len(matches) != 1 or matches[0].startswith("Etc/"):
        continue
    code = airport["iata_code"]
    add("@" + code.lower(), 0, "iata-" + code, code + " · " + airport["name"], "",
        countries[airport["iso_country"]], matches[0], lat, lon)
    count += 1

path = root / "data/places.tsv"
path.write_text("".join(row + "\n" for _, _, row in sorted(rows)), encoding="utf8")
print(len({row.split("\t")[1] for _, _, row in rows}) - count, "cities,", count, "airports,", path.stat().st_size, "bytes")
