import { describe, expect, it } from 'vitest';

import { renderGuidance, type PromptGuidance } from '../prompts/guidance.js';
import { STEP_ONLY, TODAY } from '../testing/path-fixtures.js';
import { buildSupportIndex } from './citation-support.js';
import { SentenceGate } from './sentence-gate.js';

/** A chat reply with lists, tables and a drawing, for an invented kiln studio: each block is shown whole or not at all. */

const SAID =
  'I rent one kiln at $40 a week. 14 students used it in October and 2 waited a day. Should I rent a second?';
const WHOLE: PromptGuidance = {
  ...STEP_ONLY,
  firstTime: false,
  said: SAID,
  reading: {
    kind: 'choice',
    ask: 'whether a second kiln pays',
    secondAsk: null,
    points: ['Two of 14 waited, once.'],
    record: [],
    avoid: null,
    opened: null,
    referral: null,
    inOrder: false,
  },
};

function write(
  draft: string,
  guidance: PromptGuidance = WHOLE,
  options: { readonly by?: number; readonly spoken?: boolean; readonly shownBefore?: string } = {},
): { text: string; dropped: string[] } {
  const gate = new SentenceGate({
    personaName: 'Thomas',
    mentor: true,
    otherVentureNames: [],
    otherVentureCanaries: [],
    founderText: SAID,
    guidance,
    today: TODAY,
    keepDropped: true,
    knownFigures: SAID,
    support: buildSupportIndex({ evidence: [], founderText: SAID, guidanceText: '' }),
    ...(options.spoken === true ? { spoken: true, spokenWordBudget: 90 } : {}),
    ...(options.shownBefore === undefined ? {} : { shownBefore: options.shownBefore }),
  });
  const units = [...gate.open().units];
  const by = options.by ?? draft.length;
  for (let i = 0; i < draft.length; i += by) units.push(...gate.push(draft.slice(i, i + by)).units);
  units.push(...gate.end().units);
  return {
    text: units
      .map((u) => (options.spoken === true ? u.spoken : u.text))
      .join(options.spoken === true ? ' ' : ''),
    dropped: gate.trace.dropped.map((d) => d.why ?? d.reason),
  };
}

const TABLE =
  '| | One kiln | Two kilns |\n|---|---|---|\n| A week | $40 | $80 |\n| Waited in October | 2 of 14 | none yet |';

describe('a table', () => {
  it('stands whole, however it streams', () => {
    for (const by of [3, 17, 1000]) {
      const { text } = write(
        `Not yet: 2 of 14 waited, once.\n\n${TABLE}\n\nAsk the two who waited what it cost them.`,
        WHOLE,
        { by },
      );
      expect(text).toContain(TABLE);
      expect(text).toMatch(/Ask the two who waited/u);
    }
  });

  it('with a figure nobody gave, goes whole, never one row', () => {
    const made = TABLE.replace('| $80 |', '| $95 |');
    const { text, dropped } = write(
      `Not yet: 2 of 14 waited, once.\n\n${made}\n\nAsk the two who waited what it cost them.`,
    );
    expect(text).not.toMatch(/\| A week|\| Waited|One kiln/u);
    expect(dropped).toContain('table');
    expect(text).toMatch(/Ask the two who waited/u);
  });
});

describe('a list', () => {
  it('stands whole, or goes whole when an item went', () => {
    const list =
      '1. Ask the 2 who waited what a day cost.\n2. Count the free days in November.\n3. Decide by the end of the month.';
    expect(write(`Not yet: 2 of 14 waited, once.\n\n${list}`).text).toContain(list);
    const made = list.replace('Count the free days in November.', 'Expect 75 more students by May.');
    const { text, dropped } = write(`Not yet: 2 of 14 waited, once.\n\n${made}\n\nThen look again.`);
    expect(text).not.toMatch(/Ask the 2 who waited|Decide by/u);
    expect(dropped).toContain('list');
  });
});

describe('a drawing', () => {
  const DRAWING =
    '```mermaid\nflowchart LR\n  A[Ask the 2 who waited] --> B{Would 1 pay more?}\n  B -->|yes| C[Rent the second kiln]\n  B -->|no| D[Book the free days better]\n```';
  it('of the subset is shown as it is, and once', () => {
    const { text } = write(`Not yet: 2 of 14 waited, once.\n\n${DRAWING}\n\n${DRAWING}`, WHOLE, { by: 9 });
    expect(text.match(/```mermaid/gu)).toHaveLength(1);
    expect(text).toContain('flowchart LR\n  A[Ask the 2 who waited] --> B{Would 1 pay more?}');
    // The second one is said as its labels.
    expect(text).toMatch(/1\. Ask the 2 who waited\n2\. Would 1 pay more\?/u);
  });

  it('that is no drawing of ours is said as a numbered list of its labels', () => {
    const { text } = write(
      'Not yet: 2 of 14 waited, once.\n\n```mermaid\nflowchart TD\nA[Ask the 2 who waited] --> B[Decide]\nstyle A fill:#f00\n```',
    );
    expect(text).not.toContain('```');
    expect(text).toMatch(/1\. Ask the 2 who waited\n2\. Decide/u);
  });

  it('with a figure nobody gave goes whole', () => {
    const { text, dropped } = write(
      'Not yet: 2 of 14 waited, once.\n\n```mermaid\nflowchart TD\nA[Rent at $95] --> B[Done]\n```\n\nAsk the two first.',
    );
    expect(text).not.toMatch(/Rent at|```/u);
    expect(dropped).toContain('mermaid_figure');
  });

  it('is never said on a call: its labels are', () => {
    const { text } = write(`Not yet: 2 of 14 waited, once.\n\n${DRAWING}`, WHOLE, { spoken: true });
    expect(text).not.toMatch(/```|-->|flowchart/u);
  });

  it('on a reply held to the contract too', () => {
    expect(write(`Rent nothing yet.\n\n${DRAWING}`, { ...STEP_ONLY, said: SAID }).text).toContain(
      '```mermaid\nflowchart LR',
    );
  });
});

describe('what the writer says under their position', () => {
  const card = {
    text: '| Stage | Proven | Still open |\n|---|---|---|\n| 3 of 7: Prove someone wants it | 14 used it | a paid pilot |',
    voice: 'You are on stage 3 of 7.',
  };
  const diagnose = {
    blocking: 'a paid pilot: nothing shown yet',
    premature: 'building before anyone has paid for it',
    notYet: 'building',
  };
  it('is needs before wants, in order, and no second drawing', () => {
    for (const g of [
      { ...STEP_ONLY, lead: card, diagnose },
      { ...WHOLE, lead: card, diagnose },
    ]) {
      const text = renderGuidance(g, 'text', { today: TODAY });
      expect(text).toMatch(/draw no other diagram/u);
      expect(text).toMatch(
        /what blocks them now \(a paid pilot: nothing shown yet\), said plainly; what they want to do that comes too early \(building before anyone has paid for it\); the one step is added below/u,
      );
      expect(text).toMatch(/No praise, never agree with a plan their record goes against/u);
      expect(renderGuidance(g, 'voice', { today: TODAY })).toMatch(
        /opens with where they stand, in one sentence/u,
      );
    }
  });
});

describe('a second draft that goes on from what was shown', () => {
  it('says none of it again', () => {
    const shown = 'Not yet: 2 of 14 waited, once, and both on the same Friday.';
    const { text } = write(`${shown} Ask those two what a sure slot is worth to them.`, WHOLE, {
      shownBefore: shown,
    });
    expect(text).not.toContain('both on the same Friday');
    expect(text).toContain('Ask those two what a sure slot is worth to them.');
  });
});

describe('questions to them', () => {
  it('are one at most: the first stands, the ones after it go', () => {
    const { text } = write(
      'Not yet: 2 of 14 waited, once. Which Friday did you see it? Did both of them come back later? Ask them before you rent.',
    );
    expect(text).toContain('Which Friday did you see it?');
    expect(text).not.toContain('Did both of them come back later?');
    expect(text).toContain('Ask them before you rent.');
  });

  it('never counts a label or the words they will say', () => {
    const { text } = write(
      'Not yet: 2 of 14 waited, once. The weak spot? Ask them straight: “What would a sure Friday slot be worth to you?” Then decide.',
    );
    expect(text).toContain('“What would a sure Friday slot be worth to you?”');
  });
});

describe('the writer thinking aloud', () => {
  it('is never said: the start-over and the rest of its paragraph go', () => {
    const { text } = write(
      'Not yet: 2 of 14 waited, once. Wait—let me recalculate that. It is 1 in 7, so $40 more a week.\n\nAsk the two who waited first.',
    );
    expect(text).toContain('Not yet: 2 of 14 waited, once.');
    expect(text).not.toMatch(/Wait|recalculate|1 in 7/u);
    expect(text).toContain('Ask the two who waited first.');
  });
});

describe('a drawing under a position card that drew one', () => {
  it('is said as a list: one drawing a reply', () => {
    const lead = {
      text: '| Stage | Proven | Still open |\n|---|---|---|\n| 3 of 7: Prove someone wants it | 14 used it | a paid pilot |\n\n```mermaid\nflowchart LR\n  S1[Pin it down] --> S2(You are here: Prove it)\n```',
      voice: 'You are on stage 3 of 7.',
    };
    const drawing = '```mermaid\nflowchart TD\n  A[Ask both students] --> B{Would a sure slot pay?}\n```';
    const { text } = write(`Rent nothing yet.\n\n${drawing}`, { ...WHOLE, lead });
    expect(text.match(/```mermaid/gu) ?? []).toHaveLength(1);
    expect(text).toContain('You are here: Prove it');
  });
});
