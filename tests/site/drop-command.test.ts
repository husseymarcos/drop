import { describe, expect, it } from 'bun:test';
import { buildDropCommand, expiryClock } from '../../site/drop-command.ts';

describe('drop command builder', () => {
  it('leaves out the time when it is the default', () => {
    expect(buildDropCommand('5m', [])).toBe('drop photos');
  });

  it('adds the chosen time and flags', () => {
    expect(buildDropCommand('30m', ['-a marcos', '-p 9000']))
      .toBe('drop photos -t 30m -a marcos -p 9000');
  });

  it('tells when a link shared now stops working', () => {
    const sharedAt = new Date(2026, 0, 1, 15, 40);

    expect(expiryClock(sharedAt, 30 * 60, 'en-GB')).toBe('16:10');
  });
});
