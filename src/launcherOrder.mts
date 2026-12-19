// DMS gives unlisted built-ins (including Settings and Clipboard) priority
// over every explicitly ordered plugin. Include them when moving Clock first.
export function prioritizeClock(
  order: readonly string[],
  plugins: readonly string[],
  builtIns: Record<string, { defaultSectionPriority?: number }>,
): string[] {
  const priorities = new Map([["dms_settings_search", 2.35], ["dms_clipboard_search", 2.45]]);
  for (const [id, plugin] of Object.entries(builtIns)) {
    if (plugin.defaultSectionPriority !== undefined) priorities.set(id, plugin.defaultSectionPriority);
  }
  const implicit = [...priorities.keys()].filter(id => !order.includes(id))
    .sort((a, b) => priorities.get(a)! - priorities.get(b)!);
  // With no saved order DMS visits third-party plugins in registration order.
  // Once an order exists, leave any unlisted plugins to DMS's usual sorting.
  const remaining = order.length ? order : [...plugins, ...Object.keys(builtIns)];
  return [...new Set(["dmsClock", ...implicit, ...remaining])];
}

export function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

interface OrderBackup {
  previous: string[];
  applied: string[];
}

export function restoreClockOrder(current: readonly string[], backup: OrderBackup | null, defaultPriority: readonly string[]): string[] {
  if (current[0] !== "dmsClock") return current.slice();
  if (backup && Array.isArray(backup.previous) && Array.isArray(backup.applied)) {
    if (sameOrder(current, backup.applied)) return backup.previous.slice();
  } else if (sameOrder(current, defaultPriority)) {
    // The former button did not store a backup when moving Clock from the DMS default.
    return [];
  }

  // Other plugins moved since activation. Keep that order and move only Clock.
  const remaining = current.filter(id => id !== "dmsClock");
  const oldIndex = Array.isArray(backup?.previous) ? backup.previous.indexOf("dmsClock") : -1;
  if (oldIndex > 0) remaining.splice(oldIndex, 0, "dmsClock");
  return remaining;
}
