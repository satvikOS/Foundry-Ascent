import { describe, expect, it } from 'vitest';

import { type pathRepo } from '@foundry/db';

import { CARD_HEAD } from './position.js';
import { PLAYBOOK } from './playbook/index.js';
import { NO_READS, TODAY, VENTURE_ID } from './testing/inputs.js';
import { onStep, readTurnOf, replyOf, understood } from './testing/understood.js';
import { fitTurn, type PathTurn } from './turn.js';

/**
 * Code's card of where they stand, for an invented bicycle-repair cart at a train station: it opens a where-ask whatever
 * play matched, is said once on a call, and the step fitted under it carries the turn's day.
 */

const SPOKEWELL = {
  name: 'Spokewell',
  stage: 'growth' as const,
  oneLiner: 'A bicycle repair cart that stands at the train station on weekday mornings.',
  domain: 'services',
  currentGoal: null,
};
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
const AT_GROWTH = { ...NO_READS, path: record({ stage: 'growth' }), steps: [onStep('retention')] };
const RAISE = 'Where do we stand right now? My partner thinks we should raise a seed round before summer.';

/** The reading took the ask for the raise-or-grow play's question, as it did on chat. */
const READ_AS_RAISE = understood({
  kind: 'question',
  ask: 'whether to raise a round now or grow on sales',
  playId: 'raise-or-grow',
  points: ['Grow on sales unless a window closes.'],
});
const PLAY_ANSWER = 'Grow on sales unless one thing is true';

describe('the card on a where-ask that a play answers too', () => {
  it('under a reading that matched the play, opens with the card, and the play’s answer follows it', () => {
    const t = readTurnOf(RAISE, READ_AS_RAISE, { venture: SPOKEWELL, reads: AT_GROWTH, started: true });
    expect(t.decision.play?.id).toBe('raise-or-grow');
    expect(t.prompt.reading?.opened).toBe('position');
    const lead = t.prompt.lead?.text ?? '';
    expect(lead).toMatch(/^\*\*Stage 6 of 7: Grow what works\*\*\n\n\| Proven \| Still open \|\n/u);
    expect(t.prompt.ask?.answer ?? '').toContain(PLAY_ANSWER);
    expect(t.prompt.diagnose?.blocking).toBeTruthy();
  });

  it('with the play matched by its phrase, the same', () => {
    const asked = 'Where do we stand right now? Should we raise a seed round before summer?';
    const t = readTurnOf(asked, null, { venture: SPOKEWELL, reads: AT_GROWTH, started: true });
    expect(t.decision.play?.id).toBe('raise-or-grow');
    expect(t.prompt.lead?.text ?? '').toMatch(
      /^\*\*Stage 6 of 7: Grow what works\*\*\n\n\| Proven \| Still open \|\n/u,
    );
    expect(t.prompt.ask?.answer ?? '').not.toBe('');
  });

  it('stands whole in the reply: the card, the answer, then the step', () => {
    const t = readTurnOf(RAISE, READ_AS_RAISE, { venture: SPOKEWELL, reads: AT_GROWTH, started: true });
    const answer =
      'Grow on sales unless one thing is true: there is a window that closes, and your own numbers show that money now captures it. If more cash would not bring customers faster, do not give up shares for it.';
    const reply = replyOf(t, RAISE, answer);
    expect(reply.indexOf(CARD_HEAD)).toBeGreaterThanOrEqual(0);
    expect(reply.indexOf(PLAY_ANSWER)).toBeGreaterThan(reply.indexOf('```'));
    expect(reply).toMatch(/do not give up shares for it\.\n\n\*\*Next:\*\*/u);
  });
});

describe('the card on a call', () => {
  const AT_DISCOVERY = {
    ...NO_READS,
    path: record({ stage: 'discovery' }),
    steps: [onStep('find-ten-people')],
  };
  const spoken = {
    venture: { ...SPOKEWELL, stage: 'discovery' as const },
    reads: AT_DISCOVERY,
    started: true,
    channel: 'voice' as const,
  };

  it('is said once: asked where they stand again, the next where-ask gets the step, not the stage', () => {
    const first = readTurnOf('Where do we stand right now?', null, spoken);
    const said = first.prompt.lead?.voice ?? '';
    expect(said).toMatch(/^You are on stage two of seven, talking to customers\./u);
    const again = readTurnOf('So where do we stand now, honestly?', null, {
      ...spoken,
      earlierMessages: ['Where do we stand right now?'],
      earlierReplies: [said],
      previousReply: said,
    });
    expect(again.prompt.lead?.voice ?? '').not.toMatch(/\bYou are on stage \w+ of \w+\b/u);
    expect(again.prompt.lead?.text ?? '').not.toContain(CARD_HEAD);
  });
});

describe('the step fitted under the card carries the turn’s day', () => {
  const STEP = {
    title: 'Ask the station master for a Tuesday morning slot',
    items: [],
    doneWhen: 'He names a day.',
    dueOn: '2026-12-08',
    template: null,
  };
  /** A turn whose writer may keep the open step ("NEXT: same"), with a day that has passed stored on it. */
  function stale(): PathTurn {
    const base = readTurnOf('Where do we stand right now?', null, {
      venture: { ...SPOKEWELL, stage: 'discovery' as const },
      reads: { ...NO_READS, path: record({ stage: 'discovery' }), steps: [onStep('find-ten-people')] },
      started: true,
    });
    const step = base.decision.step;
    if (step === null) throw new Error('no step');
    const own = { ...step, view: { ...step.view, id: 'own-open-step', status: 'now' as const } };
    return {
      ...base,
      decision: { ...base.decision, own, fitInto: { ...own, storedVersion: 2 } },
      prompt: {
        ...base.prompt,
        step: STEP,
        fit: {
          title: STEP.title,
          parts: [],
          doneWhen: STEP.doneWhen,
          trap: null,
          way: null,
          open: { title: STEP.title, doneWhen: STEP.doneWhen, dueOn: '2026-11-20' },
          hours: null,
          dueOn: '2026-11-20',
        },
      },
    };
  }

  it('"same" keeps the step’s own day when the stored one has passed', () => {
    const kept = fitTurn(PLAYBOOK, stale(), 'same', TODAY);
    expect(kept.prompt.fit?.done).toBe(true);
    expect(kept.prompt.step?.dueOn).toBe('2026-12-08');
  });

  it('a fitted title on the stored open step, with no news, keeps it the same way', () => {
    const kept = fitTurn(PLAYBOOK, stale(), { title: STEP.title, doneWhen: STEP.doneWhen }, TODAY);
    expect(kept.prompt.step?.dueOn).toBe('2026-12-08');
  });
});
