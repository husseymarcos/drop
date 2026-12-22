import { describe, expect, it } from 'bun:test';
import { parseCliArgs } from '../../src/cli/args-parser.ts';
import { buildDropCommand, DURATIONS, expiryClock } from '../../site/drop-command.ts';

describe('drop command builder', () => {
  it('leaves out the time when it is the default', () => {
    expect(buildDropCommand('5m', [])).toBe('drop photos');
  });

  it('adds the chosen time and flags', () => {
    expect(buildDropCommand('30m', ['-a marcos', '-p 9000']))
      .toBe('drop photos -t 30m -a marcos -p 9000');
  });

  it('only offers commands the CLI accepts', () => {
    for (const duration of DURATIONS) {
      const command = buildDropCommand(duration.flag, ['-a marcos', '--host en0', '-p 9000']);
      expect(() => parseCliArgs(command.split(' ').slice(1))).not.toThrow();
    }
  });

  it('tells when a link shared now stops working', () => {
    const sharedAt = new Date(2026, 0, 1, 15, 40);

    expect(expiryClock(sharedAt, 30 * 60, 'en-GB')).toBe('16:10');
  });
});
