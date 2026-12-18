import type {
  AddWorldClockInput,
  LocalClockDisplay,
  ResolvedTimezoneInfo,
  TimeFormatOverride,
  WorldClockCatalogEntry,
  WorldClockCity,
  WorldClockDisplay,
  WorldClockSearchOptions,
} from "./types.mjs";
import { WORLD_CLOCK_CATALOG, findCatalogCityById } from "./worldClockCatalog.mjs";

export { WORLD_CLOCK_CATALOG, findCatalogCityById } from "./worldClockCatalog.mjs";

export const LOCAL_TIMEZONE_KEY = "__LOCAL__";
export const LOCAL_IANA_KEY = "__LOCAL_IANA__";

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function pad2(n: number): string {
  const abs = Math.floor(Math.abs(n));
  return abs < 10 ? "0" + String(abs) : String(abs);
}

function normalizeSearchText(input: string): string {
  const lowered = input.toLowerCase();
  if (typeof lowered.normalize === "function") {
    return lowered.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }
  return lowered;
}

export function formatUtcOffset(offsetMinutes: number): string {
  const normalized = offsetMinutes === 0 ? 0 : Math.round(offsetMinutes);
  const sign = normalized >= 0 ? "+" : "-";
  const abs = Math.abs(normalized);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  if (mins === 0) {
    return "UTC" + sign + String(hours);
  }
  return "UTC" + sign + String(hours) + ":" + pad2(mins);
}

function buildOffsetSearchTokens(offsetMinutes: number): string[] {
  const normalized = offsetMinutes === 0 ? 0 : Math.round(offsetMinutes);
  const sign = normalized >= 0 ? "+" : "-";
  const abs = Math.abs(normalized);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  const hStr = String(hours);
  const hhStr = pad2(hours);
  const mmStr = pad2(mins);

  const tokens: string[] = [
    "utc" + sign + hStr + ":" + mmStr,
    "utc" + sign + hhStr + ":" + mmStr,
    "utc" + sign + hhStr + mmStr,
    "gmt" + sign + hStr + ":" + mmStr,
    "gmt" + sign + hhStr + ":" + mmStr,
    sign + hStr + ":" + mmStr,
    sign + hhStr + ":" + mmStr,
    sign + hhStr + mmStr,
  ];
  if (mins === 0) {
    tokens.push(
      "utc" + sign + hStr,
      "utc" + sign + hhStr,
      "gmt" + sign + hStr,
      "gmt" + sign + hhStr,
      sign + hStr,
      sign + hhStr,
    );
  }
  if (normalized === 0) {
    tokens.push("utc", "gmt", "utc0", "gmt0", "utc+0", "utc-0");
  }
  return tokens;
}

interface IndexedCatalogEntry {
  entry: WorldClockCatalogEntry;
  index: number;
  cityNorm: string;
  countryNorm: string;
  ianaNorm: string;
  ianaSpaced: string;
  aliasesNorm: string[];
  offsetTokens: string[];
}

let cachedIndex: IndexedCatalogEntry[] | null = null;

function getSearchIndex(): IndexedCatalogEntry[] {
  if (cachedIndex) {
    return cachedIndex;
  }
  cachedIndex = WORLD_CLOCK_CATALOG.map((entry, idx) => {
    const ianaNorm = normalizeSearchText(entry.iana);
    const aliasesNorm: string[] = [];
    if (entry.aliases) {
      for (let i = 0; i < entry.aliases.length; i++) {
        const alias = entry.aliases[i];
        if (alias) {
          aliasesNorm.push(normalizeSearchText(alias));
        }
      }
    }
    return {
      entry: entry,
      index: idx,
      cityNorm: normalizeSearchText(entry.city),
      countryNorm: normalizeSearchText(entry.country),
      ianaNorm: ianaNorm,
      ianaSpaced: ianaNorm.replace(/[/_-]+/g, " "),
      aliasesNorm: aliasesNorm,
      offsetTokens: buildOffsetSearchTokens(entry.standardOffsetMinutes),
    };
  });
  return cachedIndex;
}

function scoreTokenAgainstEntry(token: string, item: IndexedCatalogEntry): number {
  if (item.cityNorm === token) {
    return 100;
  }
  if (item.cityNorm.indexOf(token) === 0) {
    return 85;
  }
  if (item.cityNorm.indexOf(token) !== -1) {
    return 65;
  }
  for (let i = 0; i < item.aliasesNorm.length; i++) {
    const alias = item.aliasesNorm[i];
    if (alias === token) {
      return 60;
    }
    if (alias && alias.indexOf(token) === 0) {
      return 50;
    }
    if (alias && alias.indexOf(token) !== -1) {
      return 40;
    }
  }
  if (item.countryNorm === token) {
    return 55;
  }
  if (item.countryNorm.indexOf(token) === 0) {
    return 45;
  }
  if (item.countryNorm.indexOf(token) !== -1) {
    return 35;
  }
  if (item.ianaNorm === token || item.ianaNorm.indexOf(token) !== -1 || item.ianaSpaced.indexOf(token) !== -1) {
    return 30;
  }
  for (let i = 0; i < item.offsetTokens.length; i++) {
    const offsetTok = item.offsetTokens[i];
    if (offsetTok === token) {
      return 48;
    }
    if (offsetTok && offsetTok.indexOf(token) === 0) {
      return 25;
    }
  }
  return 0;
}

export function searchWorldClockCatalog(
  query: string,
  options?: WorldClockSearchOptions,
): WorldClockCatalogEntry[] {
  const limit =
    options && typeof options.limit === "number" && isFinite(options.limit) && options.limit > 0
      ? Math.floor(options.limit)
      : 50;

  const index = getSearchIndex();
  const normalizedQuery = normalizeSearchText(typeof query === "string" ? query.trim() : "");
  if (!normalizedQuery) {
    return WORLD_CLOCK_CATALOG.slice(0, limit);
  }

  const rawTokens = normalizedQuery.split(/\s+/);
  const tokens: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    const tok = rawTokens[i];
    if (tok) {
      tokens.push(tok);
    }
  }
  if (tokens.length === 0) {
    return WORLD_CLOCK_CATALOG.slice(0, limit);
  }

  const scored: { entry: WorldClockCatalogEntry; score: number; index: number }[] = [];
  for (let i = 0; i < index.length; i++) {
    const item = index[i];
    if (!item) {
      continue;
    }

    let totalScore = 0;
    let allMatched = true;
    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      if (!tok) {
        continue;
      }
      const tokenScore = scoreTokenAgainstEntry(tok, item);
      if (tokenScore <= 0) {
        allMatched = false;
        break;
      }
      totalScore += tokenScore;
    }

    if (!allMatched) {
      continue;
    }

    // Bonus for full-query match on city name (e.g. "new york", "sao paulo")
    if (item.cityNorm === normalizedQuery) {
      totalScore += 150;
    } else if (item.cityNorm.indexOf(normalizedQuery) === 0) {
      totalScore += 90;
    } else if (item.cityNorm.indexOf(normalizedQuery) !== -1) {
      totalScore += 40;
    }

    scored.push({
      entry: item.entry,
      score: totalScore,
      index: item.index,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.index - b.index;
  });

  const results: WorldClockCatalogEntry[] = [];
  const count = Math.min(limit, scored.length);
  for (let i = 0; i < count; i++) {
    const item = scored[i];
    if (item) {
      results.push(item.entry);
    }
  }
  return results;
}

export function isValidIanaTimezone(iana: string): boolean {
  if (typeof iana !== "string" || iana.length === 0 || iana.length > 100) {
    return false;
  }
  if (iana.indexOf("..") !== -1 || iana.charAt(0) === "/" || iana.charAt(iana.length - 1) === "/") {
    return false;
  }
  return /^[A-Za-z0-9_+\-/]+$/.test(iana);
}

export function parseUtcOffsetString(raw: string): number | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(trimmed);
  if (!match) {
    return null;
  }
  const sign = match[1] === "-" ? -1 : 1;
  const hours = parseInt(match[2] || "", 10);
  const mins = parseInt(match[3] || "", 10);
  if (!isFinite(hours) || !isFinite(mins) || hours > 14 || mins > 59) {
    return null;
  }
  const total = sign * (hours * 60 + mins);
  if (total < -720 || total > 840) {
    return null;
  }
  return total === 0 ? 0 : total;
}

export function parseBatchedTimezoneOutput(
  stdout: string,
): Record<string, ResolvedTimezoneInfo> {
  const result: Record<string, ResolvedTimezoneInfo> = {};
  if (typeof stdout !== "string" || !stdout) {
    return result;
  }
  const lines = stdout.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) {
      continue;
    }
    const tabIdx = line.indexOf("\t");
    if (tabIdx <= 0) {
      continue;
    }
    const key = line.slice(0, tabIdx).trim();
    const rest = line.slice(tabIdx + 1).trim();
    if (!key || !rest) {
      continue;
    }
    if (key !== LOCAL_TIMEZONE_KEY && !isValidIanaTimezone(key)) {
      continue;
    }
    if (key === LOCAL_IANA_KEY) {
      continue;
    }
    const spaceIdx = rest.indexOf(" ");
    const rawOffset = spaceIdx === -1 ? rest : rest.slice(0, spaceIdx);
    const abbr = spaceIdx === -1 ? "" : rest.slice(spaceIdx + 1).trim();
    const offsetMinutes = parseUtcOffsetString(rawOffset);
    if (offsetMinutes === null) {
      continue;
    }
    result[key] = {
      offsetMinutes: offsetMinutes,
      abbr: abbr,
    };
  }
  return result;
}

export function formatRelativeOffset(deltaMinutes: number): string {
  const normalized = deltaMinutes === 0 ? 0 : Math.round(deltaMinutes);
  if (normalized === 0) {
    return "Same time";
  }
  const sign = normalized > 0 ? "+" : "-";
  const abs = Math.abs(normalized);
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  if (hours > 0 && mins > 0) {
    return sign + String(hours) + "h " + String(mins) + "m";
  }
  if (hours > 0) {
    return sign + String(hours) + "h";
  }
  return sign + String(mins) + "m";
}

export function formatDayDelta(dayDelta: number): string {
  if (dayDelta === 0) {
    return "Today";
  }
  if (dayDelta === 1) {
    return "Tomorrow";
  }
  if (dayDelta === -1) {
    return "Yesterday";
  }
  if (dayDelta > 1) {
    return "+" + String(dayDelta) + " days";
  }
  return String(dayDelta) + " days";
}

export function resolveUse24HourClock(
  override: TimeFormatOverride,
  systemUse24HourClock: boolean,
): boolean {
  if (override === "24h") {
    return true;
  }
  if (override === "12h") {
    return false;
  }
  return systemUse24HourClock === true;
}

interface ShiftedParts {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
  hours: number;
  minutes: number;
  seconds: number;
  dayNumber: number;
}

function getShiftedParts(nowMs: number, offsetMinutes: number): ShiftedParts {
  const shifted = new Date(nowMs + offsetMinutes * 60000);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();
  const dayNumber = Math.floor(Date.UTC(year, month, day) / 86400000);
  return {
    year: year,
    month: month,
    day: day,
    dayOfWeek: shifted.getUTCDay(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
    seconds: shifted.getUTCSeconds(),
    dayNumber: dayNumber,
  };
}

function formatClockParts(
  hours: number,
  minutes: number,
  seconds: number,
  use24Hour: boolean,
  includeSeconds: boolean,
): { timeDigits: string; period: string; displayTime: string } {
  const mm = pad2(minutes);
  const ss = pad2(seconds);
  if (use24Hour) {
    const hh = pad2(hours);
    const digits = includeSeconds ? hh + ":" + mm + ":" + ss : hh + ":" + mm;
    return {
      timeDigits: digits,
      period: "",
      displayTime: digits,
    };
  }
  const period = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  const digits = includeSeconds
    ? String(hour12) + ":" + mm + ":" + ss
    : String(hour12) + ":" + mm;
  return {
    timeDigits: digits,
    period: period,
    displayTime: digits + " " + period,
  };
}

export function findCityCoordinates(
  id?: string | null,
  iana?: string | null,
): { lat: number; lon: number } | null {
  if (typeof id === "string" && id.trim()) {
    const byId = findCatalogCityById(id.trim());
    if (
      byId &&
      typeof byId.lat === "number" &&
      isFinite(byId.lat) &&
      typeof byId.lon === "number" &&
      isFinite(byId.lon)
    ) {
      return { lat: byId.lat, lon: byId.lon };
    }
  }
  if (typeof iana === "string" && iana.trim()) {
    const targetIana = iana.trim();
    for (let i = 0; i < WORLD_CLOCK_CATALOG.length; i++) {
      const entry = WORLD_CLOCK_CATALOG[i];
      if (
        entry &&
        entry.iana === targetIana &&
        typeof entry.lat === "number" &&
        isFinite(entry.lat) &&
        typeof entry.lon === "number" &&
        isFinite(entry.lon)
      ) {
        return { lat: entry.lat, lon: entry.lon };
      }
    }
  }
  return null;
}

function findFallbackOffsetMinutes(city: WorldClockCity): number {
  const byId = findCatalogCityById(city.id);
  if (byId) {
    return byId.standardOffsetMinutes;
  }
  for (let i = 0; i < WORLD_CLOCK_CATALOG.length; i++) {
    const entry = WORLD_CLOCK_CATALOG[i];
    if (entry && entry.iana === city.iana) {
      return entry.standardOffsetMinutes;
    }
  }
  return 0;
}

export function getLocalOffsetMinutes(nowMs: number): number {
  const offset = -new Date(nowMs).getTimezoneOffset();
  return offset === 0 ? 0 : offset;
}

export function computeLocalClockDisplay(
  nowMs: number,
  localOffsetMinutes: number,
  localAbbr: string,
  use24Hour: boolean,
): LocalClockDisplay {
  const effectiveOffset =
    typeof localOffsetMinutes === "number" && isFinite(localOffsetMinutes)
      ? localOffsetMinutes === 0
        ? 0
        : Math.round(localOffsetMinutes)
      : getLocalOffsetMinutes(nowMs);
  const parts = getShiftedParts(nowMs, effectiveOffset);
  const formatted = formatClockParts(parts.hours, parts.minutes, parts.seconds, use24Hour, true);
  const weekday = SHORT_WEEKDAYS[parts.dayOfWeek] || "";
  const month = SHORT_MONTHS[parts.month] || "";
  const dateLabel = weekday + ", " + month + " " + String(parts.day);
  const utcOffsetLabel = formatUtcOffset(effectiveOffset);

  return {
    timeDigits: formatted.timeDigits,
    period: formatted.period,
    displayTime: formatted.displayTime,
    dateLabel: dateLabel,
    utcOffsetLabel: utcOffsetLabel,
    abbr: typeof localAbbr === "string" && localAbbr.trim() ? localAbbr.trim() : utcOffsetLabel,
    offsetMinutes: effectiveOffset,
  };
}

export function computeWorldClockDisplay(
  city: WorldClockCity,
  nowMs: number,
  localOffsetMinutes: number,
  use24Hour: boolean,
): WorldClockDisplay {
  const effectiveLocalOffset =
    typeof localOffsetMinutes === "number" && isFinite(localOffsetMinutes)
      ? localOffsetMinutes === 0
        ? 0
        : Math.round(localOffsetMinutes)
      : getLocalOffsetMinutes(nowMs);
  const hasResolvedOffset =
    typeof city.offsetMinutes === "number" && isFinite(city.offsetMinutes);
  const resolvedOffset = hasResolvedOffset
    ? city.offsetMinutes === 0
      ? 0
      : Math.round(city.offsetMinutes as number)
    : findFallbackOffsetMinutes(city);

  const localParts = getShiftedParts(nowMs, effectiveLocalOffset);
  const cityParts = getShiftedParts(nowMs, resolvedOffset);
  const dayDelta = cityParts.dayNumber - localParts.dayNumber;
  const relativeOffsetMinutes = resolvedOffset - effectiveLocalOffset;
  const formatted = formatClockParts(cityParts.hours, cityParts.minutes, cityParts.seconds, use24Hour, false);
  const utcOffsetLabel = formatUtcOffset(resolvedOffset);
  const abbr = typeof city.abbr === "string" && city.abbr.trim() ? city.abbr.trim() : utcOffsetLabel;
  const coords = findCityCoordinates(city.id, city.iana);

  return {
    id: city.id,
    city: city.city,
    country: city.country,
    iana: city.iana,
    timeDigits: formatted.timeDigits,
    period: formatted.period,
    displayTime: formatted.displayTime,
    dayDelta: dayDelta,
    dayDeltaLabel: formatDayDelta(dayDelta),
    relativeOffsetMinutes: relativeOffsetMinutes,
    relativeOffsetLabel: formatRelativeOffset(relativeOffsetMinutes),
    utcOffsetLabel: utcOffsetLabel,
    abbr: abbr,
    resolvedOffsetMinutes: resolvedOffset,
    isFallbackOffset: !hasResolvedOffset,
    lat: coords ? coords.lat : null,
    lon: coords ? coords.lon : null,
  };
}

// 30-minute buckets (:00 and :30 UTC) catch all hourly and half-hour DST transitions
// (e.g. Newfoundland UTC-3:30 and Lord Howe Island UTC+10:30) without per-second polling.
export const TIMEZONE_REFRESH_BUCKET_MS = 30 * 60 * 1000;

export function getTimezoneRefreshBucket(nowMs: number): number {
  return Math.floor(nowMs / TIMEZONE_REFRESH_BUCKET_MS);
}

export function collectUniqueIanas(worldClocks: readonly WorldClockCity[]): string[] {
  const unique: string[] = [];
  for (let i = 0; i < worldClocks.length; i++) {
    const city = worldClocks[i];
    if (city && isValidIanaTimezone(city.iana) && unique.indexOf(city.iana) === -1) {
      unique.push(city.iana);
    }
  }
  return unique;
}

function makeCitySlug(city: string, iana: string): string {
  const raw = (city + "-" + iana)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return raw || "city";
}

export function addWorldClockCity(
  worldClocks: WorldClockCity[],
  catalogId?: string,
  input?: AddWorldClockInput,
): boolean {
  let id = "";
  let city = "";
  let country = "";
  let iana = "";
  let offsetMinutes: number | null = null;
  let abbr = "";

  if (typeof catalogId === "string" && catalogId.trim()) {
    const entry = findCatalogCityById(catalogId.trim());
    if (!entry) {
      return false;
    }
    id = entry.id;
    city = entry.city;
    country = entry.country;
    iana = entry.iana;
    offsetMinutes = null;
    abbr = "";
  } else if (input && typeof input.city === "string" && typeof input.iana === "string") {
    city = input.city.trim();
    country = typeof input.country === "string" ? input.country.trim() : "";
    iana = input.iana.trim();
    if (!city || !isValidIanaTimezone(iana)) {
      return false;
    }
    id = typeof input.id === "string" && input.id.trim() ? input.id.trim() : makeCitySlug(city, iana);
    offsetMinutes =
      typeof input.offsetMinutes === "number" && isFinite(input.offsetMinutes)
        ? Math.round(input.offsetMinutes)
        : null;
    abbr = typeof input.abbr === "string" ? input.abbr.trim() : "";
  } else {
    return false;
  }

  const cityLower = city.toLowerCase();
  for (let i = 0; i < worldClocks.length; i++) {
    const existing = worldClocks[i];
    if (!existing) {
      continue;
    }
    if (existing.id === id) {
      return false;
    }
    if (existing.iana === iana && existing.city.toLowerCase() === cityLower) {
      return false;
    }
  }

  worldClocks.push({
    id: id,
    city: city,
    country: country,
    iana: iana,
    offsetMinutes: offsetMinutes,
    abbr: abbr,
  });
  return true;
}

export function removeWorldClockCity(worldClocks: WorldClockCity[], id: string): boolean {
  if (typeof id !== "string" || !id) {
    return false;
  }
  for (let i = 0; i < worldClocks.length; i++) {
    const item = worldClocks[i];
    if (item && item.id === id) {
      worldClocks.splice(i, 1);
      return true;
    }
  }
  return false;
}

export function reorderWorldClockCities(
  worldClocks: WorldClockCity[],
  fromIndex: number,
  toIndex: number,
): boolean {
  if (
    typeof fromIndex !== "number" ||
    typeof toIndex !== "number" ||
    !isFinite(fromIndex) ||
    !isFinite(toIndex)
  ) {
    return false;
  }
  const from = Math.floor(fromIndex);
  const to = Math.floor(toIndex);
  if (from !== fromIndex || to !== toIndex) {
    return false;
  }
  if (from < 0 || from >= worldClocks.length || to < 0 || to >= worldClocks.length || from === to) {
    return false;
  }
  const moved = worldClocks.splice(from, 1)[0];
  if (!moved) {
    return false;
  }
  worldClocks.splice(to, 0, moved);
  return true;
}

export function applyWorldClockOffsets(
  worldClocks: WorldClockCity[],
  offsets: Record<string, ResolvedTimezoneInfo>,
): boolean {
  if (!offsets || typeof offsets !== "object") {
    return false;
  }
  let changed = false;
  for (let i = 0; i < worldClocks.length; i++) {
    const city = worldClocks[i];
    if (!city) {
      continue;
    }
    const info = offsets[city.iana];
    if (!info || typeof info.offsetMinutes !== "number" || !isFinite(info.offsetMinutes)) {
      continue;
    }
    const nextOffset = info.offsetMinutes === 0 ? 0 : Math.round(info.offsetMinutes);
    const nextAbbr = typeof info.abbr === "string" ? info.abbr.trim() : "";
    if (city.offsetMinutes !== nextOffset || city.abbr !== nextAbbr) {
      city.offsetMinutes = nextOffset;
      city.abbr = nextAbbr;
      changed = true;
    }
  }
  return changed;
}

export function parseLocalIanaFromTimezoneOutput(stdout: string): string {
  if (typeof stdout !== "string" || !stdout) {
    return "";
  }
  const lines = stdout.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.indexOf(LOCAL_IANA_KEY + "\t") !== 0) {
      continue;
    }
    const raw = line.slice(LOCAL_IANA_KEY.length + 1).trim().replace(/^:/, "");
    if (isValidIanaTimezone(raw)) {
      return raw;
    }
  }
  return "";
}

export function buildBatchedTimezoneCommand(ianas: readonly string[]): string[] {
  const safeIanas: string[] = [];
  for (let i = 0; i < ianas.length; i++) {
    const tz = ianas[i];
    if (tz && isValidIanaTimezone(tz) && safeIanas.indexOf(tz) === -1) {
      safeIanas.push(tz);
    }
  }
  const script =
    'printf "' +
    LOCAL_TIMEZONE_KEY +
    '\\t%s\\n" "$(date "+%z %Z" 2>/dev/null)"; ' +
    'local_tz="${TZ:-}"; ' +
    'if [ -z "$local_tz" ]; then local_tz="$(readlink -f /etc/localtime 2>/dev/null | sed -n \'s|.*/zoneinfo/||p\')"; fi; ' +
    'if [ -n "$local_tz" ]; then printf "' +
    LOCAL_IANA_KEY +
    '\\t%s\\n" "$local_tz"; fi; ' +
    'for tz in "$@"; do printf "%s\\t%s\\n" "$tz" "$(TZ="$tz" date "+%z %Z" 2>/dev/null)"; done';
  return ["sh", "-c", script, "_"].concat(safeIanas);
}
