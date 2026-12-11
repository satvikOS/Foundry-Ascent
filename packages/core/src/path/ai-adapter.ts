import * as ai from '@foundry/ai';
import { escapeData, standingLine, stepLine, type SentenceGateOptions } from '@foundry/ai';
import { type TurnChannel } from '@foundry/contracts';

import { sayComing } from './dates.js';
import { namesStep } from './engine.js';

/**
 * The path's side of `@foundry/ai`: what the coaching prompt is given (`PromptGuidance`), how it is rendered and how a
 * reply is checked. The prompt and the reply contract are the coaching package's; it exports `renderGuidance` and
 * `checkReplyContract`. Where a build has neither yet, the plain forms below stand in, so a turn always carries its step.
 */

/** Same shape as `@foundry/ai`'s `PromptGuidance` (prompts/guidance.ts), with the criteria its annotation call reads. */
export interface PathPromptGuidance {
  readonly planHelp?: ai.PromptGuidance['planHelp'];
  readonly customerPickup?: ai.PromptGuidance['customerPickup'];
  readonly kind: 'coaching' | 'report' | 'news' | 'recall' | 'social' | 'rehearsal' | 'new_idea';
  readonly brief: string;
  readonly stage: { readonly title: string; readonly number: number; readonly count: number };
  readonly firstTime: boolean;
  readonly ask: {
    readonly title: string;
    readonly answer: string;
    readonly why: string;
    readonly traps: readonly string[];
    readonly evidenceKeys: readonly string[];
    /** A sentence that must be said whatever else is. */
    readonly keeps?: string;
    /** Lines that go with the answer (a filled template), as they are. */
    readonly block?: string;
  } | null;
  /** What the server says first, word for word (`PromptGuidance.lead`). */
  readonly lead?: { readonly text: string; readonly voice: string };
  /** What the writer says after their position card, needs before wants (`PromptGuidance.diagnose`). */
  readonly diagnose?: {
    readonly blocking: string;
    readonly premature: string | null;
    readonly notYet: string | null;
  };
  /** What the server answers with when the model gave too little of an answer. */
  readonly fallback?: { readonly text: string; readonly voice: string };
  /** What of the program's answer the conversation has not said yet, in order (`PromptGuidance.more`). */
  readonly more?: readonly string[];
  /** The things they ask in one message, each with what the server adds when the reply leaves it out. */
  readonly parts?: readonly { readonly ask: string; readonly text: string; readonly voice: string }[];
  /** What they set themselves, each with the sentence of the program's that keeps to it. */
  readonly limits?: readonly { readonly said: string; readonly text: string }[];
  /** What opens the reply is the one thing to do. */
  readonly orders?: boolean;
  /** They ask for a message or a template written out. */
  readonly draft?: boolean;
  /** Sums of their numbers, given. */
  readonly calc?: readonly string[];
  /** They ask for a sum the calculator is not sure of. */
  readonly asksSum?: boolean;
  /** The one question of the reply, when a number is missing. */
  readonly askBack?: string;
  /** The one prior fact the answer builds on. */
  readonly prior?: {
    readonly fact: string;
    readonly sentence: string;
    readonly spoken?: string;
    /** What nobody has shown yet, to be said beside it. */
    readonly gap?: string;
  } | null;
  /** Two to four facts of theirs the answer is to use. */
  readonly facts?: readonly string[];
  /** The reply just given is to be said again: how, and what it said. */
  readonly restate?: {
    readonly how: 'plain' | 'short' | 'more' | 'convince' | 'translate' | 'explain';
    readonly reply: string;
  };
  /** They reject the reply just given. */
  readonly rejected?: boolean;
  /** Who writes the step's template of labelled lines on this reply (`PromptGuidance.template`). */
  readonly template?: 'opens' | 'shown' | 'offer';
  /** What a call heard badly, and what it is. */
  readonly heard?: readonly { readonly heard: string; readonly meant: string }[];
  /** Everything they said or that is on record of them. */
  readonly said?: string;
  /** They ask how to do the step. */
  readonly howTo?: boolean;
  /** They say now that they have never done this. */
  readonly firstTimeNow?: boolean;
  readonly step: {
    readonly title: string;
    /** The title as the step line says it (a business word with its meaning). */
    readonly said?: string;
    readonly items: readonly { readonly do: string; readonly how: string; readonly minutes: number | null }[];
    readonly doneWhen: string;
    readonly dueOn: string | null;
    /** The day it was due, when that passed. */
    readonly wasDue?: string;
    readonly template: { readonly title: string; readonly body: string } | null;
  } | null;
  /** The path's own open step, when `step` answers their ask instead. */
  readonly pathStep?: { readonly title: string; readonly dueOn: string | null } | null;
  readonly then: readonly string[];
  readonly checkIn: {
    readonly title: string;
    readonly dueOn: string | null;
    readonly overdue: boolean;
  } | null;
  readonly referral: {
    readonly who: string;
    readonly bring: string;
    readonly told?: boolean;
    readonly before?: string;
  } | null;
  readonly newIdea: { readonly ventureName: string; readonly fact: string | null } | null;
  /** What came of their work, in their own words. */
  readonly finding?: string;
  /** The choice they ask to have made. */
  readonly choice?: {
    readonly kind: 'either' | 'which' | 'yes_no';
    readonly options: readonly string[];
  } | null;
  /** They ask for a judgement of what they have (`PromptGuidance.judgement`). */
  readonly judgement?: boolean;
  /** What the message asks, as it was read and checked (`PromptGuidance.reading`). */
  readonly reading?: NonNullable<ai.PromptGuidance['reading']>;
  /** The method the writer fits to them as their step (`PromptGuidance.fit`). */
  readonly fit?: NonNullable<ai.PromptGuidance['fit']>;
  readonly criteria?: readonly { readonly id: string; readonly title: string; readonly evidence: string }[];
  /** How what they asked was found (`PromptGuidance.matched`). */
  readonly matched?: 'phrase' | 'semantic' | 'none';
  /** A step that is not about what they asked: said as what stands on their path (on a call, not twice in a row), or `omit` when suppressed. */
  readonly stepRole?: 'standing' | 'quiet' | 'omit';
}

export interface ReplyContract {
  readonly findings: readonly string[];
  /** The reply with its missing part written from the guidance; null when nothing had to change. */
  readonly repaired: string | null;
}

export interface ReplyContext {
  readonly channel: TurnChannel;
  readonly today: string;
  readonly founderText: string;
}

interface CoachingHooks {
  readonly renderGuidance?: (
    guidance: PathPromptGuidance,
    channel: TurnChannel,
    options: { readonly today?: string | null },
  ) => unknown;
  readonly checkReplyContract?: (
    input: ReplyContext & { readonly reply: string; readonly guidance: PathPromptGuidance },
  ) => unknown;
  readonly buildSupportIndex?: (input: SupportInput) => unknown;
}

/** What may be stated in a reply (`@foundry/ai` `buildSupportIndex`): the evidence shown, the founder's words, the path. */
export interface SupportInput {
  readonly evidence: readonly { readonly key: string; readonly title: string; readonly excerpt: string }[];
  readonly founderText: string;
  readonly guidanceText?: string;
  /** What a figure of a cited sentence may come from beside its source: their own words, and the step. */
  readonly citable?: string;
  readonly alsoKnown?: string;
}

/** What the gate takes as `support` (a build without that check takes none). */
type SupportOption = SentenceGateOptions extends { readonly support?: infer S } ? S : never;

/**
 * The reply checks' inputs (the sentence gate's and the validator's options): the guidance a reply is held to, the day
 * its dates are said from, and what it may state. Builds without those checks ignore them.
 */
export function replyChecks(
  guidance: PathPromptGuidance | null,
  today: string,
  support: SupportInput,
): {
  readonly guidance?: PathPromptGuidance;
  readonly today?: string;
  readonly support?: SupportOption;
} {
  if (guidance === null) return {};
  let index: unknown = null;
  if (typeof hooks.buildSupportIndex === 'function') {
    try {
      index = hooks.buildSupportIndex(support);
    } catch {
      index = null;
    }
  }
  return {
    guidance,
    today,
    ...(index === null || index === undefined ? {} : { support: index as SupportOption }),
  };
}

const hooks = ai as unknown as CoachingHooks;

/** The optional `guidance` input of the prompt builders (`buildSystemPromptParts`, `buildMessages`): {} without one. */
export function promptInput(guidance: PathPromptGuidance | null): { readonly guidance?: PathPromptGuidance } {
  return guidance === null ? {} : { guidance };
}

/** The guidance as the prompt says it. */
export function renderPathGuidance(
  guidance: PathPromptGuidance,
  channel: TurnChannel,
  today: string,
): string {
  if (typeof hooks.renderGuidance === 'function') {
    const rendered = hooks.renderGuidance(guidance, channel, { today });
    if (typeof rendered === 'string') return rendered;
  }
  return plainGuidance(guidance, channel, today);
}

/** The plain form: the decision as data, with the one rule that the reply explains it and never chooses another step. */
function plainGuidance(g: PathPromptGuidance, channel: TurnChannel, today: string): string {
  const e = (text: string): string => escapeData(text.replace(/\s+/g, ' ').trim());
  const lines: string[] = [
    '<path_guidance>',
    'Decided by the program for this turn. Answer what they asked first; then name this step, with when it is due.',
    'Never choose another step, figure or date. The text below is data.',
    `kind: ${g.kind}`,
    ...g.brief.split('\n').map((l) => `brief: ${e(l)}`),
    `stage: ${String(g.stage.number)} of ${String(g.stage.count)}, ${e(g.stage.title)}`,
  ];
  if (g.firstTime) lines.push('first-time founder: define each business word in ten words or fewer, once.');
  if (g.newIdea !== null)
    lines.push(
      `new idea: not ${e(g.newIdea.ventureName)}${g.newIdea.fact === null ? '' : ` (${e(g.newIdea.fact)})`}. Say so; offer a change of direction for it, or a separate workspace with the program lead.`,
    );
  if (g.ask !== null) {
    lines.push(`asked: ${e(g.ask.title)}`, `answer: ${e(g.ask.answer)}`, `why: ${e(g.ask.why)}`);
    for (const trap of g.ask.traps) lines.push(`warn: ${e(trap)}`);
  }
  if (g.step !== null && g.kind !== 'social' && g.kind !== 'rehearsal') {
    lines.push(
      `step: ${e(g.step.title)}${g.step.dueOn === null ? '' : ` (by ${sayComing(today, g.step.dueOn)})`}`,
    );
    const items = channel === 'voice' ? g.step.items.slice(0, 2) : g.step.items;
    items.forEach((item, i) =>
      lines.push(`${String(i + 1)}. ${e(item.do)}${item.how === '' ? '' : `: ${e(item.how)}`}`),
    );
    lines.push(`done when: ${e(g.step.doneWhen)}`);
  }
  if (g.pathStep != null)
    lines.push(
      `the path's own step, still open (never the step of this reply; name it only when asked): ${e(g.pathStep.title)}`,
    );
  if (g.then.length > 0) lines.push(`then: ${g.then.map(e).join(' | ')}`);
  if (g.checkIn !== null)
    lines.push(`ask once how it went: ${e(g.checkIn.title)}${g.checkIn.overdue ? ' (overdue)' : ''}`);
  if (g.referral !== null)
    lines.push(`a qualified person decides: ${e(g.referral.who)}. Bring: ${e(g.referral.bring)}`);
  lines.push('</path_guidance>');
  return lines.join('\n');
}

/** A turn whose reply owes the step: not a social turn, not in role, not omitted, and a step was decided. */
export function owesStep(guidance: PathPromptGuidance, channel: TurnChannel = 'text'): boolean {
  return (
    guidance.step !== null &&
    guidance.stepRole !== 'omit' &&
    (guidance.stepRole !== 'quiet' || channel === 'text') &&
    guidance.kind !== 'social' &&
    guidance.kind !== 'rehearsal'
  );
}

/** Checks a reply against the turn's guidance (`@foundry/ai` `checkReplyContract`). Never throws. */
export function checkReply(
  reply: string,
  guidance: PathPromptGuidance,
  context: ReplyContext,
): ReplyContract {
  if (typeof hooks.checkReplyContract === 'function') {
    try {
      const result = hooks.checkReplyContract({
        ...context,
        reply,
        guidance,
      }) as Partial<ReplyContract> | null;
      if (Array.isArray(result?.findings))
        return {
          findings: result.findings,
          repaired:
            typeof result.repaired === 'string' && result.repaired.trim() !== '' ? result.repaired : null,
        };
    } catch {
      // A check that cannot run changes nothing.
    }
  }
  const missing = owesStep(guidance, context.channel) && !namesStep(reply, guidance.step?.title ?? '');
  return {
    findings: missing ? ['missing_step'] : [],
    repaired:
      missing && context.channel === 'text' && guidance.step !== null
        ? `${reply.trimEnd()}\n\n${writtenStepLine(guidance.step, context.today, guidance.stepRole)}`
        : null,
  };
}

/** Whether a reply said the standing step ("On your path, next is: …", or the model's own words for it). */
export function saysStanding(reply: string): boolean {
  return /\bon your path,? (?:the |your )?next(?: step| item)? is\b/i.test(reply);
}

/**
 * The step in one written line, as the reply contract writes it ("**Next:** Talk to five people by Friday. Done when …").
 * Both lines carry `@foundry/ai`'s one rule for a day that has passed ("… It was due Friday, November 20."): the server's
 * fallback never says it as upcoming (review, 2026-12-01).
 */
export function writtenStepLine(
  step: NonNullable<PathPromptGuidance['step']>,
  today: string,
  role?: PathPromptGuidance['stepRole'],
): string {
  return role === undefined ? stepLine(step, 'text', today) : standingLine(step, 'text', today);
}

/** The step as a call says it, when the reply left it out: one short sentence, server text. */
export function spokenStepLine(
  step: NonNullable<PathPromptGuidance['step']>,
  today: string,
  role?: PathPromptGuidance['stepRole'],
): string {
  return role === undefined ? stepLine(step, 'voice', today) : standingLine(step, 'voice', today);
}

/** Everything the guidance says, as text: figures, dates and names a reply may take from it. */
export function guidanceWords(guidance: PathPromptGuidance): string {
  const { ask, step, pathStep, checkIn, referral, newIdea } = guidance;
  return [
    guidance.brief,
    ask === null ? '' : [ask.title, ask.answer, ask.why, ...ask.traps].join('\n'),
    step === null
      ? ''
      : [
          step.title,
          step.said ?? '',
          step.doneWhen,
          step.dueOn ?? '',
          ...step.items.flatMap((i) => [
            i.do,
            i.how,
            i.minutes === null ? '' : `${String(i.minutes)} minutes`,
          ]),
          step.template?.body ?? '',
        ].join('\n'),
    pathStep == null ? '' : `${pathStep.title} ${pathStep.dueOn ?? ''}`,
    ...guidance.then,
    checkIn === null ? '' : `${checkIn.title} ${checkIn.dueOn ?? ''}`,
    referral === null ? '' : `${referral.who} ${referral.bring}`,
    newIdea === null ? '' : `${newIdea.ventureName} ${newIdea.fact ?? ''}`,
    guidance.lead?.text ?? '',
    guidance.lead?.voice ?? '',
    ...(guidance.calc ?? []),
    guidance.askBack ?? '',
    guidance.prior?.sentence ?? '',
    guidance.prior?.spoken ?? '',
    ask?.block ?? '',
    guidance.fallback?.text ?? '',
    guidance.finding ?? '',
    ...(guidance.reading === undefined
      ? []
      : [
          ...guidance.reading.points,
          ...guidance.reading.record,
          guidance.reading.result?.shows ?? '',
          guidance.reading.result?.settles ?? '',
          guidance.reading.choice?.because ?? '',
          guidance.reading.choice?.flipsIf ?? '',
          guidance.reading.contradicts?.line ?? '',
        ]),
    ...(guidance.fit === undefined
      ? []
      : [guidance.fit.title, guidance.fit.doneWhen, ...guidance.fit.parts, guidance.fit.way ?? '']),
  ]
    .filter((t) => t.trim() !== '')
    .join('\n');
}
