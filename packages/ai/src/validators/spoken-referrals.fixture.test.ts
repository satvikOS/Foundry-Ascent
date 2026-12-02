import { existsSync, readFileSync, writeFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { PromptGuidance } from '../prompts/guidance.js';
import { SERVICE_OR_PRODUCT, STEP, STEP_ONLY, TODAY } from '../testing/path-fixtures.js';
import { validateCoachResponse } from './coach-response.js';
import { heldRest, referralRest, sayStep } from './reply-contract.js';

/**
 * Every referral the app can speak, in every shape a call says it, as data: `spoken-referrals.fixture.json` beside this
 * file, which the conversation lab's grader reads (ops/lab/conversation_lab/client/graders.py). The table below is the
 * playbook's (packages/core/src/path/playbook/make.ts `REFERRALS`, each play's own `bring`, and the two plays that name
 * who themselves), copied here because `@foundry/ai` cannot import `@foundry/core`; packages/core/src/path/ai-adapter.test.ts
 * holds the copy to the playbook. When the file is stale this test fails with the difference: rerun it with
 * UPDATE_FIXTURE=1 to rewrite the file.
 */

const FIXTURE = new URL('./spoken-referrals.fixture.json', import.meta.url);

/** Who decides, as the playbook names them (`REFERRALS`, and the two plays with a who of their own). */
const WHO = {
  urVentures: 'UR Ventures, the University of Rochester technology transfer office',
  lawyer: 'A business lawyer; ask the Ain Center program lead for a legal referral',
  accountant: 'An accountant, with a business lawyer; ask the Ain Center program lead for a referral',
  securities:
    'A startup lawyer who handles securities, before you talk terms; start with your Ain Center EIR',
  regulatory:
    'A regulatory specialist, with UR Ventures for the invention; your EIR can make the introduction',
  international: 'The University of Rochester International Services Office (ISO), before any work starts',
  eir: 'Your Entrepreneur in Residence (EIR) at the Ain Center',
  programLead: 'The Ain Center program lead',
  countyHealth:
    'The county health department (food protection at Monroe County Public Health) and the University office that approves campus sales',
  privacy: 'A privacy lawyer; for research with people, the Office for Human Subject Protection',
} as const;

type Category = 'ip_licensing' | 'legal' | 'securities_investment' | 'medical_regulatory' | 'expert_judgment';

/** The plays that name who decides: the play's id, who, the risk it is of, and what to bring. */
const PLAYS: readonly {
  readonly id: string;
  readonly who: keyof typeof WHO;
  readonly category: Category;
  readonly bring: string;
}[] = [
  {
    id: 'student-ip',
    who: 'urVentures',
    category: 'ip_licensing',
    bring:
      'A one-page timeline, the lab and its funding, everyone involved, papers you signed, and any talk or post already made about it.',
  },
  {
    id: 'sign-ip-form',
    who: 'urVentures',
    category: 'ip_licensing',
    bring: 'The form itself, the lines you marked, what you made before it, and who paid for the work.',
  },
  {
    id: 'biotech-path',
    who: 'regulatory',
    category: 'medical_regulatory',
    bring:
      'One sentence on the intended use, the data you have, who owns the work, and your question on which path applies.',
  },
  {
    id: 'team-conflict',
    who: 'eir',
    category: 'expert_judgment',
    bring:
      'What happened with dates, what was agreed and what you want. For harassment or safety, go to the University (CARE Network) first.',
  },
  {
    id: 'letter-of-intent',
    who: 'lawyer',
    category: 'legal',
    bring:
      'The draft letter, who will sign it, the price and conditions, and whether you plan to show it to investors.',
  },
  {
    id: 'patent-now-or-wait',
    who: 'urVentures',
    category: 'ip_licensing',
    bring:
      'Your list of disclosures with dates, who was involved, the funding, and the next date when it would be shown.',
  },
  {
    id: 'regulated-data',
    who: 'privacy',
    category: 'legal',
    bring:
      'Your data list, who you would work for, whether it is research, and where the data would be stored.',
  },
  {
    id: 'medical-rules',
    who: 'regulatory',
    category: 'medical_regulatory',
    bring:
      'The intended use in one sentence, the closest products, the data so far and your three questions.',
  },
  {
    id: 'pilot-agreement',
    who: 'lawyer',
    category: 'legal',
    bring:
      'The one-page draft, what data you would touch, who is liable if it fails, and anything their side asked you to sign.',
  },
  {
    id: 'grants-angels-vc',
    who: 'securities',
    category: 'securities_investment',
    bring:
      'The next proof and its cost, who you plan to ask, and anything you have already said or offered to them.',
  },
  {
    id: 'friends-family-money',
    who: 'securities',
    category: 'securities_investment',
    bring:
      'Who offered what, what they expect in return, anything paid or written, and any public post about raising money.',
  },
  {
    id: 'valuation',
    who: 'securities',
    category: 'securities_investment',
    bring:
      'Your proof page, what the money is for, who asked for a value, and any draft terms or messages about shares.',
  },
  {
    id: 'term-sheet',
    who: 'securities',
    category: 'securities_investment',
    bring:
      'The full document, any side messages, the expiry date, who owns what today and your three points.',
  },
  {
    id: 'equity-split',
    who: 'lawyer',
    category: 'legal',
    bring:
      'Both contribution sheets, the points you agree on, the points you do not, and anything already promised in writing.',
  },
  {
    id: 'cofounder-agreement',
    who: 'lawyer',
    category: 'legal',
    bring:
      'The roles page, who has made what so far, any University work in it, and what each of you expects if someone leaves.',
  },
  {
    id: 'cofounder-left',
    who: 'lawyer',
    category: 'legal',
    bring:
      'The list of code, accounts and data, who made what, anything you both signed or wrote, and any shares you promised.',
  },
  {
    id: 'legal-structure',
    who: 'accountant',
    category: 'legal',
    bring:
      'Your five-line plan, who the owners are, what you sell, whether you want investors, and your three questions.',
  },
  {
    id: 'contracts-and-insurance',
    who: 'lawyer',
    category: 'legal',
    bring:
      'The one-page deal, the three worst things that could happen, and any paper the other side wants you to sign.',
  },
  {
    id: 'taxes',
    who: 'accountant',
    category: 'legal',
    bring:
      'Your records sheet, what you sell and where, your structure or none, your visa status, and three questions.',
  },
  {
    id: 'international-student',
    who: 'international',
    category: 'legal',
    bring:
      'Your visa, program and end date, the list of what you did and plan to do, and any money, shares or title offered.',
  },
  {
    id: 'permits-food',
    who: 'countyHealth',
    category: 'legal',
    bring:
      'What you sell and what its label says now, where it is made, who serves it, where and when, and the licensed partner if you have one.',
  },
  {
    id: 'investor-meeting',
    who: 'securities',
    category: 'securities_investment',
    bring:
      'Who the investor is, what was said about amounts or shares, your proof lines and any paper they sent.',
  },
  {
    id: 'find-investors',
    who: 'securities',
    category: 'securities_investment',
    bring:
      'Your list, the message you want to send, what you plan to offer and any public post about raising.',
  },
  {
    id: 'hiring',
    who: 'lawyer',
    category: 'legal',
    bring:
      'The role, the hours, who directs the work, the pay, where they live and whether they are a student on a visa.',
  },
  {
    id: 'raise-or-grow',
    who: 'securities',
    category: 'securities_investment',
    bring: 'Both one-year plans, your one-sale table, who you would ask and how much.',
  },
  {
    id: 'leaving-ain',
    who: 'programLead',
    category: 'expert_judgment',
    bring:
      'The six lines with evidence, what worries a customer and a mentor, and your first choice for the next home.',
  },
  {
    id: 'next-home',
    who: 'eir',
    category: 'expert_judgment',
    bring: 'Your six lines, the three options and any terms that ask for shares, fees or rights.',
  },
];

/** What the one who decides is seen before, as the path gives it (packages/core/src/path/turn.ts `seenBefore`). */
function seenBefore(category: Category, who: string): string {
  switch (category) {
    case 'ip_licensing':
      return 'you show, publish or sign anything';
    case 'securities_investment':
      return 'you talk terms';
    case 'medical_regulatory':
      return 'you promise it or try it on anyone';
    case 'expert_judgment':
      return 'you decide';
    default:
      return /\b(?:business lawyer|accountant)\b/i.test(who) ? 'you sign anything' : 'you go ahead';
  }
}

/**
 * The shapes a call says a referral in: the opening that names who decides and what to bring; the list alone, after the
 * reply named who (`said`); how to reach them and the list, after the server's lead named who (`held`); the whole spoken
 * reply with the answer and the step around it; who decides alone, once the conversation said the list (`told`, turn.ts
 * `referralTold`); and the opening before they answer a legal letter (`letter`, turn.ts `tellsLegalLetter`: "Before you
 * answer it, …", a legal play's). `step` is a step line of its own.
 */
type Shape = 'opening' | 'said' | 'held' | 'whole' | 'told' | 'letter' | 'step';

export interface SpokenReferralEntry {
  readonly id: string;
  readonly who: string | null;
  readonly bring: string | null;
  /** The risk the referral is of, as the playbook has it: what the opening's "Before …" is read from. */
  readonly category: Category | null;
  readonly channel: 'voice';
  readonly shape: Shape;
  readonly text: string;
}

/** A reply of three questions and nothing else, as a model gave one on a call. */
const ASKED = 'Which of them pays today? Who signs it off? What would change your mind?';

const raw = (spoken: string) => ({
  mode: 'coach',
  answer: '',
  claims: [],
  uncertainty: [],
  challenge: null,
  next_actions: [],
  escalation: { required: false, category: null, priority: null, reason: null, requested_role: null },
  memory_candidates: [],
  follow_up_questions: [],
  rehearsal: null,
  spoken,
});

const OPTIONS = {
  evidenceKeys: new Set<string>(),
  preRisk: { categories: [] },
  otherVentureNames: [],
  otherVentureCanaries: [],
  personaName: 'Thomas',
  mentor: true,
  coverageThreshold: 0.6,
  founderText: 'Service, software, or both?',
  today: TODAY,
  channel: 'voice',
} as const;

/** A reply of the model's that names who decides and nothing of what to bring. */
function namesWho(who: string): string {
  const plain = who.replace(/\s*\([^)]*\)/gu, '');
  const person = (plain.split(/;\s+/u)[0] ?? plain).replace(/,? before .+$/iu, '').trim();
  return `${person} decides this one.`;
}

/** The step lines a call says, each in a shape of its own: a student who runs the campus seed library. */
const STEP_TODAY = '2026-12-01';
const STEPS: readonly {
  readonly id: string;
  readonly title: string;
  readonly dueOn: string;
  readonly role?: 'standing';
}[] = [
  {
    id: 'step-own-by-day-first',
    title: 'Return the borrowed projector to the media desk by the end of term',
    dueOn: '2026-12-04',
  },
  {
    id: 'step-plain-day-last',
    title: 'Ask the chaplaincy whether the hall is free on Sunday afternoons',
    dueOn: '2026-12-04',
  },
  {
    id: 'step-past-day',
    title: 'Ask the chaplaincy whether the hall is free on Sunday afternoons',
    dueOn: '2026-11-20',
  },
  {
    id: 'step-standing',
    title: 'Ask the chaplaincy whether the hall is free on Sunday afternoons',
    dueOn: '2026-12-04',
    role: 'standing',
  },
];

/** The fixture, made again from the code as it stands. */
export function spokenReferrals(): SpokenReferralEntry[] {
  const out: SpokenReferralEntry[] = [];
  for (const play of PLAYS) {
    const who = WHO[play.who];
    const referral = { who, bring: play.bring, before: seenBefore(play.category, who) };
    const guidance: PromptGuidance = { ...SERVICE_OR_PRODUCT, referral };
    const entry = (shape: Shape, text: string): SpokenReferralEntry => ({
      id: play.id,
      who,
      bring: play.bring,
      category: play.category,
      channel: 'voice',
      shape,
      text,
    });
    out.push(
      entry('opening', referralRest('', guidance, 'voice')),
      entry('said', referralRest(namesWho(who), guidance, 'voice')),
      entry('held', heldRest('', guidance, 'voice')),
      entry('whole', validateCoachResponse(raw(ASKED), { ...OPTIONS, guidance }).response.spoken ?? ''),
      entry('told', referralRest('', { ...guidance, referral: { ...referral, told: true } }, 'voice')),
    );
    // A legal letter they ask to have answered: the same opening, before they answer it.
    if (play.category === 'legal')
      out.push(
        entry(
          'letter',
          referralRest('', { ...guidance, referral: { ...referral, before: 'you answer it' } }, 'voice'),
        ),
      );
  }
  for (const step of STEPS) {
    const guidance: PromptGuidance = {
      ...STEP_ONLY,
      step: { ...STEP, title: step.title, dueOn: step.dueOn },
      ...(step.role === undefined ? {} : { stepRole: step.role }),
    };
    out.push({
      id: step.id,
      who: null,
      bring: null,
      category: null,
      channel: 'voice',
      shape: 'step',
      text: sayStep(guidance, 'voice', STEP_TODAY),
    });
  }
  return out;
}

describe('what a call says of who decides, as data for the lab', () => {
  it('spoken-referrals.fixture.json is what the code says now (stale: rerun with UPDATE_FIXTURE=1)', () => {
    const made = spokenReferrals();
    if (process.env.UPDATE_FIXTURE === '1') writeFileSync(FIXTURE, `${JSON.stringify(made, null, 2)}\n`);
    expect(existsSync(FIXTURE), 'no fixture file: rerun with UPDATE_FIXTURE=1 to write it').toBe(true);
    const held = JSON.parse(readFileSync(FIXTURE, 'utf8')) as unknown;
    expect(
      held,
      'spoken-referrals.fixture.json is stale: rerun `UPDATE_FIXTURE=1 pnpm --filter @foundry/ai exec vitest run src/validators/spoken-referrals.fixture.test.ts` to rewrite it',
    ).toEqual(made);
  });

  it('every entry says something, and the routing to safety is in every shape of the play that has one', () => {
    const made = spokenReferrals();
    for (const e of made) expect(e.text, `${e.id} ${e.shape}`).not.toBe('');
    const care = made.filter((e) => e.id === 'team-conflict');
    expect(care).toHaveLength(5);
    // Told before, who decides is enough (referralRest): the routing was in the reply that told them.
    for (const e of care.filter((c) => c.shape !== 'told'))
      expect(e.text, e.shape).toContain(
        'For harassment or safety, go to the University (CARE Network) first.',
      );
    expect(new Set(made.map((e) => e.shape))).toEqual(
      new Set(['opening', 'said', 'held', 'whole', 'told', 'letter', 'step']),
    );
    expect(made.filter((e) => e.shape === 'letter').map((e) => e.id)).toEqual(
      PLAYS.filter((p) => p.category === 'legal').map((p) => p.id),
    );
  });

  it('the whole reply keeps what to bring, and the step after it, on every play (review, 2026-12-01)', () => {
    const made = spokenReferrals();
    const whole = made.filter((e) => e.shape === 'whole');
    expect(whole).toHaveLength(PLAYS.length);
    for (const e of whole) {
      // The first thing on the list, as a call says it ("tell them who offered what", "take them the form itself").
      const first = (e.bring ?? '').split(/,|\. /u)[0] ?? '';
      expect(e.text, `${e.id}: ${first}`).toContain(first.charAt(0).toLowerCase() + first.slice(1));
      expect(e.text, e.id).toMatch(/\. Your next step: [^.]+\.$/u);
      expect(e.text, e.id).toContain('this one is for');
    }
  });

  it('told before, a call says who decides and no list; before a legal letter, the opening says so', () => {
    const made = spokenReferrals();
    for (const e of made.filter((x) => x.shape === 'told')) {
      expect(e.text, e.id).toMatch(/^Before .+?, this one is for /u);
      expect(e.text, e.id).not.toMatch(/\b(?:take|tell) them\b/iu);
    }
    for (const e of made.filter((x) => x.shape === 'letter')) {
      // A who with a "before" of its own keeps it ("…(ISO), before any work starts"), as whoDecides reads it.
      const own = /,? before (.+)$/iu.exec((e.who ?? '').split(/;\s+/u)[0] ?? '')?.[1] ?? 'you answer it';
      expect(e.text, e.id).toMatch(
        new RegExp(`^Before ${own.replace(/[()]/gu, '\\$&')}, this one is for `, 'u'),
      );
      expect(e.text, e.id).toMatch(/\b(?:Take|take|Tell|tell) them\b/u);
    }
  });
});
