import type { TimerItem, TimerPreset } from "./types.mjs";

export const ONE_MINUTE_MS = 60 * 1000;

function pad2(n: number): string {
  const s = String(Math.max(0, Math.floor(n)));
  return s.length < 2 ? "0" + s : s;
}

export function parseTimerDurationMs(spec: string): number | null {
  if (typeof spec !== "string") {
    return null;
  }
  const trimmed = spec.trim().toLowerCase();
  if (!trimmed) {
    return null;
  }

  // HH:MM:SS or MM:SS
  if (trimmed.indexOf(":") !== -1) {
    const parts = trimmed.split(":");
    if (parts.length !== 2 && parts.length !== 3) {
      return null;
    }
    const nums: number[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part || !/^\d+$/.test(part)) {
        return null;
      }
      nums.push(parseInt(part, 10));
    }
    let totalSeconds = 0;
    if (nums.length === 3) {
      const hours = nums[0] || 0;
      const mins = nums[1] || 0;
      const secs = nums[2] || 0;
      totalSeconds = hours * 3600 + mins * 60 + secs;
    } else {
      const mins = nums[0] || 0;
      const secs = nums[1] || 0;
      totalSeconds = mins * 60 + secs;
    }
    return totalSeconds > 0 ? totalSeconds * 1000 : null;
  }

  // Plain numeric seconds (e.g. "90")
  if (/^\d+$/.test(trimmed)) {
    const seconds = parseInt(trimmed, 10);
    return seconds > 0 ? seconds * 1000 : null;
  }

  // Shorthand units: "1h30m15s", "5m", "45s", "1h 20m"
  const tokenRegex = /(\d+)\s*([hms])/g;
  let totalSeconds = 0;
  let matchedLength = 0;
  let match: RegExpExecArray | null = null;
  const compact = trimmed.replace(/\s+/g, "");
  while ((match = tokenRegex.exec(compact)) !== null) {
    const value = parseInt(match[1] || "0", 10);
    const unit = match[2];
    if (unit === "h") {
      totalSeconds += value * 3600;
    } else if (unit === "m") {
      totalSeconds += value * 60;
    } else if (unit === "s") {
      totalSeconds += value;
    }
    matchedLength += match[0].length;
  }
  if (matchedLength !== compact.length || totalSeconds <= 0) {
    return null;
  }
  return totalSeconds * 1000;
}

export function formatTimerDuration(ms: number, forceHours?: boolean): string {
  const safeMs = typeof ms === "number" && isFinite(ms) && ms > 0 ? ms : 0;
  const totalSeconds = Math.ceil(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (forceHours || hours > 0) {
    return pad2(hours) + ":" + pad2(minutes) + ":" + pad2(seconds);
  }
  return pad2(minutes) + ":" + pad2(seconds);
}

export function formatOvertimeDuration(overtimeMs: number): string {
  const safeMs = typeof overtimeMs === "number" && isFinite(overtimeMs) && overtimeMs > 0 ? overtimeMs : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return "-" + pad2(hours) + ":" + pad2(minutes) + ":" + pad2(seconds);
  }
  return "-" + pad2(minutes) + ":" + pad2(seconds);
}

export function formatPresetDuration(durationMs: number): string {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) {
    parts.push(hours + "h");
  }
  if (minutes > 0) {
    parts.push(hours > 0 || seconds > 0 ? minutes + "m" : minutes + " min");
  }
  if (seconds > 0) {
    parts.push(hours > 0 || minutes > 0 ? seconds + "s" : seconds + " sec");
  }
  return parts.join(" ");
}

export function getTimerRemainingMs(timer: TimerItem, nowMs: number): number {
  if (timer.status === "running" && timer.endAtMs !== null) {
    return Math.max(0, timer.endAtMs - nowMs);
  }
  if (timer.status === "ringing") {
    return 0;
  }
  return Math.max(0, timer.remainingMs);
}

export function getTimerOvertimeMs(
  timer: TimerItem,
  nowMs: number,
  overtimeEnabled: boolean,
): number {
  if (!overtimeEnabled || timer.status !== "ringing" || timer.expiredAtMs === null) {
    return 0;
  }
  return Math.max(0, nowMs - timer.expiredAtMs);
}

export function getTimerProgress(timer: TimerItem, nowMs: number): number {
  if (timer.durationMs <= 0) {
    return 0;
  }
  if (timer.status === "ringing") {
    return 0;
  }
  const remaining = getTimerRemainingMs(timer, nowMs);
  const ratio = remaining / timer.durationMs;
  if (ratio < 0) {
    return 0;
  }
  if (ratio > 1) {
    return 1;
  }
  return ratio;
}

export function findTimerIndex(timers: TimerItem[], id: string): number {
  for (let i = 0; i < timers.length; i++) {
    const item = timers[i];
    if (item && item.id === id) {
      return i;
    }
  }
  return -1;
}

export function findPresetById(presets: TimerPreset[], id: string): TimerPreset | null {
  for (let i = 0; i < presets.length; i++) {
    const item = presets[i];
    if (item && item.id === id) {
      return item;
    }
  }
  return null;
}

export function startTimerItem(
  timers: TimerItem[],
  params: { id: string; durationMs: number; label?: string },
  nowMs: number,
): TimerItem | null {
  if (typeof params.durationMs !== "number" || !isFinite(params.durationMs) || params.durationMs <= 0) {
    return null;
  }
  const durationMs = Math.round(params.durationMs);
  const label = typeof params.label === "string" ? params.label.trim() : "";
  const item: TimerItem = {
    id: params.id,
    label: label,
    durationMs: durationMs,
    remainingMs: durationMs,
    status: "running",
    endAtMs: nowMs + durationMs,
    expiredAtMs: null,
  };
  timers.push(item);
  return item;
}

export function pauseTimerItem(timers: TimerItem[], id: string, nowMs: number): boolean {
  const idx = findTimerIndex(timers, id);
  if (idx === -1) {
    return false;
  }
  const timer = timers[idx];
  if (!timer || timer.status !== "running") {
    return false;
  }
  timer.remainingMs = getTimerRemainingMs(timer, nowMs);
  timer.status = "paused";
  timer.endAtMs = null;
  return true;
}

export function resumeTimerItem(timers: TimerItem[], id: string, nowMs: number): boolean {
  const idx = findTimerIndex(timers, id);
  if (idx === -1) {
    return false;
  }
  const timer = timers[idx];
  if (!timer || (timer.status !== "paused" && timer.status !== "idle")) {
    return false;
  }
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
  const idx = findTimerIndex(timers, id);
  if (idx === -1) {
    return { changed: false, wasRinging: false };
  }
  const timer = timers[idx];
  if (!timer) {
    return { changed: false, wasRinging: false };
  }
  const safeDelta = typeof deltaMs === "number" && isFinite(deltaMs) && deltaMs > 0
    ? Math.round(deltaMs)
    : ONE_MINUTE_MS;

  if (timer.status === "ringing") {
    timer.status = "running";
    timer.remainingMs = safeDelta;
    timer.durationMs = Math.max(timer.durationMs, safeDelta);
    timer.endAtMs = nowMs + safeDelta;
    timer.expiredAtMs = null;
    return { changed: true, wasRinging: true };
  }

  if (timer.status === "running" && timer.endAtMs !== null) {
    const currentRemaining = Math.max(0, timer.endAtMs - nowMs);
    const nextRemaining = currentRemaining + safeDelta;
    timer.endAtMs = nowMs + nextRemaining;
    timer.remainingMs = nextRemaining;
    if (nextRemaining > timer.durationMs) {
      timer.durationMs = nextRemaining;
    }
    return { changed: true, wasRinging: false };
  }

  // paused or idle
  const nextRemaining = Math.max(0, timer.remainingMs) + safeDelta;
  timer.remainingMs = nextRemaining;
  if (nextRemaining > timer.durationMs) {
    timer.durationMs = nextRemaining;
  }
  return { changed: true, wasRinging: false };
}

export function resetTimerItem(
  timers: TimerItem[],
  id: string,
): { changed: boolean; wasRinging: boolean } {
  const idx = findTimerIndex(timers, id);
  if (idx === -1) {
    return { changed: false, wasRinging: false };
  }
  const timer = timers[idx];
  if (!timer) {
    return { changed: false, wasRinging: false };
  }
  const wasRinging = timer.status === "ringing";
  if (
    timer.status === "idle" &&
    timer.remainingMs === timer.durationMs &&
    timer.endAtMs === null &&
    timer.expiredAtMs === null
  ) {
    return { changed: false, wasRinging: false };
  }
  timer.status = "idle";
  timer.remainingMs = timer.durationMs;
  timer.endAtMs = null;
  timer.expiredAtMs = null;
  return { changed: true, wasRinging: wasRinging };
}

export function deleteTimerItem(
  timers: TimerItem[],
  id: string,
): { changed: boolean; wasRinging: boolean } {
  const idx = findTimerIndex(timers, id);
  if (idx === -1) {
    return { changed: false, wasRinging: false };
  }
  const timer = timers[idx];
  const wasRinging = Boolean(timer && timer.status === "ringing");
  timers.splice(idx, 1);
  return { changed: true, wasRinging: wasRinging };
}

export function pauseAllTimerItems(timers: TimerItem[], nowMs: number): boolean {
  let changed = false;
  for (let i = 0; i < timers.length; i++) {
    const timer = timers[i];
    if (timer && timer.status === "running") {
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
  for (let i = 0; i < timers.length; i++) {
    const timer = timers[i];
    if (timer && timer.status === "running" && timer.endAtMs !== null && nowMs >= timer.endAtMs) {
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
  if (typeof params.durationMs !== "number" || !isFinite(params.durationMs) || params.durationMs <= 0) {
    return null;
  }
  const durationMs = Math.round(params.durationMs);
  const rawLabel = typeof params.label === "string" ? params.label.trim() : "";
  const preset: TimerPreset = {
    id: params.id,
    label: rawLabel.length > 0 ? rawLabel : formatPresetDuration(durationMs),
    durationMs: durationMs,
  };
  presets.push(preset);
  return preset;
}

export function updateTimerPresetItem(
  presets: TimerPreset[],
  params: { id: string; label?: string; durationMs?: number },
): boolean {
  for (let i = 0; i < presets.length; i++) {
    const preset = presets[i];
    if (!preset || preset.id !== params.id) {
      continue;
    }
    let changed = false;
    if (params.durationMs !== undefined) {
      if (typeof params.durationMs !== "number" || !isFinite(params.durationMs) || params.durationMs <= 0) {
        return false;
      }
      const nextDuration = Math.round(params.durationMs);
      if (preset.durationMs !== nextDuration) {
        preset.durationMs = nextDuration;
        changed = true;
      }
    }
    if (params.label !== undefined) {
      const trimmed = typeof params.label === "string" ? params.label.trim() : "";
      const nextLabel = trimmed.length > 0 ? trimmed : formatPresetDuration(preset.durationMs);
      if (preset.label !== nextLabel) {
        preset.label = nextLabel;
        changed = true;
      }
    }
    return changed;
  }
  return false;
}

export function deleteTimerPresetItem(presets: TimerPreset[], id: string): boolean {
  for (let i = 0; i < presets.length; i++) {
    const preset = presets[i];
    if (preset && preset.id === id) {
      presets.splice(i, 1);
      return true;
    }
  }
  return false;
}
