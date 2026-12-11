import type { TurnChannel } from '@foundry/contracts';

import type { PromptGuidance } from '../prompts/guidance.js';
import { knownNumbersIn, numbersIn } from './figures.js';
import { falseUnit, withoutWorks } from './reading.js';
import { isDismissiveCliche } from './method.js';
import {
  composedAnswer,
  flatters,
  heldRest,
  isTemplateLine,
  leadText,
  referralRest,
  repeatsLead,
  rulesOnIt,
  ownStepSaid,
  saidInLead,
  withoutConnective,
  withoutDeadline,
  withoutLabel,
  withoutStart,
} from './reply-contract.js';
import { saidSentences, saysAgain, type SaidSentence } from './said-before.js';
import { isProtectedLine } from './social.js';
import { coverage, stemsOf } from './stems.js';
import { isListUnit, letterOpen, unitsOf, wordsIn } from './units.js';

/**
 * A reply the writer wrote whole, of a turn whose message was read (docs/architecture/understand.md): what is cut from it, only
 * for what is false, unsafe or said already; when it is a reply; and what the server adds because it is missing. Pure.
 */

/** A step line of the writer's own, beside the one code writes. */
const STEP_LINE =
  /^\s*(?:(?:[-*+•]|\d{1,3}[.)])\s+)?[*_>#\s]*(?:(?:your )?next(?: step)?|on your path,? next is|done when|do it by|deadline)[*_]*\s*[:—]/iu;

/** The figure the server opened with, worked out once more. */
function saysFigureAgain(text: string, guidance: PromptGuidance): boolean {
  if (guidance.reading?.opened !== 'sum' || !/[÷×=]|\d\s?[*/x]\s?[$\d]/u.test(text)) return false;
  const lead = knownNumbersIn(guidance.lead?.text ?? '');
  const own = numbersIn(text);
  return own.length >= 2 && own.every((n) => lead.some((k) => Math.abs(k - n) < 0.5));
}

export interface WholeContext {
  /** What this reply said so far, the server's opening first. */
  readonly said: readonly SaidSentence[];
  /** The writer's text before the unit. */
  readonly before: string;
  readonly today?: string | null | undefined;
  /** The reply is spoken: the opening and a near repeat of it would both be heard. */
  readonly spoken?: boolean;
  /** The unit right before this one in the writer's text was cut: a connective that went on from it goes ("Then ask…" → "Ask…"). */
  readonly cutBefore?: boolean;
}

/** Letters and digits alone, spaced, as a sentence said is kept: the same reading as `plainly` in said-before.ts (not exported). */
const letters = (text: string): string =>
  ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;

/**
 * Whether a unit's words stand, one after the other, in what the server said first or in a sentence said already: said again
 * whatever its length. A reading by stems cannot see it: "I cannot tell you that." has one content stem, and "I would not pass it
 * on if I could." one, so neither is a sentence to `saidSentences` nor a repeat to `saysAgain`, and a call said the opening's
 * first sentence twice (lab, 2026-12-02). A list item never: left out, its list would have a hole.
 */
function saidWordForWord(text: string, guidance: PromptGuidance, context: WholeContext): boolean {
  if (isListUnit(text) || wordsIn(text) < 2) return false;
  if (saidInLead(text, leadText(guidance, context.spoken === true ? 'voice' : 'text'))) return true;
  if (wordsIn(text) < 3) return false;
  const own = letters(text);
  return context.said.some((s) => s.text.includes(own));
}

/**
 * Under an opening that holds the answer for a qualified person (`reading.opened === 'held'`), a unit made of the opening's
 * words says it again: with two content stems, both the opening's and one of them naming who decides ("No—have a lawyer read
 * it first." under "Do not say yes or no to that yet: a business lawyer reads it with you first…" has two, below what any
 * reading by stems counts; lab, 2026-12-02); with three or more, as {@link repeatsLead} reads it. Two common words alone are
 * too few: the opening holds "call", "read", "talk" and "today" as any opening does, and "Call them today." is advice of the
 * writer's own (review, 2026-12-02); one stem alone the opening may use in another sense ("Call them." under "…then it is
 * your call"). A figure of its own, or a question, is something new.
 */
function restatesHeld(text: string, guidance: PromptGuidance, context: WholeContext): boolean {
  if (guidance.reading?.opened !== 'held' || isListUnit(text) || /\?["'”’)\]*_]*\s*$/u.test(text))
    return false;
  const held = stemsOf(leadText(guidance, context.spoken === true ? 'voice' : 'text'));
  const own = stemsOf(text);
  if (held.size === 0 || own.size < 2) return false;
  if ([...own].some((w) => /^\d/.test(w) && !held.has(w))) return false;
  if (own.size > 2) return repeatsLead(text, held);
  if (coverage(own, held) < 1) return false;
  const who = stemsOf(guidance.referral?.who ?? '');
  return [...own].some((w) => who.has(w));
}

/** The share of a sentence's words another one holds that makes it the same one: an instruction about a fact is none. */
const SAID_WHOLE = 0.9;
/** The share of a spoken sentence's words the opening holds, with the same figures, for it to be the opening again. */
const SAID_OPENING = 0.7;

/**
 * The opening said again in other words on a call: its figures, all of them, and most of its words ("You make $9 per bag
 * through the boutique, $20 minus $11" was spoken, then "You make $9 per bag sold through the boutique, $20 minus $11 in
 * materials"; lab, 2026-12-01). A sentence that shares a figure with it but says something new stands.
 */
function saysOpeningAgain(text: string, guidance: PromptGuidance): boolean {
  const lead = leadText(guidance, 'voice');
  const held = stemsOf(lead);
  const own = stemsOf(text);
  if (held.size === 0 || own.size < 3) return false;
  const figures = [...own].filter((w) => /^\d/.test(w));
  const opened = [...held].filter((w) => /^\d/.test(w));
  return (
    figures.length >= 1 &&
    figures.every((f) => held.has(f)) &&
    opened.every((f) => own.has(f)) &&
    coverage(own, held) >= SAID_OPENING &&
    !conditionsIt(text, lead)
  );
}

/** A word that puts a condition or a contrast on what a sentence says. */
const CONDITION = /\b(?:only if|unless|but|because|as long as|which means|before|after|until|except)\b/iu;
const plainWords = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}'’$]+/u)
    .filter((w) => w !== '');

/**
 * Whether the words of `text` that the opening does not hold put a condition or a contrast on it ("…, but only if the
 * printer does not jam"): that is a new sentence, not the opening again, whatever share of its words it shares (review,
 * 2026-12-01). The marker is read in the words themselves: the stems drop "but" and "because".
 */
function conditionsIt(text: string, lead: string): boolean {
  const held = new Set(plainWords(lead));
  const extra = plainWords(text)
    .filter((w) => !held.has(w))
    .join(' ');
  return CONDITION.test(extra);
}

/** The answer left to them: "you must decide whether …", "it depends on …". */
const DEFERS =
  /\b(?:you(?:['’]ll| will)? (?:must|need to|have to|should|will have to|get to) (?:decide|choose|weigh|figure out)|(?:it(?:['’]s| is)|that(?:['’]s| is)) (?:really |all )?(?:up to you|your (?:call|decision|choice))|only you can (?:decide|say|choose)|it (?:all |really )?depends on (?:what|whether|how|your))\b/iu;

/** A unit of the writer's as it stands, or why it is cut. */
export function wholeUnit(
  unit: string,
  guidance: PromptGuidance,
  context: WholeContext,
): { readonly text: string; readonly cut: string | null } {
  const cut = (reason: string): { text: string; cut: string } => ({ text: '', cut: reason });
  const text = withoutWorks(withoutLabel(unit));
  if (text.trim() === '') return cut('empty');
  if (STEP_LINE.test(text) || ownStepSaid(text)) return cut('step_line');
  if (
    saysAgain(text, context.said, SAID_WHOLE) ||
    saysFigureAgain(text, guidance) ||
    saidWordForWord(text, guidance, context) ||
    restatesHeld(text, guidance, context) ||
    (context.spoken === true && saysOpeningAgain(text, guidance))
  )
    return cut('said');
  const reason = falseUnit(text, guidance, context.before) ?? (rulesOnIt(text, guidance) ? 'rules' : null);
  if (reason !== null) return cut(reason);
  if (flatters(text)) return cut('flattery');
  if (
    guidance.reading?.words !== true &&
    !isProtectedLine(text) &&
    !isTemplateLine(text, guidance) &&
    isDismissiveCliche(text)
  )
    return cut('filler');
  if (guidance.reading?.referral == null && DEFERS.test(text)) return cut('defers');
  const undated = withoutDeadline(text, guidance, context.today);
  if (undated !== text && wordsIn(undated) < 3) return cut('date');
  // A connective that went on from the unit cut right before it stands on its own ("Then ask…" → "Ask…"); never a list item,
  // a template's line, a line of a letter written for them or a protected line.
  const stands =
    context.cutBefore === true &&
    !isListUnit(undated) &&
    !isProtectedLine(undated) &&
    !isTemplateLine(undated, guidance) &&
    !letterOpen(context.before)
      ? withoutConnective(undated)
      : undated;
  return { text: stands, cut: null };
}

/** Why a sentence was cut, as the writer is told it. */
export const CUT_WORDS: Readonly<Record<string, string>> = {
  works: 'it speaks of how the reply was prepared',
  broken: 'it is no whole sentence',
  against_figure: 'it goes against the figure worked out',
  denies_claim: 'it says the opposite of what is known',
  agrees: 'it agrees with what their own record denies, or with what a person decides',
  rules: 'it rules on what a qualified person decides',
  gone: 'it uses a number they took back',
  own_sum: 'it gives a figure nobody worked out',
  friends: 'friends who like it prove nothing',
  made_up: 'it is made-up work, as if it were real',
  defers: 'it leaves the answer to them: say it',
  flattery: 'it only flatters',
  said: 'it was said already',
  step_line: 'the step goes on the last line only',
  date: 'its day is not theirs',
  support: 'nobody gave the figure, name or fact in it',
  own_facts: 'it says something of them that they never told',
  repeat: 'an earlier reply said it',
  leans: 'it goes on from a sentence that was cut',
};

/** Words in quotes, a few of them at least. */
const QUOTED_WORDS = /["“][^"”]{12,}/u;
/** Lines of their own (a recap, a list), the words as they asked for them. */
const AS_LINES = /\S[^\n]*\n(?!\s*\n)[^\n]*\S/u;

/** A sentence that says something. */
const says = (text: string): boolean =>
  wordsIn(text) >= 4 && !/\?["'”’)\]*_]*\s*$/u.test(text.trim()) ? true : /["“][^"”]{8,}["”]/u.test(text);

/** How many sentences of its own a reply needs. */
export function sentencesNeeded(guidance: PromptGuidance, channel: TurnChannel): number {
  const r = guidance.reading;
  if (r === undefined) return 0;
  if (r.opened === 'sum') return 0;
  // An opening that holds the answer for a qualified person is the answer: with who decides and the step after it, the writer
  // owes nothing, and a second draft would only say it again (lab, 2026-12-02: "No—have a lawyer read it first." under it).
  if (r.opened === 'held') return 0;
  if (leadText(guidance, channel) !== '' || channel === 'voice') return 1;
  const short =
    r.words === true ||
    r.kind === 'sum' ||
    r.kind === 'draft' ||
    r.kind === 'recall' ||
    guidance.choice?.kind === 'yes_no';
  return short ? 1 : 2;
}

/** Whether the writer's own text (without the server's opening and the step) is a reply. */
export function isWholeReply(text: string, guidance: PromptGuidance, channel: TurnChannel): boolean {
  // The words they asked for are in it: in quotes, or as lines of their own.
  if (guidance.reading?.words === true && !QUOTED_WORDS.test(text) && !AS_LINES.test(text.trim()))
    return false;
  return unitsOf(text).filter((u) => says(u.text)).length >= sentencesNeeded(guidance, channel);
}

/** What stands in for the writer: the claims the reply was to make, those of them not said yet. */
export function composedWhole(guidance: PromptGuidance, channel: TurnChannel, said: string): string {
  const { lead: _lead, ...rest } = guidance;
  const whole = composedAnswer(rest, channel);
  if (whole.includes('\n')) return whole;
  const held = saidSentences(said);
  return unitsOf(whole)
    .filter((u) => !saysAgain(u.text, held))
    .map((u) => u.text)
    .join(' ');
}

/** What the server adds because the reply lacks it, each a whole text: what the record denies, then who decides. */
export function missingOf(released: string, guidance: PromptGuidance, channel: TurnChannel): string[] {
  const out: string[] = [];
  // The figure they asked for, as code worked it out, when the reply does not hold it.
  const asked = guidance.reading?.figures ?? [];
  const said = knownNumbersIn(released);
  const holds = (v: number): boolean =>
    said.some(
      (n) => Math.abs(n - v) < 0.006 || Math.abs(n - Math.round(v * 10) / 10) < 0.006 || n === Math.round(v),
    );
  if (
    guidance.reading?.opened !== 'sum' &&
    asked.length > 0 &&
    !asked.some((f) => holds(Math.abs(f.value)))
  ) {
    const figure = (guidance.calc ?? [])[0];
    if (figure !== undefined && figure.trim() !== '')
      out.push(channel === 'voice' ? spokenFigure(figure) : figure);
  }
  const against = guidance.reading?.contradicts ?? null;
  if (against !== null && against.says !== '' && coverage(stemsOf(against.line), stemsOf(released)) < 0.4)
    out.push(against.says);
  const lead = leadText(guidance, channel);
  const whole = [released, ...out].join(' ');
  const referral =
    guidance.reading?.opened === 'held' && lead !== ''
      ? heldRest(withoutStart(whole, lead) ?? whole, guidance, channel)
      : referralRest(whole, guidance, channel);
  if (referral !== '') out.push(referral);
  return out;
}

/** A worked figure said on a call: the sentence without its working. */
const spokenFigure = (text: string): string => text.replace(/:\s[^.]*[×÷+−-][^.]*\./u, '.');

/** What stands for a figure nobody worked out, when the reply is completed without the writer. */
export const NO_GUESS: Readonly<Record<TurnChannel, string>> = {
  text: 'I will not guess that number. Write me each amount that goes into it, with what it is for, and I work it out with you.',
  voice: 'I will not guess that number. Tell me each amount that goes into it.',
};

/** What the writer is asked when its draft, with what was cut, is no reply. */
export function repairBrief(
  draft: string,
  cuts: readonly { readonly text: string; readonly why: string }[],
  need: {
    /** The words themselves were asked for. */
    readonly words?: boolean;
    /** The figure they asked for was cut: code's own, '' when code has none. */
    readonly figure?: string;
  } = {},
): string {
  const said = draft.replace(/\s+/gu, ' ').trim().slice(0, 900);
  const list = cuts
    .slice(0, 8)
    .map(
      (c) =>
        `- "${c.text.replace(/\s+/gu, ' ').trim().slice(0, 180)}": ${CUT_WORDS[c.why] ?? 'it may not be said'}`,
    )
    .join('\n');
  const needs = [
    need.words === true
      ? 'They asked for the words themselves: open with them, complete, in quotes, using only facts they gave; [brackets] for the rest.'
      : '',
    need.figure === undefined
      ? ''
      : need.figure === ''
        ? 'The figure they asked for cannot be given: nothing worked it out. Give no figure of your own; say in one sentence which of their numbers it needs, or ask for the one that is missing.'
        : `The figure they asked for, worked out: ${need.figure.replace(/\s+/gu, ' ').slice(0, 240)} Open with it as it is.`,
  ]
    .filter((x) => x !== '')
    .map((x) => `\n${x}`)
    .join('');
  return `[Your reply was: "${said}"\nThese sentences of it cannot be shown:\n${list === '' ? '- none of it answers them' : list}${needs}\nWrite the whole reply again without them, keeping the rest, in the same form with its NEXT line. Only what you say to them.]`;
}
