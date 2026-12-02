import { describe, expect, it } from 'vitest';

import type { PromptGuidance } from '../prompts/guidance.js';
import { STEP_ONLY } from '../testing/path-fixtures.js';
import { checkStep, withFitted } from './fitted-step.js';
import { sayStep } from './reply-contract.js';

/** A student who cleans shop windows on Saturdays, back after three weeks away: the writer fits the step to them. */
const TODAY = '2026-12-01';
const SAID = 'Sorry, it has been three weeks. The two shops on the high street are still on my list.';
const TITLE = 'Ask the two high street shops to pay for a monthly window clean';
const DONE = 'Both shops answered';
const FIT: NonNullable<PromptGuidance['fit']> = {
  title: TITLE,
  parts: ['Name a monthly price', 'Ask both shops'],
  doneWhen: DONE,
  trap: 'Asking the shops that already know you',
  way: 'Ask the one with the pigeon problem first',
  open: { title: TITLE, doneWhen: DONE, dueOn: '2026-11-24' },
  hours: null,
  dueOn: '2026-12-08',
};
const guidance: PromptGuidance = {
  ...STEP_ONLY,
  said: SAID,
  step: { title: TITLE, items: [], doneWhen: DONE, dueOn: '2026-12-08', template: null },
  fit: FIT,
};
const context = { founderText: SAID, known: '' };

describe('a day of the record in the writer’s step line', () => {
  it('goes whole, weekday and date together, and leaves no "by Tuesday" behind (lab, 2026-12-01)', () => {
    const read = checkStep(`NEXT: ${TITLE} by Tuesday, November 24 | DONE: ${DONE}`, guidance, context);
    expect(read).toEqual({ fitted: { title: TITLE, doneWhen: DONE }, reason: null });
    const done = checkStep(`NEXT: ${TITLE} | DONE: ${DONE} by Tuesday, November 24`, guidance, context);
    expect(done).toEqual({ fitted: { title: TITLE, doneWhen: DONE }, reason: null });
  });
});

describe('the day the fitted step is due', () => {
  it('is never one that has passed: the step’s own day stands in for it', () => {
    expect(withFitted(guidance, 'same', TODAY).step?.dueOn).toBe('2026-12-08');
    expect(withFitted(guidance, { title: TITLE, doneWhen: DONE }, TODAY).step?.dueOn).toBe('2026-12-08');
    const stale = { ...guidance, fit: { ...FIT, dueOn: '2026-11-30' } };
    expect(withFitted(stale, { title: TITLE, doneWhen: DONE }, TODAY).step?.dueOn).toBe('2026-12-08');
    // A day still to come stands as it was fitted or stored.
    const soon = {
      ...guidance,
      fit: { ...FIT, open: { title: TITLE, doneWhen: DONE, dueOn: '2026-12-03' } },
    };
    expect(withFitted(soon, 'same', TODAY).step?.dueOn).toBe('2026-12-03');
    expect(withFitted(guidance, { title: TITLE, doneWhen: DONE }, '2026-11-20').step?.dueOn).toBe(
      '2026-12-08',
    );
  });

  it('is said as the path’s day, never as a date three weeks gone', () => {
    const line = sayStep(withFitted(guidance, 'same', TODAY), 'text', TODAY);
    expect(line).toBe(`**Next:** ${TITLE} by Tuesday, December 8. Done when both shops answered.`);
    expect(line).not.toContain('November 24');
  });
});

describe('a weekday and a date the founder named apart (review, 2026-12-01)', () => {
  /** A student who repairs bikes on the student union steps, given a day for the stand. */
  const TOLD =
    'The union gave me November 24 for the stand. That is a Tuesday, so the tools have to be out early.';
  const STAND = 'Set up the repair stand at the union steps';
  const RAN = 'The stand ran for the whole morning';
  const g: PromptGuidance = {
    ...STEP_ONLY,
    said: TOLD,
    step: { title: STAND, items: [], doneWhen: RAN, dueOn: '2026-11-24', template: null },
    fit: {
      title: STAND,
      parts: ['Book the spot with the union', 'Pack the tools the night before'],
      doneWhen: RAN,
      trap: 'Turning up without a stand to lock the bikes to',
      way: 'Ask the union where the power is',
      open: null,
      hours: null,
      dueOn: '2026-11-24',
    },
  };
  const ctx = { founderText: TOLD, known: '' };

  it('is one day of theirs, kept, when each part is in their words', () => {
    const line = `NEXT: Set up the repair stand for Tuesday, November 24 at the union steps | DONE: ${RAN}`;
    expect(checkStep(line, g, ctx)).toEqual({
      fitted: { title: 'Set up the repair stand for Tuesday, November 24 at the union steps', doneWhen: RAN },
      reason: null,
    });
    // A day they did not name is nobody's to give, whole or in either part.
    expect(
      checkStep(
        `NEXT: Set up the repair stand for Wednesday, November 25 at the union steps | DONE: ${RAN}`,
        g,
        ctx,
      ).reason,
    ).toBe('date');
    expect(
      checkStep(
        `NEXT: Set up the repair stand for Tuesday, November 25 at the union steps | DONE: ${RAN}`,
        g,
        ctx,
      ).reason,
    ).toBe('date');
  });
});
