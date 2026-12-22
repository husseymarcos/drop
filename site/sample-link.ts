export const SAMPLE_LIFETIME_MS = 5 * 60 * 1000;

export function createSampleLink(origin: string, expiresAt: number): string {
  return `${origin}/sample#${Math.floor(expiresAt / 1000).toString(36)}`;
}

export function readSampleExpiry(hash: string, now: number): number {
  const latestExpiry = now + SAMPLE_LIFETIME_MS;
  const token = hash.replace(/^#/, '');
  if (!/^[0-9a-z]{5,8}$/.test(token)) return latestExpiry;
  return Math.min(Number.parseInt(token, 36) * 1000, latestExpiry);
}
