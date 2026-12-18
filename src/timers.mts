import type { TimerItem, TimerPreset } from "./types.mjs";

export const ONE_MINUTE_MS = 60_000;

const pad2 = (n: number): string => String(Math.max(0, Math.floor(n))).padStart(2, "0");

export function parseTimerDurationMs(spec: string): number | null {
  if (typeof spec !== "string") return null;
  const trimmed = spec.trim().toLowerCase();
  if (!trimmed) return null;

  if (trimmed.includes(":")) {
    const parts = trimmed.split(":");
    if ((parts.length !== 2 && parts.length !== 3) || !parts.every((p) => /^\d+$/.test(p))) return null;
    const nums = parts.map((p) => parseInt(p, 10));
    const totalSeconds = nums.length === 3
      ? (nums[0]! * 3600 + nums[1]! * 60 + nums[2]!)
      : (nums[0]! * 60 + nums[1]!);
    return totalSeconds > 0 ? totalSeconds * 1000 : null;
  }

  if (/^\d+$/.test(trimmed)) {
    const seconds = parseInt(trimmed, 10);
    return seconds > 0 ? seconds * 1000 : null;
  }

  const compact = trimmed.replace(/\s+/g, "");
  const mult: Record<string, number> = { h: 3600, m: 60, s: 1 };
  const tokenRe = /(\d+)([hms])/g;
  let totalSeconds = 0;
  let matched = 0;
  let m: RegExpExecArray | null = null;
  while ((m = tokenRe.exec(compact)) !== null) {
    totalSeconds += parseInt(m[1]!, 10) * (mult[m[2]!] ?? 0);
    matched += m[0].length;
  }
  return matched === compact.length && totalSeconds > 0 ? totalSeconds * 1000 : null;
}

function formatSeconds(totalSeconds: number, forceHours = false): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return forceHours || h > 0 ? `${pad2(h)}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

export function formatTimerDuration(ms: number, forceHours?: boolean): string {
  const safe = typeof ms === "number" && isFinite(ms) && ms > 0 ? ms : 0;
  return formatSeconds(Math.ceil(safe / 1000), forceHours);
}

export function formatOvertimeDuration(overtimeMs: number): string {
  const safe = typeof overtimeMs === "number" && isFinite(overtimeMs) && overtimeMs > 0 ? overtimeMs : 0;
  return "-" + formatSeconds(Math.floor(safe / 1000));
}

export function formatPresetDuration(durationMs: number): string {
  const total = Math.max(1, Math.round(durationMs / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(h > 0 || s > 0 ? `${m}m` : `${m} min`);
  if (s > 0) parts.push(h > 0 || m > 0 ? `${s}s` : `${s} sec`);
  return parts.join(" ");
}

export function getTimerRemainingMs(timer: TimerItem, nowMs: number): number {
  if (timer.status === "running" && timer.endAtMs !== null) return Math.max(0, timer.endAtMs - nowMs);
  return timer.status === "ringing" ? 0 : Math.max(0, timer.remainingMs);
}

export const getTimerOvertimeMs = (timer: TimerItem, nowMs: number, overtimeEnabled: boolean): number =>
  !overtimeEnabled || timer.status !== "ringing" || timer.expiredAtMs === null
    ? 0
    : Math.max(0, nowMs - timer.expiredAtMs);

export function getTimerProgress(timer: TimerItem, nowMs: number): number {
  if (timer.durationMs <= 0 || timer.status === "ringing") return 0;
  return Math.min(1, Math.max(0, getTimerRemainingMs(timer, nowMs) / timer.durationMs));
}

export const findTimerIndex = (timers: TimerItem[], id: string): number => timers.findIndex((t) => t.id === id);
export const findPresetById = (presets: TimerPreset[], id: string): TimerPreset | null =>
  presets.find((p) => p.id === id) ?? null;

export function startTimerItem(
  timers: TimerItem[],
  params: { id: string; durationMs: number; label?: string },
  nowMs: number,
): TimerItem | null {
  if (typeof params.durationMs !== "number" || !isFinite(params.durationMs) || params.durationMs <= 0) return null;
  const durationMs = Math.round(params.durationMs);
  const item: TimerItem = {
    id: params.id,
    label: typeof params.label === "string" ? params.label.trim() : "",
    durationMs,
    remainingMs: durationMs,
    status: "running",
    endAtMs: nowMs + durationMs,
    expiredAtMs: null,
  };
  timers.push(item);
  return item;
}

export function pauseTimerItem(timers: TimerItem[], id: string, nowMs: number): boolean {
  const timer = timers.find((t) => t.id === id);
  if (!timer || timer.status !== "running") return false;
  timer.remainingMs = getTimerRemainingMs(timer, nowMs);
  timer.status = "paused";
  timer.endAtMs = null;
  return true;
}

export function resumeTimerItem(timers: TimerItem[], id: string, nowMs: number): boolean {
  const timer = timers.find((t) => t.id === id);
  if (!timer || (timer.status !== "paused" && timer.status !== "idle")) return false;
  const remaining = timer.remainingMs > 0 ? timer.remainingMs : timer.durationMs;
  timer.remainingMs = remaining;
  timer.status = "running";
  timer.endAtMs = nowMs + remaining;
  timer.expiredAtMs = null;
  return true;
}

export function addTimerDurationItem(
  timers: TimerItem[],
  id: string,
  deltaMs: number,
  nowMs: number,
): { changed: boolean; wasRinging: boolean } {
  const timer = timers.find((t) => t.id === id);
  if (!timer) return { changed: false, wasRinging: false };
  const safeDelta = typeof deltaMs === "number" && isFinite(deltaMs) && deltaMs > 0 ? Math.round(deltaMs) : ONE_MINUTE_MS;

  if (timer.status === "ringing") {
    timer.status = "running";
    timer.remainingMs = safeDelta;
    timer.durationMs = Math.max(timer.durationMs, safeDelta);
    timer.endAtMs = nowMs + safeDelta;
    timer.expiredAtMs = null;
    return { changed: true, wasRinging: true };
  }

  const next = getTimerRemainingMs(timer, nowMs) + safeDelta;
  timer.remainingMs = next;
  timer.durationMs = Math.max(timer.durationMs, next);
  if (timer.status === "running") timer.endAtMs = nowMs + next;
  return { changed: true, wasRinging: false };
}

export function resetTimerItem(timers: TimerItem[], id: string): { changed: boolean; wasRinging: boolean } {
  const timer = timers.find((t) => t.id === id);
  if (!timer) return { changed: false, wasRinging: false };
  const wasRinging = timer.status === "ringing";
  if (timer.status === "idle" && timer.remainingMs === timer.durationMs && timer.endAtMs === null && timer.expiredAtMs === null) {
    return { changed: false, wasRinging: false };
  }
  timer.status = "idle";
  timer.remainingMs = timer.durationMs;
  timer.endAtMs = null;
  timer.expiredAtMs = null;
  return { changed: true, wasRinging };
}

export function deleteTimerItem(timers: TimerItem[], id: string): { changed: boolean; wasRinging: boolean } {
  const idx = findTimerIndex(timers, id);
  if (idx === -1) return { changed: false, wasRinging: false };
  const wasRinging = timers[idx]!.status === "ringing";
  timers.splice(idx, 1);
  return { changed: true, wasRinging };
}

export function pauseAllTimerItems(timers: TimerItem[], nowMs: number): boolean {
  let changed = false;
  for (const timer of timers) {
    if (timer.status === "running") {
      timer.remainingMs = getTimerRemainingMs(timer, nowMs);
      timer.status = "paused";
      timer.endAtMs = null;
      changed = true;
    }
  }
  return changed;
}

export function collectExpiredRunningTimers(timers: TimerItem[], nowMs: number): TimerItem[] {
  const expired: TimerItem[] = [];
  for (const timer of timers) {
    if (timer.status === "running" && timer.endAtMs !== null && nowMs >= timer.endAtMs) {
      timer.expiredAtMs = timer.endAtMs;
      timer.endAtMs = null;
      timer.remainingMs = 0;
      timer.status = "ringing";
      expired.push(timer);
    }
  }
  return expired;
}

export function addTimerPresetItem(
  presets: TimerPreset[],
  params: { id: string; label?: string; durationMs: number },
): TimerPreset | null {
  if (typeof params.durationMs !== "number" || !isFinite(params.durationMs) || params.durationMs <= 0) return null;
  const durationMs = Math.round(params.durationMs);
  const rawLabel = typeof params.label === "string" ? params.label.trim() : "";
  const preset: TimerPreset = { id: params.id, label: rawLabel || formatPresetDuration(durationMs), durationMs };
  presets.push(preset);
  return preset;
}

export function updateTimerPresetItem(
  presets: TimerPreset[],
  params: { id: string; label?: string; durationMs?: number },
): boolean {
  const preset = findPresetById(presets, params.id);
  if (!preset) return false;
  let changed = false;
  if (params.durationMs !== undefined) {
    if (typeof params.durationMs !== "number" || !isFinite(params.durationMs) || params.durationMs <= 0) return false;
    const nextDuration = Math.round(params.durationMs);
    if (preset.durationMs !== nextDuration) {
      preset.durationMs = nextDuration;
      changed = true;
    }
  }
  if (params.label !== undefined) {
    const trimmed = typeof params.label === "string" ? params.label.trim() : "";
    const nextLabel = trimmed || formatPresetDuration(preset.durationMs);
    if (preset.label !== nextLabel) {
      preset.label = nextLabel;
      changed = true;
    }
  }
  return changed;
}

export function deleteTimerPresetItem(presets: TimerPreset[], id: string): boolean {
  const idx = presets.findIndex((p) => p.id === id);
  if (idx === -1) return false;
  presets.splice(idx, 1);
  return true;
}
