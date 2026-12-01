import { describe, expect, it } from 'vitest';

import { readTurnOf, sumOf, understood } from './testing/understood.js';

/** Asked yes or no of their own figures (an invented jam stall), the yes or no comes first; the sums are the writer's. */

const SUM = sumOf({
  label: 'what is left a week',
  unit: '$',
  value: 126,
  said: '$126',
  working: '140 × ($3.50 − $2.60)',
  asked: true,
});

describe('a yes or no beside their figures', () => {
  it('is never opened by code’s sum: the writer answers it first, with the sum to use', () => {
    const asked =
      'The small jar keeps 26 percent and the big one 35, so I should only grow the big one, is that right?';
    const t = readTurnOf(asked, understood({ kind: 'choice', sums: [SUM] }), {});
    expect(t.prompt.reading?.opened).not.toBe('sum');
    expect(JSON.stringify(t.prompt)).toContain('$126');
  });

  it('is opened by the sum when the figure itself is asked too', () => {
    const asked =
      'The small jar keeps 26 percent and the big one 35. How much is left a week, is that right?';
    expect(readTurnOf(asked, understood({ kind: 'choice', sums: [SUM] }), {}).prompt.reading?.opened).toBe(
      'sum',
    );
  });
});
