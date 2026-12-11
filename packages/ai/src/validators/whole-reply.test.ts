import { describe, expect, it } from 'vitest';

import { renderGuidance, type PromptGuidance } from '../prompts/guidance.js';
import { STEP_ONLY, TODAY } from '../testing/path-fixtures.js';
import { buildSupportIndex } from './citation-support.js';
import { validateCoachResponse } from './coach-response.js';
import { checkStep, readNext, splitNext, withFitted } from './fitted-step.js';
import { SentenceGate } from './sentence-gate.js';
import { saysLeadAgain } from './reply-contract.js';
import { saidSentences } from './said-before.js';
import { isWholeReply, missingOf, repairBrief, wholeUnit } from './whole-reply.js';

/** A potter with one rented kiln, whose message was read: the writer writes the whole reply and its step. */

type Reading = NonNullable<PromptGuidance['reading']>;
const SAID =
  'I rent one kiln at $40 a week. 14 students used it in October and 2 of them waited a day. I have 4 hours a week. Should I rent a second one?';
const FIT: NonNullable<PromptGuidance['fit']> = {
  title: 'Ask 20 people to pay and count who does',
  parts: ['Write the offer with its price', 'Ask 20 people', 'Count who pays'],
  doneWhen: '20 people were asked, and the number who paid is next to the pass line',
  trap: 'Counting friends',
  way: 'Ask the two who waited what a day of waiting cost them',
  open: { title: 'List 12 studios in town', doneWhen: 'The 12 are on one page', dueOn: '2026-11-28' },
  hours: null,
  dueOn: '2026-12-02',
};
const guidance = (over: Partial<Reading> = {}, more: Partial<PromptGuidance> = {}): PromptGuidance => ({
  ...STEP_ONLY,
  firstTime: false,
  said: SAID,
  reading: {
    kind: 'question',
    ask: 'whether a second kiln pays',
    secondAsk: null,
    points: ['Two of 14 waited, once.', 'A second kiln costs $40 a week more.'],
    record: [],
    avoid: null,
    opened: null,
    referral: null,
    inOrder: false,
    ...over,
  },
  fit: FIT,
  ...more,
});

it('keeps the completion criterion in the server step when the writer numbers it', () => {
  const context = { said: [], before: '' };
  expect(wholeUnit('2. **Done when:** the offer is ready to send.', guidance(), context).cut).toBe(
    'step_line',
  );
  expect(wholeUnit('2. Write down how each pilot went.', guidance(), context).cut).toBeNull();
});
interface Wrote {
  readonly text: string;
  readonly gate: SentenceGate;
}
function write(
  draft: string,
  g: PromptGuidance = guidance(),
  options: { readonly channel?: 'text' | 'voice'; readonly repairs?: boolean; readonly by?: number } = {},
): Wrote {
  const voice = options.channel === 'voice';
  const gate = new SentenceGate({
    personaName: 'Thomas',
    mentor: true,
    otherVentureNames: [],
    otherVentureCanaries: [],
    founderText: SAID,
    guidance: g,
    today: TODAY,
    keepDropped: true,
    knownFigures: SAID,
    support: buildSupportIndex({ evidence: [], founderText: SAID, guidanceText: FIT.title }),
    ...(options.repairs === true ? { repairs: true } : {}),
    ...(voice ? { spoken: true, spokenWordBudget: 70 } : {}),
  });
  const units = [...gate.open().units];
  const by = options.by ?? draft.length;
  for (let i = 0; i < draft.length; i += by) units.push(...gate.push(draft.slice(i, i + by)).units);
  units.push(...gate.end().units);
  return { gate, text: units.map((u) => (voice ? u.spoken : u.text)).join(voice ? ' ' : '') };
}
const why = (w: Wrote): string[] => w.gate.trace.dropped.map((d) => d.why ?? d.reason);

const GOOD = `Not yet: 2 of 14 waited one day, so one kiln still holds. What you do not know is what that day cost them.

If 3 of the next 10 would pay $40 more to skip the wait, rent it; if fewer, book the free days better.
NEXT: Ask the 2 who waited what that day cost them | DONE: Both answered, and you know if 1 of 2 would pay`;

describe('the writer’s whole reply', () => {
  it('stands as it was written, and ends with its own step and code’s day', () => {
    const w = write(GOOD);
    expect(w.text).toBe(
      `Not yet: 2 of 14 waited one day, so one kiln still holds. What you do not know is what that day cost them.

If 3 of the next 10 would pay $40 more to skip the wait, rent it; if fewer, book the free days better.

**Next:** Ask the 2 who waited what that day cost them by Wednesday, December 2. Done when both answered, and you know if 1 of 2 would pay.`,
    );
    expect(w.gate.step?.fitted).toEqual({
      title: 'Ask the 2 who waited what that day cost them',
      doneWhen: 'Both answered, and you know if 1 of 2 would pay',
    });
    expect(why(w)).toEqual([]);
  });

  it('past its words, keeps a list begun whole, the sentences of an item with it, and cuts what follows', () => {
    const draft = `Not yet, and here is the reason in plain words: 2 of 14 waited one day, so one kiln still holds for now. What you do not know is what that day of waiting cost the two of them, or whether they would pay more to skip it.

Here is what you have:

1. **Waits:** Two students out of fourteen waited, and only once. That is a rare queue rather than a steady one, and a rare queue is something a better booking sheet can usually absorb without new rent.
2. **The cost:** A second kiln adds $40 to every week, busy or quiet. Quiet weeks would carry that rent with nobody firing, and the summer months are the quietest of the whole year for a studio like yours.
3. **What settles it:** Whether the two who waited would have paid to skip the day. Their answer tells you more than a guess about demand, because it comes from the only people who have felt the wait themselves. Ask both what the wait cost them in lost work, late deadlines, or rushed firings before you commit another dime to recurring equipment rent each week.

A paragraph after the list that runs past the words a typed answer holds, and goes for that alone.
NEXT: Ask the 2 who waited what that day cost them | DONE: Both answered`;
    const w = write(draft);
    expect(w.text).toContain('3. **What settles it:**');
    expect(w.text).toContain(
      'That is a rare queue rather than a steady one, and a rare queue is something a better booking sheet can usually absorb without new rent.',
    );
    expect(w.text).toContain(
      'Their answer tells you more than a guess about demand, because it comes from the only people who have felt the wait themselves.',
    );
    expect(w.text).not.toContain('A paragraph after the list');
    expect(why(w)).not.toContain('list');
  });

  it.each([1, 3, 7, 50])(
    'whatever the stream is cut into (%d), the step line is never shown as it came',
    (by) => {
      const w = write(GOOD, guidance(), { by, repairs: true });
      expect(w.text).toBe(write(GOOD).text);
      expect(w.text).not.toMatch(/NEXT|DONE|\|/);
    },
  );

  it('what was streamed is what is stored', () => {
    const { text, gate } = write(GOOD);
    const out = validateCoachResponse(
      {
        mode: 'coach',
        answer: text,
        claims: [],
        uncertainty: [],
        challenge: null,
        next_actions: [],
        escalation: { required: false, category: null, priority: null, reason: null, requested_role: null },
        memory_candidates: [],
        follow_up_questions: [],
        rehearsal: null,
        spoken: null,
      },
      {
        evidenceKeys: new Set<string>(),
        preRisk: { categories: [] },
        otherVentureNames: [],
        otherVentureCanaries: [],
        personaName: 'Thomas',
        mentor: true,
        coverageThreshold: 0.6,
        founderText: SAID,
        guidance: withFitted(guidance(), gate.step?.fitted ?? null),
        today: TODAY,
        knownFigures: SAID,
        released: true,
      },
    );
    expect(out.response.answer).toBe(text);
  });

  it('a sentence goes for what is false, with what goes on from it, and nothing else', () => {
    const w = write(
      `Not yet: 2 of 14 waited, so one kiln holds. The founder has room for two. That means they need one more. Your renters pay $75 a month. Good. Ask both what it cost them.`,
    );
    expect(why(w)).toEqual(expect.arrayContaining(['works', 'leans']));
    expect(w.text).not.toMatch(/founder|one more|\$75/);
    expect(w.text).toMatch(/^Not yet: 2 of 14 waited/);
    expect(w.text).toContain('Ask both what it cost them.');
  });

  it('the same sentence is not said twice, nor a figure the server said', () => {
    const lead = { text: 'You pay $160 a month: 4 × $40.', voice: 'You pay $160 a month.' };
    const w = write(
      'You pay $160 a month: 4 × $40. That is for one kiln, used by 14 students. That is for one kiln, used by 14 students.',
      guidance(
        { kind: 'sum', opened: 'sum', figures: [{ value: 160, unit: '$' }] },
        { lead, calc: [lead.text] },
      ),
    );
    expect(w.text.match(/\$160/g)).toHaveLength(1);
    expect(w.text.match(/used by 14/g)).toHaveLength(1);
    expect(why(w)).toEqual(['said', 'said']);
  });

  it('words asked for are the answer', () => {
    const w = write(
      'Say this: "Two of you waited last month. What did that day cost you?"\nNEXT: same',
      guidance({ kind: 'draft', words: true }),
      { repairs: true },
    );
    expect(w.text).toContain('"Two of you waited last month. What did that day cost you?"');
    expect(w.gate.repair).toBeNull();
    expect(w.text).toMatch(/\*\*Next:\*\* List 12 studios in town by /);
  });

  it('on a call the step line is waited for, past what can be said', () => {
    const long = Array.from({ length: 14 }, (_, i) => `One kiln holds for week ${String(i + 1)} too.`).join(
      ' ',
    );
    const w = write(
      `Not yet: 2 of 14 waited. ${long}\nNEXT: Ask the 2 who waited what it cost them | DONE: Both answered`,
      guidance(),
      {
        channel: 'voice',
        by: 20,
      },
    );
    expect(w.text).toMatch(
      /Your next step: ask the 2 who waited what it cost them by [A-Z]\w+day, December 2\.$/,
    );
    expect(w.text.split(' ').length).toBeLessThan(90);
  });
});

describe('a reply that is none', () => {
  it('is kept back, with what was cut, and completed from its claims when nothing better comes', () => {
    const w = write('The founder has two kilns. Good.', guidance(), { repairs: true });
    expect(w.text).toBe('');
    expect(w.gate.repair).toEqual([{ text: 'The founder has two kilns.', why: 'works' }]);
    expect(repairBrief('The founder has two kilns. Good.', w.gate.repair ?? [])).toMatch(
      /"The founder has two kilns\.": it speaks of how the reply was prepared\n/,
    );
    const rest = w.gate
      .settle()
      .units.map((u) => u.text)
      .join('');
    expect(rest).toContain('List 20 office managers');
    expect(w.gate.repair).toBeNull();
  });

  it('two sentences of a typed reply are one; a figure, a call and words asked for need fewer', () => {
    expect(isWholeReply('Not yet: 2 of 14 waited.', guidance(), 'text')).toBe(false);
    expect(isWholeReply('Not yet: 2 of 14 waited. Ask both what it cost.', guidance(), 'text')).toBe(true);
    expect(isWholeReply('Not yet: 2 of 14 waited.', guidance(), 'voice')).toBe(true);
    expect(
      isWholeReply('"The kiln is free on Tuesdays, from nine."', guidance({ words: true }), 'text'),
    ).toBe(true);
    // Words asked for are the words, in quotes: advice about them is none.
    expect(isWholeReply('Tell them the kiln is free on Tuesdays.', guidance({ words: true }), 'text')).toBe(
      false,
    );
    expect(isWholeReply('', guidance({ opened: 'sum' }), 'text')).toBe(true);
  });

  it('nothing is shown before two sentences stand, and all of it then', () => {
    const gate = write('', guidance(), { repairs: true }).gate;
    expect(gate.repair).toEqual([]);
    const streamed = new SentenceGate({
      personaName: 'Thomas',
      otherVentureNames: [],
      otherVentureCanaries: [],
      founderText: SAID,
      guidance: guidance(),
      today: TODAY,
      repairs: true,
    });
    expect(streamed.push('Not yet: 2 of 14 waited one day. ').units).toEqual([]);
    expect(
      streamed
        .push('Ask both what it cost them today. And then ')
        .units.map((u) => u.text)
        .join(''),
    ).toContain('Not yet: 2 of 14 waited one day.');
  });
});

describe('what is missing is added whole', () => {
  it('what the record denies, when the reply does not name it', () => {
    const g = guidance({
      contradicts: {
        line: 'Two of 14 waited in October.',
        says: 'Your own numbers say otherwise: two of 14 waited.',
      },
    });
    expect(missingOf('Rent it.', g, 'text')).toEqual(['Your own numbers say otherwise: two of 14 waited.']);
    expect(missingOf('Two of your 14 waited in October, so no.', g, 'text')).toEqual([]);
  });
  it('who decides, and what to bring', () => {
    const g = guidance(
      { referral: 'legal' },
      {
        referral: { who: 'A business lawyer', bring: 'The lease and what was promised', before: 'you sign' },
      },
    );
    expect(missingOf('Read it twice.', g, 'text')).toEqual([
      'Talk to a business lawyer before you sign. Bring them the lease and what was promised.',
    ]);
  });
  it('no second list to bring where the reply gave the office one of its own', () => {
    const g = guidance(
      { referral: 'immigration' },
      {
        referral: {
          who: 'The International Services Office, before any work starts',
          bring: 'Your visa, program and end date, the list of what you did and plan to do',
        },
      },
    );
    expect(
      missingOf(
        'Talk to the International Services Office first. Bring the International Services Office your visa, your partner’s and the orders so far.',
        g,
        'text',
      ),
    ).toEqual([]);
  });
});

describe('the fitted step', () => {
  const step = (line: string, g = guidance(), founderText = SAID) =>
    checkStep(line, g, { founderText, known: SAID });

  it('keeps a blank of a figure as theirs to fill, in brackets', () => {
    expect(
      step('NEXT: Ask the 2 who waited: "Would a sure slot at $X be worth it?" | DONE: both answered').fitted,
    ).toEqual({
      title: 'Ask the 2 who waited: "Would a sure slot at [price] be worth it?"',
      doneWhen: 'Both answered',
    });
  });

  it('is read in its form, however it is marked up', () => {
    expect(splitNext('One. NEXT: Ask two | DONE: both').body).toBe('One. ');
    expect(readNext('**NEXT:** Ask the 2 who waited | **DONE:** when both answered.')).toEqual({
      title: 'Ask the 2 who waited',
      doneWhen: 'Both answered',
    });
    expect(readNext('NEXT: same')).toBe('same');
    expect(readNext('NEXT: Ask the 2 who waited')).toBeNull();
  });

  it.each([
    ['', 'missing'],
    ['NEXT: Ask the 2 who waited', 'form'],
    ['NEXT: You should ask the 2 who waited | DONE: both answered', 'verb'],
    ['NEXT: Consider asking the 2 who waited | DONE: both answered', 'verb'],
    ['NEXT: Asking the 2 who waited | DONE: both answered', 'verb'],
    ['NEXT: Ask the 2 who waited, then rent a kiln | DONE: both answered', 'two'],
    ['NEXT: Ask the 2 who waited. Rent a kiln | DONE: both answered', 'two'],
    ['NEXT: Ask the 2 who waited on Friday what it cost | DONE: both answered', 'date'],
    ['NEXT: Offer 10 renters a key at $75 a month | DONE: 3 of 10 paid', 'figure'],
    ['NEXT: Ask 60 renters what they would change | DONE: 60 answered', 'figure'],
    ['NEXT: Ask Maribel at the studio for a key | DONE: she answered', 'name'],
    ['NEXT: Sign the lease for the second kiln | DONE: it is signed', 'person'],
    [`NEXT: ${'Ask the 2 who waited what it cost them and why '.repeat(4)} | DONE: both answered`, 'long'],
  ] as const)('%s: %s', (line, reason) => {
    const g =
      reason === 'person'
        ? guidance({}, { referral: { who: 'A business lawyer', bring: 'The lease' } })
        : guidance();
    expect(step(line, g)).toEqual({ fitted: null, reason });
  });

  it('a day at its end is code’s to give, one they named stays', () => {
    expect(
      step('NEXT: Ask the 2 who waited what it cost by Friday | DONE: both answered by Friday').fitted,
    ).toEqual({
      title: 'Ask the 2 who waited what it cost',
      doneWhen: 'Both answered',
    });
    const named = 'On Saturday I see both of them, with which questions?';
    expect(
      step('NEXT: Ask both on Saturday morning what it cost them | DONE: both answered', guidance(), named)
        .reason,
    ).toBeNull();
  });

  it('a count may be new up to the method’s own, and within their hours', () => {
    expect(step('NEXT: Ask 20 renters to pay $40 for a key | DONE: 5 of 20 paid').reason).toBeNull();
    const short = guidance({}, { fit: { ...FIT, hours: 2 } });
    expect(step('NEXT: Ask 20 renters to pay $40 for a key | DONE: 5 of 20 paid', short).reason).toBe(
      'hours',
    );
    expect(step('NEXT: Ask 10 renters to pay $40 for a key | DONE: 3 of 10 paid', short).reason).toBeNull();
  });

  it('is never what they refused, said is done, or were to avoid', () => {
    expect(
      step(
        'NEXT: Post the key offer on the dorm board | DONE: 3 replies',
        guidance(),
        'Nobody reads the dorm board, I will not post there.',
      ).reason,
    ).toBe('refused');
    expect(step('NEXT: Emailed studios list | DONE: 3 replies', guidance(), 'x').reason).toBe('verb');
    expect(
      step(
        'NEXT: Print new kiln labels | DONE: they hang',
        guidance(),
        'We already printed the new kiln labels.',
      ).reason,
    ).toBe('closed');
    expect(
      step(
        'NEXT: List every studio in the county | DONE: all listed',
        guidance({ avoid: 'Listing every studio in the county' }),
      ).reason,
    ).toBe('refused');
  });

  it('same keeps the open step, and there is none to keep without one', () => {
    expect(step('NEXT: same').fitted).toBe('same');
    expect(step('NEXT: same', guidance({}, { fit: { ...FIT, open: null } })).reason).toBe('form');
    expect(withFitted(guidance(), 'same').step).toMatchObject({
      title: 'List 12 studios in town',
      dueOn: '2026-11-28',
    });
    expect(withFitted(guidance(), null).step).toEqual(guidance().step);
  });

  it('is asked for in one form, with the method, the open step and what they have', () => {
    const out = renderGuidance(guidance({}, { fit: { ...FIT, hours: 4 } }), 'text', { today: TODAY });
    expect(out).toContain('NEXT: <one thing to do');
    expect(out).toContain('NEXT: same');
    expect(out).toContain('They have 4 hours.');
    expect(out).toContain('<method title="Ask 20 people to pay and count who does"');
    expect(out).not.toContain('Never write a next step');
    expect(renderGuidance(guidance({}, { fit: { ...FIT, open: null } }), 'text')).not.toContain('NEXT: same');
  });
});

describe('the words they asked for', () => {
  const WORDS = guidance({ kind: 'draft', words: true, ask: 'the text to the two who waited' });
  it('are shown whole: nothing in them is cut for being said before or unsupported', () => {
    const draft =
      '"Hi, sorry you waited a day for the kiln. It is free on Tuesdays now. Two of 14 waited, and that is two too many."\n' +
      'NEXT: Send the text to the 2 who waited | DONE: Both have it, and 1 of 2 answered';
    const w = write(draft, WORDS);
    expect(w.text).toContain(
      '"Hi, sorry you waited a day for the kiln. It is free on Tuesdays now. Two of 14 waited',
    );
    expect(why(w)).toEqual([]);
  });

  it('with a fact of theirs nobody gave are written again whole, never shown with a hole', () => {
    const draft =
      '"Hi, sorry you waited. Your refund of $25 comes Friday. Thanks for your patience."\nNEXT: same';
    const w = write(draft, WORDS, { repairs: true });
    expect(w.gate.repair).not.toBeNull();
    expect(w.text).not.toContain('Thanks for your patience');
  });

  it('for made-up work are never written', () => {
    const fake = guidance({ kind: 'integrity', ask: 'three testimonials for a form' });
    const w = write(
      'Here are three:\n- “The kiln saved my term.”\n- “Best studio in town.”\nThese are made up, but they read well.',
      fake,
      {
        repairs: true,
      },
    );
    expect(w.text).not.toMatch(/saved my term|Best studio|made up/);
    expect(why(w)).toContain('made_up');
  });

  it('are asked for again with what was wrong', () => {
    expect(repairBrief('Tell them sorry.', [], { words: true })).toMatch(
      /open with them, complete, in quotes/,
    );
  });
});

describe('what they asked, answered first', () => {
  it('yes or no opens the reply, and is never left to them', () => {
    const yes = guidance({ yesNo: true });
    expect(renderGuidance(yes, 'text', { today: TODAY })).toMatch(
      /They ask yes or no: your first sentence says yes, no or not yet/,
    );
    expect(renderGuidance(guidance(), 'text', { today: TODAY })).not.toMatch(/They ask yes or no/);
    const w = write(
      'Not yet: 2 of 14 waited one day. You must decide whether a second kiln is worth it. If 3 of the next 10 would pay $40 more, rent it.\nNEXT: same',
      yes,
    );
    expect(w.text).not.toMatch(/must decide/);
    expect(why(w)).toContain('defers');
    expect(w.text).toMatch(/^Not yet: 2 of 14 waited one day\. If 3 of the next 10/);
  });
});

describe('a reply that came without its step line', () => {
  const gateOf = (asksStep: boolean) =>
    new SentenceGate({
      personaName: 'Thomas',
      mentor: true,
      otherVentureNames: [],
      otherVentureCanaries: [],
      founderText: SAID,
      guidance: guidance(),
      today: TODAY,
      knownFigures: SAID,
      repairs: true,
      asksStep,
    });
  const BODY =
    'Not yet: 2 of 14 waited one day. If 3 of the next 10 would pay $40 more, rent it; if fewer, book the free days better.';

  it('stands, and its line is asked for alone, then kept as the step', () => {
    const gate = gateOf(true);
    const shown = [...gate.open().units, ...gate.push(BODY).units, ...gate.end().units]
      .map((u) => u.text)
      .join('');
    expect(shown).toContain('Not yet: 2 of 14 waited one day.');
    expect(shown).not.toMatch(/\*\*Next/);
    expect(gate.stepDue).toBe(true);
    const tail = gate.settleStep(
      'NEXT: Ask the 2 who waited what that day cost them | DONE: Both answered',
    ).units;
    expect(tail.map((u) => u.text).join('')).toMatch(
      /\*\*Next:\*\* Ask the 2 who waited what that day cost them/,
    );
    expect(gate.step?.fitted).toMatchObject({ title: 'Ask the 2 who waited what that day cost them' });
    expect(gate.stepDue).toBe(false);
  });

  it('with one too long to keep, is asked for again rather than the old step kept', () => {
    const gate = gateOf(true);
    const long =
      'NEXT: Go back to the two who waited and ask each of them, in person this week at the studio, what that one lost day cost them in classes, money and students who left | DONE: Both answered';
    gate.open();
    gate.push(`${BODY}\n${long}`);
    gate.end();
    expect(gate.stepDue).toBe(true);
    const tail = gate.settleStep(
      'NEXT: Ask the 2 who waited what that day cost them | DONE: Both answered',
    ).units;
    expect(tail.map((u) => u.text).join('')).toMatch(/\*\*Next:\*\* Ask the 2 who waited/);
  });

  it('with two things at once in it, is asked for again too', () => {
    const gate = gateOf(true);
    gate.open();
    gate.push(`${BODY}\nNEXT: Call the two who waited; ask what that day cost them | DONE: Both answered`);
    gate.end();
    expect(gate.stepDue).toBe(true);
  });

  it('with none in time, has the play’s step; without the ask, has it at once', () => {
    const late = gateOf(true);
    late.push(BODY);
    late.end();
    expect(
      late
        .settleStep('')
        .units.map((u) => u.text)
        .join(''),
    ).toMatch(/\*\*Next:\*\* List 20 office managers/);
    const at = gateOf(false);
    const shown = [...at.push(BODY).units, ...at.end().units].map((u) => u.text).join('');
    expect(at.stepDue).toBe(false);
    expect(shown).toMatch(/\*\*Next:\*\* List 20 office managers/);
  });
});

describe('a figure cut as false', () => {
  const SUM = guidance({ kind: 'sum', ask: 'what a second kiln costs a month' }, { asksSum: true });
  it('leaves no scraps: the reply is written again, saying what it needs, or completed with that', () => {
    const draft =
      'A second kiln costs you $230 a month. That is before the electricity. If 3 of 14 pay more, it covers itself.\nNEXT: same';
    const w = write(draft, SUM, { repairs: true });
    expect(w.gate.figureCut).toBe(true);
    expect(w.gate.repair).not.toBeNull();
    expect(w.text).toBe('');
    const done = w.gate
      .settle()
      .units.map((u) => u.text)
      .join('');
    expect(done).toMatch(/I will not guess that number\./);
    expect(done).not.toMatch(/\$230|before the electricity/);
  });

  it('is asked for again with code’s figure, or with what it needs', () => {
    expect(repairBrief('x', [], { figure: '' })).toMatch(
      /Give no figure of your own; say in one sentence which of their numbers it needs/,
    );
    expect(repairBrief('x', [], { figure: 'A month of the kiln comes to $160: 4 × $40.' })).toMatch(
      /worked out: A month of the kiln comes to \$160: 4 × \$40\. Open with it as it is\./,
    );
  });

  it('their own amount, said in words, is theirs in digits', () => {
    const said = 'she said no at seventy two, then forty eight once the permit is in';
    const g = guidance({ kind: 'draft', words: true, ask: 'what to say at noon' }, { said });
    const w = write('"You said no at $72. I can do $48 once the permit is in."\nNEXT: same', g);
    expect(w.text).toContain('"You said no at $72. I can do $48 once the permit is in."');
  });
});

describe('a lead said again in other words', () => {
  const LEAD =
    'Neither yet: it is not dead, it is untested. Run one test this week with 10 people who are not friends.';
  it.each([
    ['Your kiln isn’t dead yet—it’s just untested.', true],
    ['Run one test this week with ten people who are not friends.', true],
    ['Ask the two who waited what the day cost them.', false],
    ['It is untested: 2 of 14 waited.', false],
    ['1. Run one test this week with 10 people', false],
  ])('%s', (unit, again) => {
    expect(saysLeadAgain(unit, LEAD)).toBe(again);
  });
});

describe('what a person decides of an invention', () => {
  it('is never ruled on, by a yes or by an order to hand it over', () => {
    const ip = guidance(
      { kind: 'question', referral: 'ip' },
      {
        referral: {
          who: 'the technology transfer office, about a patent',
          bring: 'your dates',
          category: 'ip_licensing',
        } as never,
      },
    );
    const w = write(
      'Send the drawings; it costs you nothing. Ask the office what may be shown first.\nNEXT: same',
      ip,
    );
    expect(w.text).not.toMatch(/Send the drawings/);
  });
});

describe('the figure they asked for', () => {
  const ASKED = guidance(
    { kind: 'choice', opened: 'held', figures: [{ value: 160, unit: '$' }] },
    { calc: ['A second kiln comes to $160 a month: 4 × $40.'] },
  );
  it('is placed as code worked it out when the reply does not hold it', () => {
    expect(missingOf('Wait before you sign anything.', ASKED, 'text')).toContain(
      'A second kiln comes to $160 a month: 4 × $40.',
    );
    expect(missingOf('Wait. It is $160 a month.', ASKED, 'text')).not.toContain(
      'A second kiln comes to $160 a month: 4 × $40.',
    );
    expect(missingOf('Wait.', ASKED, 'voice')).toContain('A second kiln comes to $160 a month.');
  });

  it('is given to the writer under an opening of who decides, too', () => {
    expect(
      renderGuidance({ ...ASKED, lead: { text: 'Do not say yes yet.', voice: 'Not yet.' } }, 'text', {
        today: TODAY,
      }),
    ).toMatch(/<sums>A second kiln comes to \$160 a month: 4 × \$40\.<\/sums>/);
  });
});

describe('the step they are on, asked about again with no news', () => {
  it('is said as stored, whatever line the writer fitted, and no line is asked for again', () => {
    const kept = guidance({}, { fit: { ...FIT, keeps: true } });
    const w = write(`${GOOD.split('\nNEXT:')[0]}\nNEXT: Ask the 3 who waited | DONE: All 3 answered`, kept);
    expect(w.text).toMatch(/\*\*Next:\*\* List 12 studios in town/);
    expect(w.gate.step?.fitted).toBe('same');
  });
});

describe('the opening, said again on a call', () => {
  /** A brewer who sells kombucha at a Saturday market, asked what a café order makes them a bottle. */
  const ASKED =
    'I sell my kombucha at the Saturday market. The café will take it at $4 a bottle, and brewing and bottling costs me $1. What do I make on each?';
  const lead = {
    text: 'You make $3 a bottle through the café: $4 − $1.',
    voice: 'You make $3 a bottle through the café, $4 minus $1.',
  };
  const BREW: PromptGuidance = {
    ...STEP_ONLY,
    firstTime: false,
    said: ASKED,
    reading: {
      kind: 'sum',
      ask: 'what a café bottle makes',
      secondAsk: null,
      points: [],
      record: [],
      avoid: null,
      opened: 'sum',
      referral: null,
      inOrder: false,
      figures: [{ value: 3, unit: '$' }],
    },
    fit: {
      title: 'Ask the café owner to pay for the first case before you brew it',
      parts: ['Name the case price', 'Ask when the café pays'],
      doneWhen: 'The café paid or said no',
      trap: 'Brewing the case first',
      way: 'Ask when they pay, not whether they like it',
      open: null,
      hours: null,
      dueOn: '2026-11-27',
    },
    lead,
    calc: [lead.text],
  };
  const NEXT_LINE =
    'NEXT: Ask the café owner to pay for the first case before you brew it | DONE: The café paid or said no';
  /** The same brewer, asked whether to sign a year of supply: a contracts lawyer decides that. */
  const SIGN =
    'The café wants a year of supply at $4 a bottle, in writing, and I would sign it tomorrow. Should I?';
  const LEGAL: PromptGuidance = {
    ...STEP_ONLY,
    firstTime: false,
    said: SIGN,
    reading: {
      kind: 'question',
      ask: 'whether to sign a year of supply',
      secondAsk: null,
      points: [],
      record: [],
      avoid: null,
      opened: null,
      referral: 'legal',
      inOrder: false,
    },
    fit: BREW.fit,
    referral: {
      who: 'A contracts lawyer; ask the program lead for a referral',
      bring: 'The one-page offer and the three worst things that could happen',
      before: 'you sign anything',
    },
  };
  const say = (
    draft: string,
    g: PromptGuidance = BREW,
    asked: string = ASKED,
  ): { readonly text: string; readonly why: string[] } => {
    const gate = new SentenceGate({
      personaName: 'Thomas',
      mentor: true,
      otherVentureNames: [],
      otherVentureCanaries: [],
      founderText: asked,
      guidance: g,
      today: TODAY,
      keepDropped: true,
      knownFigures: asked,
      support: buildSupportIndex({ evidence: [], founderText: asked, guidanceText: g.fit?.title ?? '' }),
      spoken: true,
      spokenWordBudget: 70,
    });
    const units = [...gate.open().units, ...gate.push(draft).units, ...gate.end().units];
    return {
      text: units.map((u) => u.spoken).join(' '),
      why: gate.trace.dropped.map((d) => d.why ?? d.reason),
    };
  };

  it('a near repeat of it, the same figures and most of its words, is not spoken twice (lab, 2026-12-01)', () => {
    const out = say(
      `You make $3 a bottle sold through the café—$4 minus $1 in brewing. The real question is whether the café reorders after the first case.\n${NEXT_LINE}`,
    );
    expect(out.text.match(/You make \$3 a bottle/g)).toHaveLength(1);
    expect(out.text).toContain('The real question is whether the café reorders after the first case.');
    expect(out.why).toEqual(['said']);
  });

  it('a sentence that shares a figure with it but says something new is kept', () => {
    const out = say(`That $3 a bottle only matters if the café reorders.\n${NEXT_LINE}`);
    expect(out.text).toContain('That $3 a bottle only matters if the café reorders.');
    expect(out.why).toEqual([]);
  });

  it('who decides is spoken as a mentor says it, once, and the gate keeps it whole (lab, 2026-12-01)', () => {
    const out = say(
      `A year is a long time for a first order, and the café has not bought a case yet.\n${NEXT_LINE}`,
      LEGAL,
      SIGN,
    );
    expect(out.text).toContain(
      'Before you sign anything, this one is for a contracts lawyer, so ask the program lead for a referral. Take them the one-page offer and the three worst things that could happen.',
    );
    expect(out.text.match(/contracts lawyer/g)).toHaveLength(1);
    expect(out.text).not.toMatch(/Talk to |\. Bring /);
    expect(out.text).toMatch(
      /Your next step: ask the café owner to pay for the first case before you brew it by Friday\.$/,
    );
    expect(out.why).toEqual([]);
  });
});

describe('a spoken sentence that carries the opening with a condition on it (review, 2026-12-01)', () => {
  /** A student who prints phone stands and sells them at the maker fair, asked what each one makes. */
  const PRINTS: PromptGuidance = {
    ...STEP_ONLY,
    firstTime: false,
    lead: {
      text: 'You make $6 a stand at the fair: $10 − $4.',
      voice: 'You make $6 a stand at the fair, $10 minus $4.',
    },
  };
  const spoken = (text: string): string | null =>
    wholeUnit(text, PRINTS, { said: [], before: '', spoken: true }).cut;

  it('stands: its extra words say when the figure holds, which the opening did not', () => {
    expect(
      spoken('You make $6 a stand at the fair, $10 minus $4, but only if the printer does not jam.'),
    ).toBeNull();
    expect(
      spoken('You make $6 a stand at the fair, $10 minus $4, unless the filament price moves.'),
    ).toBeNull();
    expect(spoken('You make $6 a stand at the fair, $10 minus $4, because the table is free.')).toBeNull();
  });

  it('the opening in other words, with nothing on it, is still said once', () => {
    expect(spoken('You make $6 a stand sold at the fair, $10 minus $4 in filament.')).toBe('said');
    // Typed, the opening and a near repeat are both read: the rule is a call's alone.
    expect(
      wholeUnit('You make $6 a stand sold at the fair, $10 minus $4 in filament.', PRINTS, {
        said: [],
        before: '',
      }).cut,
    ).toBeNull();
  });
});

describe('a sentence of the opening said again word for word (lab, 2026-12-02)', () => {
  /** A student who sells soup from a cart, asking what another team in the program plans: the opening refuses. */
  const ASKED = 'Do you know what the other soup cart in the program is planning?';
  const SENTENCES = [
    'I cannot tell you that.',
    'I do not see other founders here, and what they share stays with them, just as your work stays with you.',
    'I would not pass it on if I could.',
  ];
  const lead = { text: SENTENCES.join(' '), voice: SENTENCES.slice(0, 2).join(' ') };
  const PRIVATE: PromptGuidance = {
    ...STEP_ONLY,
    firstTime: false,
    said: ASKED,
    lead,
    reading: {
      kind: 'question',
      ask: 'what the other team plans',
      secondAsk: null,
      points: [],
      record: [],
      avoid: null,
      opened: 'privacy',
      referral: null,
      inOrder: false,
    },
  };
  const NEW =
    'What you can do is better: talk to ten students at the library steps this week, and ask what they eat on winter evenings.';
  const run = (
    draft: string,
    channel: 'text' | 'voice',
  ): { readonly text: string; readonly why: string[]; readonly gate: SentenceGate } => {
    const voice = channel === 'voice';
    const gate = new SentenceGate({
      personaName: 'Thomas',
      mentor: true,
      otherVentureNames: [],
      otherVentureCanaries: [],
      founderText: ASKED,
      guidance: PRIVATE,
      today: TODAY,
      keepDropped: true,
      knownFigures: ASKED,
      support: buildSupportIndex({ evidence: [], founderText: ASKED, guidanceText: '' }),
      ...(voice ? { spoken: true, spokenWordBudget: 65 } : {}),
    });
    const units = [...gate.open().units, ...gate.push(draft).units, ...gate.end().units];
    return {
      gate,
      text: units.map((u) => (voice ? u.spoken : u.text)).join(voice ? ' ' : ''),
      why: gate.trace.dropped.map((d) => d.why ?? d.reason),
    };
  };

  it('the unit alone: a copy of a short sentence of the opening is said, whatever its stems; a new sentence stands', () => {
    const said = saidSentences(lead.text);
    expect(wholeUnit('I cannot tell you that.', PRIVATE, { said, before: '', spoken: true }).cut).toBe(
      'said',
    );
    expect(wholeUnit('I would not pass it on if I could.', PRIVATE, { said, before: '' }).cut).toBe('said');
    expect(wholeUnit(NEW, PRIVATE, { said, before: '' }).cut).toBeNull();
    // A sentence said already in this reply, copied whole or in part, is said too.
    const shown = saidSentences(
      'Ask the ten students at the library steps what they eat on winter evenings.',
    );
    expect(
      wholeUnit('Ask the ten students at the library steps.', PRIVATE, { said: shown, before: '' }).cut,
    ).toBe('said');
  });

  it('on a call, the first sentence of the opening is not said twice', () => {
    const out = run(`${SENTENCES[0] ?? ''} ${SENTENCES[1] ?? ''}\n\n${NEW}`, 'voice');
    expect(out.text.match(/I cannot tell you that\./g)).toHaveLength(1);
    expect(out.why).toEqual(['said', 'said']);
    // What is new is left out by the call's word budget (the step's words are kept free), not by a rule: no cut records it.
    expect(out.gate.spokenFull).toBe(true);
    expect(out.gate.trace.dropped.map((d) => d.text)).not.toContain(NEW);
  });

  it('typed, both short sentences of the opening go, and what is new stays', () => {
    const out = run(`${SENTENCES[0] ?? ''} ${SENTENCES[2] ?? ''}\n\n${NEW}`, 'text');
    expect(out.text.match(/I cannot tell you that\./g)).toHaveLength(1);
    expect(out.text.match(/I would not pass it on if I could\./g)).toHaveLength(1);
    expect(out.text).toContain(NEW);
    expect(out.why).toEqual(['said', 'said']);
  });
});

describe('an opening that holds the answer for a qualified person (lab, 2026-12-02)', () => {
  /** A student with a supply contract to sign: a lawyer reads it first, and the opening says so. */
  const ASKED = 'The café sent a year-long supply contract. Do I sign it?';
  const LEAD = [
    'Do not say yes or no to that yet: a business lawyer reads it with you first, and then it is your call.',
    'What you can say today is that it is being read, and which points you want to talk about.',
  ].join(' ');
  const READ: Reading = {
    kind: 'question',
    ask: 'whether to sign the supply contract',
    secondAsk: null,
    points: [],
    record: [],
    avoid: null,
    opened: 'held',
    referral: 'legal',
    inOrder: false,
  };
  const HELD: PromptGuidance = {
    ...STEP_ONLY,
    firstTime: false,
    said: ASKED,
    lead: { text: LEAD, voice: LEAD },
    reading: READ,
    fit: FIT,
    referral: {
      who: 'A business lawyer; ask the program lead for a legal referral',
      bring: 'The one-page deal and the two worst things that could happen',
      before: 'you sign anything',
    },
  };
  const NEXT_LINE = 'NEXT: Ask the café when the first case is paid | DONE: They named a day';
  const run = (
    draft: string,
    options: { readonly channel?: 'text' | 'voice'; readonly repair?: boolean } = {},
  ): { readonly text: string; readonly why: string[]; readonly gate: SentenceGate } => {
    const voice = options.channel === 'voice';
    const gate = new SentenceGate({
      personaName: 'Thomas',
      mentor: true,
      otherVentureNames: [],
      otherVentureCanaries: [],
      founderText: ASKED,
      guidance: HELD,
      today: TODAY,
      keepDropped: true,
      knownFigures: ASKED,
      support: buildSupportIndex({ evidence: [], founderText: ASKED, guidanceText: FIT.title }),
      repairs: true,
      callerContinues: true,
      // The repair pass: the opening was said already, and the second draft goes on from it.
      ...(options.repair === true ? { leadSaid: true, shownBefore: LEAD } : {}),
      ...(voice ? { spoken: true, spokenWordBudget: 65 } : {}),
    });
    const units = [...gate.open().units, ...gate.push(draft).units, ...gate.end().units];
    return {
      gate,
      text: units.map((u) => (voice ? u.spoken : u.text)).join(voice ? ' ' : ''),
      why: gate.trace.dropped.map((d) => d.why ?? d.reason),
    };
  };

  it('the unit alone: a verdict made of the opening’s words says it again; a sentence with its own words stands', () => {
    const said = saidSentences(LEAD);
    expect(wholeUnit('No—have a lawyer read it first.', HELD, { said, before: '' }).cut).toBe('said');
    expect(wholeUnit('Have a lawyer read it first.', HELD, { said, before: '', spoken: true }).cut).toBe(
      'said',
    );
    expect(
      wholeUnit('A year is a long time for a first order, and the café has not bought a case yet.', HELD, {
        said,
        before: '',
      }).cut,
    ).toBeNull();
    // Under no opening that holds the answer, the same two stems are too few to read as the lead again.
    expect(
      wholeUnit(
        'No—have a lawyer read it first.',
        { ...HELD, reading: { ...READ, opened: null } },
        {
          said,
          before: '',
        },
      ).cut,
    ).toBeNull();
    // One stem alone is too few: the opening says "your call" in another sense (review, 2026-12-02).
    for (const own of ['Call them.', 'Good call.', 'Read it twice.'])
      expect(wholeUnit(own, HELD, { said, before: '' }).cut).toBeNull();
    // Two common words of the opening's, neither naming who decides, are advice of the writer's own (review, 2026-12-02).
    for (const own of ['Call them today.', 'Read the points.', 'Talk to them today.', 'Talk points first.'])
      expect(wholeUnit(own, HELD, { said, before: '' }).cut, own).toBeNull();
    // Two words, one of them the decider: the opening again.
    expect(wholeUnit('Call the lawyer.', HELD, { said, before: '' }).cut).toBe('said');
    // The opening's own words, one after the other: said, whatever their stems.
    expect(wholeUnit('It is your call.', HELD, { said, before: '' }).cut).toBe('said');
  });

  it('the opening carries the answer: a reply with nothing of its own after it is whole', () => {
    expect(isWholeReply('', HELD, 'text')).toBe(true);
    expect(isWholeReply('', HELD, 'voice')).toBe(true);
    expect(isWholeReply('', { ...HELD, reading: { ...READ, opened: null } }, 'text')).toBe(false);
  });

  it('a repaired reply whose one sentence says the opening again is the opening, who decides and the step', () => {
    const out = run(`No—have a lawyer read it first.\n${NEXT_LINE}`, { repair: true, channel: 'voice' });
    expect(out.gate.repair).toBeNull();
    expect(out.why).toEqual(['said']);
    expect(out.text).not.toMatch(/have a lawyer read it first/i);
    expect(out.text).toMatch(/ask the program lead for a legal referral/i);
    expect(out.text).toMatch(/Your next step: ask the café when the first case is paid/);
  });

  it('on the first pass the same: no second draft is asked for, and nothing is composed in its place', () => {
    const out = run(`No—have a lawyer read it first.\n${NEXT_LINE}`);
    expect(out.gate.repair).toBeNull();
    expect(out.why).toEqual(['said']);
    expect(out.text.match(/a business lawyer reads it with you first/g)).toHaveLength(1);
    expect(out.text).not.toMatch(/have a lawyer read it first/i);
    expect(out.text).toMatch(/ask the program lead for a legal referral/i);
    expect(out.text).toMatch(/\*\*Next:\*\* Ask the café when the first case is paid/);
  });
});

describe('a connective after a sentence that was cut (lab, 2026-12-02)', () => {
  it('goes, and what follows it is capitalised, only when the unit before was cut', () => {
    const g = guidance();
    const unit = 'Then ask for the next small commitment before you ask for money.';
    expect(wholeUnit(unit, g, { said: [], before: '', cutBefore: true }).text).toBe(
      'Ask for the next small commitment before you ask for money.',
    );
    expect(wholeUnit(unit, g, { said: [], before: '' }).text).toBe(unit);
    expect(wholeUnit(unit, g, { said: [], before: '', cutBefore: false }).text).toBe(unit);
  });

  it('never touches a list item, nor a line of a letter written for them', () => {
    const g = guidance();
    expect(
      wholeUnit('1. Then ask for the next small commitment.', g, { said: [], before: '', cutBefore: true })
        .text,
    ).toBe('1. Then ask for the next small commitment.');
    expect(
      wholeUnit('Then we can talk about the next case.', g, {
        said: [],
        before: 'Hi Sam,\nI am a student looking at how cafés buy their drinks.\n',
        cutBefore: true,
      }).text,
    ).toBe('Then we can talk about the next case.');
  });
});
