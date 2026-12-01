import { describe, expect, it } from 'vitest';

import { checkSums } from './sums.js';

/** What an hour pays, for an invented mobile bike mechanic: money over minutes is made money over hours. */

function hourly(
  message: string,
  history: string,
  expr: string,
  inputs: Record<string, [number, '$' | 'count' | 'time']>,
) {
  return checkSums(
    {
      inputs: Object.entries(inputs).map(([name, [value, unit]]) => ({ name, value, unit, from: 'message' })),
      sums: [{ label: 'what an hour pays you', unit: '$', noun: null, expr, round: 'none', asked: true }],
    },
    { message, history, record: [] },
    { labelOk: (l) => l, askText: message },
  );
}

describe('what an hour pays', () => {
  it('is worked over hours when the times were given in minutes', () => {
    const read = hourly(
      'A service is $70, parts $12 and $4 of fuel; 40 minutes on the bike and 20 riding there. What does an hour pay me?',
      '',
      '(price - parts - fuel) / (work + ride)',
      { price: [70, '$'], parts: [12, '$'], fuel: [4, '$'], work: [40, 'time'], ride: [20, 'time'] },
    );
    expect(read.sums[0]?.said).toBe('$54');
    expect(read.sums[0]?.working).toBe('($70 − $12 − $4) ÷ ((40 + 20) ÷ 60)');
    expect(read.mends).toContain('minutes');
  });

  it('is in minutes too when a follow-up gives bare numbers and the talk counted minutes', () => {
    const read = hourly(
      'and if a friend does the cleaning so it is 30 on the bike, same riding, per hour?',
      'A service is $70, parts $12 and $4 of fuel; 40 minutes on the bike and 20 riding there.',
      '(price - parts - fuel) / (work + ride)',
      { price: [70, '$'], parts: [12, '$'], fuel: [4, '$'], work: [30, 'count'], ride: [20, 'count'] },
    );
    expect(read.sums[0]?.said).toBe('$64.80');
  });

  it('stays as it is when the time was given in hours', () => {
    const read = hourly(
      'A 3 hour shift pays $84 and the bus is $6. What is that an hour?',
      '',
      '(pay - bus) / shift',
      { pay: [84, '$'], bus: [6, '$'], shift: [3, 'time'] },
    );
    expect(read.sums[0]?.said).toBe('$26');
    expect(read.mends).not.toContain('minutes');
  });
});
