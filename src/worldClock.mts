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
export const TIMEZONE_REFRESH_BUCKET_MS = 30 * 60_000;

const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const identity = (text: string): string => text;

const pad2 = (n: number): string => String(Math.floor(Math.abs(n))).padStart(2, "0");

function normalizeSearchText(input: string): string {
  const lowered = input.toLowerCase();
  return typeof lowered.normalize === "function" ? lowered.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : lowered;
}

export function formatUtcOffset(offsetMinutes: number): string {
  const n = offsetMinutes === 0 ? 0 : Math.round(offsetMinutes);
  const sign = n >= 0 ? "+" : "-";
  const abs = Math.abs(n);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `UTC${sign}${h}` : `UTC${sign}${h}:${pad2(m)}`;
}

function buildOffsetSearchTokens(offsetMinutes: number): string[] {
  const n = offsetMinutes === 0 ? 0 : Math.round(offsetMinutes);
  const sign = n >= 0 ? "+" : "-";
  const abs = Math.abs(n);
  const h = String(Math.floor(abs / 60));
  const hh = pad2(Math.floor(abs / 60));
  const mm = pad2(abs % 60);
  const tokens = [
    `utc${sign}${h}:${mm}`, `utc${sign}${hh}:${mm}`, `utc${sign}${hh}${mm}`,
    `gmt${sign}${h}:${mm}`, `gmt${sign}${hh}:${mm}`,
    `${sign}${h}:${mm}`, `${sign}${hh}:${mm}`, `${sign}${hh}${mm}`,
  ];
  if (abs % 60 === 0) {
    tokens.push(`utc${sign}${h}`, `utc${sign}${hh}`, `gmt${sign}${h}`, `gmt${sign}${hh}`, `${sign}${h}`, `${sign}${hh}`);
  }
  if (n === 0) tokens.push("utc", "gmt", "utc0", "gmt0", "utc+0", "utc-0");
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
  if (cachedIndex) return cachedIndex;
  cachedIndex = WORLD_CLOCK_CATALOG.map((entry, index) => {
    const ianaNorm = normalizeSearchText(entry.iana);
    return {
      entry,
      index,
      cityNorm: normalizeSearchText(entry.city),
      countryNorm: normalizeSearchText(entry.country),
      ianaNorm,
      ianaSpaced: ianaNorm.replace(/[/_-]+/g, " "),
      aliasesNorm: (entry.aliases ?? []).map(normalizeSearchText),
      offsetTokens: buildOffsetSearchTokens(entry.standardOffsetMinutes),
    };
  });
  return cachedIndex;
}

function scoreToken(tok: string, item: IndexedCatalogEntry): number {
  if (item.cityNorm === tok) return 100;
  if (item.cityNorm.startsWith(tok)) return 85;
  if (item.cityNorm.includes(tok)) return 65;
  for (const alias of item.aliasesNorm) {
    if (alias === tok) return 60;
    if (alias.startsWith(tok)) return 50;
    if (alias.includes(tok)) return 40;
  }
  if (item.countryNorm === tok) return 55;
  if (item.countryNorm.startsWith(tok)) return 45;
  if (item.countryNorm.includes(tok)) return 35;
  if (item.ianaNorm === tok || item.ianaNorm.includes(tok) || item.ianaSpaced.includes(tok)) return 30;
  for (const ot of item.offsetTokens) {
    if (ot === tok) return 48;
    if (ot.startsWith(tok)) return 25;
  }
  return 0;
}

export function searchWorldClockCatalog(query: string, options?: WorldClockSearchOptions): WorldClockCatalogEntry[] {
  const limit = typeof options?.limit === "number" && isFinite(options.limit) && options.limit > 0
    ? Math.floor(options.limit)
    : 50;
  const normalized = normalizeSearchText(typeof query === "string" ? query.trim() : "");
  if (!normalized) return WORLD_CLOCK_CATALOG.slice(0, limit);

  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return WORLD_CLOCK_CATALOG.slice(0, limit);

  const scored: { entry: WorldClockCatalogEntry; score: number; index: number }[] = [];
  for (const item of getSearchIndex()) {
    let total = 0;
    let matched = true;
    for (const tok of tokens) {
      const s = scoreToken(tok, item);
      if (s <= 0) { matched = false; break; }
      total += s;
    }
    if (!matched) continue;
    if (item.cityNorm === normalized) total += 150;
    else if (item.cityNorm.startsWith(normalized)) total += 90;
    else if (item.cityNorm.includes(normalized)) total += 40;
    scored.push({ entry: item.entry, score: total, index: item.index });
  }

  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((s) => s.entry);
}

export const isValidIanaTimezone = (iana: string): boolean =>
  typeof iana === "string" && iana.length > 0 && iana.length <= 100 &&
  !iana.includes("..") && !iana.startsWith("/") && !iana.endsWith("/") &&
  /^[A-Za-z0-9_+\-/]+$/.test(iana);

export function parseUtcOffsetString(raw: string): number | null {
  if (typeof raw !== "string") return null;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const hours = parseInt(m[2]!, 10);
  const mins = parseInt(m[3]!, 10);
  if (!isFinite(hours) || !isFinite(mins) || hours > 14 || mins > 59) return null;
  const total = (m[1] === "-" ? -1 : 1) * (hours * 60 + mins);
  return total >= -720 && total <= 840 ? (total === 0 ? 0 : total) : null;
}

export function parseBatchedTimezoneOutput(stdout: string): Record<string, ResolvedTimezoneInfo> {
  const result: Record<string, ResolvedTimezoneInfo> = {};
  if (typeof stdout !== "string" || !stdout) return result;
  for (const line of stdout.split(/\r?\n/)) {
    const tabIdx = line.indexOf("\t");
    if (tabIdx <= 0) continue;
    const key = line.slice(0, tabIdx).trim();
    const rest = line.slice(tabIdx + 1).trim();
    if (!key || !rest || key === LOCAL_IANA_KEY || (key !== LOCAL_TIMEZONE_KEY && !isValidIanaTimezone(key))) continue;
    const spaceIdx = rest.indexOf(" ");
    const offsetMinutes = parseUtcOffsetString(spaceIdx === -1 ? rest : rest.slice(0, spaceIdx));
    if (offsetMinutes === null) continue;
    result[key] = { offsetMinutes, abbr: spaceIdx === -1 ? "" : rest.slice(spaceIdx + 1).trim() };
  }
  return result;
}

export function parseLocalIanaFromTimezoneOutput(stdout: string): string {
  if (typeof stdout !== "string" || !stdout) return "";
  const prefix = LOCAL_IANA_KEY + "\t";
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith(prefix)) continue;
    const raw = line.slice(prefix.length).trim().replace(/^:/, "");
    if (isValidIanaTimezone(raw)) return raw;
  }
  return "";
}

export function formatRelativeOffset(deltaMinutes: number, tr = identity): string {
  const n = deltaMinutes === 0 ? 0 : Math.round(deltaMinutes);
  if (n === 0) return tr("Same time");
  const sign = n > 0 ? "+" : "-";
  const abs = Math.abs(n);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return h > 0 && m > 0 ? `${sign}${h}h ${m}m` : h > 0 ? `${sign}${h}h` : `${sign}${m}m`;
}

export const formatDayDelta = (d: number, tr = identity): string =>
  d === 0
    ? tr("Today")
    : d === 1
      ? tr("Tomorrow")
      : d === -1
        ? tr("Yesterday")
        : d > 1
          ? tr("+%1 days").replace("%1", String(d))
          : tr("%1 days").replace("%1", String(d));

export const resolveUse24HourClock = (override: TimeFormatOverride, systemUse24Hour: boolean): boolean =>
  override === "24h" ? true : override === "12h" ? false : systemUse24Hour === true;

function getShiftedParts(nowMs: number, offsetMinutes: number) {
  const s = new Date(nowMs + offsetMinutes * 60_000);
  const year = s.getUTCFullYear();
  const month = s.getUTCMonth();
  const day = s.getUTCDate();
  return {
    dayOfWeek: s.getUTCDay(),
    month,
    day,
    hours: s.getUTCHours(),
    minutes: s.getUTCMinutes(),
    seconds: s.getUTCSeconds(),
    dayNumber: Math.floor(Date.UTC(year, month, day) / 86_400_000),
  };
}

function formatClockParts(hours: number, minutes: number, seconds: number, use24Hour: boolean, includeSeconds: boolean) {
  const tail = includeSeconds ? `:${pad2(minutes)}:${pad2(seconds)}` : `:${pad2(minutes)}`;
  if (use24Hour) {
    const digits = pad2(hours) + tail;
    return { timeDigits: digits, period: "", displayTime: digits };
  }
  const period = hours >= 12 ? "PM" : "AM";
  const digits = String(hours % 12 || 12) + tail;
  return { timeDigits: digits, period, displayTime: `${digits} ${period}` };
}

export function findCityCoordinates(id?: string | null, iana?: string | null): { lat: number; lon: number } | null {
  const check = (e: WorldClockCatalogEntry | null | undefined) =>
    e && typeof e.lat === "number" && isFinite(e.lat) && typeof e.lon === "number" && isFinite(e.lon)
      ? { lat: e.lat, lon: e.lon }
      : null;
  if (typeof id === "string" && id.trim()) {
    const byId = check(findCatalogCityById(id.trim()));
    if (byId) return byId;
  }
  if (typeof iana === "string" && iana.trim()) {
    const target = iana.trim();
    return check(WORLD_CLOCK_CATALOG.find((e) => e.iana === target && typeof e.lat === "number"));
  }
  return null;
}

const findFallbackOffset = (city: WorldClockCity): number =>
  findCatalogCityById(city.id)?.standardOffsetMinutes ??
  WORLD_CLOCK_CATALOG.find((e) => e.iana === city.iana)?.standardOffsetMinutes ??
  0;

export const getLocalOffsetMinutes = (nowMs: number): number => {
  const offset = -new Date(nowMs).getTimezoneOffset();
  return offset === 0 ? 0 : offset;
};

export function computeLocalClockDisplay(
  nowMs: number,
  localOffsetMinutes: number,
  localAbbr: string,
  use24Hour: boolean,
): LocalClockDisplay {
  const offset = typeof localOffsetMinutes === "number" && isFinite(localOffsetMinutes)
    ? (localOffsetMinutes === 0 ? 0 : Math.round(localOffsetMinutes))
    : getLocalOffsetMinutes(nowMs);
  const parts = getShiftedParts(nowMs, offset);
  const formatted = formatClockParts(parts.hours, parts.minutes, parts.seconds, use24Hour, true);
  const utcOffsetLabel = formatUtcOffset(offset);
  return {
    ...formatted,
    dateLabel: `${SHORT_WEEKDAYS[parts.dayOfWeek] || ""}, ${SHORT_MONTHS[parts.month] || ""} ${parts.day}`,
    utcOffsetLabel,
    abbr: typeof localAbbr === "string" && localAbbr.trim() ? localAbbr.trim() : utcOffsetLabel,
    offsetMinutes: offset,
  };
}

export function computeWorldClockDisplay(
  city: WorldClockCity,
  nowMs: number,
  localOffsetMinutes: number,
  use24Hour: boolean,
  tr = identity,
): WorldClockDisplay {
  const localOffset = typeof localOffsetMinutes === "number" && isFinite(localOffsetMinutes)
    ? (localOffsetMinutes === 0 ? 0 : Math.round(localOffsetMinutes))
    : getLocalOffsetMinutes(nowMs);
  const hasResolved = typeof city.offsetMinutes === "number" && isFinite(city.offsetMinutes);
  const resolvedOffset = hasResolved ? (city.offsetMinutes === 0 ? 0 : Math.round(city.offsetMinutes!)) : findFallbackOffset(city);

  const localParts = getShiftedParts(nowMs, localOffset);
  const cityParts = getShiftedParts(nowMs, resolvedOffset);
  const dayDelta = cityParts.dayNumber - localParts.dayNumber;
  const relativeOffsetMinutes = resolvedOffset - localOffset;
  const formatted = formatClockParts(cityParts.hours, cityParts.minutes, cityParts.seconds, use24Hour, false);
  const utcOffsetLabel = formatUtcOffset(resolvedOffset);
  const coords = findCityCoordinates(city.id, city.iana);

  return {
    id: city.id,
    city: city.city,
    country: city.country,
    iana: city.iana,
    ...formatted,
    dayDelta,
    dayDeltaLabel: formatDayDelta(dayDelta, tr),
    relativeOffsetMinutes,
    relativeOffsetLabel: formatRelativeOffset(relativeOffsetMinutes, tr),
    utcOffsetLabel,
    abbr: typeof city.abbr === "string" && city.abbr.trim() ? city.abbr.trim() : utcOffsetLabel,
    resolvedOffsetMinutes: resolvedOffset,
    isFallbackOffset: !hasResolved,
    lat: coords ? coords.lat : null,
    lon: coords ? coords.lon : null,
  };
}

export const getTimezoneRefreshBucket = (nowMs: number): number => Math.floor(nowMs / TIMEZONE_REFRESH_BUCKET_MS);

export const collectUniqueIanas = (worldClocks: readonly WorldClockCity[]): string[] =>
  Array.from(new Set(worldClocks.map((c) => c.iana).filter(isValidIanaTimezone)));

const makeCitySlug = (city: string, iana: string): string =>
  `${city}-${iana}`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "city";

export function addWorldClockCity(
  worldClocks: WorldClockCity[],
  catalogId?: string,
  input?: AddWorldClockInput,
): boolean {
  let next: WorldClockCity;
  if (typeof catalogId === "string" && catalogId.trim()) {
    const entry = findCatalogCityById(catalogId.trim());
    if (!entry) return false;
    next = { id: entry.id, city: entry.city, country: entry.country, iana: entry.iana, offsetMinutes: null, abbr: "" };
  } else if (input && typeof input.city === "string" && typeof input.iana === "string") {
    const city = input.city.trim();
    const iana = input.iana.trim();
    if (!city || !isValidIanaTimezone(iana)) return false;
    next = {
      id: typeof input.id === "string" && input.id.trim() ? input.id.trim() : makeCitySlug(city, iana),
      city,
      country: typeof input.country === "string" ? input.country.trim() : "",
      iana,
      offsetMinutes: typeof input.offsetMinutes === "number" && isFinite(input.offsetMinutes) ? Math.round(input.offsetMinutes) : null,
      abbr: typeof input.abbr === "string" ? input.abbr.trim() : "",
    };
  } else {
    return false;
  }

  const lower = next.city.toLowerCase();
  if (worldClocks.some((c) => c.id === next.id || (c.iana === next.iana && c.city.toLowerCase() === lower))) return false;
  worldClocks.push(next);
  return true;
}

export function removeWorldClockCity(worldClocks: WorldClockCity[], id: string): boolean {
  if (typeof id !== "string" || !id) return false;
  const idx = worldClocks.findIndex((c) => c.id === id);
  if (idx === -1) return false;
  worldClocks.splice(idx, 1);
  return true;
}

export function reorderWorldClockCities(worldClocks: WorldClockCity[], fromIndex: number, toIndex: number): boolean {
  if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return false;
  if (fromIndex < 0 || fromIndex >= worldClocks.length || toIndex < 0 || toIndex >= worldClocks.length || fromIndex === toIndex) {
    return false;
  }
  const [moved] = worldClocks.splice(fromIndex, 1);
  if (!moved) return false;
  worldClocks.splice(toIndex, 0, moved);
  return true;
}

export function applyWorldClockOffsets(
  worldClocks: WorldClockCity[],
  offsets: Record<string, ResolvedTimezoneInfo>,
): boolean {
  if (!offsets || typeof offsets !== "object") return false;
  let changed = false;
  for (const city of worldClocks) {
    const info = offsets[city.iana];
    if (!info || typeof info.offsetMinutes !== "number" || !isFinite(info.offsetMinutes)) continue;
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

export function buildBatchedTimezoneCommand(ianas: readonly string[]): string[] {
  const safeIanas = Array.from(new Set(ianas.filter(isValidIanaTimezone)));
  const script =
    `printf "${LOCAL_TIMEZONE_KEY}\\t%s\\n" "$(date "+%z %Z" 2>/dev/null)"; ` +
    `local_tz="\${TZ:-}"; ` +
    `if [ -z "$local_tz" ]; then local_tz="$(readlink -f /etc/localtime 2>/dev/null | sed -n 's|.*/zoneinfo/||p')"; fi; ` +
    `if [ -n "$local_tz" ]; then printf "${LOCAL_IANA_KEY}\\t%s\\n" "$local_tz"; fi; ` +
    `for tz in "$@"; do printf "%s\\t%s\\n" "$tz" "$(TZ="$tz" date "+%z %Z" 2>/dev/null)"; done`;
  return ["sh", "-c", script, "_", ...safeIanas];
}
