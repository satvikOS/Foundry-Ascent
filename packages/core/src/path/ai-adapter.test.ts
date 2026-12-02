import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { spokenStepLine, writtenStepLine, type PathPromptGuidance } from './ai-adapter.js';
import { PLAYBOOK } from './playbook/index.js';

/**
 * What a call says of every referral, as `@foundry/ai` keeps it for the lab's grader (validators/spoken-referrals.fixture.json,
 * made by spoken-referrals.fixture.test.ts from a copy of the playbook's referrals, since that package cannot import this one).
 */
const SPOKEN_REFERRALS = new URL('../../../ai/src/validators/spoken-referrals.fixture.json', import.meta.url);

describe('the spoken referrals fixture holds every referral of the playbook (review, 2026-12-01)', () => {
  it('each play that names who decides is in it, word for word and of its risk, in every spoken shape, and no other play is', () => {
    const held = JSON.parse(readFileSync(SPOKEN_REFERRALS, 'utf8')) as readonly {
      readonly id: string;
      readonly who: string | null;
      readonly bring: string | null;
      readonly category: string | null;
      readonly shape: string;
      readonly text: string;
    }[];
    const named = PLAYBOOK.plays.filter((p) => p.referral !== null);
    expect(named.length).toBeGreaterThan(0);
    for (const play of named) {
      const entries = held.filter((e) => e.id === play.id);
      // A legal play's referral is also said before they answer a letter (turn.ts `tellsLegalLetter`).
      const shapes = [
        'held',
        'opening',
        'said',
        'told',
        'whole',
        ...(play.referral?.category === 'legal' ? ['letter'] : []),
      ];
      expect(entries.map((e) => e.shape).sort(), play.id).toEqual(shapes.sort());
      for (const e of entries) {
        expect(e.who, play.id).toBe(play.referral?.who);
        expect(e.bring, play.id).toBe(play.referral?.bring);
        // The category is what the opening's "Before …" is read from (turn.ts `seenBefore`): a change here must reach the fixture.
        expect(e.category, play.id).toBe(play.referral?.category);
      }
      const opening = entries.find((e) => e.shape === 'opening')?.text ?? '';
      expect(opening, play.id).toMatch(/^Before .+?, this one is for /u);
    }
    const ids = new Set(named.map((p) => p.id));
    for (const e of held) if (e.shape !== 'step') expect(ids.has(e.id), e.id).toBe(true);
  });
});

/** A student who sells houseplant cuttings from a dorm window sill, back after the day the step had. */
const TODAY = '2026-12-01';
const step: NonNullable<PathPromptGuidance['step']> = {
  title: 'Ask the three plant shops in town to stock a tray of cuttings',
  items: [],
  doneWhen: 'All three answered',
  dueOn: '2026-11-20',
  template: null,
};

describe('the step line the server falls back on (review, 2026-12-01)', () => {
  it('says a day that has passed as past, never as upcoming: typed, spoken, and standing on their path', () => {
    expect(spokenStepLine(step, TODAY)).toBe(
      'Your next step: ask the three plant shops in town to stock a tray of cuttings. It was due Friday, November 20.',
    );
    expect(writtenStepLine(step, TODAY)).toBe(
      '**Next:** Ask the three plant shops in town to stock a tray of cuttings. It was due Friday, November 20. Done when all three answered.',
    );
    expect(spokenStepLine(step, TODAY, 'standing')).toBe(
      'On your path, next is: ask the three plant shops in town to stock a tray of cuttings. It was due Friday, November 20.',
    );
    expect(writtenStepLine(step, TODAY, 'standing')).toBe(
      '**On your path, next is:** Ask the three plant shops in town to stock a tray of cuttings. It was due Friday, November 20.',
    );
    // A day still to come, as before.
    expect(spokenStepLine({ ...step, dueOn: '2026-12-04' }, TODAY)).toBe(
      'Your next step: ask the three plant shops in town to stock a tray of cuttings by Friday.',
    );
    expect(writtenStepLine({ ...step, dueOn: '2026-12-04' }, TODAY, 'standing')).toBe(
      '**On your path, next is:** Ask the three plant shops in town to stock a tray of cuttings by Friday, December 4.',
    );
  });
});
