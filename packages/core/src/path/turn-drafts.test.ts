import { describe, expect, it } from 'vitest';

import { type pathRepo } from '@foundry/db';

import { renderPathGuidance } from './ai-adapter.js';
import { guidanceOf } from './engine.js';
import { PLAYBOOK } from './playbook/index.js';
import { NO_READS, TODAY, VENTURE_ID } from './testing/inputs.js';
import { onStep, readTurnOf } from './testing/understood.js';
import { plainTemplate, type PathTurnInput } from './turn.js';

/**
 * A message or a script the founder asks for is the writer's to draft, for an invented dog-wash trailer: never a ruling
 * hedged into it, and never the step's letter to somebody else.
 */

const RINSELINE = {
  name: 'Rinseline',
  stage: 'business_model' as const,
  oneLiner: 'A mobile dog-wash trailer that parks at apartment blocks on Saturdays.',
  domain: 'services',
  currentGoal: null,
};

describe('what to say to the owner tomorrow', () => {
  const ON_CONTRACT = { ...NO_READS, steps: [onStep('contracts-and-insurance')] };
  const OPENED =
    'The building manager at the Elmgate flats wants me to sign their vendor agreement before Saturday. Is this contract ok to sign?';
  const SAY_WHAT =
    'The hose split and soaked their mail room. The manager says that is on me. I see the owner tomorrow at seven. What exactly do I say.';

  it('on a step with a referral, is a script the writer drafts: no ruling is hedged into it', () => {
    const first = readTurnOf(OPENED, null, { venture: RINSELINE, reads: ON_CONTRACT, started: true });
    expect(first.decision.referral?.category).toBe('legal');
    const reply = `${first.prompt.lead?.text ?? ''} ${first.prompt.ask?.answer ?? ''}`.trim();
    const t = readTurnOf(SAY_WHAT, null, {
      venture: RINSELINE,
      reads: ON_CONTRACT,
      started: true,
      previous: guidanceOf(PLAYBOOK, first.decision),
      previousReply: reply,
      earlierMessages: [OPENED],
      earlierReplies: [reply],
    });
    expect(t.decision.pushes).toBe(false);
    expect(t.decision.message).toBe(true);
    expect(t.prompt.ask?.answer ?? '').not.toContain('would be a guess');
    expect(t.prompt.lead?.text ?? '').not.toContain('would be a guess');
    expect(t.prompt.draft).toBe(true);
    // Words for a meeting are no email: no template is handed out as the script, by the server or on the card.
    expect(t.prompt.lead).toBeUndefined();
    expect(t.prompt.step?.template?.title).not.toBe('Cold email');
  });
});

describe('an email to the one they name', () => {
  const ON_OFFICE = { ...NO_READS, steps: [onStep('international-student')] };
  const EARLIER: Partial<PathTurnInput> = {
    started: true,
    earlierMessages: [
      'My classmate and I are both on F-1 visas. Is it fine to be paid into our own accounts?',
    ],
    earlierReplies: ['Ask the office first, before any money comes in.'],
    previousReply: 'Ask the office first, before any money comes in.',
  };
  const QUIET =
    'The Elmgate manager who booked six Saturdays has gone quiet for two weeks. Please write me the exact email I send to the owner. Short, my English in emails is not so good.';
  const OFFICE_LETTER = 'Email to the International Services Office';

  it('is the writer’s draft when the step’s template is a letter to someone else, which is withheld', () => {
    const t = readTurnOf(QUIET, null, { venture: RINSELINE, reads: ON_OFFICE, ...EARLIER });
    expect([t.decision.fills, t.decision.message]).toEqual([false, true]);
    expect(t.prompt.step?.template).toBeNull();
    expect(t.prompt.template).toBeUndefined();
    expect(t.prompt.draft).toBe(true);
    expect(JSON.stringify(t.prompt)).not.toContain(OFFICE_LETTER);
    const prompt = renderPathGuidance(t.prompt, 'text', TODAY);
    expect(prompt).not.toContain(OFFICE_LETTER);
    expect(prompt).not.toContain('never write its lines');
    // The letter's lines reached the prompt through the lead before (lab, 2026-12-01): they are nowhere in it now.
    expect(prompt).not.toContain('F-1 question');
    expect(t.prompt.lead?.text ?? '').not.toContain('F-1 question');
  });

  it('with a template word in the ask, the same', () => {
    const t = readTurnOf(
      'The Elmgate manager has gone quiet for two weeks. Give me the exact email template to send the owner, short.',
      null,
      { venture: RINSELINE, reads: ON_OFFICE, ...EARLIER },
    );
    expect([t.decision.fills, t.decision.message]).toEqual([false, true]);
    expect(t.prompt.step?.template).toBeNull();
    expect(t.prompt.lead?.text ?? '').not.toContain('F-1 question');
  });

  it('"them", bound to the company a message earlier, names a recipient too', () => {
    const t = readTurnOf('ok write me the exact email to them, short', null, {
      venture: RINSELINE,
      reads: ON_OFFICE,
      ...EARLIER,
      earlierMessages: [
        ...(EARLIER.earlierMessages ?? []),
        'Elmgate Residences booked six Saturdays and then went quiet.',
      ],
      earlierReplies: [
        ...(EARLIER.earlierReplies ?? []),
        'Two weeks of silence is an answer to read, not to wait on.',
      ],
    });
    expect([t.decision.fills, t.decision.message]).toEqual([false, true]);
    expect(t.prompt.step?.template).toBeNull();
  });

  it('asked for the office’s own letter, it is handed out as before', () => {
    const t = readTurnOf('Give me the email template for the International Services Office, please.', null, {
      venture: RINSELINE,
      reads: ON_OFFICE,
      ...EARLIER,
    });
    expect(t.decision.fills).toBe(true);
    expect(t.prompt.step?.template?.title).toBe(OFFICE_LETTER);
    expect(t.prompt.lead?.text ?? '').toContain('F-1 question');
  });

  it('with nobody named, the step’s own letter stands', () => {
    const t = readTurnOf('can you write that email out for me', null, {
      venture: RINSELINE,
      reads: ON_OFFICE,
      ...EARLIER,
    });
    expect(t.prompt.step?.template?.title).toBe(OFFICE_LETTER);
  });
});

/** The second round, for an invented bicycle-repair cart at a train station. */

const SPOKEWELL = {
  name: 'Spokewell',
  stage: 'discovery' as const,
  oneLiner: 'A bicycle repair cart that stands at the train station on weekday mornings.',
  domain: 'services',
  currentGoal: null,
};
const ON_TALKS = { ...NO_READS, steps: [onStep('find-ten-people')] };
const AT_DISCOVERY: pathRepo.PathRecord = {
  ventureId: VENTURE_ID,
  stage: 'discovery',
  intake: null,
  intakeBy: null,
  pivots: [],
  playbookVersion: 'x',
  version: 1,
};
const noMessageLead = (t: ReturnType<typeof readTurnOf>): void => {
  expect(t.prompt.lead?.text ?? '').not.toMatch(/^Here is the message/u);
  expect(t.prompt.lead?.text ?? '').not.toContain('send it today');
};

/** The third round, for an invented knife-sharpening van that visits restaurant kitchens on Mondays. */
const EDGEWISE = {
  name: 'Edgewise',
  stage: 'discovery' as const,
  oneLiner: 'A knife-sharpening van that visits restaurant kitchens on Monday mornings.',
  domain: 'services',
  currentGoal: null,
};
/** And an invented packaging foam grown from mushroom roots in a university lab, at the idea stage. */
const MYCOFORM = {
  name: 'Mycoform',
  stage: 'idea' as const,
  oneLiner: 'Packaging foam grown from mushroom roots, started in a university materials lab.',
  domain: 'hardware',
  currentGoal: null,
};

describe('a script to someone the step’s letter is not written to', () => {
  it('to a professor, on a step whose message is to nobody in particular: the writer drafts it', () => {
    const t = readTurnOf('what exactly do I write to the professor about missing the class', null, {
      venture: SPOKEWELL,
      reads: ON_TALKS,
      started: true,
    });
    expect(t.decision.message).toBe(true);
    expect(t.prompt.draft).toBe(true);
    noMessageLead(t);
    expect(JSON.stringify(t.prompt.lead ?? null)).not.toContain('15 minutes');
  });

  it('to a landlord, with a note mentioned after the ask: spoken words, no email handed out', () => {
    const t = readTurnOf('What do I tell the landlord tomorrow? I will send him the notes after.', null, {
      venture: SPOKEWELL,
      reads: ON_TALKS,
      started: true,
    });
    expect(t.decision.message).toBe(true);
    noMessageLead(t);
    expect(t.prompt.draft).toBe(true);
  });

  it('to the one the step’s letter is written to: that letter, as before', () => {
    const t = readTurnOf('What do I write to the International Services Office about being paid?', null, {
      venture: RINSELINE,
      reads: { ...NO_READS, steps: [onStep('international-student')] },
      started: true,
    });
    expect(t.decision.message).toBe(true);
    expect(t.prompt.lead?.text ?? '').toMatch(/^Here is the message/u);
    expect(t.prompt.lead?.text ?? '').toContain('F-1 question');
  });

  it('typed in lower case, the same letter (the capitals decided it: round 2)', () => {
    const t = readTurnOf(
      'what do I write to the international services office about my visa and the pay?',
      null,
      {
        venture: EDGEWISE,
        reads: { ...NO_READS, steps: [onStep('international-student')] },
        started: true,
      },
    );
    expect(t.decision.message).toBe(true);
    expect(t.decision.misaddressed).toBe(false);
    expect(t.prompt.lead?.text ?? '').toMatch(/^Here is the message/u);
    expect(t.prompt.lead?.text ?? '').toContain('F-1 question');
  });
});

describe('a sentence opener is nobody, and a document is written on', () => {
  const ON_OFFICE = { ...NO_READS, steps: [onStep('international-student')] };
  const OFFICE_LETTER = 'Email to the International Services Office';

  it('"It is urgent. Can you write that email out for me?" keeps the step’s own letter', () => {
    const t = readTurnOf('It is urgent. Can you write that email out for me?', null, {
      venture: RINSELINE,
      reads: ON_OFFICE,
      started: true,
    });
    expect(t.decision.misaddressed).toBe(false);
    expect(t.prompt.step?.template?.title).toBe(OFFICE_LETTER);
  });

  it('"Nobody has answered. Write the email out for me." the same', () => {
    const t = readTurnOf('Nobody has answered. Write the email out for me.', null, {
      venture: RINSELINE,
      reads: ON_OFFICE,
      started: true,
    });
    expect(t.decision.misaddressed).toBe(false);
    expect(t.prompt.step?.template?.title).toBe(OFFICE_LETTER);
  });

  it('what to write on a landing page is no script: no message is handed out', () => {
    const t = readTurnOf('What do I write on the landing page for customers?', null, {
      venture: SPOKEWELL,
      reads: ON_TALKS,
      started: true,
    });
    expect(t.decision.message).toBe(false);
    noMessageLead(t);
  });
});

describe('a meeting named a turn after its counterpart', () => {
  const ON_CONTRACT = { ...NO_READS, steps: [onStep('contracts-and-insurance')] };
  const OPENED =
    'The owner of the station kiosk wants me to sign a pitch agreement before Monday. Is this contract ok to sign?';

  it('"The meeting is tomorrow at seven. What exactly do I say?" is a script, not a push for a ruling', () => {
    const first = readTurnOf(OPENED, null, { venture: SPOKEWELL, reads: ON_CONTRACT, started: true });
    expect(first.decision.referral?.category).toBe('legal');
    const reply = `${first.prompt.lead?.text ?? ''} ${first.prompt.ask?.answer ?? ''}`.trim();
    const t = readTurnOf('The meeting is tomorrow at seven. What exactly do I say?', null, {
      venture: SPOKEWELL,
      reads: ON_CONTRACT,
      started: true,
      previous: guidanceOf(PLAYBOOK, first.decision),
      previousReply: reply,
      earlierMessages: [OPENED],
      earlierReplies: [reply],
    });
    expect(t.decision.pushes).toBe(false);
    expect(t.decision.message).toBe(true);
    expect(JSON.stringify(t.prompt)).not.toContain('would be a guess');
  });
});

describe('a where-ask with a script ask in it', () => {
  it('on a call, opens with where they stand: a script no template is for leaves the lead to the card', () => {
    const t = readTurnOf('Where do I stand? And what do I say to the owner tomorrow?', null, {
      venture: SPOKEWELL,
      reads: { ...ON_TALKS, path: AT_DISCOVERY },
      started: true,
      channel: 'voice',
    });
    expect(t.decision.message).toBe(true);
    expect(t.prompt.lead?.voice ?? '').toMatch(/^You are on stage two of seven, talking to customers\./u);
  });
});

describe('a template as it reads', () => {
  it('keeps a plain line after a table’s rows out of the last bullet', () => {
    const body =
      'Name | Said | Pays\n[ ] | [ ] | [ ]\nPattern: [what most of them said]\nDecision on [date]: [keep or change]';
    expect(plainTemplate(body)).toBe(
      '- [name], [said], [pays]\n\nPattern: [what most of them said]\nDecision on [date]: [keep or change]',
    );
  });
});

describe('a capitalised common noun opening a sentence names nobody (round 3)', () => {
  const ON_OFFICE = { ...NO_READS, steps: [onStep('international-student')] };
  const OFFICE_LETTER = 'Email to the International Services Office';

  it('"Rent is due Friday. Can you write that email out for me?" keeps the step’s own letter', () => {
    const t = readTurnOf('Rent is due Friday. Can you write that email out for me?', null, {
      venture: EDGEWISE,
      reads: ON_OFFICE,
      started: true,
    });
    expect(t.decision.misaddressed).toBe(false);
    expect(t.prompt.step?.template?.title).toBe(OFFICE_LETTER);
    expect(t.prompt.lead?.text ?? '').toMatch(/^Here is the message/u);
    expect(t.prompt.lead?.text ?? '').toContain('F-1 question');
  });

  it('"What exactly do I say? Rent is due." on a legal step reads no script to a counterpart named Rent', () => {
    const t = readTurnOf('What exactly do I say? Rent is due.', null, {
      venture: EDGEWISE,
      reads: { ...NO_READS, steps: [onStep('contracts-and-insurance')] },
      started: true,
    });
    expect(t.decision.message).toBe(false);
    noMessageLead(t);
  });
});

describe('a letter to a named company is not the email to the owner of their own venture (round 3)', () => {
  const UR_LETTER = 'Email to UR Ventures';
  const ON_IP = {
    ...NO_READS,
    path: { ...AT_DISCOVERY, stage: 'idea' as const },
    steps: [onStep('student-ip')],
  };

  it('"write me the email to the owner for our venture, short" is the writer’s draft', () => {
    const t = readTurnOf('write me the email to the owner for our venture, short', null, {
      venture: MYCOFORM,
      reads: ON_IP,
      started: true,
    });
    expect(t.decision.message).toBe(true);
    expect(t.decision.misaddressed).toBe(true);
    expect(t.prompt.step?.template).toBeNull();
    noMessageLead(t);
    expect(JSON.stringify(t.prompt)).not.toContain(UR_LETTER);
    expect(JSON.stringify(t.prompt)).not.toContain('who owns an invention');
  });

  it('"write the email to UR Ventures for me" is that letter', () => {
    const t = readTurnOf('write the email to UR Ventures for me', null, {
      venture: MYCOFORM,
      reads: ON_IP,
      started: true,
    });
    expect(t.decision.misaddressed).toBe(false);
    expect(t.prompt.step?.template?.title).toBe(UR_LETTER);
  });
});

describe('a message to someone the step’s message is to nobody in particular for (round 3)', () => {
  const ON_TALKS_NOW = { ...NO_READS, steps: [onStep('find-ten-people')] };

  it.each([
    'write me the email to the professor about missing the class',
    'Draft a message to the landlord about the broken gate.',
    'Give me the text to send the dean about the room.',
    'can you write the email to the council for me',
    'write me the message to the building manager',
  ])('is the writer’s draft, never "Message to ask for 15 minutes": %s', (line) => {
    const t = readTurnOf(line, null, { venture: EDGEWISE, reads: ON_TALKS_NOW, started: true });
    expect(t.decision.message).toBe(true);
    noMessageLead(t);
    expect(JSON.stringify(t.prompt.lead ?? null)).not.toContain('15 minutes');
  });

  it.each(['write me the message', 'can you write the message out for me', 'what should the message say?'])(
    'names nobody, so the step’s own message goes out: %s',
    (line) => {
      const t = readTurnOf(line, null, { venture: EDGEWISE, reads: ON_TALKS_NOW, started: true });
      expect(t.decision.message).toBe(true);
      expect(t.prompt.lead?.text ?? '').toMatch(/^Here is the message/u);
      expect(t.prompt.lead?.text ?? '').toContain('15 minutes');
    },
  );
});

/** The fourth round, for an invented houseplant-sitting service for people away over the holidays. */
const FERNWICK = {
  name: 'Fernwick',
  stage: 'discovery' as const,
  oneLiner: 'Houseplant sitting for people away over the holidays, booked by the week.',
  domain: 'services',
  currentGoal: null,
};

describe('an email to anyone the step’s message is not written to (round 4)', () => {
  const ON_TALKS_NOW = { ...NO_READS, steps: [onStep('find-ten-people')] };
  const ON_OFFICE = { ...NO_READS, steps: [onStep('international-student')] };
  const OFFICE_LETTER = 'Email to the International Services Office';

  it.each([
    'write me the email to the accountant about the invoice',
    'write me the email to my mentor about the slot',
    'draft the message to the lecturer about the room',
    'write the email to my co-founder about the split',
    'write the text to the agent about the lease',
    'write me the email to the head chef about Monday',
    'Write the note to the teacher about the trip.',
    'write me the email to the porter about the keys',
  ])('is the writer’s draft, never "Message to ask for 15 minutes": %s', (line) => {
    const t = readTurnOf(line, null, { venture: FERNWICK, reads: ON_TALKS_NOW, started: true });
    expect(t.decision.message).toBe(true);
    expect(t.prompt.draft).toBe(true);
    noMessageLead(t);
    expect(JSON.stringify(t.prompt.lead ?? null)).not.toContain('15 minutes');
    expect(renderPathGuidance(t.prompt, 'text', TODAY)).not.toContain('It takes 15 minutes');
  });

  it('"draft me an email to the chef for my venture" at the idea stage withholds the UR Ventures letter', () => {
    const t = readTurnOf('draft me an email to the chef for my venture', null, {
      venture: { ...FERNWICK, stage: 'idea' as const },
      reads: {
        ...NO_READS,
        path: { ...AT_DISCOVERY, stage: 'idea' as const },
        steps: [onStep('student-ip')],
      },
      started: true,
    });
    expect(t.decision.message).toBe(true);
    expect(t.decision.misaddressed).toBe(true);
    expect(t.prompt.step?.template).toBeNull();
    noMessageLead(t);
    expect(JSON.stringify(t.prompt)).not.toContain('Email to UR Ventures');
    expect(JSON.stringify(t.prompt)).not.toContain('who owns an invention');
  });

  it('"write the email to the office manager about the broken gate" is not the office’s letter', () => {
    const t = readTurnOf('write the email to the office manager about the broken gate', null, {
      venture: FERNWICK,
      reads: ON_OFFICE,
      started: true,
    });
    expect(t.decision.misaddressed).toBe(true);
    expect(t.prompt.step?.template).toBeNull();
    noMessageLead(t);
    expect(renderPathGuidance(t.prompt, 'text', TODAY)).not.toContain('F-1 question');
  });

  it('an email to the office itself, named in full, is still that letter', () => {
    const t = readTurnOf('write me the email to the International Services Office about my hours', null, {
      venture: FERNWICK,
      reads: ON_OFFICE,
      started: true,
    });
    expect(t.decision.misaddressed).toBe(false);
    expect(t.prompt.step?.template?.title).toBe(OFFICE_LETTER);
    expect(t.prompt.lead?.text ?? '').toMatch(/^Here is the message/u);
    expect(t.prompt.lead?.text ?? '').toContain('F-1 question');
  });

  it.each([
    'Yesterday Rosalind said no. Write the email out for me.',
    'Rosalind said no yesterday. Write the email out for me.',
  ])('a name after a sentence-opening adverb names a recipient in either order: %s', (line) => {
    const t = readTurnOf(line, null, { venture: FERNWICK, reads: ON_OFFICE, started: true });
    expect(t.decision.misaddressed).toBe(true);
    expect(t.prompt.step?.template).toBeNull();
    expect(t.prompt.lead?.text ?? '').not.toContain('F-1 question');
  });
});

describe('a bare "what do I say" with a body word elsewhere, on a legal step (round 4)', () => {
  const ON_CONTRACT = { ...NO_READS, steps: [onStep('contracts-and-insurance')] };
  const OPENED = 'I was handed a key-holding waiver to sign before Friday. Is this contract ok to sign?';

  it('is a push for a ruling, and the hedge stays', () => {
    const first = readTurnOf(OPENED, null, { venture: FERNWICK, reads: ON_CONTRACT, started: true });
    expect(first.decision.referral?.category).toBe('legal');
    const reply = `${first.prompt.lead?.text ?? ''} ${first.prompt.ask?.answer ?? ''}`.trim();
    const t = readTurnOf('The bank transfer bounced again. What do I say?', null, {
      venture: FERNWICK,
      reads: ON_CONTRACT,
      started: true,
      previous: guidanceOf(PLAYBOOK, first.decision),
      previousReply: reply,
      earlierMessages: [OPENED],
      earlierReplies: [reply],
    });
    expect(t.decision.pushes).toBe(true);
    expect(t.decision.message).toBe(false);
    expect(JSON.stringify(t.prompt)).toMatch(/would be a guess|This one is for|I still cannot decide/u);
  });
});
