import { describe, expect, it } from 'vitest';

import { readTurnOf, replyOf, understood } from './testing/understood.js';

/** A comparison laid out as a table on a turn the rules decide (an invented preserves stall): their facts side by side stand. */

const ASKED =
  'Stall at the pier is $40 a day and I sold 30 jars there, the dorm shop takes 25% and sold 12. Which is better?';
const TABLE =
  '| | Pier | Dorm shop |\n|---|---|---|\n| Cost | $40 a day | 25% of each sale |\n| Jars sold | 30 | 12 |';

function reply(draft: string): string {
  const t = readTurnOf(
    ASKED,
    understood({ kind: 'question', points: ['Pier $40 a day, 30 jars; shop 25%, 12 jars.'] }),
    {},
  );
  return replyOf(t, ASKED, draft);
}

describe('a table under the server’s lead', () => {
  it('stands whole: a row of their own figures is no restatement of them', () => {
    const said = reply(
      `The pier, by what you sold.\n\n${TABLE}\n\nThe pier sold more than twice as many jars for one flat cost.`,
    );
    expect(said).toContain(TABLE);
    expect(said).toMatch(/one flat cost\.\n\n\*\*Next:\*\*/u);
  });

  it('goes whole when a row holds a figure nobody gave', () => {
    const said = reply(
      `The pier, by what you sold.\n\n${TABLE}\n| Profit a month | $1,730 | $517 |\n\nThe pier sold more than twice as many jars for one flat cost.`,
    );
    expect(said).not.toMatch(/\||\$1,730/u);
    expect(said).toContain('The pier sold more than twice as many jars for one flat cost.');
  });
});

describe('a list under the server’s lead', () => {
  it('reads its own earlier items: a figure worked from them stands, and the list with it', () => {
    const asked = 'I sold 30 jars at $8 and the stall was $40 a day for two days. What did I keep?';
    const t = readTurnOf(asked, understood({ kind: 'question', points: ['30 jars at $8.'] }), {});
    const list = '1. Sales: 30 × $8 = $240.\n2. Stall: 2 × $40 = $80.\n3. That leaves $160.';
    expect(
      replyOf(t, asked, `Here is the money, line by line:\n\n${list}\n\nThat is before the jars themselves.`),
    ).toContain(list);
  });
});
