export type Duration = { flag: string; label: string; seconds: number };

const DEFAULT_DURATION = '5m';

export const DURATIONS: Duration[] = [
  { flag: '90s', label: '90 seconds', seconds: 90 },
  { flag: '5m', label: '5 minutes', seconds: 300 },
  { flag: '10m', label: '10 minutes', seconds: 600 },
  { flag: '15m', label: '15 minutes', seconds: 900 },
  { flag: '30m', label: '30 minutes', seconds: 1800 },
  { flag: '45m', label: '45 minutes', seconds: 2700 },
  { flag: '1h', label: '1 hour', seconds: 3600 },
];

export function buildDropCommand(durationFlag: string, flags: string[]): string {
  const time = durationFlag === DEFAULT_DURATION ? [] : [`-t ${durationFlag}`];
  return ['drop photos', ...time, ...flags].join(' ');
}

export function expiryClock(sharedAt: Date, seconds: number, locale?: string): string {
  const expiresAt = new Date(sharedAt.getTime() + seconds * 1000);
  return expiresAt.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
}
