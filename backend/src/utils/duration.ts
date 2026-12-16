// Durations in the env format validated by envSchema: 15m, 12h, 7d, 30s.
const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

export function durationToMs(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value);
  const amount = match?.[1];
  const unit = match?.[2] as keyof typeof UNIT_MS | undefined;
  if (amount === undefined || unit === undefined) {
    throw new Error('Invalid duration: expected a number followed by s, m, h or d');
  }
  return Number(amount) * UNIT_MS[unit];
}
