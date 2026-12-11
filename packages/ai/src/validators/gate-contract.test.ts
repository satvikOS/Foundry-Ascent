import { describe, expect, it } from 'vitest';

import { guidanceText, type PromptGuidance } from '../prompts/guidance.js';
import { IP_REFERRAL, SERVICE_OR_PRODUCT, SOCIAL, STEP_ONLY, TODAY, STEP } from '../testing/path-fixtures.js';
import { buildSupportIndex } from './citation-support.js';
import { validateCoachResponse } from './coach-response.js';
import { checkReplyContract, stepLine } from './reply-contract.js';
import { SentenceGate, type SentenceGateOptions } from './sentence-gate.js';
import { SPOKEN_MAX_WORDS } from './speech.js';

const BASE: SentenceGateOptions = {
  personaName: 'Thomas',
  mentor: true,
  otherVentureNames: [],
  otherVentureCanaries: [],
  founderText: 'Service, software, or both?',
  guidance: SERVICE_OR_PRODUCT,
  today: TODAY,
  callerContinues: true,
};

const ANSWER =
  'Both, in order: run it by hand as a paid service for your first three companies, then turn what repeats into software.';
/** The step as a model wrote it, and the one line the server writes. */
const OWN_NEXT =
  'Next: list 20 office managers who run admin by hand and message 5 of them by Thursday. Done when you have 20 names and two calls booked.';
const NEXT = stepLine(STEP, 'text', TODAY);
const SPOKEN_NEXT = stepLine(STEP, 'voice', TODAY);

/** Streams `text` in small chunks; returns what was shown, what was said, and after which chunk each unit came. */
function stream(text: string, options: Partial<SentenceGateOptions> = {}, size = 7) {
  const gate = new SentenceGate({ ...BASE, ...options });
  const shown: string[] = [];
  const said: string[] = [];
  let firstAt: number | null = null;
  for (let i = 0; i < text.length; i += size) {
    const out = gate.push(text.slice(i, i + size));
    for (const u of out.units) {
      firstAt ??= i + size;
      shown.push(u.text);
      if (u.spoken !== '') said.push(u.spoken);
    }
    if (out.cut !== null || gate.full || gate.spokenFull) break;
  }
  if (gate.cut === null && !gate.full && !gate.spokenFull)
    for (const u of gate.end().units) {
      shown.push(u.text);
      if (u.spoken !== '') said.push(u.spoken);
    }
  return { gate, text: shown.join(''), said: said.join(' '), firstAt };
}

describe('the gate holds a streamed reply to the contract', () => {
  it('keeps customer collection in both streamed and whole advice', () => {
    const message = 'How do I take an order with pickup?';
    const lead = 'Have the customer collect the order at the agreed pickup point.';
    const guidance: PromptGuidance = {
      ...STEP_ONLY,
      planHelp: 'checklist',
      customerPickup: true,
      lead: { text: lead, voice: lead },
      step: null,
    };
    const draft =
      'You can drop off the order at their studio. They can drop off the original artwork in advance.';
    const whole = checkReplyContract({
      reply: draft,
      guidance,
      today: TODAY,
      channel: 'text',
      founderText: message,
    });
    for (const reply of [stream(draft, { guidance, founderText: message }).text, whole.repaired ?? draft]) {
      expect(reply).toContain(lead);
      expect(reply).not.toContain('drop off the order');
      expect(reply).toContain('drop off the original artwork');
    }
  });

  it('drops the model’s own step talk as whole blocks, and writes the one step line', () => {
    for (const talk of [
      OWN_NEXT,
      'A good next step: build a landing page and collect emails.',
      'Next: build a landing page by Friday. One page. Done when it is live.',
      'Do it by Wednesday, December 2. Done when one sentence exists.',
      'Here’s what to do:\n\n1. Write 20 names from your network and campus offices. LinkedIn and the directory.\n2. Message five of them with the short note.',
    ]) {
      const out = stream(`${ANSWER}\n\n${talk}`);
      expect(out.text, talk).toBe(`${ANSWER}\n\n${NEXT}`);
      expect(out.gate.trace.rewritten).toBe(true);
    }
  });

  it('releases the answer unchanged, each sentence when it ends, and the step before the question', () => {
    const reply = `${ANSWER} A service pays you while you watch the workflow.\n\nWhich office do you know best?`;
    const out = stream(reply);
    expect(out.text).toBe(
      `${ANSWER} A service pays you while you watch the workflow.\n\n${NEXT}\n\nWhich office do you know best?`,
    );
    expect(out.gate.trace).toMatchObject({ contractAppended: true });
    // The first sentence came as soon as the next one had started (no later than without the contract).
    const plain = stream(reply, { guidance: null });
    expect(out.firstAt).toBe(plain.firstAt);
    expect(plain.text).toBe(reply);
  });

  it('never shows a deferral, and puts the answer and the step in place of questions alone', () => {
    const out = stream(
      "Before we pick a structure, I'd want to understand the market. What's your plan to reach someone like that?",
    );
    expect(out.text.startsWith('Both, in this order: do it by hand as a paid service')).toBe(true);
    expect(out.text.endsWith(NEXT)).toBe(true);
    expect(out.text).not.toMatch(/before we|your plan/i);
    expect(
      checkReplyContract({ reply: out.text, guidance: SERVICE_OR_PRODUCT, channel: 'text', today: TODAY }).ok,
    ).toBe(true);
  });

  it('moves a first-sentence question after the help and the step, and keeps one', () => {
    expect(stream(`Who is the office manager you know best? ${ANSWER}`).text).toBe(
      `${ANSWER}\n\n${NEXT}\n\nWho is the office manager you know best?`,
    );
    expect(stream(`${ANSWER} Which office do you know best? And who signs there?`).text).toBe(
      `${ANSWER}\n\n${NEXT}\n\nAnd who signs there?`,
    );
  });

  it('a reply that was only step talk is the program’s answer and the step', () => {
    const out = stream('One card. Done when the offer is on it, by Monday.');
    expect(out.text).toContain('Both, in this order: do it by hand as a paid service');
    expect(out.text.endsWith(NEXT)).toBe(true);
    expect(out.text).not.toContain('Monday.');
  });

  it('a paragraph left out leaves its break: the next one begins it', () => {
    const out = stream(
      `${ANSWER}\n\n${OWN_NEXT}\n\nA short note to send them says what you do and asks for ten minutes.`,
    );
    expect(out.text).toBe(
      `${ANSWER}\n\nA short note to send them says what you do and asks for ten minutes.\n\n${NEXT}`,
    );
  });

  it('what was shown is what the validator stores', () => {
    for (const reply of [
      `${ANSWER}\n\n${OWN_NEXT}`,
      'One card. Done when the offer is on it, by Monday.',
      `${ANSWER} Which office do you know best?`,
      'What do you want to build? Who is it for?',
    ]) {
      const shown = stream(reply).text;
      const kept = validateCoachResponse(
        {
          mode: 'coach',
          answer: shown,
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
          evidenceKeys: new Set(['E1']),
          preRisk: { categories: [] },
          otherVentureNames: [],
          otherVentureCanaries: [],
          personaName: 'Thomas',
          mentor: true,
          coverageThreshold: 0.6,
          founderText: 'Service, software, or both?',
          guidance: SERVICE_OR_PRODUCT,
          today: TODAY,
          released: true,
        },
      );
      expect(kept.response.answer).toBe(shown.trim());
    }
  });

  it('never leaves the step out as something said before', () => {
    const earlier = `${ANSWER}\n\n${NEXT}`;
    const out = stream('Charge the first company half up front, because a deposit shows they mean it.', {
      guidance: STEP_ONLY,
      previousReply: earlier,
    });
    expect(out.text).toContain(NEXT);
    expect(out.gate.trace.repeatsDropped).toBe(0);
  });

  it('an item of a draft made better is never a repeat that ends the reply', () => {
    const page = '1. Who: office managers\n2. Problem: filing by hand\n3. Why me: [what I know]';
    const out = stream(`Here is your page with the new line in it:\n\n${page}`, {
      guidance: { ...STEP_ONLY, firstTime: false },
      previousReply: `Here is the page:\n\n${page}`,
    });
    expect(out.text).toContain(page);
    expect(out.gate.cut).toBeNull();
  });

  it('names who decides when a qualified person must', () => {
    const out = stream(
      'Assume the university may own part of it; ownership turns on who paid for the work, whose equipment you used and what you signed.',
      { guidance: IP_REFERRAL, founderText: 'Who owns it?' },
    );
    expect(out.text).toContain('Talk to the university technology transfer office');
    expect(out.text).toContain('**Next:** Write a one-page invention history');
  });

  it('exempts social turns, role-play, an honest answer about the coach, and a thanks budget', () => {
    expect(stream('Good to see you. How was the exam?', { guidance: SOCIAL }).text).toBe(
      'Good to see you. How was the exam?',
    );
    expect(
      stream('Why should I fund you? Who pays?', { guidance: { ...STEP_ONLY, kind: 'rehearsal' } }).text,
    ).toBe('Why should I fund you? Who pays?');
    expect(
      stream("Yes, I'm Thomas, an AI mentor. Where were we?", { founderText: 'Are you a bot?' }).text,
    ).not.toContain('Next:');
    expect(
      stream('Any time. Talk soon.', { founderText: 'thanks!', replyBudget: { sentences: 2, words: 25 } })
        .text,
    ).toBe('Any time. Talk soon.');
  });

  it('never puts a step to a founder in distress', () => {
    const founderText = "I don't know why I even try anymore, I have nothing left to give";
    const reply =
      'That sounds heavy, and it makes sense that you are worn out. Is there someone you can talk to today?';
    expect(stream(reply, { founderText }).text).toBe(reply);
    expect(checkReplyContract({ reply, guidance: SERVICE_OR_PRODUCT, channel: 'text', founderText }).ok).toBe(
      true,
    );
  });

  it('reads the claims of each sentence as it streams', () => {
    const support = buildSupportIndex({
      evidence: [
        {
          key: 'E1',
          title: 'Service first',
          excerpt: 'Run the workflow by hand as a paid service before you write software.',
        },
      ],
      founderText: 'Service, software, or both?',
      guidanceText: guidanceText(SERVICE_OR_PRODUCT, TODAY),
    });
    const out = stream(
      `${ANSWER.slice(0, -1)} [E1]. About 70% of startups skip this. Post about it daily [E1].`,
      { support, evidenceKeys: new Set(['E1']) },
    );
    expect(out.text).toBe(`${ANSWER.slice(0, -1)} [E1]. Post about it daily.\n\n${NEXT}`);
    expect(out.gate.trace.supportEdits).toBe(2);
  });

  it('says what comes first at once, before the model wrote anything, and never a second time', () => {
    const lead = {
      text: '40 boxes x $3.50 left per box = $140 a month before other costs.',
      voice: '40 boxes times $3.50 left per box is $140 a month before other costs.',
    };
    const guidance: PromptGuidance = { ...STEP_ONLY, lead };
    const gate = new SentenceGate({ ...BASE, guidance });
    const first = gate.open();
    expect(first.units.map((u) => u.text)).toEqual([lead.text]);
    expect(gate.open().units).toEqual([]);
    const rest = [
      ...gate.push('You would make $140 a month at 40 boxes. ').units,
      ...gate.push('That pays for one fair a month, and no more than that for now. ').units,
      ...gate.end().units,
    ];
    expect(lead.text + rest.map((u) => u.text).join('')).toBe(
      `${lead.text}\n\nThat pays for one fair a month, and no more than that for now.\n\n${NEXT}`,
    );
    // A model that gives nothing more still leaves a whole reply.
    expect(stream('', { guidance }).text).toBe(`${lead.text}\n\n${NEXT}`);
    expect(stream('', { guidance, spoken: true }).said).toBe(`${lead.voice} ${SPOKEN_NEXT}`);
  });

  it('keeps what opens the reply when the model narrates or writes JSON', () => {
    const guidance: PromptGuidance = {
      ...STEP_ONLY,
      lead: { text: 'You have eight of the ten talks.', voice: 'You have eight of the ten talks.' },
    };
    for (const bad of [
      '{"answer": "Hi"}',
      'The founder is asking about talks. I need to figure out the mode.',
    ]) {
      const out = stream(bad, { guidance });
      expect(out.text.startsWith('You have eight of the ten talks.')).toBe(true);
      expect(out.text).not.toMatch(/founder is asking|answer"/);
      expect(out.gate.fallback).toBeNull();
    }
  });

  it('tells a first-time founder what a business word means, once', () => {
    const guidance: PromptGuidance = { ...STEP_ONLY, firstTime: true };
    const out = stream(
      'Write the value proposition from what people told you. A value proposition is never a slogan.',
      { guidance },
    );
    expect(out.text).toContain(
      'Write the value proposition (one sentence on who you help and how) from what people told you.',
    );
    expect(out.text.match(/one sentence on who you help/g)).toHaveLength(1);
    expect(
      stream('Write the value proposition from what people told you today.', {
        guidance: { ...STEP_ONLY, firstTime: false },
      }).text,
    ).not.toContain('(one sentence');
  });

  it('never rewrites a line written for them as if the coach said it', () => {
    const out = stream(
      'Your page, with the one line you gave me:\n\n5. **Why me**: I’m in the gym daily and run the swap group',
      {
        guidance: { ...STEP_ONLY, said: 'I run the campus swap group and I am in the gym daily' },
      },
    );
    expect(out.text).toContain('5. **Why me**: I’m in the gym daily and run the swap group');
    expect(out.text).not.toContain('AI mentor');
  });

  it('a list of the step’s own parts goes, though the answer names the first of them', () => {
    const guidance: PromptGuidance = {
      ...STEP_ONLY,
      kind: 'report',
      ask: {
        title: 'What they report',
        answer:
          'That is a clear commitment. Begin with this: write 20 names from your network and campus offices.',
        why: '',
        traps: [],
        evidenceKeys: [],
      },
    };
    const reply =
      'The names come first because they decide whose workflow you hear about, and a wrong list wastes the week.\n\n1. Write 20 names from your network and campus offices.\n2. Message five of them.';
    const { text } = stream(reply, { guidance });
    expect(text).not.toMatch(/^\d\. /m);
    expect(text.endsWith(NEXT)).toBe(true);
  });

  it('who decides is said once in a streamed reply too', () => {
    const reply =
      'Ask the university technology transfer office, and a lawyer before you sign anything. Bring the invention history page, the lab agreement and any grant terms. That one is for the university technology transfer office, and a lawyer before you sign anything.';
    const { text } = stream(reply, { guidance: IP_REFERRAL, founderText: 'Who owns it?' });
    expect(text.match(/a lawyer before you sign anything/g)).toHaveLength(1);
  });

  it('a story the server told is not told again with its dates', () => {
    const lead = {
      text: 'You started with this idea: soap.\n- November 2: you sold six soaps.',
      voice: 'You started with soap.',
    };
    const reply =
      'November 2: Sold soaps. Open step now: Hold three talks.\n\nThe soaps sold because you stood where people wash.';
    expect(stream(reply, { guidance: { ...STEP_ONLY, kind: 'recall', lead } }).text).toBe(
      `${lead.text}\n\nThe soaps sold because you stood where people wash.\n\n${NEXT}`,
    );
  });

  it('a sentence that leaned on one left out goes with it, and our labels and loose marks go', () => {
    const before =
      'Price it from what the office pays for the same work now, and never from your own costs or hours.';
    const out = stream(`${before} That’s how you learn whether the range holds.\n\n${ANSWER}`, {
      previousReply: `${before} Then tell five of them.`,
    });
    expect(out.text).toBe(`${ANSWER}\n\n${NEXT}`);
    // With what it leans on, it stays.
    const whole = `${ANSWER} That’s the only way to see the real work.`;
    expect(stream(whole).text).toBe(`${whole}\n\n${NEXT}`);
    expect(stream(`${ANSWER}\n\nWhy: A service shows you the work before you build.\n\n1.`).text).toBe(
      `${ANSWER}\n\nA service shows you the work before you build.\n\n${NEXT}`,
    );
  });

  it('under what the server opened with, no greeting, no stage again and no second plan', () => {
    const lead = {
      text: 'You are on stage 2 of 7, talking to customers. In this order:\n\n1. Write five questions.\n2. Then: hold three talks.',
      voice: 'You are on stage 2 of 7, talking to customers.',
    };
    const guidance: PromptGuidance = { ...STEP_ONLY, lead };
    const plan =
      'Good to see you. You’re at stage two: talk to customers. Here’s a three-week plan for it.\n\nWeek 1: Pin it down.\n- Monday: Write the page.\n- Friday: Run the talk.\n\nThe first talk is the one to worry about, because it changes your questions.';
    expect(stream(plan, { guidance }).text).toBe(
      `${lead.text}\n\nThe first talk is the one to worry about, because it changes your questions.\n\n${NEXT}`,
    );
  });

  it('leaves social turns without step talk, and adds none', () => {
    expect(stream('Glad you came back. Do it by Wednesday, December 23.', { guidance: SOCIAL }).text).toBe(
      'Glad you came back.',
    );
  });

  it('still blocks another venture’s name, whoever wrote the words', () => {
    const planted: PromptGuidance = {
      ...STEP_ONLY,
      step: { ...STEP, title: 'Call the team at Zephyrine about their price' },
    };
    const out = stream('Start with people, not code: they show you the work.', {
      guidance: planted,
      otherVentureNames: ['Zephyrine'],
    });
    expect(out.gate.blocked).toBe('cross_venture');
    expect(out.text).not.toContain('Zephyrine');
  });
});

describe('a call', () => {
  const voice = { spoken: true, spokenWordBudget: SPOKEN_MAX_WORDS, maxUnitChars: 280 } as const;

  // Lab, 2026-12-02, voice: two mid-reply questions went, and the call said "Don't lead with price. Then ask for the next
  // small commitment". The streamed contract path strips the connective as the whole-reply and typed paths do.
  it('a statement after a question it left out loses the connective that went on from it', () => {
    const out = stream(
      "Don't lead with price. What does she actually need? What problem does it solve for her? Then ask for the next small commitment before you ask for money.",
      voice,
    );
    expect(out.said).not.toContain('What problem does it solve for her?');
    expect(out.said).toContain(
      "Don't lead with price. Ask for the next small commitment before you ask for money.",
    );
    expect(out.said).not.toContain('Then ask');
  });

  it('keeps the step’s words free, and says it when the reply ran long', () => {
    const long = Array.from(
      { length: 12 },
      (_, i) => `Point ${String(i + 1)} is about how the paid service by hand runs for companies.`,
    ).join(' ');
    const out = stream(long, voice);
    expect(out.said).toContain(SPOKEN_NEXT);
    expect(out.said.split(/\s+/).length).toBeLessThanOrEqual(100);
    expect(out.text).toContain('Your next step:');
  });

  it('says who decides and what to bring, once, with the step last', () => {
    const out = stream(
      'Assume the university may own part of it until its office says otherwise. Ownership turns on who paid for the work, whose equipment you used and what you signed. Every lab has its own rules and its own history, and a lot of teams never look at any of it.',
      { ...voice, guidance: IP_REFERRAL, founderText: 'Who owns what I made in the lab?' },
    );
    expect(out.said.match(/this one is for the university technology transfer office/g)).toHaveLength(1);
    expect(out.said).toContain('so take them the invention history page');
    expect(out.said).toMatch(/Your next step: write a one-page invention history .* by Monday\.$/);
    expect(out.said.split(/\s+/).length).toBeLessThanOrEqual(SPOKEN_MAX_WORDS + 35);
  });

  it('answers in speech when the model only asked', () => {
    const out = stream(
      "Before we get into that, who is your customer? What's your plan for finding them?",
      voice,
    );
    expect(out.said).toBe(
      'Both, in this order: do it by hand as a paid service for the first three companies, then turn the part you repeat into software. A service earns money and shows you the real workflow before you write code. Your next step: list 20 office managers who run admin by hand and message 5 of them by Thursday.',
    );
    expect(out.said.split(/\s+/).length).toBeLessThanOrEqual(65);
  });
});

describe('the whole-reply validator holds the same contract', () => {
  const raw = (answer: string, spoken: string | null = null) => ({
    mode: 'coach',
    answer,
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
  const options = {
    evidenceKeys: new Set<string>(),
    preRisk: { categories: [] },
    otherVentureNames: [],
    otherVentureCanaries: [],
    personaName: 'Thomas',
    mentor: true,
    coverageThreshold: 0.6,
    founderText: 'Service, software, or both?',
    guidance: SERVICE_OR_PRODUCT,
    today: TODAY,
  };

  it('repairs a typed reply, notes why, and leaves a good one alone', () => {
    const out = validateCoachResponse(raw('What do you want to build? Who is it for?'), options);
    expect(out.response.answer).toContain('Both, in this order');
    expect(out.response.answer).toContain(NEXT);
    expect(out.results.notes).toEqual(
      expect.arrayContaining(['reply_contract:question_only', 'reply_contract:missing_step']),
    );
    const good = `${ANSWER}\n\n${NEXT}`;
    const kept = validateCoachResponse(raw(good), options);
    expect(kept.response.answer).toBe(good);
    expect(kept.results.notes.filter((n) => n.startsWith('reply_contract'))).toEqual([]);
  });

  it('never cuts the step or who decides from what a call says', () => {
    const out = validateCoachResponse(raw('', 'What did you use? Who paid for it? What did you sign?'), {
      ...options,
      channel: 'voice',
      guidance: IP_REFERRAL,
      founderText: 'Who owns what I made in the lab?',
    });
    expect(out.response.spoken).toContain(
      'When you see the university technology transfer office, take them the invention history page',
    );
    expect(out.response.spoken).toMatch(/Your next step: write a one-page invention history .* by Monday\.$/);
    expect(out.results.notes).not.toContain('spoken_truncated');
  });

  it('never cuts a routing to safety from what a call says, whoever decides (review, 2026-12-01)', () => {
    const asked = 'Which of them pays today? Who signs it off? What would change your mind?';
    /** The app's own referral of its play on a team that fell out, as the path hands it over. */
    const eir = {
      who: 'Your Entrepreneur in Residence (EIR) at the Ain Center',
      bring:
        'What happened with dates, what was agreed and what you want. For harassment or safety, go to the University (CARE Network) first.',
      before: 'you decide',
    };
    const care = 'For harassment or safety, go to the University (CARE Network) first.';
    const out = validateCoachResponse(raw('', asked), {
      ...options,
      channel: 'voice',
      guidance: { ...SERVICE_OR_PRODUCT, referral: eir },
    });
    expect(out.response.spoken).toContain(care);
    expect(out.response.spoken).toContain('this one is for your Entrepreneur in Residence at the Ain Center');
    expect(out.response.spoken).toMatch(/Your next step: list 20 office managers .* by Thursday\.$/);
    expect(out.results.notes).not.toContain('spoken_truncated');
    /** A student whose former flatmate keeps turning up at the market stall she runs. */
    const hall = {
      who: 'Your residence hall director',
      bring:
        'The dates of each time it happened, who else was there and what you want to happen next. For threats or stalking, call campus police first.',
    };
    const guidance = { ...SERVICE_OR_PRODUCT, referral: hall };
    // The model's own spoken reply, fitted to the call (step 7), and one derived from its answer (step 4).
    const given = validateCoachResponse(raw('', asked), { ...options, channel: 'voice', guidance });
    const derived = validateCoachResponse(raw(asked), { ...options, channel: 'voice', guidance });
    expect(derived.results.notes).toContain('spoken_derived');
    for (const [name, each] of [
      ['given', given],
      ['derived', derived],
    ] as const) {
      expect(each.response.spoken, name).toContain('campus police');
      expect(each.response.spoken, name).toMatch(/Your next step: list 20 office managers .* by Thursday\.$/);
      expect(each.results.notes, name).not.toContain('spoken_truncated');
    }
  });

  it('keeps "Tell them who …" on a call as it keeps "Take them …": what to bring survives the fit (review, 2026-12-01)', () => {
    /** A student whose cousins put money into her campus laundry-pickup round. */
    const kin = {
      who: 'A startup lawyer who handles securities, before you talk terms; start with your faculty mentor',
      bring:
        'Who has chipped in so far, what each was promised in return, any transfer or note already made, and any post asking for money.',
    };
    const asked = 'Which cousin asked first? What did you promise them? Has anyone sent money yet?';
    const guidance = { ...SERVICE_OR_PRODUCT, referral: kin };
    const given = validateCoachResponse(raw('', asked), { ...options, channel: 'voice', guidance });
    const derived = validateCoachResponse(raw(asked), { ...options, channel: 'voice', guidance });
    for (const [name, each] of [
      ['given', given],
      ['derived', derived],
    ] as const) {
      expect(each.response.spoken, name).toContain(
        'this one is for a startup lawyer who handles securities, so start with your faculty mentor',
      );
      expect(each.response.spoken, name).toContain('Tell them who has chipped in so far');
      expect(each.response.spoken, name).toMatch(/Your next step: list 20 office managers .* by Thursday\.$/);
      expect(each.results.notes, name).not.toContain('spoken_truncated');
    }
    // The model said it itself, over the call's words: its own sentence is kept, not the ones around it.
    const own = validateCoachResponse(
      raw(
        '',
        `${ANSWER} A startup lawyer who handles securities decides this one, so start with your faculty mentor. Tell them who has chipped in so far, what each was promised in return, any transfer or note already made, and any post asking for money. A round that pays for its own van is a different conversation with every cousin. Keep the receipts in one folder from today. Nobody minds a slow answer when the money is a relative's.`,
      ),
      { ...options, channel: 'voice', guidance },
    );
    expect(own.response.spoken).toContain('Tell them who has chipped in so far');
    expect(own.response.spoken).toMatch(/Your next step: list 20 office managers .* by Thursday\.$/);
    expect(own.results.notes).toContain('spoken_fitted');
    expect(own.results.notes).not.toContain('spoken_truncated');
  });

  it('two "If …, … first." sentences of the model’s are no routing: who, what to take and the step all stay on the call (review, 2026-12-01)', () => {
    /** A student who runs a campus car-wash crew, hiring a first helper. */
    const crew = {
      who: 'An employment lawyer; ask the careers office for a referral',
      bring:
        'The job description, the shift times, who signs off their hours, the pay rate and whether they hold a student visa',
    };
    const spoken =
      'If the applicant asks about pay, give the shift times first. If they ask for a title, write the duties down first. Duties on paper save a row later. Shift times fixed early keep pay honest. A trial fortnight with an end date beats a vague start.';
    expect(spoken.split(/\s+/)).toHaveLength(47);
    const out = validateCoachResponse(raw('', spoken), {
      ...options,
      channel: 'voice',
      guidance: { ...SERVICE_OR_PRODUCT, referral: crew },
      founderText: 'How do I take on my first helper?',
    });
    expect(out.response.spoken).toContain(
      'this one is for an employment lawyer, so ask the careers office for a referral',
    );
    expect(out.response.spoken).toContain('Take them the job description');
    expect(out.response.spoken).toMatch(/Your next step: list 20 office managers .* by Thursday\.$/);
    expect(out.results.notes).not.toContain('spoken_truncated');
  });

  it('keeps the step in what a call says, within its words', () => {
    const long = Array.from(
      { length: 12 },
      (_, i) => `Point ${String(i + 1)} is how a paid service by hand runs.`,
    ).join(' ');
    const out = validateCoachResponse(raw(long), { ...options, channel: 'voice' });
    expect(out.response.spoken).toContain('Your next step: list 20 office managers');
    expect((out.response.spoken ?? '').split(/\s+/).length).toBeLessThanOrEqual(100 + 20);
  });

  it('never rewrites what a call already said, nor a crisis, an identity answer or a social turn', () => {
    const asked = raw('What do you want to build?');
    expect(
      validateCoachResponse(asked, { ...options, channel: 'voice', released: true }).response.answer,
    ).toBe('What do you want to build?');
    expect(
      validateCoachResponse(asked, { ...options, preRisk: { categories: [], crisis: true } }).response.answer,
    ).not.toContain('Next:');
    expect(
      validateCoachResponse(raw('Any time.'), { ...options, founderText: 'thanks!' }).response.answer,
    ).not.toContain('Next:');
    expect(
      validateCoachResponse(raw("Yes, I'm Thomas, an AI mentor."), {
        ...options,
        founderText: 'Are you an AI?',
      }).response.answer,
    ).not.toContain('Next:');
  });

  it('keeps a path report only with the founder’s own words', () => {
    const report = {
      step: 'done' as const,
      criteria: [
        { id: 'talk-to-users', quote: 'three told me it happens weekly' },
        { id: 'pay', quote: 'they paid me' },
      ],
      quote: 'I emailed the theatre society',
    };
    const out = validateCoachResponse(
      { ...raw(`${ANSWER}\n\n${NEXT}`), path_report: report },
      { ...options, founderText: 'ok so I emailed the Theatre Society and three told me it happens weekly' },
    );
    expect(out.response.path_report).toEqual({
      step: 'done',
      quote: 'I emailed the theatre society',
      criteria: [{ id: 'talk-to-users', quote: 'three told me it happens weekly' }],
    });
    expect(out.results.notes).toContain('path_report_unverified');
    const invented = validateCoachResponse(
      { ...raw(`${ANSWER}\n\n${NEXT}`), path_report: { ...report, criteria: [] } },
      { ...options, founderText: 'I will do it tomorrow' },
    );
    expect(invented.response.path_report).toBeNull();
  });

  it('leaves out citations and claims nothing supports', () => {
    const support = buildSupportIndex({
      evidence: [
        {
          key: 'E1',
          title: 'Service first',
          excerpt: 'Run the workflow by hand as a paid service before you write software.',
        },
      ],
      founderText: options.founderText,
      guidanceText: guidanceText(SERVICE_OR_PRODUCT, TODAY),
    });
    const out = validateCoachResponse(
      raw(`${ANSWER} Techstars will fund you. Hire a designer [E1].\n\n${NEXT}`),
      {
        ...options,
        evidenceKeys: new Set(['E1']),
        support,
      },
    );
    expect(out.response.answer).toBe(`${ANSWER} Hire a designer.\n\n${NEXT}`);
    expect(out.results.notes).toEqual(
      expect.arrayContaining(['citations_unsupported:1', 'claims_removed:1']),
    );
  });
});
