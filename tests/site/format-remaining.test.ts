import { expect, it } from 'bun:test';
import { formatRemaining } from '../../site/format-remaining.ts';

it('formats the time left as a clock', () => {
  expect(formatRemaining(299_400)).toBe('5:00');
  expect(formatRemaining(61_000)).toBe('1:01');
  expect(formatRemaining(3_723_000)).toBe('1:02:03');
  expect(formatRemaining(-5)).toBe('0:00');
});
