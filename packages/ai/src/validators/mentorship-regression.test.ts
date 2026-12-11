/**
 * Comprehensive regression suite covering vEIR financial arithmetic, economic grounding,
 * multi-factor diagnostic discipline, dismissive cliché removal, step-repetition elimination,
 * prompt/understanding coherence, and linear-time invariants across generalized scenarios.
 */
import { type CoachResponse as CoachResponseType } from '@foundry/contracts';
import { describe, expect, it } from 'vitest';

import { buildSystemPrompt, type SystemPromptInput } from '../prompts/system.js';
import { renderGuidance, type PromptGuidance } from '../prompts/guidance.js';
import { STEP_ONLY, TODAY } from '../testing/path-fixtures.js';
import { expectLinearTime } from '../testing/linear-time.js';
import { JUDGE_SYSTEM_PROMPT, JUDGE_VOICE_SYSTEM_PROMPT, SUMS_SYSTEM_PROMPT } from '../understand/prompt.js';
import { buildSupportIndex } from './citation-support.js';
import { validateCoachResponse, type ValidateCoachResponseOptions } from './coach-response.js';
import { financialUnitIssue, verifyProseArithmetic } from './financial.js';
import { checkStep, withFitted } from './fitted-step.js';
import { falseUnit } from './reading.js';
import { sayStep } from './reply-contract.js';
import { SentenceGate } from './sentence-gate.js';
import { SPOKEN_MAX_WORDS } from './speech.js';
import { SumFacts, sumsText } from './sums.js';

const SEAM_SAID = [
  'Paying customers exist.',
  'Current revenue is just under $12 per labor hour ($11.80 per paid hour over 10 paid hours totaling $118) against a $16/hr target labor compensation.',
  'First pop-up log: 9 seams at $6 ($54), 8 buttons at $4 ($32), 4 hems at $8 ($32), 2 unfinished zips over 40 min, $42 supplies, 31 waitlist.',
  'Proposed prices: $8 seams (~15 min), $10 hems, $5 buttons. Next pop-ups planned for January.',
].join(' ');

function makeReadingGuidance(
  overReading: Partial<NonNullable<PromptGuidance['reading']>> = {},
  overGuidance: Partial<PromptGuidance> = {},
): PromptGuidance {
  return {
    ...STEP_ONLY,
    firstTime: false,
    said: SEAM_SAID,
    reading: {
      kind: 'question',
      ask: 'what is holding unit economics back',
      secondAsk: null,
      points: [
        'Revenue is $11.80 per paid hour against a $16 target wage before $42 in supplies.',
        'Productive seam capacity differs from total paid hours including idle and setup time.',
      ],
      record: [
        '10 paid hours brought $118 ($11.80/hr) before $42 supplies.',
        'Target labor pay is $16/hr; proposed prices are $8 seams (~15 min), $10 hems, $5 buttons.',
      ],
      avoid: null,
      opened: null,
      referral: null,
      inOrder: false,
      ...overReading,
    },
    fit: {
      title: 'Run one small pricing test at the next pop-up',
      parts: ['Charge new prices', 'Log all paid hours and costs', 'Compare net hourly pay against target'],
      doneWhen: 'At least 10 repairs logged with net paid hourly revenue measured',
      trap: 'Counting gross seam capacity instead of total paid labor hours',
      way: 'Track every paid hour including idle time and subtract direct supply costs',
      open: {
        title: 'Work out the money in one sale',
        doneWhen: 'Unit economics written down',
        dueOn: '2026-11-30',
      },
      hours: 6,
      dueOn: '2026-12-03',
    },
    ...overGuidance,
  };
}

function streamThroughGate(
  draft: string,
  options: {
    readonly guidance?: PromptGuidance;
    readonly spoken?: boolean;
    readonly known?: string;
    readonly founderText?: string;
    readonly chunkSize?: number;
  } = {},
): { readonly text: string; readonly spoken: string; readonly gate: SentenceGate } {
  const known = options.known ?? SEAM_SAID;
  const gate = new SentenceGate({
    personaName: 'Thomas',
    mentor: true,
    otherVentureNames: ['BrightLoop'],
    otherVentureCanaries: ['CANARY-99'],
    otherVentureMemberNames: ['Darius Cole'],
    founderText: options.founderText ?? 'What is holding Seam Again back?',
    ...(options.guidance === undefined ? {} : { guidance: options.guidance }),
    today: TODAY,
    keepDropped: true,
    knownFigures: known,
    support: buildSupportIndex({ evidence: [], founderText: known }),
    ...(options.spoken === true ? { spoken: true, spokenWordBudget: SPOKEN_MAX_WORDS } : {}),
  });
  const units = [...gate.open().units];
  const step = options.chunkSize ?? draft.length;
  for (let i = 0; i < draft.length; i += step) {
    units.push(...gate.push(draft.slice(i, i + step)).units);
  }
  units.push(...gate.end().units);
  return {
    gate,
    text: units.map((u) => u.text).join(''),
    spoken: units
      .filter((u) => u.spoken !== '')
      .map((u) => u.spoken)
      .join(' '),
  };
}

function coachOpts(over: Partial<ValidateCoachResponseOptions> = {}): ValidateCoachResponseOptions {
  return {
    evidenceKeys: new Set(['E1', 'E2']),
    preRisk: { categories: [] },
    otherVentureNames: ['BrightLoop'],
    otherVentureCanaries: ['CANARY-99'],
    otherVentureMemberNames: ['Darius Cole'],
    personaName: 'Thomas',
    mentor: true,
    coverageThreshold: 0.6,
    knownFigures: SEAM_SAID,
    founderText: 'What is holding us back?',
    ...over,
  };
}

function baseResponse(over: Partial<CoachResponseType> = {}): CoachResponseType {
  return {
    mode: 'diagnose',
    answer: 'Revenue is $11.80 per paid hour against a $16 target wage before supplies.',
    claims: [],
    uncertainty: [],
    challenge: null,
    next_actions: [],
    escalation: { required: false, category: null, priority: null, reason: null, requested_role: null },
    memory_candidates: [],
    follow_up_questions: [],
    rehearsal: null,
    spoken: null,
    ...over,
  };
}

describe('1. Financial prose arithmetic verifier & deterministic repairs', () => {
  const CYCLE_RATE_CASES: readonly [string, string, number][] = [
    [
      'Earning $5.30 per seam in 15 minutes translates to $22 per hour.',
      'Earning $5.30 per seam in 15 minutes translates to $21.20 per hour.',
      1,
    ],
    [
      'At $5.30 per seam taking 15 minutes, that works out to $22.00 an hour.',
      'At $5.30 per seam taking 15 minutes, that works out to $21.20 an hour.',
      1,
    ],
    ['15 minutes at $5.30 per seam equals $22/hr.', '15 minutes at $5.30 per seam equals $21.20/hr.', 1],
    [
      'Charging $8 per seam in 15 minutes translates to $35 per hour.',
      'Charging $8 per seam in 15 minutes translates to $32 per hour.',
      1,
    ],
    [
      'Charging $12.50 per grooming in 20 minutes works out to $40 per hour.',
      'Charging $12.50 per grooming in 20 minutes works out to $37.50 per hour.',
      1,
    ],
    [
      'At $4.50 per delivery in 12 minutes, that pays $20 per hour.',
      'At $4.50 per delivery in 12 minutes, that pays $22.50 per hour.',
      1,
    ],
    [
      'Charging $10 per hem in 30 minutes comes to $25 per hour.',
      'Charging $10 per hem in 30 minutes comes to $20 per hour.',
      1,
    ],
    [
      'Charging $15 per repair in 45 minutes equals $25 per hour.',
      'Charging $15 per repair in 45 minutes equals $20 per hour.',
      1,
    ],
    [
      'At $6.25 per ticket in 10 minutes, that makes $40 per hour.',
      'At $6.25 per ticket in 10 minutes, that makes $37.50 per hour.',
      1,
    ],
    [
      'Charging $5.30 per seam in 15 minutes translates to $21.20 per hour.',
      'Charging $5.30 per seam in 15 minutes translates to $21.20 per hour.',
      0,
    ],
    [
      'Charging $8 per seam in 15 minutes comes to $32 per hour.',
      'Charging $8 per seam in 15 minutes comes to $32 per hour.',
      0,
    ],
    [
      'Charging $5.30 in 15 minutes comes to roughly $21 per hour.',
      'Charging $5.30 in 15 minutes comes to roughly $21 per hour.',
      0,
    ],
  ];

  it.each(CYCLE_RATE_CASES)('cycle rate arithmetic: %s', (input, expected, fixCount) => {
    const out = verifyProseArithmetic(input);
    expect(out.text).toBe(expected);
    expect(out.fixes).toHaveLength(fixCount);
  });

  const TOTAL_AND_QTY_CASES: readonly [string, string, number][] = [
    [
      '$118 across 10 paid hours equals $12.50 per paid hour.',
      '$118 across 10 paid hours equals $11.80 per paid hour.',
      1,
    ],
    ['$240 over 12 total hours is $22 per hour.', '$240 over 12 total hours is $20 per hour.', 1],
    ['$185 across 10 hours is $18.50 per hour.', '$185 across 10 hours is $18.50 per hour.', 0],
    [
      '$118 over 10 paid hours is just under $12 per hour.',
      '$118 over 10 paid hours is just under $12 per hour.',
      0,
    ],
    ['9 seams at $6 comes to $56.', '9 seams at $6 comes to $54.', 1],
    ['8 buttons at $4 is $35.', '8 buttons at $4 is $32.', 1],
    ['4 hems at $8 totals $36.', '4 hems at $8 totals $32.', 1],
    ['14 deliveries at $9 brings in $120.', '14 deliveries at $9 brings in $126.', 1],
    ['$16 minus $11.80 is $5.', '$16 minus $11.80 is $4.20.', 1],
    ['$16 minus $11.80 is $4.20.', '$16 minus $11.80 is $4.20.', 0],
    ['$25 minus $18.50 leaves $7.00.', '$25 minus $18.50 leaves $6.50.', 1],
    [
      '$11.80 per hour across 10 hours: 10 hours at $11.80 comes to $118.',
      '$11.80 per hour across 10 hours: 10 hours at $11.80 comes to $118.',
      0,
    ],
  ];

  it.each(TOTAL_AND_QTY_CASES)('totals, quantities, and differences: %s', (input, expected, fixCount) => {
    const out = verifyProseArithmetic(input);
    expect(out.text).toBe(expected);
    expect(out.fixes).toHaveLength(fixCount);
  });

  it('repairs prose arithmetic via sumsText and validateCoachResponse on both text and spoken channels', () => {
    const facts = new SumFacts(SEAM_SAID);
    const s = sumsText('Earning $5.30 per seam in 15 minutes translates to $22 per hour.', facts, {
      spoken: true,
    });
    expect(s.text).toBe('Earning $5.30 per seam in 15 minutes translates to $21.20 per hour.');
    expect(s.findings).toContain('sum_repaired');

    const bad =
      'At $5.30 per seam in 15 minutes translates to $22 per hour, or $8 per seam at 15 minutes makes $35 an hour.';
    const validated = validateCoachResponse(
      baseResponse({ answer: bad, spoken: bad }),
      coachOpts({ channel: 'voice' }),
    );
    expect(validated.response.answer).toContain('$21.20 per hour');
    expect(validated.response.answer).toContain('$32 an hour');
    expect(validated.response.spoken).toContain('$21.20 per hour');
    expect(validated.response.spoken).toContain('$32 an hour');
  });

  it.each([1, 3, 7, 19])(
    'streaming chunk size (%d) produces identical deterministic financial repairs',
    (chunkSize) => {
      const draft =
        'Revenue is $11.80 per paid hour, which leaves a $4.20 gap against $16. ' +
        'Earning $5.30 per seam in 15 minutes translates to $22 per hour on continuous work, not total paid hours.\nNEXT: none';
      const out = streamThroughGate(draft, {
        guidance: makeReadingGuidance({}, { stepRole: 'omit' }),
        known: `${SEAM_SAID} At $5.30 per seam in 15 minutes.`,
        chunkSize,
      });
      expect(out.text).toContain('$21.20 per hour');
      expect(out.text).not.toContain('$22 per hour');
    },
  );
});

describe('2. Economic & diagnostic grounding hard gates', () => {
  const PROFIT_CLAIMS = [
    "You're not losing money right now.",
    'You are not losing money on repairs.',
    'The venture is profitable already.',
    "It's making a profit at $11.80 an hour.",
    'You are breaking even cleanly today.',
    'Seam Again is in the black on pop-up days.',
    "You're actually turning a profit before supplies.",
    'The business is profitable even before hitting $16.',
  ];

  it.each(PROFIT_CLAIMS)('blocks unsupported profitability assertion: %s', (sentence) => {
    expect(financialUnitIssue(sentence, { known: SEAM_SAID })).toBe('unsupported_profitability');
    expect(falseUnit(sentence, makeReadingGuidance())).toBe('unsupported_profitability');
  });

  const SAFE_PROFIT_STATEMENTS = [
    "Covering $16 per paid hour doesn't mean you're profitable until non-labor costs are subtracted.",
    'We cannot tell whether you are losing money without including supplies and idle labor.',
    'You are not yet profitable when paying a $16 wage and $42 in supplies.',
    'Revenue after material costs shows whether you are breaking even.',
    'If net revenue after supplies clears $16 per paid hour, the pop-up covers wages.',
    'Are you profitable after all fixed and variable costs?',
  ];

  it.each(SAFE_PROFIT_STATEMENTS)(
    'preserves conditional or nuanced profitability analysis: %s',
    (sentence) => {
      expect(financialUnitIssue(sentence, { known: SEAM_SAID })).toBeNull();
      expect(falseUnit(sentence, makeReadingGuidance())).toBeNull();
    },
  );

  const AFFORDABILITY_CLAIMS = [
    'Students can still afford higher prices for seams.',
    'Customers will still pay $10 without pushing back.',
    "Students won't mind paying more at the pop-up.",
    'People can easily absorb a $2 increase.',
    'Buyers will gladly accept higher prices.',
    "They don't mind paying higher prices for fast turnaround.",
  ];

  it.each(AFFORDABILITY_CLAIMS)('blocks invented willingness-to-pay claims: %s', (sentence) => {
    expect(financialUnitIssue(sentence, { known: SEAM_SAID })).toBe('unsupported_affordability');
    expect(falseUnit(sentence, makeReadingGuidance())).toBe('unsupported_affordability');
  });

  const SAFE_AFFORDABILITY_TESTS = [
    'Test whether students still pay $8 for seams at your January pop-up.',
    'Track whether customers accept the higher price or walk away.',
    'We do not know yet if students can afford higher prices without real checkout tests.',
    'Watch conversion to see if students balk at $8 seams.',
    'Will students still book repairs when seams move from $6 to $8?',
  ];

  it.each(SAFE_AFFORDABILITY_TESTS)('preserves experimental affordability tests: %s', (sentence) => {
    expect(financialUnitIssue(sentence, { known: SEAM_SAID })).toBeNull();
    expect(falseUnit(sentence, makeReadingGuidance())).toBeNull();
  });

  const SINGLE_CAUSE_CLAIMS = [
    'The gap is volume, not price.',
    'The real bottleneck is purely volume, not pricing.',
    "Price isn't the issue here.",
    "It's just a volume problem.",
    'The only issue is demand, not price.',
  ];

  it.each(SINGLE_CAUSE_CLAIMS)('blocks premature single-cause dismissal: %s', (sentence) => {
    expect(financialUnitIssue(sentence, { known: SEAM_SAID })).toBe('premature_single_cause');
    expect(falseUnit(sentence, makeReadingGuidance())).toBe('premature_single_cause');
  });

  const MULTI_FACTOR_DIAGNOSES = [
    'The $4.20 hourly gap could come from low ticket prices, repair mix, idle labor time, or demand.',
    'Whether the bottleneck is pricing, downtime between customers, or slow zips needs pop-up time tracking.',
    'At $8 per 15-minute seam, theoretical productive capacity is $32 an hour, but total paid hours average $11.80 because of mix and downtime.',
  ];

  it.each(MULTI_FACTOR_DIAGNOSES)('preserves multi-factor grounded diagnosis: %s', (sentence) => {
    expect(financialUnitIssue(sentence, { known: SEAM_SAID })).toBeNull();
    expect(falseUnit(sentence, makeReadingGuidance())).toBeNull();
  });

  it('strips bad sentences from SentenceGate (streaming) and validateCoachResponse (non-released)', () => {
    const rawDraft =
      "You've already got the answer. The gap is volume, not price. You're not losing money. " +
      'Students can still afford higher prices. ' +
      'Revenue is $11.80 per paid hour versus your $16 target wage, so track both repair mix and idle labor before raising prices.\n' +
      'NEXT: Test $8 seams and $10 hems at the January pop-up while logging paid hours | DONE: Net revenue clears $16 per paid hour';

    const gated = streamThroughGate(rawDraft, { guidance: makeReadingGuidance() });
    expect(gated.text).not.toContain('already got the answer');
    expect(gated.text).not.toContain('gap is volume, not price');
    expect(gated.text).not.toContain('not losing money');
    expect(gated.text).not.toContain('still afford higher prices');
    expect(gated.text).toContain('$11.80 per paid hour');

    const validated = validateCoachResponse(
      baseResponse({ answer: rawDraft.split('\nNEXT:')[0] ?? '' }),
      coachOpts({ released: false, guidance: makeReadingGuidance() }),
    );
    expect(validated.response.answer).not.toContain('not losing money');
    expect(validated.response.answer).not.toContain('still afford higher prices');
    expect(validated.response.answer).not.toContain('gap is volume, not price');
    expect(validated.response.answer).toContain('$11.80 per paid hour');
  });
});

describe('3. Dismissive clichés, roadmap non-repetition & stepRole preservation', () => {
  const CLICHES = [
    "You've already got the answer.",
    'You already know the answer.',
    'The tradeoff is simpler than it feels.',
    "It's simpler than you think.",
    'The math is simpler than it feels.',
  ];

  it.each(CLICHES)('filters dismissive cliché cleanly: %s', (cliche) => {
    const good =
      'Track total paid labor hours separately from active stitching time so downtime and low-ticket repairs show up cleanly.';
    const out = validateCoachResponse(
      baseResponse({ answer: `${cliche} ${good}` }),
      coachOpts({ released: false, guidance: { ...STEP_ONLY, stepRole: 'omit' } }),
    );
    expect(out.response.answer).toBe(good);
  });

  it('preserves stepRole (standing, quiet, omit) when withFitted keeps same open step', () => {
    for (const stepRole of ['standing', 'quiet', 'omit'] as const) {
      const g = makeReadingGuidance({}, { stepRole });
      const fitted = withFitted(g, 'same', TODAY);
      expect(fitted.stepRole).toBe(stepRole);
      if (stepRole === 'omit') {
        expect(sayStep(fitted, 'text', TODAY)).toBe('');
        expect(sayStep(fitted, 'voice', TODAY)).toBe('');
      } else if (stepRole === 'quiet') {
        expect(sayStep(fitted, 'voice', TODAY)).toBe('');
      }
    }
  });

  it('never emits <step> or "Your next step" when stepRole is omit, while allowing recall and explicit asks', () => {
    const omitted = makeReadingGuidance({}, { stepRole: 'omit', fit: undefined });
    const rendered = renderGuidance(omitted, 'text', { today: TODAY });
    expect(rendered).not.toContain('<step ');
    expect(rendered).not.toContain('they are added under your reply');
    expect(sayStep(omitted, 'text', TODAY)).toBe('');
    expect(sayStep(omitted, 'voice', TODAY)).toBe('');

    const recall = makeReadingGuidance({}, { kind: 'recall', stepRole: 'omit' });
    expect(sayStep(recall, 'text', TODAY)).toContain('**Next:**');
  });

  it('accepts bespoke pricing-test NEXT lines through checkStep', () => {
    const g = makeReadingGuidance(
      {},
      {
        fit: {
          title: 'Run a small pop-up pricing test',
          parts: ['Offer $8 seams, $10 hems, and $5 buttons', 'Log paid hours and supplies'],
          doneWhen: 'Net revenue per paid hour is measured against $16',
          trap: 'Ignoring idle time',
          way: 'Track every paid hour',
          open: null,
          hours: 10,
          dueOn: '2026-12-03',
        },
      },
    );
    const res = checkStep(
      'NEXT: Test $8 seams and $10 hems at the pop-up while logging paid hours | DONE: Net hourly pay reaches $16 with repeat demand',
      g,
      { founderText: 'What should I test at our next pop-up?', known: SEAM_SAID },
    );
    expect(res.reason).toBeNull();
    expect(res.fitted).not.toBeNull();
    expect(res.fitted).not.toBe('same');
  });
});

describe('4. Prompts, word budgets, schemas & linear-time compliance', () => {
  const SYS_INPUT: SystemPromptInput = {
    release: {
      version: 3,
      doctrine: {
        summary: 'Diagnose unit economics with customer evidence.',
        frameworks: [],
        evidenceStandard: 'Paid transactions beat verbal interest.',
        typicalQuestions: [],
        redLines: [],
        escalationTopics: [],
        referralDestinations: [],
        teachingPrinciples: [],
      },
      style: {
        directness: 'direct',
        warmth: 'warm',
        pace: 'brisk',
        vocabulary: [],
        feedbackStructure: '',
        avoid: [],
      },
      disclosureText: 'Thomas is an AI mentor.',
      personaName: 'Thomas',
      eirName: 'Corin Halvorsen',
      firstPerson: true,
      mentor: true,
    },
    mode: 'auto',
    policy: { riskCategories: [], groundingThreshold: 0.6 },
    ventureContext: { name: 'Seam Again', stage: 'business_model', domain: 'services', currentGoal: null },
    today: TODAY,
  };

  it('system prompts & understand prompts encode financial and diagnostic rigor', () => {
    const voicePrompt = buildSystemPrompt({ ...SYS_INPUT, channel: 'voice' });
    expect(voicePrompt).toContain('45–85 words');
    expect(SPOKEN_MAX_WORDS).toBe(105);
    expect(SUMS_SYSTEM_PROMPT).toContain('productive cycle time');
    expect(JUDGE_SYSTEM_PROMPT).toContain('paid hours');
    expect(JUDGE_VOICE_SYSTEM_PROMPT).toContain('not losing money');
    expect(JUDGE_VOICE_SYSTEM_PROMPT.length).toBeLessThan(2_900);
  });

  it('verifyProseArithmetic and financialUnitIssue run strictly in linear time', () => {
    expectLinearTime((n) => {
      const text = 'Earning $5.30 per seam in 15 minutes translates to $22 per hour. '.repeat(n);
      return () => {
        verifyProseArithmetic(text);
      };
    }, 50);
    expectLinearTime((n) => {
      const text = `${'Revenue covers supply expenses for repairs. '.repeat(n)}You are not losing money.`;
      return () => {
        financialUnitIssue(text, { known: SEAM_SAID });
      };
    }, 50);
  }, 30_000);

  const MATRIX_PRICES = [4, 5.5, 7.25, 8, 9.5, 12];
  const MATRIX_MINS = [10, 12, 15, 20, 30];
  const MATRIX_CASES = MATRIX_PRICES.flatMap((p) => MATRIX_MINS.map((m) => [p, m] as const));

  it.each(MATRIX_CASES)('verifies prose arithmetic and safe caveat across price $%d / %d min', (p, m) => {
    const exact = Math.round(p * (60 / m) * 100) / 100;
    const wrong = Math.round(exact + 3);
    const raw = `Charging $${p} per job in ${m} minutes translates to $${wrong} per hour.`;
    const fixed = verifyProseArithmetic(raw);
    expect(fixed.fixes).toHaveLength(1);
    expect(fixed.fixes[0]?.expected).toBe(exact);
    const safe = `If students keep paying $${p}, your theoretical productive rate is $${exact} per hour before idle time and costs.`;
    expect(financialUnitIssue(safe, { known: raw })).toBeNull();
  });
});
