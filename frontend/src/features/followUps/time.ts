// Helpers for <input type="datetime-local"> (browser local time) ↔ ISO instants.

const pad = (n: number) => String(n).padStart(2, '0');

export function toLocalInput(date: Date): string {
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "2026-12-18T10:00" (local) → ISO, or null if empty / invalid. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Quick picks: later today (+2 h), tomorrow 10:00, in 3 days 10:00, next week 10:00. */
export function quickPicks(now = new Date()): { label: string; value: Date }[] {
  const at10 = (days: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(10, 0, 0, 0);
    return d;
  };
  const later = new Date(now.getTime() + 2 * 3_600_000);
  later.setMinutes(0, 0, 0);
  return [
    { label: 'In 2 hours', value: later },
    { label: 'Tomorrow 10:00', value: at10(1) },
    { label: 'In 3 days', value: at10(3) },
    { label: 'Next week', value: at10(7) },
  ];
}
