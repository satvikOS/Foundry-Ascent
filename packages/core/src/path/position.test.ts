import { describe, expect, it } from 'vitest';

import { readMermaid } from '@foundry/ai';
import { type pathRepo } from '@foundry/db';

import { PLAYBOOK } from './playbook/index.js';
import { CARD_HEAD, positionCard } from './position.js';
import { input, NO_READS, memory, VENTURE_ID } from './testing/inputs.js';
import { onStep, readTurnOf, replyOf, understood } from './testing/understood.js';
import { pathTurn, type PathTurnInput } from './turn.js';

/** "Where am I, what now?" for an invented preserves stall: code's card of where it stands, then what they need. */

const LOST = 'ok so the pier said maybe, the dorm shop said no. where does that leave me';
const ON = { reads: { ...NO_READS, steps: [onStep('pricing')] } };

describe('their position, as code draws it', () => {
  it('opens a reply the reading decides: the stage, what is proven and open, and the stages with this one marked', () => {
    const t = readTurnOf(
      LOST,
      understood({ kind: 'next', also: ['update'], points: ['The pier said maybe.'] }),
      ON,
    );
    expect(t.prompt.reading?.opened).toBe('position');
    const card = t.prompt.lead?.text ?? '';
    expect(card).toMatch(/^\*\*Stage \d of 7: [^*\n]+\*\*\n\n\| Proven \| Still open \|\n\|---\|---\|\n\| /u);
    const drawing = /```mermaid\n([\s\S]*?)\n```/u.exec(card)?.[1] ?? '';
    // Always a drawing of the subset the chat draws.
    expect(readMermaid(drawing).ok).toBe(true);
    expect(drawing.match(/\(You are here: /gu)).toHaveLength(1);
    expect(t.prompt.lead?.voice).toMatch(/^You are on stage one of seven, /u);
    expect(t.prompt.diagnose?.blocking).toBeTruthy();
  });

  it('counts as proven only what their record shows, never a stage they were placed at', () => {
    const talks = memory({
      type: 'evidence',
      title: 'Talks',
      content: 'Six market managers interviewed; four said spoiled fruit costs them every week.',
    });
    const t = readTurnOf(LOST, understood({ kind: 'next' }), { reads: { ...NO_READS, memory: [talks] } });
    const rows = (t.prompt.lead?.text ?? '').split('\n').filter((r) => /^\| (?!Proven|---)/u.test(r));
    const proven = rows.map((r) => r.split('|')[1]?.trim() ?? '').filter((c) => c !== '');
    expect(proven.length).toBeGreaterThan(0);
    // Each is a fact of theirs, or a criterion with its evidence after a colon: none is a bare name.
    for (const c of proven)
      expect(c === 'nothing yet' || c.includes(':') || /interviewed|managers/u.test(c)).toBe(true);
  });

  it('shows their record’s evidence as proven where no criterion holds it, and never a goal', () => {
    const lab = memory({
      type: 'evidence',
      title: 'Lab test',
      content: 'The coating kept a test panel 9 degrees cooler than bare metal.',
    });
    const goal = memory({
      type: 'milestone',
      title: 'Goal',
      content: 'Two warehouses sign paid roof trials.',
    });
    const t = readTurnOf(LOST, understood({ kind: 'next' }), {
      reads: { ...NO_READS, steps: [onStep('pricing')], memory: [lab, goal] },
    });
    const card = t.prompt.lead?.text ?? '';
    expect(card).toContain('9 degrees cooler');
    expect(card).not.toContain('nothing yet');
    expect(card).not.toContain('paid roof trials');
  });

  it('shows a fact once, as they said it, never a note that says it again with words of its own', () => {
    const bench = memory({
      type: 'evidence',
      title: 'Bench test',
      content:
        'On the bench the new filter caught 7 grams of grit an hour more than the stock part over an August week.',
    });
    const note = {
      ...bench,
      id: 'aaaaaaaa-0000-4000-8000-0000000000a1',
      origin: 'ai',
      content: 'The filter beat the stock part by 7 grams an hour on the hot bench.',
    };
    const growers = memory({
      type: 'evidence',
      title: 'Growers',
      content: 'Five growers called; three said grit clogs the line; none was asked what they would pay.',
    });
    const spares = memory({
      type: 'fact',
      title: 'Spares',
      content: 'Each grower keeps 7 spare filters in the shed.',
    });
    const t = readTurnOf(LOST, understood({ kind: 'next' }), {
      reads: { ...NO_READS, steps: [onStep('pricing')], memory: [note, bench, growers, spares] },
    });
    const card = t.prompt.lead?.text ?? '';
    // Their words, cut to a cell's twelve words: never the note's.
    expect(card).toContain('on the bench the new filter caught 7 grams of grit …');
    expect(card).not.toContain('hot bench');
    // Two things they said that share a number are two things.
    expect(card).toContain('7 spare filters');
    expect(card).toContain('five growers called; three said grit clogs the line; none was asked …');
  });

  it('opens once in a conversation: asked again, the writer goes on from it', () => {
    const first = readTurnOf(LOST, understood({ kind: 'next' }), ON);
    const again = readTurnOf('ok now what', understood({ kind: 'next' }), {
      ...ON,
      earlierReplies: [first.prompt.lead?.text ?? ''],
    });
    expect(first.prompt.reading?.opened).toBe('position');
    expect(again.prompt.reading?.opened).not.toBe('position');
  });

  it('opens a plain "what now" too', () => {
    const t = readTurnOf('so what now after the market day', understood({ kind: 'next' }), ON);
    expect(t.prompt.reading?.opened).toBe('position');
  });

  it('never opens an ask that only says "next" of something else, or asks how to do a thing', () => {
    for (const m of [
      'Which number by the next market would tell me the jars sell?',
      'How would I find out if the pier crowd buys?',
    ])
      expect(readTurnOf(m, understood({ kind: 'next' }), ON).prompt.reading?.opened).not.toBe('position');
  });

  it('stands whole in the reply, with the writer’s diagnosis after it and the step last', () => {
    const t = readTurnOf('Please get me organised.', null, {});
    const reply = replyOf(
      t,
      'Please get me organised.',
      'Nobody has seen the idea written down yet, and that is what blocks you. Do not build anything yet: no app, no logo.',
    );
    expect(reply).toContain(t.prompt.lead?.text.split('\n\nHere it is')[0] ?? '?');
    expect(reply).toMatch(/Do not build anything yet: no app, no logo\.\n\n\*\*Next:\*\*/u);
  });

  it('on a call is one sentence', () => {
    const t = readTurnOf('Please get me organised.', null, { channel: 'voice' });
    const said = replyOf(
      t,
      'Please get me organised.',
      'What blocks you is the page nobody has seen.',
      'voice',
    );
    expect(said).toMatch(/^You are on stage one of seven, pinning down the idea\. /u);
    expect(said).not.toMatch(/\||```|flowchart/u);
  });
});

/** The same card on a call, for an invented dog-wash trailer: said the way a mentor says it, never read as a table. */

const RINSELINE = {
  name: 'Rinseline',
  stage: 'validation' as const,
  oneLiner: 'A mobile dog-wash trailer that parks at apartment blocks on Saturdays.',
  domain: 'services',
  currentGoal: null,
};
const AT_THE_BLOCK = 'um hi so I am at the block now, setting up the trailer. what do I do';
const record = (over: Partial<pathRepo.PathRecord> = {}): pathRepo.PathRecord => ({
  ventureId: VENTURE_ID,
  stage: 'idea',
  intake: null,
  intakeBy: null,
  pivots: [],
  playbookVersion: 'x',
  version: 1,
  ...over,
});
const met = (criterionId: string, evidence: string): pathRepo.PathCriterionRecord => ({
  criterionId,
  status: 'met',
  evidence,
  stepId: null,
  sourceSessionId: 's1',
  updatedAt: '2026-11-10T10:00:00.000Z',
});
/** A call about where they stand, and code's card of it. */
function cardOnCall(message: string, over: Partial<PathTurnInput> = {}) {
  const turnInput: PathTurnInput = {
    ...input(message, { playbook: PLAYBOOK, venture: RINSELINE, reads: NO_READS }),
    continuity: {},
    earlierMessages: [],
    understanding: null,
    channel: 'voice',
    ...over,
  };
  const turn = pathTurn(turnInput);
  return { turn, card: positionCard(turnInput, turn.decision) };
}
const WHO_PAYS = met('idea-who-pays', 'The building manager pays; the dog owners use it.');
const SHOWN = {
  reads: {
    ...NO_READS,
    path: record({ stage: 'validation' }),
    criteria: [WHO_PAYS],
    steps: [onStep('first-ten-customers')],
  },
};
const words = (text: string): number => text.split(/\s+/u).filter((w) => w !== '').length;

describe('the card said aloud', () => {
  it('is two spoken sentences: the stage in words and what they do there, then what is shown and what is still open', () => {
    const { turn, card } = cardOnCall(AT_THE_BLOCK, SHOWN);
    expect(card.voice).toBe(
      'You are on stage three of seven, proving someone wants it. You have shown who the user is and who pays, and what is still open is a promise in one clear sentence and a test with a pass line.',
    );
    expect(words(card.voice)).toBeLessThanOrEqual(40);
    expect(card.voice).not.toContain(';');
    expect(card.voice).not.toContain('done so far:');
    expect(card.voice).not.toContain('the user and the payer by name');
    // The call opens with it (a business word gets its meaning after it for a first-time founder).
    expect(turn.prompt.lead?.voice).toMatch(
      /^You are on stage three of seven, proving someone wants it\. You have shown who the user is and who pays, and what is still open is a promise in one clear sentence and a test with a pass line\b/u,
    );
  });

  it('with nothing shown yet says the stage and what is open, and nothing of "nothing"', () => {
    const { card } = cardOnCall(AT_THE_BLOCK, {
      venture: { ...RINSELINE, stage: 'idea' },
      reads: { ...NO_READS, steps: [onStep('idea-on-a-page')] },
    });
    expect(card.voice).toBe(
      'You are on stage one of seven, pinning down the idea. What is still open is the idea on one page, and who the user is and who pays.',
    );
    expect(words(card.voice)).toBeLessThanOrEqual(40);
  });

  it('is the stage in bold, a two-column table and the stages drawn top to bottom, byte for byte', () => {
    const { card } = cardOnCall(AT_THE_BLOCK, SHOWN);
    expect(card.text).toBe(
      '**Stage 3 of 7: Prove someone wants it**\n\n| Proven | Still open |\n|---|---|\n| the user and the payer by name: The building manager pays … | a promise in one clear sentence |\n|  | a test with a pass line |\n|  | money or a signature from strangers |\n|  | a decision from the result |\n\n```mermaid\nflowchart TD\n  S1[Pin down the idea]\n  S2[Talk to customers]\n  S3(You are here: Prove someone wants it)\n  S4[Make the numbers work]\n  S5[Win first customers]\n  S6[Grow what works]\n  S7[Leave the Ain Center]\n  S1 --> S2\n  S2 --> S3\n  S3 --> S4\n  S4 --> S5\n  S5 --> S6\n  S6 --> S7\n```',
    );
    expect(card.text.startsWith(`**Stage 3 of 7: Prove someone wants it**\n\n${CARD_HEAD}\n`)).toBe(true);
    expect(readMermaid(/```mermaid\n([\s\S]*?)\n```/u.exec(card.text)?.[1] ?? '').ok).toBe(true);
  });

  it('says the newest proofs first on a call: the current stage’s, then the one before', () => {
    const { card } = cardOnCall(AT_THE_BLOCK, {
      venture: { ...RINSELINE, stage: 'commercialization' },
      reads: {
        ...NO_READS,
        path: record({ stage: 'commercialization' }),
        criteria: [
          WHO_PAYS,
          met('model-price', 'Twelve dollars a wash, said to nine owners; seven paid.'),
          met('sales-channel', 'The Saturday block beats the park: 14 washes to 3.'),
        ],
        steps: [onStep('first-ten-customers')],
      },
    });
    expect(card.voice).toMatch(
      /^You are on stage five of seven, winning first customers\. You have shown one channel that is ahead and a price tried on buyers, and what is still open is /u,
    );
    expect(card.voice).not.toContain('who the user is and who pays');
    expect(words(card.voice)).toBeLessThanOrEqual(40);
  });

  it('counts one experiment record for its own stage or the next, never for growth, and once', () => {
    // One completed experiment: as the record reads it, a test with a pass line, and customers who came back.
    const trial = memory({
      type: 'experiment',
      title: 'Saturday trial',
      content:
        'Six of twenty owners booked a wash at one block on Saturday. Four of them came back the week after.',
      attributes: { status: 'completed', result: 'Six of twenty booked; four came back.' },
    });
    const { card } = cardOnCall(AT_THE_BLOCK, {
      venture: { ...RINSELINE, stage: 'discovery' },
      reads: {
        ...NO_READS,
        path: record({ stage: 'discovery' }),
        memory: [trial],
        steps: [onStep('find-ten-people')],
      },
    });
    expect(card.text).toMatch(/^\*\*Stage 2 of 7: Talk to customers\*\*/u);
    const proven = card.text
      .split('\n')
      .filter((r) => /^\| (?!Proven|---)/u.test(r))
      .map((r) => r.split('|')[1]?.trim() ?? '')
      .filter((c) => c !== '');
    for (const c of proven) {
      expect(c).not.toContain('customers who come back');
      expect(c).not.toContain('sales that repeat without you');
    }
    // The record counts for the stage after theirs, once: the filter discriminates, the record is not inert.
    expect(proven.some((c) => c.startsWith('a test with a pass line: Saturday trial'))).toBe(true);
    expect(proven.filter((c) => c.includes('Saturday trial')).length).toBe(1);
    expect(card.voice).not.toContain('customers who come back');
  });
});

/**
 * The third round, for an invented knife-sharpening van that visits restaurant kitchens on Mondays: the card is the
 * card byte for byte on a typed reply (the glossary wrote into a cell: round 2), and a cut cell never ends on a function
 * word.
 */

const EDGEWISE = {
  name: 'Edgewise',
  stage: 'validation' as const,
  oneLiner: 'A knife-sharpening van that visits restaurant kitchens on Monday mornings.',
  domain: 'services',
  currentGoal: null,
};
/** A typed turn about where they stand, and code's card of it. */
function cardTyped(message: string, over: Partial<PathTurnInput> = {}, known: readonly string[] = []) {
  const turnInput: PathTurnInput = {
    ...input(message, { playbook: PLAYBOOK, venture: EDGEWISE, reads: NO_READS }),
    continuity: {},
    earlierMessages: [],
    understanding: null,
    ...over,
  };
  const turn = pathTurn(turnInput);
  return { turn, card: positionCard(turnInput, turn.decision, known) };
}
/** The Proven cells of a card's table. */
const provenCells = (text: string): string[] =>
  text
    .split('\n')
    .filter((r) => /^\| (?!Proven|---)/u.test(r))
    .map((r) => r.split('|')[1]?.trim() ?? '')
    .filter((c) => c !== '');
const ON_PAY = (evidence: string): Partial<PathTurnInput> => ({
  reads: {
    ...NO_READS,
    path: record({ stage: 'validation' }),
    criteria: [met('idea-who-pays', evidence)],
    steps: [onStep('will-anyone-pay')],
  },
});

describe('the card on a typed reply for a first-time founder', () => {
  it('opens the lead byte for byte, and a business word after the card still gets its meaning', () => {
    const { turn, card } = cardTyped(
      'Where do I stand? And give me the plan.',
      ON_PAY('The head chef pays; the kitchen porters use it.'),
    );
    const lead = turn.prompt.lead?.text ?? '';
    expect(lead.startsWith(card.text)).toBe(true);
    // The cell is the criterion's name, within its twelve words: no gloss in it.
    expect(card.text).toContain('| a test with a pass line |');
    expect(lead).toContain('| a test with a pass line |');
    // The step's part after the card says "pass line" too, and there the meaning follows the first use.
    const after = lead.slice(card.text.length);
    expect(after).toContain('pass line (the number that means it worked, set before you start)');
  });
});

describe('a cut cell ends on a word that carries something', () => {
  // The criterion's name takes seven of the cell's twelve words: the evidence is cut after five.
  it.each([
    ['The head chef pays, and the porters use it each Monday.', 'The head chef pays …'],
    ['Two kitchens pay, of the twelve we asked, every Monday.', 'Two kitchens pay …'],
    ['Two kitchens pay now. The porters use it each week.', 'Two kitchens pay now …'],
    ['One kitchen pays for the van by the hour at the back door.', 'One kitchen pays …'],
    ['Three kitchens pay twelve dollars a knife on Mondays.', 'Three kitchens pay twelve dollars …'],
  ])('%s', (evidence, shown) => {
    const { card } = cardTyped('Where do I stand?', ON_PAY(evidence));
    const proven = provenCells(card.text);
    expect(proven).toHaveLength(1);
    expect(proven[0]).toBe(`the user and the payer by name: ${shown}`);
    for (const c of proven) expect(c).not.toMatch(/\b(?:and|or|the|an?|of|to|with|for|in|on|at|by) …$/iu);
  });
});

describe('a record told twice is one Proven row', () => {
  it('keeps the longest telling and drops a shorter one that starts the same way', () => {
    const long =
      'six kitchens visited; four said the knives go blunt by Thursday; none was asked about a price';
    const { card } = cardTyped('Where do I stand?', ON_PAY('The head chef pays; the porters use it.'), [
      long,
      'six kitchens visited; four said the knives go blunt by Thursday',
      'two vans quoted for the route',
    ]);
    const proven = provenCells(card.text);
    expect(proven.filter((c) => c.startsWith('six kitchens visited'))).toHaveLength(1);
    expect(proven.some((c) => c.startsWith('two vans quoted'))).toBe(true);
    // The longest telling is the one kept, cut to the cell.
    expect(proven.find((c) => c.startsWith('six kitchens visited'))).toMatch(
      /^six kitchens visited; four said the knives go blunt by Thursday(?:;| …)/u,
    );
  });
});
