import { describe, expect, it } from 'bun:test';
import { createSampleLink, readSampleExpiry, SAMPLE_LIFETIME_MS } from '../../site/sample-link.ts';

const now = Date.UTC(2026, 0, 1, 12, 0, 0);

describe('sample link', () => {
  it('carries its expiry to the device that scans it', () => {
    const link = new URL(createSampleLink('https://drop.example', now + SAMPLE_LIFETIME_MS));

    expect(link.origin + link.pathname).toBe('https://drop.example/sample');
    expect(readSampleExpiry(link.hash, now)).toBe(now + SAMPLE_LIFETIME_MS);
  });

  it('stays expired when it is opened late', () => {
    const link = new URL(createSampleLink('https://drop.example', now));

    expect(readSampleExpiry(link.hash, now + 60_000)).toBe(now);
  });

  it('starts a fresh countdown when the page is opened without an expiry', () => {
    expect(readSampleExpiry('', now)).toBe(now + SAMPLE_LIFETIME_MS);
    expect(readSampleExpiry('#not/a/time', now)).toBe(now + SAMPLE_LIFETIME_MS);
  });

  it('never promises more than the sample lifetime', () => {
    const link = new URL(createSampleLink('https://drop.example', now + 86_400_000));

    expect(readSampleExpiry(link.hash, now)).toBe(now + SAMPLE_LIFETIME_MS);
  });
});
