import { describe, expect, it } from 'bun:test';
import { mapWithLimit } from '../../src/core/map-with-limit.ts';

describe('mapWithLimit', () => {
  it('keeps results in order and never exceeds the limit', async () => {
    let running = 0;
    let peak = 0;

    const results = await mapWithLimit([5, 1, 4, 2, 3], 2, async (delay) => {
      running++;
      peak = Math.max(peak, running);
      await Bun.sleep(delay);
      running--;
      return delay * 10;
    });

    expect(results).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
  });
});
