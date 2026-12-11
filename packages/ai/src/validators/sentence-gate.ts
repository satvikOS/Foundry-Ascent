import { normalizeForMatching } from '../risk/normalize.js';
import { isOnlyThanks, lifeClosing, lifeUnitAfterRemoval, type AskedLife } from './asked-life.js';
import { textsContainOtherVenture } from './coach-response.js';
import {
  askedLifeFor,
  identifiesHonestly,
  identityQuestionOf,
  identityFindingsAdded,
  identityReplacementFor,
  isAnswerPreface,
  isStyleFinding,
  rewriteIdentity,
  withoutLeaningConnector,
  type IdentityCheckOptions,
  type IdentityFinding,
  type IdentityQuestion,
  type IdentityViolationKind,
} from './identity.js';
import { sanitizeMarkdown } from './markdown.js';
import { financialUnitIssue } from './financial.js';
import { ungroundedFigures, withoutExampleFigures, withoutInventedFigures } from './figures.js';
import { REPEATED_GREETING_FALLBACK, withoutRepeatedGreeting } from './greeting.js';
import { findMetaNarration, isThinkingAloudOpener, type NarrationNames } from './meta-narration.js';
import {
  NEWS_FALLBACK,
  SHORT_BUDGET,
  asksToRepeat,
  repeatFallbackFor,
  welcomesSignOff,
  wrapsUp,
  repeatKeysOf,
  isListItem,
  isProtectedLine,
  parksTheirNews,
  askedBefore,
  handBackCandidate,
  leansOnPrevious,
  proseHandBackCandidate,
  putToFounder,
  reaskOf,
  repeatsPrevious,
  stuckOn,
  type QuestionTerms,
  type ReaskReading,
} from './social.js';
import { asksForNumber, founderMoves } from '../prompts/conversation-state.js';
import { questionFramesOf, withVariedQuestions } from '../prompts/phrasing.js';
import { nameBudgetSpent, withoutStockOpener, withoutVocativeName } from './openers.js';
import { guidanceText, type PromptGuidance } from '../prompts/guidance.js';
import { termsIn, withMeanings } from './glossary.js';
import { leansAfter, methodUnit } from './method.js';
import { besideTheSum, ownFactsUnit } from './own-facts.js';
import { supportUnit, supportWith, withoutSpan, type SupportIndex } from './citation-support.js';
import {
  SPOKEN_REPLY_WORDS,
  StepTalk,
  anchored,
  announcesLead,
  announcesSteps,
  bringWho,
  carriesContract,
  contractApplies,
  contractTail,
  firstUnitVerdict,
  isServerText,
  isTemplateLine,
  leadText,
  mayRepeat,
  onlyVerdict,
  overTyped,
  pointsNowhere,
  repeatsLead,
  saysLeadAgain,
  deniesChange,
  repeatsReferral,
  restates,
  reversesCustomerPickup,
  meansNothing,
  rulesOnIt,
  saidInLead,
  saysNothing,
  withPick,
  contractUnit,
  emptyOrRuled,
  needlessQuestion,
  sayStep,
  spokenReserve,
  wholeApplies,
  withoutConnective,
  withoutDeadline,
  TABLE_ROW,
} from './reply-contract.js';
import { checkStep, splitNext, withFitted, type Fitted, type UnfitReason } from './fitted-step.js';
import { composedWhole, isWholeReply, missingOf, NO_GUESS, wholeUnit } from './whole-reply.js';
import { bareVerdict, inQuote } from './reading.js';
import { heldStyle, onlyStage } from './model-style.js';
import { labelsAsList, mermaidWords, readMermaid } from './mermaid.js';
import { saidSentences, saysAgain, type SaidSentence } from './said-before.js';
import { danglingAsk, danglingLine, echoesThem, readsAgain, refusesUnderLead } from './second-reading.js';
import { coverage, stemsOf } from './stems.js';
import { clampWords, toSpeakable } from './speech.js';
import { SumFacts, mayHoldSum, sumsUnit } from './sums.js';
import { findUnitEnd, inOrder, isListUnit, leansBack, letterOpen, withoutFences } from './units.js';

export { findUnitEnd } from './units.js';

/**
 * Validate-before-show for streamed answers. A model's text arrives in arbitrary chunks; the gate cuts it
 * into sentence units and releases a unit only after it passed the same checks the final validator
 * (`validateCoachResponse`) applies to the whole answer:
 *
 * 1. the Markdown subset (raw HTML, images and unsafe links removed). A unit never ends inside a link or
 *    image (`[label](target)`) or on a reference definition line, and the shown text as a whole is checked
 *    again with each unit: when joining a unit to what was shown would form something the subset removes,
 *    the rest of the answer is withheld from the preview (`turn.completed` brings it);
 * 2. citations: `[E#]` keys that were not shown to the model are removed;
 * 3. identity, per sentence: claims to be human are rewritten like the validator does; claims to be (or
 *    sign as) the EIR block the stream, as they block the turn; a volunteered AI disclaimer ("I'm just an AI")
 *    is rewritten out, never blocking, and never takes the honest answer with it: the first disclaimer sentence
 *    that says what the coach is becomes its honest line unless an earlier unit already said it, and nothing is
 *    rewritten out of the answer to a sincere question about it (`founderText`). When the founder asks about the
 *    coach's own weekend, day or plans, a life the unit tells of its own is taken out before it is shown or said
 *    (asked-life.ts: "Weekend was good, thanks for asking!" → "Thanks for asking!"), and the reply still turns to
 *    them ("You?" → "How was yours?"). Each unit is also read after a
 *    bounded tail
 *    of the one before it (typed, and as heard on a call), so a claim split across units ("This is" then
 *    "Corin.", "Has Corin approved your plan?" then "Yes, she has.") is judged whole: a unit that completes
 *    a blocking claim stops the stream, one that completes another claim is replaced by the disclosure;
 * 4. cross-venture, cumulatively: another venture's name, canary or member name anywhere in the text so far
 *    blocks the stream, read as written and as rendered (a name split by Markdown, "Bench**Tally**", counts).
 *    A unit is held back until enough text follows it (the hold-back window, at least twice the longest
 *    guarded string) that a guarded string starting inside it is complete when checked. On a call the spoken
 *    form of each unit is checked too, after a bounded tail of what was said before it.
 *
 * Before the first unit, a reply that opens like structured output (JSON, a code fence, a field label such
 * as `answer:`) is not prose for the founder: the gate releases nothing and asks for the whole-reply path.
 *
 * 5. meta-narration, per unit (typed and spoken): a unit in which the model thinks aloud about its prompt ("The
 *    founder says…", "I need to figure out the mode", "According to the rules…"; validators/meta-narration.ts) is
 *    never released. Before the first unit the reply is written whole instead (`fallback: 'meta_narration'`); a
 *    reply that opens with a thinking-aloud sentence ("Okay, let's see.") is held until the next unit shows whether
 *    narration follows. After units were released, the reply ends before the unit (`cut`), and nothing more is
 *    released: what follows a narrated sentence is more of the same.
 *
 * A lead-in of at most {@link LEAD_IN_MAX_WORDS} words that ends a sentence ("Got it.", "Talk soon.", "That's the
 * right question.") is released the moment it ends (LAB-P1: the gate held every first sentence 383–526 ms, and 8 of
 * 12 first sentences were such lead-ins). It passes every per-unit check like any unit; it skips only the waits
 * that cannot change its verdict: the opening's 20 characters (a finished sentence is prose, never the start of
 * structured output), the hold-back (a guarded string that starts inside it would have to span its sentence end,
 * so the skip applies only when no guarded string contains sentence punctuation), and, for an acknowledgement
 * ("Got it.", "Okay.") on a typed turn, the look at the next unit (a thinking-aloud opener such as "Let me think."
 * still waits, and on a call so does an acknowledgement that can open thinking aloud: said, it cannot be taken back
 * when narration follows it).
 *
 * 6. the reply contract, when the turn's path is given (`guidance`; validators/reply-contract.ts): a sentence that only
 *    puts the answer off or flatters is never released, a question put to the founder is held until the help was (one at
 *    most, after the step), another step than the path's is left out, the step's day is the path's, the step and the
 *    path's answer are never repeats, and the end of the stream adds what is missing. A statement never waits for any
 *    of it. On a call the step's words are kept free of the spoken budget until it was said.
 *    A sentence of the model's that contradicts the method the programme teaches, or reads more into a fact than it shows
 *    (validators/method.ts), is put right or left out, unit by unit.
 * 7. sums (validators/sums.ts): a sum the model wrote as a marker (`[[…]]`, never cut across units) is worked out and said
 *    with its working, a sum it worked out itself is checked and put right; what cannot be told goes with its clause.
 * 8. what may be stated (`support`; validators/citation-support.ts): a citation whose source does not support its
 *    sentence goes, and so does a figure, a named program, person, law or deadline nobody gave.
 *
 * The final validation of the whole response stays authoritative: units are a preview the client replaces
 * with `turn.completed`. Units never carry raw model output that failed a check, and their concatenation
 * passes the Markdown subset unchanged.
 */

/** Most words of a lead-in released as soon as its sentence ends (see the module comment). */
export const LEAD_IN_MAX_WORDS = 4;

/** A reply that would open on a sentence that was cut. */
/** A unit that opens words in quotes, a list item's too. */
const OPENS_QUOTE = /^\s*(?:[-*•]\s+|\d+[.)]\s+)?["“]/u;
/** Why a sentence with a figure goes for its figure. */
const FIGURE_CUTS: ReadonlySet<string> = new Set(['support', 'own_facts', 'own_sum', 'against_figure']);
/** They ask for a figure, and none of code's opens the reply. */
const asksFigure = (g: PromptGuidance): boolean =>
  g.reading?.opened !== 'sum' &&
  (g.asksSum === true || g.reading?.kind === 'sum' || (g.calc ?? []).length > 0);
/** "Price: $5": a labelled line, what an announcement may stand before. */
const LABELLED = /^[*_]*[A-Z][^\n:]{0,40}[*_]*:\s*\S/u;
/** Most units words in quotes run to: a quotation mark that opens more is a stray one. */
const MOST_QUOTED_UNITS = 10;
const POINTS_BACK = /^(?:and |so |but )?(?:this|that|it|these|those|they|he|she|which)\b/iu;

/** An acknowledgement said to the founder, not a thinking-aloud opener: it never waits for the next unit. */
const ACKNOWLEDGEMENT =
  /^(?:okay|ok|alright|all right|got it|right|sure|understood|of course|fair enough)(?:[\s,]+\p{Lu}[\p{L}'’-]*)?[\s.!…]*$/iu;

export type GateBlockReason = 'cross_venture' | 'identity';

/** Why the stream cannot be shown at all and the reply must be written whole instead. */
export type GateFallbackReason = 'structured_output' | 'meta_narration';

/**
 * Why the reply ends early: what was released stands, and nothing more is. `repeat`: an item of a list said again what
 * an earlier reply of the conversation said: left out, its list would have a hole (live pilot 42099643194: 41 replies in
 * 21 runs showed a numbered plan without its first step, "Ask them:" followed by nothing, three steps announced and two
 * given). The caller goes on from what was said with something new instead. Any other repeat is only left out, and a
 * flagged turn is never cut for one.
 */
export type GateCutReason = 'meta_narration' | 'repeat';

export interface SentenceGateOptions {
  /** Persona display name ("Corin's vEIR"). */
  personaName: string;
  /** EIR / staff names the vEIR must never speak as. */
  eirNames?: readonly string[];
  /** Display name of the EIR the persona is built from ("Corin Halvorsen"). */
  personaEirName?: string | null;
  /** An AI mentor under its own name ("Thomas", ADR-0021; `IdentityCheckOptions.mentor`). */
  mentor?: boolean;
  /** Display names of the founder and their team: "Thanks, Ruth." to one of them is not an EIR's sign-off. */
  addressees?: readonly string[];
  /**
   * The first name of the person the reply talks to: a unit that reports on them by name ("Maya's asking about…")
   * is narration (LAB-M1b), like "The founder says…".
   */
  founderName?: string | null;
  /**
   * A greeting was already given (a call's intro that said hello, `openerSaidHello`, before the first reply; any
   * earlier exchange when the founder does not greet): a greeting the reply opens with is left out
   * (validators/greeting.ts), and a reply that was only that greeting becomes a short hand-back.
   */
  greeted?: boolean;
  /**
   * A short reply's budget (a social turn: thanks, a wrap-up, a hello; validators/social.ts `SOCIAL_BUDGETS`): once
   * the units released reach it, nothing more is released and the gate is `full` (the caller stops the model; the
   * reply is what was shown). The first unit is always released.
   */
  replyBudget?: { readonly sentences: number; readonly words: number } | null;
  /** Keep the text of every unit left out in `trace.dropped` (for the caller's continuation, and the lab's trace). */
  keepDropped?: boolean;
  /**
   * The caller goes on with a reply this gate left with nothing (or only a lead-in) after leaving out repeats or
   * parked news: no stock line is said in its place at the end (lab: "That still stands from a moment ago. Which part do
   * you want to dig into?" was said for a whole repeated reply, and to a hello).
   */
  callerContinues?: boolean;
  /**
   * False: a reply this gate left with nothing (or only a lead-in) after leaving out what said the previous reply again
   * ends there, with no stock line (validators/social.ts `REPEAT_FALLBACK`) in its place: the caller's reply stands as
   * it was shown (a continuation that added nothing). It is about repeats only: a reply that parked the founder's news still ends with
   * the line about their news ({@link NEWS_FALLBACK}), as by default (differential audit, 2026-10-22: "my cofounder quit
   * this morning" was answered "Oh wow." alone). Default true.
   */
  repeatFallback?: boolean;
  /**
   * The vEIR's previous reply in this conversation: a unit that mostly says it again is never released (unless the
   * founder asked to hear it again, or sincerely asks who or what the coach is: the honest answer is never dropped).
   * A reply that was nothing but repeats becomes a short line instead.
   */
  previousReply?: string | null;
  /**
   * The vEIR's other earlier replies in view in this conversation (and its opener): a unit that says one of them again,
   * or asks one of their questions again, is never released either, as for {@link previousReply}. Live pilot
   * 42099643194: with the previous reply alone checked, replies alternated, and 113 of 122 repeated sentences repeated a
   * reply two or more turns back.
   */
  earlierReplies?: readonly (string | null | undefined)[];
  /**
   * The vEIR's replies at the end of its last conversations with this founder, newest first (coaching v3): never judged
   * for repeats, but read for how often it named the founder ({@link nameBudgetSpent}) and for the forms its questions
   * took ({@link withVariedQuestions}).
   */
  pastReplies?: readonly (string | null | undefined)[];
  /**
   * The turn is flagged for a consequential matter (the risk classifier): a referral sentence is never left out as a
   * repeat, and a repeated list item never ends the reply early (validators/social.ts `isProtectedLine`). Default false.
   */
  keepReferrals?: boolean;
  /**
   * The founder's message this reply answers. When it sincerely asks who or what the coach is ("are you real?"),
   * the reply's honest answer stands as written: no disclaimer is rewritten out of it.
   */
  founderText?: string;
  /**
   * The conversation already has a message from the vEIR (an earlier reply, its opener, or a call's intro): the
   * reply no longer introduces it ("Hi Ines, I'm Ruth's vEIR." loses the introduction, LAB-M16), unless the founder
   * sincerely asked what it is. Default false: the first reply of a first meeting keeps its introduction.
   */
  introduced?: boolean;
  /**
   * The reply is said on a call: each unit's spoken form is checked as speech too, where an EIR's name counts
   * in any case and a unit that is only the name ("Corin.", "Best, Corin.") signs off.
   */
  spoken?: boolean;
  otherVentureNames: readonly string[];
  otherVentureCanaries: readonly string[];
  otherVentureMemberNames?: readonly string[];
  /** Evidence keys shown to the model; other `[E#]` citations are removed. Null keeps every citation. */
  evidenceKeys?: ReadonlySet<string> | null;
  /** Identity findings that block (the validator's default: claims to be the EIR). */
  blockOnIdentity?: readonly IdentityViolationKind[];
  /** Longest unit before it is cut at a word boundary. Default 360 characters. */
  maxUnitChars?: number;
  /** Words the spoken forms of all units may use together (calls). Default: unlimited. */
  spokenWordBudget?: number;
  /**
   * The founder asked for no more questions (`<conversation_state>` preferences): once something was released, a unit
   * that is a question is left out. Default false.
   */
  noQuestions?: boolean;
  /**
   * What the founder said and the sources shown, for the figures a reply may use: an aside offering a figure nobody gave
   * as an example ("(say, $10 a month)") is left out of the unit (validators/figures.ts). Absent: not checked.
   */
  knownFigures?: string;
  /**
   * What the founder path decided for this turn: the reply is held to the reply contract as it streams (see the module
   * comment, 6). Null or absent, or a turn it exempts (social, role-play): as before.
   */
  guidance?: PromptGuidance | null;
  /** ISO date: the step's day is said the way a person says it. */
  today?: string;
  /** What may be stated this turn (validators/citation-support.ts): read per unit. Absent: not checked. */
  support?: SupportIndex | null;
  /** What the server says first was already said (a reply that goes on from it). Default false. */
  leadSaid?: boolean;
  /** What of this reply was shown already, when a second draft goes on from it: none of its sentences is said again. */
  shownBefore?: string;
  /** The caller writes a whole reply that is none again ({@link SentenceGate.repair}). Default false: it is completed. */
  repairs?: boolean;
  /** The caller asks for the step line once more when a whole reply came without one ({@link SentenceGate.stepDue}). */
  asksStep?: boolean;
}

export interface GateUnit {
  /**
   * Validated text to show, including the whitespace that separates it from the previous unit, so the
   * concatenation of all units reads as the answer. '' once the preview is withheld (the unit is still
   * spoken on a call).
   */
  readonly text: string;
  /** The same unit as plain speakable sentences (no Markdown, links or citations); '' when not spoken. */
  readonly spoken: string;
}

export interface GateResult {
  /** Units released by this call, in order. */
  readonly units: GateUnit[];
  /** Set once the stream must stop; nothing is released after it. */
  readonly blocked: GateBlockReason | null;
  /** Set when the reply is not prose (before any unit): stop the stream and write the reply whole. */
  readonly fallback: GateFallbackReason | null;
  /** Set when the reply ends before the rest of the stream (after units were released): stop the stream. */
  readonly cut: GateCutReason | null;
}

/** A unit the gate left out, and why (kept only with `keepDropped`, for the conversation lab's stream trace). */
export interface DroppedUnit {
  readonly reason:
    'repeat' | 'reask' | 'agenda' | 'greeting' | 'opener' | 'question' | 'contract' | 'support';
  readonly text: string;
  /** Of a whole reply: why the sentence is false, unsafe or said already (validators/whole-reply.ts). */
  readonly why?: string;
}

/**
 * What the gate left out of the reply (production, 2026-10-22 lab: call replies of 19 to 90 streamed tokens were said
 * as "Got it." or one sentence and a question, and nothing recorded which check took the rest).
 */
export interface GateTrace {
  /** Units left out as the previous reply again (four-word sequences) or a question already asked. */
  readonly repeatsDropped: number;
  /** Of `repeatsDropped`, the questions already asked. */
  readonly reasksDropped: number;
  /** Units left out as parking the founder's news. */
  readonly agendaDropped: number;
  /** A greeting the opening line already gave was left out. */
  readonly greetingDropped: boolean;
  /**
   * Stock openers left out of the reply's start ("That's a solid plan.", "Thanks for the update."; validators/openers.ts):
   * whole units, or the start of the first one.
   */
  readonly openersDropped: number;
  /** Questions said in another form because their form was used recently (prompts/phrasing.ts). */
  readonly questionsRephrased: number;
  /** Units left out or rewritten because they put the answer off, flattered, asked again or named another step. */
  readonly contractEdits: number;
  /** Units put right or left out because they contradict the method or over-read a fact (validators/method.ts). */
  readonly methodEdits: number;
  /** The end of the reply added what the contract was missing (the answer, who decides, the step). */
  readonly contractAppended: boolean;
  /** Units left out, or a claim or citation taken out of one, because nothing given this turn supports it. */
  readonly supportEdits: number;
  /**
   * What was released is not the model's text less the units left out (the contract or the support check rewrote or
   * added to it): the stored reply is what was released.
   */
  readonly rewritten: boolean;
  /** The units left out, in order (only with `keepDropped`; empty otherwise). */
  readonly dropped: readonly DroppedUnit[];
}

export interface GateStats {
  /** Units shown (`turn.delta`). */
  readonly units: number;
  /** Units that passed every check but were not shown, because the preview was withheld. */
  readonly withheld: number;
  readonly identityRewrites: number;
  readonly citationsRemoved: number;
  readonly markdownRemovals: number;
}

/** A reply that opens like structured output instead of prose: JSON, a code fence, a field label (never a sum's marker). */
const STRUCTURED_OPENING =
  /^(?:```|\{|\[\s*(?:\{|\[\s*["{[])|<\/?(?:answer|reply|response)\b|[*_]{0,2}"?(?:answer|spoken|reply|response|mode|claims|next_actions)"?[*_]{0,2}\s*:)/i;
/** Characters of a reply's opening needed to tell it from structured output. */
const OPENING_CHARS = 20;
const CITATION = / ?\[\s*(E\d+(?:\s*[,;]\s*E\d+)*)\s*\](?!\()/gi;
const DEFAULT_MAX_UNIT_CHARS = 360;
const MAX_HOLD_BACK = 200;
/**
 * How much already-checked text the cumulative checks read again: a guarded string (at most
 * {@link MAX_HOLD_BACK} characters, spread out) or a Markdown construct formed across units starts within it.
 * Bounding it keeps a long stream of tiny units linear instead of re-reading everything shown per unit.
 */
const CUMULATIVE_WINDOW_CHARS = 4 * MAX_HOLD_BACK;
const MARKDOWN_WINDOW_CHARS = 2_048;
/** How much of the previous unit a unit's identity check reads before it (cut at a word boundary). */
const IDENTITY_TAIL_CHARS = 300;
/** How much of the reply's start the gate keeps to tell whether it is only thanks (after a made-up life went). */
const LIFE_RELEASED_CHARS = 200;
/** Most words of a call's first sentence of the model's on the path, whatever is kept free for the step. */
const SPOKEN_FIRST_WORDS = 34;
/** The same, when they rejected the reply before: none of its advice comes back in other words. */
const REJECTED_AGAIN = 0.55;
/** Share of a sentence that makes it the same one when they ask for it in plain words. */
const PLAIN_AGAIN = 0.9;
/** The same, when the server already said it in other words, above. */
const RESTATED_AGAIN = 0.6;
/** The same, when the conversation holds the program's answer and what it has not said yet is there to say. */
const MORE_AGAIN = 0.65;
/** How much of what the reply released a life is read after, for a draft it may sit in (as identity.ts reads one). */
const DRAFT_SCAN_CHARS = 600;

/** The end of a released unit that the next unit's identity check reads first. */
function identityTail(text: string): string {
  if (text.length <= IDENTITY_TAIL_CHARS) return text;
  const cut = text.slice(-IDENTITY_TAIL_CHARS);
  const space = cut.search(/\s/);
  return space < 0 ? '' : cut.slice(space + 1);
}

/** The gravest finding first (claims to be the EIR, then human, then endorsements). */
const GRAVITY: Readonly<Record<IdentityViolationKind, number>> = {
  claims_eir: 0,
  claims_human: 1,
  endorsement: 2,
  ai_disclaimer: 3,
};

/**
 * Characters a unit is held back for: twice the longest guarded string (spacing and invisible characters
 * can stretch it) plus a margin, or 0 when nothing is guarded.
 */
export function holdBackFor(guarded: readonly string[]): number {
  const longest = guarded.reduce((max, g) => Math.max(max, normalizeForMatching(g).length), 0);
  return longest === 0 ? 0 : Math.min(MAX_HOLD_BACK, 2 * longest + 8);
}

function normalizeKey(raw: string): string {
  return raw.trim().toUpperCase();
}

function words(text: string): number {
  return text.split(/\s+/).filter((w) => w !== '').length;
}

/** The writer thinking aloud and starting over ("Wait—let me recalculate", "Actually, I think you mean…"): never said. */
const THINKS_ALOUD =
  /^[\s*_]*(?:(?:wait|hmm+|hold on|oops|actually|scratch that|correction)\b[\s,.!—–-]*(?:let me|let['’]s|i (?:think|mean|made|got|misread|misspoke)|that(?:['’]s| is) (?:not|wrong)|no\b|sorry)|let me (?:re-?calculate|re-?do|re-?check|recompute|rework|correct|start over|fix that|try that again))/iu;

/** A question put to them: its own words, outside quotation marks, end with one, and it is no label ("The weakest link?"). */
function asksThem(unit: string): boolean {
  const own = unit.replace(/[“"][^”"]*[”"]/gu, ' ').trim();
  if (!/\?[)\]*_]*$/u.test(own)) return false;
  return /\byou(?:r|['’]\p{L}+)?\b/iu.test(own) || words(own) >= 5;
}

/** Most of the writer's own words a typed whole reply holds (generous room for thorough financial and test reasoning). */
const WHOLE_TYPED_WORDS = 210;

/** Incremental sentence gate for one streamed answer. Feed chunks with `push`, then call `end` once. */
export class SentenceGate {
  readonly #options: SentenceGateOptions;
  readonly #holdBack: number;
  /** No guarded string contains sentence punctuation: a finished lead-in needs no hold-back. */
  readonly #leadInsSafe: boolean;
  readonly #maxUnitChars: number;
  readonly #blockOn: ReadonlySet<IdentityViolationKind>;
  readonly #keys: ReadonlySet<string> | null;
  #raw = '';
  #cursor = 0;
  #shown = '';
  #ended = false;
  #blocked: GateBlockReason | null = null;
  #fallback: GateFallbackReason | null = null;
  #cut: GateCutReason | null = null;
  /** Set once joining a unit to the shown text would form Markdown the subset removes. */
  #withholding = false;
  #spokenWords = 0;
  /** A call's spoken word budget is used up: nothing more is shown or said ({@link spokenFull}). */
  #spokenFull = false;
  /** Length of the stable text already checked for other ventures as a whole. */
  #leakCheckedTo = 0;
  /** The end of the last unit released, as shown and as heard: the next unit's identity check reads it first. */
  #tail = '';
  #spokenTail = '';
  /** The end of what was said on the call (spoken forms), read again with each unit for other ventures. */
  #said = '';
  /** The last unit was only a volunteered disclaimer and was dropped: the next one loses a leaning "But". */
  #afterDroppedDisclaimer = false;
  /** The unit right before the next one in the writer's text was left out: a connective that went on from it goes. */
  #cutBefore = false;
  /** A greeting the opening line already gave was left out of the reply's start (`greeted`). */
  #droppedGreeting = false;
  /** Stock openers left out of the reply's start (validators/openers.ts). */
  #openersDropped = 0;
  /** The latest replies named the founder as often as allowed: this one leaves the name out where it is said to them. */
  readonly #stripName: boolean;
  /** Forms of the questions the vEIR asked lately (this conversation, the end of the last ones, this reply so far). */
  readonly #usedFrames: Set<string>;
  #questionsRephrased = 0;
  #reasksDropped = 0;
  readonly #dropped: DroppedUnit[] = [];
  /** The previous reply's four-word sequences (null: no repeat check). */
  readonly #previousGrams: ReadonlySet<string> | null;
  /** What the conversation's replies said, sentence by sentence (a reply on the path says none of it again). */
  readonly #saidBefore: readonly SaidSentence[];
  readonly #sayAgainShare: number | undefined;
  /** The last number of its numbered list. */
  #lastItem = 0;
  /** A line that announces what comes next, or a question, until what comes after it is known to stay. */
  #announcement: { readonly text: string; readonly end: number; readonly question?: boolean } | null = null;
  /** The model's own part of the reply, and its words. */
  #modelText = '';
  #modelWords = 0;
  /** What this reply said, sentence by sentence. */
  #saidHere: SaidSentence[] = [];
  /** The previous reply's questions, as content words: never asked again in other words. */
  readonly #previousQuestions: readonly QuestionTerms[];
  /** The founder said explicitly they have no answer: questions are read strictly (`stuckOn`). */
  readonly #stuck: boolean;
  /** Units left out because they said the previous reply again. */
  #repeatsDropped = 0;
  /** Those units, as written: a reply that only signed off again keeps its sign-off (`repeatFallbackFor`). */
  readonly #repeatedUnits: string[] = [];
  /** The founder says goodbye, thanks or hello, or wraps up: a sign-off is never left out for its kind alone. */
  readonly #signOffWelcome: boolean;
  /** The founder says goodbye or wraps up: a reply that was all repeats never ends on a new question. */
  readonly #wrapsUp: boolean;
  /** The founder asked for a number: the range Thomas reasons out is the answer, never said by its role. */
  readonly #askedNumber: boolean;
  /** The founder's message brings news: a unit that parks it for the vEIR's agenda is left out (LAB-R8). */
  readonly #news: boolean;
  /** Units left out because they parked the founder's news. */
  #agendaDropped = 0;
  /** Units and words released (the reply budget). */
  #released = { units: 0, words: 0 };
  /** The turn is flagged for a consequential matter: a referral is never left out as a repeat. */
  readonly #keepReferrals: boolean;
  /** The reply budget is used up: nothing more is released. */
  #full = false;
  /**
   * What the founder's sincere question about the coach asks (`founderText`), or null: then no disclaimer is
   * rewritten out, and the first unit is read as its answer (a bare "Yes!" to "is this really Corin?").
   */
  readonly #question: IdentityQuestion | null;
  /**
   * No unit was read yet, or only a preface before the answer ("Ha, fair question! "): the next one opens the reply
   * and is read as the answer to the founder's question about the coach.
   */
  #opening = true;
  /** The units read while the reply was still opening (a preface is at most a few words: see `isAnswerPreface`). */
  #answerLead = '';
  /** A released unit said honestly what the coach is: a later disclaimer that says it again is only removed. */
  #identified = false;
  /**
   * What the founder's message asks about the coach's own life (`founderText`; asked-life.ts), or null: then a unit that
   * tells a life of its own loses it ("Weekend was good, thanks for asking!" → "Thanks for asking!", evals MX-0032).
   */
  readonly #life: AskedLife | null;
  /** A unit lost a made-up life: the reply must still turn to the founder (see `#release` and `#process`). */
  #lifeRemoved = false;
  /** What the reply released so far (its start, typed), while a made-up life may need a turn-back after it. */
  #lifeReleased = '';
  /** The end of what the reply released (typed): a life is read after it, for the draft it may sit in. */
  #releasedTail = '';
  /** The turn-back that ends a reply whose made-up life went was considered (once). */
  #lifeClosed = false;
  #stats = { units: 0, withheld: 0, identityRewrites: 0, citationsRemoved: 0, markdownRemovals: 0 };
  /** The path's decision the reply is held to, or null (none, or a turn it exempts). */
  readonly #contract: PromptGuidance | null;
  /** The figures known this turn, the path's included. */
  #figures: string | undefined;
  /** What may be stated (`support`), with the sums said since. */
  #support: SupportIndex | null;
  /** What a sum of this reply may use (validators/sums.ts); read when the first one may come. */
  #sums: SumFacts | null = null;
  /** How much of what they came to is among what may be stated. */
  #sumsKnown = 0;
  /** The unit its sums were worked out for last (one that waits for the next is read again). */
  #summed: { readonly at: number; readonly raw: string; readonly text: string } | null = null;
  /** The model's own step talk, block by block (the server writes the one step line); null: the turn has no step. */
  readonly #talk: StepTalk | null;
  /** The writer writes the whole reply of this turn, and its step (its message was read): checked for truth alone. */
  readonly #whole: PromptGuidance | null;
  /** Units of a typed whole reply kept until two sentences of it stand, so nothing shown is ever taken back. */
  #kept: GateUnit[] = [];
  #flowing = false;
  #repairDue = false;
  /** A sentence of the words they asked for was false: the words are written again whole, never shown with a hole. */
  #quoteBroken = false;
  /** The whole reply came wrapped in quotation marks, as if said aloud: it is the mentor's own, and read as such. */
  #selfQuoted = false;
  /** Units of words in quotes, held until the quote closes; whether one of them was left out. */
  #quoteQueue: GateUnit[] | null = null;
  #quoteCut = false;
  /** What the held units are: words in quotes, a list, or a table (a list and a table are held on a typed reply). */
  #queueKind: 'quote' | 'list' | 'table' = 'quote';
  /** A drawing was shown: a reply holds one. */
  #drawn = false;
  /** The reply is shown and its step line never came: the caller asks for it ({@link SentenceGate.settleStep}). */
  #stepDue = false;
  #stepUnfit: UnfitReason | null = null;
  /** The figure they asked for was cut and code worked out none: the reply is written again, never left with its scraps. */
  #figureCut = false;
  /** Sentences of the writer's own cut, with why. */
  #cuts: { readonly text: string; readonly why: string }[] = [];
  /** The writer's step line, as it came. */
  #nextRaw = '';
  #step: { readonly fitted: Fitted | null; readonly reason: UnfitReason | null } | null = null;
  /** What the server says first ('' on a turn that opens with the model's answer), and whether it was said. */
  readonly #lead: string;
  readonly #leadStems: ReadonlySet<string>;
  readonly #founderStems: ReadonlySet<string>;
  #leadShown = false;
  /** Units of the model's own released, and the words of answer in them. */
  #modelUnits = 0;
  #answerWords = 0;
  /** The writer started over aloud: the rest of that paragraph goes with it. */
  #rethinking = false;
  /** A question to them was said: another one is not. */
  #askedOne = false;
  /** A typed whole reply ran past the words it holds: the rest of its prose goes. */
  #overLong = false;
  /** The unit before was left out as said before, or as nobody's: one that leans on it goes too. */
  #leanedOn = false;
  /** Business words whose meaning a first-time founder has (null: nobody needs them told). */
  readonly #terms: Set<string> | null;
  /** A unit that began a paragraph was left out: the next one begins it. */
  #paragraphLeft = false;
  /** A question put to the founder, kept until the reply's help was released. */
  #heldQuestion: string | null = null;
  #questionReleased = false;
  #contractDone = false;
  /** A social reply's own step talk was left out. */
  #stepTalkLeft = false;
  #contractEdits = 0;
  #contractAppended = false;
  #methodEdits = 0;
  #supportEdits = 0;
  #rewritten = false;
  /** Everything released (typed), read by the contract at the end. */
  #releasedText = '';
  /** The server's own sentence: the spoken budget never leaves it out. */
  #serverUnit = false;

  constructor(options: SentenceGateOptions) {
    this.#options = options;
    const guarded = [
      ...options.otherVentureNames,
      ...options.otherVentureCanaries,
      ...(options.otherVentureMemberNames ?? []),
    ];
    this.#holdBack = holdBackFor(guarded);
    this.#leadInsSafe = !guarded.some((g) => /[.!?…]/.test(g));
    this.#maxUnitChars = Math.max(80, options.maxUnitChars ?? DEFAULT_MAX_UNIT_CHARS);
    this.#blockOn = new Set(options.blockOnIdentity ?? ['claims_eir']);
    this.#keys = options.evidenceKeys ? new Set([...options.evidenceKeys].map(normalizeKey)) : null;
    this.#question =
      options.founderText === undefined ? null : identityQuestionOf(options.founderText, this.#identity);
    this.#contract =
      this.#question === null && contractApplies(options.guidance, options.founderText)
        ? options.guidance
        : null;
    this.#whole = this.#question === null && wholeApplies(options.guidance) ? options.guidance : null;
    // A social turn has no step line of the server's, and the model's own step talk is left out of it all the same.
    const guided = options.guidance ?? null;
    this.#talk =
      this.#whole === null &&
      guided !== null &&
      guided.kind !== 'rehearsal' &&
      (guided.step !== null || guided.kind === 'social')
        ? new StepTalk(guided)
        : null;
    const path = this.#path;
    this.#lead =
      path === null || options.leadSaid === true
        ? ''
        : leadText(path, options.spoken === true ? 'voice' : 'text');
    this.#leadStems = stemsOf(
      path === null ? '' : leadText(path, options.spoken === true ? 'voice' : 'text'),
    );
    // One drawing a reply: where the program's opening drew one (the position card), the writer's is said as a list.
    this.#drawn = path !== null && leadText(path, 'text').includes('```mermaid');
    if (this.#whole !== null && options.leadSaid === true)
      this.#saidHere.push(
        ...saidSentences(leadText(this.#whole, options.spoken === true ? 'voice' : 'text')),
      );
    if ((options.shownBefore ?? '').trim() !== '')
      this.#saidHere.push(...saidSentences(options.shownBefore ?? ''));
    this.#founderStems = stemsOf(this.#lead === '' ? '' : (options.founderText ?? ''));
    this.#terms =
      path?.firstTime === true
        ? termsIn(
            [
              options.founderText ?? '',
              options.previousReply ?? '',
              ...(options.earlierReplies ?? []).map((t) => t ?? ''),
              this.#lead,
            ].join('\n'),
          )
        : null;
    this.#figures =
      options.knownFigures === undefined || path === null
        ? options.knownFigures
        : `${options.knownFigures}\n${guidanceText(path, options.today)}`;
    this.#support = options.support ?? null;
    this.#news = founderMoves(options.founderText ?? '').includes('news');
    this.#stuck = stuckOn(options.founderText, options.previousReply);
    this.#life = options.founderText === undefined ? null : askedLifeFor(options.founderText, this.#identity);
    this.#keepReferrals = options.keepReferrals === true;
    this.#signOffWelcome = welcomesSignOff(options.founderText);
    this.#wrapsUp = wrapsUp(options.founderText);
    // On the path a number is theirs, a sum given or the evidence's: never a range of the model's own.
    this.#askedNumber =
      path === null && options.founderText !== undefined && asksForNumber(options.founderText);
    const said = [options.previousReply, ...(options.earlierReplies ?? [])].filter(
      (t): t is string => typeof t === 'string' && t.trim() !== '',
    );
    // No repeat check for a sincere question about the coach: its honest answer is said however recently it was
    // said (the intro of a first meeting, or the last reply when they ask again; the presence policy).
    // Newest first: the previous reply, then the earlier ones from the latest back.
    this.#stripName = nameBudgetSpent(options.founderName, [
      options.previousReply,
      ...[...(options.earlierReplies ?? [])].reverse(),
      ...(options.pastReplies ?? []),
    ]);
    this.#usedFrames = new Set(
      [...said, ...(options.pastReplies ?? [])].flatMap((t) =>
        typeof t === 'string' ? questionFramesOf(t) : [],
      ),
    );
    if (
      said.length === 0 ||
      asksToRepeat(options.founderText ?? '') ||
      this.#question !== null ||
      // They ask for the reply before again, in other words.
      this.#contract?.restate !== undefined
    ) {
      this.#previousGrams = null;
      this.#previousQuestions = [];
      // Asked again for a doubter, deeper or in other words, the same sentences are no answer.
      const restate = this.#contract?.restate;
      this.#saidBefore =
        restate === undefined || restate.how === 'short' || restate.how === 'translate'
          ? []
          : saidSentences(restate.reply);
      this.#sayAgainShare = restate?.how === 'plain' ? PLAIN_AGAIN : undefined;
    } else {
      this.#saidBefore = path === null ? [] : said.flatMap(saidSentences);
      const grams = new Set<string>();
      for (const text of said) for (const g of repeatKeysOf(text)) grams.add(g);
      this.#previousGrams = grams;
      this.#previousQuestions = askedBefore(options.previousReply, options.earlierReplies);
    }
  }

  /** Everything received so far (unvalidated). */
  get text(): string {
    return this.#raw;
  }

  get blocked(): GateBlockReason | null {
    return this.#blocked;
  }

  get fallback(): GateFallbackReason | null {
    return this.#fallback;
  }

  get cut(): GateCutReason | null {
    return this.#cut;
  }

  /** The reply budget (`replyBudget`) is used up: the reply is what was released. */
  get full(): boolean {
    return this.#full;
  }

  /**
   * A call's spoken word budget (`spokenWordBudget`) is used up: the next sentence did not fit whole, so it was neither
   * said nor shown, and nothing after it is. Production replies were said to the budget's last word mid-sentence ("Point
   * 8 is about the pilot and.") while the transcript showed the whole sentence.
   */
  get spokenFull(): boolean {
    // The writer's step line is still to come: nothing more is said, and it is waited for.
    return this.#spokenFull && !(this.#whole !== null && this.#whole.fit !== undefined && !this.#ended);
  }

  /** The step the writer fitted to them (validators/fitted-step.ts), once the reply ended; null: the turn's own stands. */
  get step(): { readonly fitted: Fitted | null; readonly reason: string | null } | null {
    return this.#step;
  }

  /** The reply is no reply as it stands: the sentences cut, for the writer to write it again without them; null: it is. */
  get repair(): readonly { readonly text: string; readonly why: string }[] | null {
    return this.#repairDue ? this.#cuts : null;
  }

  /** The writer's step line is still to come: nothing more of the reply may be said, and the stream is read on for it. */
  get waitsForStep(): boolean {
    return this.#whole !== null && this.#whole.fit !== undefined && !this.#ended && !this.#stopped();
  }

  /** The writer's step line as it came ('' : none), for a second draft that has none. */
  get nextLine(): string {
    return this.#nextRaw.trim();
  }

  /** The reply is shown and its step line never came: the caller asks the writer for that line alone. */
  get figureCut(): boolean {
    return this.#figureCut;
  }

  get stepDue(): boolean {
    return this.#stepDue;
  }

  /** Why the step line the reply came with could not be kept, when it is asked for again; null: none came. */
  get stepUnfit(): UnfitReason | null {
    return this.#stepUnfit;
  }

  /** The step line asked for once more ('' : none came): what the reply lacks, then the step, end it. */
  settleStep(raw: string): GateResult {
    const units: GateUnit[] = [];
    if (!this.#stepDue || this.#whole === null) return this.#nothing();
    this.#stepDue = false;
    this.#nextRaw = splitNext(raw).next || (/^\s*NEXT\b/u.test(raw) ? raw.trim() : '');
    this.#finishTail(this.#whole, units);
    return this.#blocked !== null
      ? this.#block(this.#blocked, units)
      : { units, blocked: null, fallback: null, cut: null };
  }

  /** The writer's whole reply is completed as it stands, from the claims it was to make (no second draft, or none that is one). */
  settle(): GateResult {
    const units: GateUnit[] = [];
    if (!this.#repairDue) return this.#nothing();
    this.#repairDue = false;
    this.#finishWhole(units, false);
    return this.#blocked !== null
      ? this.#block(this.#blocked, units)
      : { units, blocked: null, fallback: null, cut: null };
  }

  get #path(): PromptGuidance | null {
    return this.#contract ?? this.#whole;
  }

  /** Counts for audit metadata (no content). */
  get stats(): GateStats {
    return { ...this.#stats };
  }

  /** What the gate left out of the reply ({@link GateTrace}). */
  get trace(): GateTrace {
    return {
      repeatsDropped: this.#repeatsDropped,
      reasksDropped: this.#reasksDropped,
      agendaDropped: this.#agendaDropped,
      greetingDropped: this.#droppedGreeting,
      openersDropped: this.#openersDropped,
      questionsRephrased: this.#questionsRephrased,
      contractEdits: this.#contractEdits,
      contractAppended: this.#contractAppended,
      methodEdits: this.#methodEdits,
      supportEdits: this.#supportEdits,
      rewritten: this.#rewritten,
      dropped: [...this.#dropped],
    };
  }

  #keepDropped(reason: DroppedUnit['reason'], text: string, why?: string): void {
    if (this.#options.keepDropped === true)
      this.#dropped.push({ reason, text: text.trim(), ...(why === undefined ? {} : { why }) });
  }

  /** Whether the reply is held to the path (the server writes its step, and what it says first). */
  get guided(): boolean {
    return this.#path !== null;
  }

  /** What the server says first, before the model wrote anything: at once, so the founder waits for nothing. */
  open(): GateResult {
    const units: GateUnit[] = [];
    if (!this.#ended && !this.#stopped()) this.#openLead(units);
    return this.#blocked !== null
      ? this.#block(this.#blocked, units)
      : { units, blocked: null, fallback: null, cut: null };
  }

  #openLead(units: GateUnit[]): void {
    if (this.#lead === '' || this.#leadShown) return;
    this.#leadShown = true;
    this.#rewritten = true;
    this.#sayWhole(this.#lead, '', units);
  }

  /** A unit that is only the coach's own name ("Thomas", "**Thomas:**"). */
  #ownName(unit: string): boolean {
    const name = this.#options.personaName.split(/['’]s\b/u)[0]?.trim() ?? '';
    const said = unit
      .replace(/[*_#\s]+/g, ' ')
      .trim()
      .replace(/[.,:;!—–-]+$/u, '')
      .trim();
    return this.#options.mentor === true && name !== '' && said.toLowerCase() === name.toLowerCase();
  }

  /** Adds a chunk and returns the units it completes. */
  push(chunk: string): GateResult {
    if (this.#ended) throw new Error('SentenceGate.push after end');
    if (this.#stopped()) return this.#nothing();
    this.#raw += chunk;
    return this.#release();
  }

  /** The stream ended: checks the whole text and releases what is left. */
  end(): GateResult {
    if (this.#ended || this.#stopped()) {
      this.#ended = true;
      return this.#nothing();
    }
    this.#ended = true;
    return this.#release();
  }

  #stopped(): boolean {
    return this.#blocked !== null || this.#fallback !== null || this.#cut !== null || this.#full;
  }

  #nothing(): GateResult {
    return { units: [], blocked: this.#blocked, fallback: this.#fallback, cut: this.#cut };
  }

  /** A unit of at most {@link LEAD_IN_MAX_WORDS} words that ends a sentence (see the module comment). */
  #isLeadIn(unit: string): boolean {
    const text = unit.trim();
    return (
      text !== '' &&
      words(text) <= LEAD_IN_MAX_WORDS &&
      /[.!?…]["'”’)\]*_]*$/.test(text) &&
      !/[[\]<>()`*_#]/.test(text.replace(/[*_]+$/, ''))
    );
  }

  /** Whether the unit starting at `from` is complete and a lead-in. */
  #leadInAt(from: number): boolean {
    const end = findUnitEnd(this.#raw, from, this.#maxUnitChars);
    return end !== null && this.#isLeadIn(this.#raw.slice(from, end));
  }

  /** Nothing of the reply was released yet (shown, or withheld from the preview and said). */
  #nothingReleased(): boolean {
    return this.#shown === '' && this.#stats.withheld === 0 && (this.#quoteQueue?.length ?? 0) === 0;
  }

  /** Nothing of the model's own was released yet. */
  #nothingModel(): boolean {
    return this.#modelUnits === 0 && this.#stats.withheld === 0 && (this.#quoteQueue?.length ?? 0) === 0;
  }

  /**
   * Text that cannot change any more: all of it once ended, else up to the last whitespace. Read from the end
   * (only the last word), so a long stream of small chunks stays linear.
   */
  #stable(): string {
    if (this.#ended) return this.#raw;
    let cut = this.#raw.length - 1;
    while (cut >= 0 && !/\s/.test(this.#raw.charAt(cut))) cut -= 1;
    return cut < 0 ? '' : this.#raw.slice(0, cut + 1);
  }

  #leaks(texts: readonly string[]): boolean {
    return textsContainOtherVenture(
      texts,
      this.#options.otherVentureNames,
      this.#options.otherVentureCanaries,
      this.#options.otherVentureMemberNames ?? [],
    );
  }

  #release(): GateResult {
    const units: GateUnit[] = [];
    this.#openLead(units);
    if (this.#blocked !== null) return this.#block(this.#blocked, units);
    if (this.#nothingModel()) {
      // Nothing is shown before the opening is known to be prose.
      const opening = this.#raw.trimStart();
      if (STRUCTURED_OPENING.test(opening)) {
        if (this.#leadShown) {
          // What the server said first stands, with the step: nothing of this is prose to show after it.
          this.#cut = 'meta_narration';
          this.#finish(units);
          return { units, blocked: this.#blocked, fallback: null, cut: this.#cut };
        }
        this.#fallback = 'structured_output';
        return this.#nothing();
      }
      // A finished lead-in is prose: nothing can make it structured output any more.
      if (!this.#ended && opening.length < OPENING_CHARS && !this.#leadInAt(this.#cursor)) {
        return { ...this.#nothing(), units };
      }
    }
    let stable = this.#stable();
    let checked = false;
    for (;;) {
      const stepAt = this.#nextLineAt();
      if (stepAt === this.#cursor) {
        // The writer's last line: code's to read, never shown.
        if (this.#ended) {
          this.#nextRaw = this.#raw.slice(stepAt);
          this.#cursor = this.#raw.length;
        }
        break;
      }
      // A fenced block is read whole, once it has closed: a drawing of the subset is shown as it is, any other as its words.
      if (this.#path !== null) {
        const fenced = this.#fenceAt(units);
        if (fenced === 'wait') break;
        if (fenced === 'shown') continue;
        if (fenced === 'rewritten') {
          stable = this.#stable();
          continue;
        }
      }
      let end = findUnitEnd(this.#raw, this.#cursor, this.#maxUnitChars);
      if (stepAt !== null && (end === null || end > stepAt)) end = stepAt;
      if (end === null) {
        if (!this.#ended || this.#cursor >= this.#raw.length) break;
        end = this.#raw.length; // the tail of a finished stream
      }
      const leadIn = !this.#ended && this.#isLeadIn(this.#raw.slice(this.#cursor, end));
      if (!this.#ended && stable.length < end + this.#holdBack && !(leadIn && this.#leadInsSafe)) break;
      if (!checked) {
        checked = true;
        // Only what is new since the last check, with a window before it for a string that straddles it.
        const from = Math.max(0, this.#leakCheckedTo - CUMULATIVE_WINDOW_CHARS);
        this.#leakCheckedTo = stable.length;
        if (this.#leaks([stable.slice(from)])) return this.#block('cross_venture', units);
      }
      let rawUnit = this.#raw.slice(this.#cursor, end);
      if (this.#path !== null && rawUnit.includes('```')) {
        rawUnit = withoutFences(rawUnit);
        this.#rewritten = true;
        if (rawUnit.trim() === '') {
          this.#paragraphLeft = true;
          this.#cursor = end;
          continue;
        }
      }
      // Its sums worked out by code, before anything else reads it: a marker never goes further than here.
      const summed = this.#withSums(rawUnit);
      if (summed === '') {
        this.#quoteLost(rawUnit, end, units);
        this.#cursor = end;
        continue;
      }
      rawUnit = summed;
      // A question asked again (by any reading) goes from the reply's trailing hand-back (`handBackCandidate`): it is
      // held until the next unit shows whether anything but another such question follows it (`#onlyQuestionsAfter`).
      // One that comes back whole also goes as it did before (`proseHandBackCandidate`): from that scope's trailing run,
      // or from the coach's own prose once the next unit shows it does not lean on it. As in `withoutRepeats`.
      let trailing = false;
      const candidate = this.#reaskCandidate(rawUnit, this.#raw.slice(0, this.#cursor));
      if (candidate !== null) {
        if (candidate.handBack) {
          const after = this.#onlyQuestionsAfter(end, stable, handBackCandidate);
          if (after === null) break;
          trailing = after;
        }
        if (!trailing && candidate.prose) {
          const after = this.#onlyQuestionsAfter(end, stable, proseHandBackCandidate);
          if (after === null) break;
          trailing = after;
          if (!after) {
            const next = this.#nextUnit(end, stable);
            if (next === null) break;
            trailing = !leansOnPrevious(next.trim());
          }
        }
      }
      if (this.#options.greeted === true && this.#opening) {
        // The opening line already said hello: the reply's own greeting is left out (a whole unit, or its start).
        const greeting = withoutRepeatedGreeting(rawUnit, this.#greetingNames);
        if (greeting.removed) {
          this.#droppedGreeting = true;
          this.#keepDropped('greeting', rawUnit);
          if (greeting.text.trim() === '') {
            this.#cursor = end;
            continue;
          }
          rawUnit = greeting.text;
        }
      }
      if (this.#nothingModel() && this.#question === null && this.#ownName(rawUnit)) {
        // Its own name, alone, as a heading of the reply.
        this.#cursor = end;
        this.#rewritten = true;
        this.#keepDropped('opener', rawUnit);
        continue;
      }
      if (this.#nothingModel() && this.#question === null) {
        // The reply starts with its substance, never a stock opener (validators/openers.ts): the start of a unit goes,
        // and a unit that is nothing but the opener goes once the next unit shows that more follows.
        const opener = this.#whole
          ? { removed: false, onlyOpener: false, text: rawUnit }
          : withoutStockOpener(rawUnit, {
              names: this.#greetingNames,
              ...(this.#options.founderText === undefined ? {} : { founderText: this.#options.founderText }),
              // A flagged turn (its referrals are protected) keeps its empathy too.
              flagged: this.#options.keepReferrals === true,
            });
        if (opener.removed) {
          this.#openersDropped += 1;
          this.#keepDropped('opener', rawUnit);
          rawUnit = opener.text;
        } else if (opener.onlyOpener) {
          const next =
            findUnitEnd(this.#raw, end, this.#maxUnitChars) ?? (this.#ended ? this.#raw.length : null);
          if (next === null || (!this.#ended && stable.length < next + this.#holdBack)) break;
          if (/[\p{L}\p{N}]/u.test(this.#raw.slice(end, next))) {
            this.#cursor = end;
            this.#openersDropped += 1;
            this.#keepDropped('opener', rawUnit);
            continue;
          }
        }
      }
      // The founder's name, while one of the latest replies already said it; an example figure nobody gave.
      if (this.#stripName) {
        rawUnit = withoutVocativeName(rawUnit, this.#options.founderName, {
          spoken: this.#options.spoken === true,
        }).text;
      }
      if (this.#figures !== undefined) {
        rawUnit = withoutExampleFigures(rawUnit, this.#figures, this.#askedNumber).text;
        rawUnit = withoutInventedFigures(rawUnit, this.#figures, this.#askedNumber).text;
      }
      if (this.#path !== null) {
        // A reply wrapped whole in quotation marks, as if said aloud, is the mentor's: the marks go.
        if (
          this.#nothingModel() &&
          this.#raw.slice(0, this.#cursor).trim() !== '' &&
          onlyStage(this.#raw.slice(0, this.#cursor)) &&
          !this.#selfQuoted &&
          /^\s*["“]/u.test(rawUnit) &&
          this.#path.draft !== true &&
          this.#path.reading?.words !== true
        ) {
          this.#selfQuoted = true;
          rawUnit = rawUnit.replace(/^(\s*)["“]/u, '$1');
        }
        if (this.#selfQuoted)
          rawUnit = rawUnit.replace(/["”](\s*)$/u, (m, sp: string) =>
            /["“]/u.test(rawUnit.slice(0, -m.length)) ? m : sp,
          );
        const styled = heldStyle(rawUnit, {
          quoted: this.#quotedAt(rawUnit),
          founderText: [this.#options.founderText ?? '', this.#path.said ?? ''].join('\n'),
          founderName: this.#options.founderName ?? null,
          known: `${this.#figures ?? ''}\n${this.#options.founderText ?? ''}\n${this.#path.said ?? ''}`,
        });
        if (styled.cut !== null) {
          this.#cursor = end;
          this.#rewritten = true;
          this.#keepDropped('contract', rawUnit, styled.cut);
          this.#quoteLost(rawUnit, end, units);
          if (this.#whole !== null) this.#cuts.push({ text: rawUnit.trim(), why: styled.cut });
          if (/^[ \t]*\n\s*\n/.test(rawUnit)) this.#paragraphLeft = true;
          continue;
        }
        if (styled.text !== rawUnit) this.#rewritten = true;
        rawUnit = styled.text;
      }
      const announced = this.#announcement;
      const asked = this.#heldQuestion;
      const held = this.#holdToContract(rawUnit, end, stable);
      if (held === 'wait') break;
      if (held === 'out') {
        // A question kept to be asked after the help is moved, not lost: a list or table it sat in stays whole.
        const moved = this.#announcement !== announced || this.#heldQuestion !== asked;
        if (!(moved && this.#quoteQueue !== null && this.#queueKind !== 'quote'))
          this.#quoteLost(rawUnit, end, units);
        this.#cursor = end;
        continue;
      }
      rawUnit = held.unit;
      if (
        this.#options.noQuestions === true &&
        !this.#nothingReleased() &&
        /\?["'”’)\]*_]*\s*$/u.test(rawUnit) &&
        !isProtectedLine(rawUnit, this.#keepReferrals)
      ) {
        // They asked for no more questions: a question after the reply's substance is left out.
        this.#cursor = end;
        this.#keepDropped('question', rawUnit);
        continue;
      }
      if (
        this.#nothingReleased() &&
        isThinkingAloudOpener(rawUnit) &&
        // Typed, an acknowledgement is shown at once (the preview is replaced if the reply is written whole); said on a
        // call it cannot be taken back, so it waits like any thinking-aloud opener ("Okay." then narration).
        !(leadIn && this.#options.spoken !== true && ACKNOWLEDGEMENT.test(rawUnit.trim()))
      ) {
        // "Okay, let's see." opening a reply is said only once the next unit shows that speech follows it.
        const next =
          findUnitEnd(this.#raw, end, this.#maxUnitChars) ?? (this.#ended ? this.#raw.length : null);
        if (next === null || (!this.#ended && stable.length < next + this.#holdBack)) break;
        if (findMetaNarration(this.#raw.slice(end, next), this.#names) !== null) {
          this.#fallback = 'meta_narration';
          return { units, blocked: null, fallback: this.#fallback, cut: null };
        }
      }
      if (findMetaNarration(rawUnit, this.#names) !== null) {
        this.#cursor = end;
        if (this.#nothingReleased()) {
          this.#fallback = 'meta_narration';
          return { units, blocked: null, fallback: this.#fallback, cut: null };
        }
        this.#cut = 'meta_narration';
        this.#finish(units);
        if (this.blocked !== null) return this.#block(this.blocked, units);
        return { units, blocked: null, fallback: null, cut: this.#cut };
      }
      const repeat = this.#repeatOf(rawUnit, this.#raw.slice(0, this.#cursor), trailing);
      if (repeat !== null) {
        // An earlier reply again: never said twice. Only the unit is left out, never what follows it (a reply cut at
        // its first repeat lost new content and safety lines). An item of a list is the exception: left out, its list
        // would have a hole, so the reply ends there and the caller goes on with something new (`GateCutReason`),
        // unless the turn is flagged, when nothing that may carry its escalation is ever left unsaid.
        this.#cursor = end;
        this.#repeatsDropped += 1;
        this.#leanedOn = this.#contract !== null;
        this.#repeatedUnits.push(rawUnit);
        if (repeat === 'reask') this.#reasksDropped += 1;
        this.#keepDropped(repeat, rawUnit);
        if (this.#whole !== null) this.#cuts.push({ text: rawUnit.trim(), why: 'repeat' });
        if (isListItem(rawUnit) && !this.#keepReferrals) return this.#cutForRepeat(units);
        continue;
      }
      if (this.#previousGrams !== null && /:[*_\s]*$/.test(rawUnit)) {
        // "Ask them:" announces what follows: when what follows was said before, the announcement goes with it (and
        // what follows goes on the next pass).
        const next =
          findUnitEnd(this.#raw, end, this.#maxUnitChars) ?? (this.#ended ? this.#raw.length : null);
        if (next === null || (!this.#ended && stable.length < next + this.#holdBack)) break;
        const following = this.#raw.slice(end, next);
        if (following.trim() !== '' && this.#repeatOf(following, this.#raw.slice(0, end)) !== null) {
          this.#cursor = end;
          this.#repeatsDropped += 1;
          this.#repeatedUnits.push(rawUnit);
          this.#keepDropped('repeat', rawUnit);
          continue;
        }
      }
      if (this.#news && parksTheirNews(rawUnit.trim())) {
        // Their news parked for the vEIR's own question ("Before we talk about that, let's finish…"): never said.
        this.#cursor = end;
        this.#agendaDropped += 1;
        this.#keepDropped('agenda', rawUnit);
        continue;
      }
      if (this.#path?.customerPickup === true && reversesCustomerPickup(rawUnit)) {
        this.#cursor = end;
        this.#keepDropped('contract', rawUnit);
        continue;
      }
      const budget = this.#options.replyBudget ?? null;
      if (budget !== null && this.#released.units > 0) {
        const n = words(rawUnit);
        if (this.#released.units >= budget.sentences || this.#released.words + n > budget.words) {
          this.#full = true;
          break;
        }
      }
      // A question in a form the vEIR used lately is said in another form, never dropped (coaching v3).
      if (rawUnit.includes('?')) {
        const varied = withVariedQuestions(rawUnit, this.#usedFrames);
        this.#questionsRephrased += varied.rephrased;
        rawUnit = varied.text;
        for (const frame of questionFramesOf(rawUnit)) this.#usedFrames.add(frame);
      }
      if (this.#path !== null) {
        // An item left out of a numbered list leaves no hole in its numbers.
        const counted = inOrder(rawUnit, this.#lastItem);
        const begun = this.#lastItem > 0 || /(?:^|\n)\s*1[.)]\s/u.test(this.#raw.slice(0, this.#cursor));
        if (begun && counted.text !== rawUnit) {
          this.#rewritten = true;
          rawUnit = counted.text;
        }
        this.#lastItem = counted.last;
        // "Here's a message you can send:" waits for what it announces, and goes when that went.
        if (this.#announcement !== null) {
          const { text, end: at, question } = this.#announcement;
          this.#announcement = null;
          if (question === true) {
            this.#questionReleased = true;
            rawUnit = text + rawUnit;
          } else if (
            (this.#raw.slice(at, this.#cursor).trim() === '' &&
              !(
                /^[ \t]*\n[ \t]*\n/u.test(rawUnit) &&
                !OPENS_QUOTE.test(rawUnit) &&
                !LABELLED.test(rawUnit.trim()) &&
                // A letter or a template to fill in is what it announced.
                !/\[|\?|^\s*(?:hi|hello|hey|dear)\b/iu.test(rawUnit)
              )) ||
            isListUnit(rawUnit)
          )
            rawUnit = text + rawUnit;
          // "Here's what to do today:" with a paragraph after it, and no list: it announces nothing, and goes.
          else this.#leaveOut('contract', text);
        }
        if (
          /:[*_\s]*$/.test(rawUnit) &&
          !isListUnit(rawUnit) &&
          !isProtectedLine(rawUnit, this.#keepReferrals)
        ) {
          this.#announcement = { text: rawUnit, end };
          this.#cursor = end;
          continue;
        }
      }
      // A line of something else ends a held list or table before it is read: whether it goes is no part of the block.
      if (
        this.#quoteQueue !== null &&
        this.#queueKind !== 'quote' &&
        /^\s*\n/u.test(rawUnit) &&
        this.#kindOf(rawUnit, end) !== this.#queueKind
      ) {
        const left = this.#paragraphLeft;
        this.#settleQuote(units);
        if (this.#paragraphLeft && !left && !/^[ \t]*\n\s*\n/u.test(rawUnit)) rawUnit = `\n${rawUnit}`;
      }
      // What follows what the server said first starts a paragraph of its own.
      if (this.#leadShown && this.#nothingModel() && !/^\s*\n/.test(rawUnit))
        rawUnit = `${this.#options.spoken === true ? ' ' : '\n\n'}${rawUnit.trimStart()}`;
      else if (this.#paragraphLeft && this.#modelUnits > 0 && !/^\s*\n/.test(rawUnit))
        rawUnit = `${this.#options.spoken === true ? ' ' : '\n\n'}${rawUnit.trimStart()}`;
      this.#paragraphLeft = false;
      const unit = this.#process(rawUnit);
      this.#cursor = end;
      if (unit === 'identity' || unit === 'cross_venture') return this.#block(unit, units);
      if (unit === null) {
        if (this.#quoteQueue !== null) this.#quoteCut = true;
        // The step line of a whole reply comes last: read on for it, saying nothing more.
        if (this.#spokenFull && this.#whole === null) break;
        continue;
      }
      if (this.#leaks([this.#shown.slice(-CUMULATIVE_WINDOW_CHARS) + unit.text])) {
        return this.#block('cross_venture', units);
      }
      this.#accept(unit, units, this.#kindOf(rawUnit, end), !inQuote(this.#raw.slice(0, end)), rawUnit);
    }
    // A quote that never closed is shown as it stands, or not at all when part of it went; a list or a table ends here.
    if (this.#ended && this.#quoteQueue !== null) this.#settleQuote(units, this.#queueKind === 'quote');
    if (this.#ended || this.#full || this.spokenFull) {
      this.#finish(units);
      if (this.blocked !== null) return this.#block(this.blocked, units);
    }
    if (this.#ended && this.#lifeRemoved && this.#life !== null && !this.#lifeClosed) {
      // A made-up life went and nothing but thanks (or nothing) was released: the reply turns to the founder ("Thanks for
      // asking! How was yours?"), as the whole reply does once validated.
      this.#lifeClosed = true;
      const closing = lifeClosing(this.#lifeReleased, this.#life);
      const unit = closing === null ? null : this.#process(this.#nothingReleased() ? closing : ` ${closing}`);
      if (unit === 'identity' || unit === 'cross_venture') return this.#block(unit, units);
      if (unit !== null) this.#show(unit, units);
    }
    if (this.#ended && this.#nothingReleased()) {
      // The reply was only the greeting the opening line already gave, or only the previous reply again: a short
      // line instead. A reply that only signed off again keeps its sign-off, and a goodbye never gets a new question.
      const continues = this.#options.callerContinues === true;
      const repeated =
        this.#repeatsDropped > 0 && !continues
          ? repeatFallbackFor(
              this.#repeatedUnits.map((u) => u.trim()),
              this.#wrapsUp,
            )
          : undefined;
      const instead = this.#droppedGreeting
        ? REPEATED_GREETING_FALLBACK
        : this.#agendaDropped > 0 && !continues
          ? NEWS_FALLBACK
          : repeated === null
            ? (this.#repeatedUnits[0] ?? '').trim() || null
            : repeated !== undefined && this.#options.repeatFallback !== false
              ? repeated
              : null;
      const unit = instead === null ? null : this.#process(instead);
      if (unit !== null && typeof unit !== 'string') this.#show(unit, units);
    }
    return { units, blocked: null, fallback: null, cut: null };
  }

  /**
   * Whether a unit says an earlier reply again (`repeat`), asks one of its questions again (`reask`), or neither. A
   * question asked again, whole or only by the strict or settled reading (`reaskOf`), is a re-ask only where it may be
   * left out (`trailing`, worked out for a `#reaskCandidate`: the reply's trailing hand-back, or for one that comes back
   * whole the coach's own prose), as in `withoutRepeats`. A safety line, and on a flagged turn a referral, is never a
   * repeat (`isProtectedLine`).
   */
  #repeatOf(unit: string, before: string, trailing = false): 'repeat' | 'reask' | null {
    if (this.#previousGrams === null) return null;
    // Who decides is the server's to add: the path's own answer with a lawyer in it is no referral kept from being left out.
    const keep = this.#keepReferrals && (this.#contract?.referral ?? null) === null;
    if (isProtectedLine(unit, keep) || mayRepeat(unit, this.#contract)) return null;
    // On the path, a list is a draft or a template made better: an item of it is never left out of it.
    if (this.#path !== null && isListItem(unit)) return null;
    // The words they asked for are theirs to send: none of their sentences is left out for being said before.
    if (this.#path !== null && !this.#selfQuoted && (inQuote(before) || OPENS_QUOTE.test(unit))) return null;
    if (saysAgain(unit, this.#saidBefore)) return 'repeat';
    if (repeatsPrevious(unit, this.#previousGrams, { signOffs: !this.#signOffWelcome })) return 'repeat';
    // A question for someone else (in a quoted draft, a list of questions to send) is the founder's prep, never a
    // re-ask of them (`putToFounder`, `handBackCandidate`): `trailing` is set only for a re-ask candidate.
    return trailing && this.#reaskCandidate(unit, before) !== null ? 'reask' : null;
  }

  /**
   * How the unit (what the reply says after `before`) asks an earlier question again (`reaskOf`), when it may be left
   * out, or null: `handBack`, by any reading, as a candidate for the trailing hand-back (`handBackCandidate`), left out
   * only if only such questions follow it; `prose`, coming back whole, as a candidate in the coach's own prose
   * (`proseHandBackCandidate`), left out if only such questions follow it or what follows does not lean on it.
   */
  #reaskCandidate(
    unit: string,
    before: string,
  ): { readonly handBack: boolean; readonly prose: boolean } | null {
    if (this.#previousGrams === null || this.#previousQuestions.length === 0) return null;
    if (!/\?["'”’)\]*_]*\s*$/u.test(unit) || isProtectedLine(unit, this.#keepReferrals)) return null;
    const reask: ReaskReading | null = reaskOf(unit.trim(), this.#previousQuestions, {
      strict: this.#stuck,
      toFounder: putToFounder(before, unit),
    });
    if (reask === null) return null;
    const handBack = handBackCandidate(before, unit);
    const prose = reask === 'whole' && proseHandBackCandidate(before, unit);
    return handBack || prose ? { handBack, prose } : null;
  }

  /**
   * The next non-empty unit after `end` ('' when the stream ended without one), or null while it has not arrived.
   */
  #nextUnit(end: number, stable: string): string | null {
    let from = end;
    for (;;) {
      let next = findUnitEnd(this.#raw, from, this.#maxUnitChars);
      if (next === null) {
        if (!this.#ended) return null;
        next = this.#raw.length;
      }
      if (!this.#ended && stable.length < next) return null;
      const unit = this.#raw.slice(from, next);
      if (unit.trim() !== '') return unit;
      if (next >= this.#raw.length) return this.#ended ? '' : null;
      if (next <= from) return null;
      from = next;
    }
  }

  /**
   * Whether only questions put to the founder follow the unit that ends at `end`, to the end of the reply (true), or
   * anything else does (false); null while the next unit has not arrived and the stream has not ended. A question
   * followed by more than questions is never in the trailing hand-back: left out, it could take a hole out of a draft,
   * a list or a quotation.
   */
  #onlyQuestionsAfter(
    end: number,
    stable: string,
    candidate: (before: string, sentence: string) => boolean,
  ): boolean | null {
    let from = end;
    for (;;) {
      let next = findUnitEnd(this.#raw, from, this.#maxUnitChars);
      if (next === null) {
        if (!this.#ended) return null;
        next = this.#raw.length;
      }
      if (!this.#ended && stable.length < next) return null;
      const unit = this.#raw.slice(from, next);
      if (unit.trim() !== '' && !candidate(this.#raw.slice(0, from), unit)) return false;
      if (next >= this.#raw.length) return this.#ended ? true : null;
      if (next <= from) return null;
      from = next;
    }
  }

  /**
   * A unit as the reply contract and the support check let it through: its text, 'out' when it is left out (or held, for a
   * question), 'wait' while what follows a question has not arrived. A statement is never waited for.
   */
  #holdToContract(rawUnit: string, end: number, stable: string): { readonly unit: string } | 'out' | 'wait' {
    if (this.#whole !== null) return this.#holdWhole(rawUnit, this.#whole);
    if (/^[ \t]*\n\s*\n/u.test(rawUnit)) this.#rethinking = false;
    if (
      !isProtectedLine(rawUnit, this.#keepReferrals) &&
      (this.#rethinking || THINKS_ALOUD.test(rawUnit.trim()))
    ) {
      this.#rethinking = true;
      this.#leaveOut('contract', rawUnit);
      // "That leaves $408" of a working that went leans on nothing.
      this.#leanedOn = true;
      return 'out';
    }
    let unit = this.#contract === null ? rawUnit : contractUnit(rawUnit);
    const channel = this.#options.spoken === true ? 'voice' : 'text';
    if (unit === '') {
      this.#leaveOut('contract', rawUnit);
      return 'out';
    }
    if (unit !== rawUnit) this.#rewritten = true;
    // "That's the only way to know." of a sentence that went leans on nothing.
    if (
      this.#leanedOn &&
      leansBack(unit) &&
      !isProtectedLine(unit, this.#keepReferrals) &&
      !(this.#contract !== null && isServerText(unit, this.#contract, channel))
    ) {
      this.#leaveOut('contract', rawUnit);
      return 'out';
    }
    const inDropped = this.#leanedOn;
    this.#leanedOn = false;
    // Whole blocks of the model's own step talk: the one step line is the server's.
    const talk = this.#talk?.drops(rawUnit) === true;
    // On a social turn what follows the step it dropped is more of it ("Write down every answer…").
    if (this.#contract === null && this.#stepTalkLeft && !isProtectedLine(unit, this.#keepReferrals)) {
      this.#leaveOut('contract', rawUnit);
      return 'out';
    }
    if (talk && this.#contract === null && !this.#nothingModel()) this.#stepTalkLeft = true;
    if (
      talk &&
      !isProtectedLine(unit, this.#keepReferrals) &&
      // The program's own sentence stands, unless it goes on from one that went.
      !(!inDropped && this.#contract !== null && isServerText(rawUnit, this.#contract, channel))
    ) {
      this.#leaveOut('contract', rawUnit);
      // "That will tell you …" of a plan that went.
      this.#leanedOn = this.#contract !== null;
      return 'out';
    }
    if (
      !isProtectedLine(unit, this.#keepReferrals) &&
      !this.#quotedAt(rawUnit) &&
      !(this.#contract !== null && isServerText(unit, this.#contract, channel)) &&
      financialUnitIssue(unit, {
        known: `${this.#figures ?? ''}\n${this.#path?.said ?? ''}`,
        founderText: this.#options.founderText ?? '',
        ...(this.#path?.reading?.figures === undefined ? {} : { figures: this.#path.reading.figures }),
      }) !== null
    ) {
      this.#leaveOut('contract', rawUnit);
      this.#leanedOn = true;
      return 'out';
    }
    if (this.#contract !== null && !isProtectedLine(unit, this.#keepReferrals)) {
      const guidance = this.#contract;
      // A row of a table sets their own facts side by side: that is what it is for, never a restatement of them.
      const row = TABLE_ROW.test(unit);
      // Said above in this reply (or, asked for again in other words, in the same ones); a blank, a label of ours.
      if (
        saysAgain(unit, this.#saidSoFar()) ||
        (guidance.restate !== undefined &&
          saysAgain(unit, this.#saidBefore, this.#leadShown ? RESTATED_AGAIN : this.#sayAgainShare)) ||
        ((guidance.more ?? []).length > 0 && this.#ofMore(unit, guidance)) ||
        (guidance.rejected === true && this.#ofRejected(unit)) ||
        saysNothing(unit, guidance) ||
        (!row && echoesThem(unit, this.#options.founderText ?? '')) ||
        danglingLine(unit, this.#readSoFar(), guidance)
      ) {
        this.#leaveOut('contract', rawUnit);
        this.#leanedOn = true;
        return 'out';
      }
      if (
        !isServerText(unit, guidance, channel) &&
        emptyOrRuled(unit, guidance, this.#raw.slice(0, this.#cursor))
      ) {
        this.#leaveOut('contract', rawUnit);
        this.#leanedOn = !bareVerdict(unit);
        return 'out';
      }
      if (
        this.#leadShown &&
        (repeatsLead(unit, this.#leadStems) ||
          saysLeadAgain(unit, this.#lead) ||
          deniesChange(unit, this.#lead) ||
          (!row && this.#onlyRestates(unit)) ||
          onlyVerdict(unit) ||
          saidInLead(unit, this.#lead) ||
          announcesLead(unit, this.#lead) ||
          refusesUnderLead(unit, this.#leadStems) ||
          (!row && readsAgain(unit, guidance, this.#leadStems, this.#founderStems)))
      ) {
        // "This is under what lofts charge" of a sentence that went leans on nothing.
        this.#leanedOn = true;
        this.#leaveOut('contract', rawUnit);
        return 'out';
      }
      if (!isServerText(unit, guidance, channel)) {
        const read = methodUnit(unit, {
          before: this.#readSoFar(),
          ...(this.#options.founderText === undefined ? {} : { founderText: this.#options.founderText }),
        });
        if (read.findings.length > 0) {
          this.#methodEdits += 1;
          if (read.text.trim() === '') {
            this.#leaveOut('contract', rawUnit);
            this.#leanedOn = read.findings.some((f) => leansAfter(f));
            return 'out';
          }
          this.#contractEdits += 1;
          this.#rewritten = true;
          unit = read.text;
        }
      }
      // Who decides, said a second time in one reply; or decided by the reply itself.
      if (
        rulesOnIt(unit, guidance) ||
        meansNothing(unit, this.#readSoFar()) ||
        repeatsReferral(unit, this.#readSoFar(), guidance)
      ) {
        this.#leaveOut('contract', rawUnit);
        return 'out';
      }
      if (guidance.step !== null && /:[*_\s]*$/.test(unit)) {
        // "Here's what to do:" waits for what it announces: the model's own step list goes with it.
        const next = this.#nextUnit(end, stable);
        if (next === null) return 'wait';
        if (next === '' ? announcesSteps(unit) : this.#talkAfter(next)) {
          this.#leaveOut('contract', rawUnit);
          return 'out';
        }
      }
      const read = firstUnitVerdict(this.#raw.slice(0, this.#cursor), unit, guidance);
      // A question inside words to send or say stays where it is: held to the end, it would leave a hole in them.
      const verdict: typeof read =
        read.action === 'hold' && this.#quotedAt(rawUnit) ? { action: 'release' } : read;
      if (verdict.action === 'drop') {
        this.#leaveOut('contract', rawUnit);
        return 'out';
      }
      if (verdict.action === 'replace') {
        unit = verdict.text;
        this.#contractEdits += 1;
        this.#rewritten = true;
      }
      if (verdict.action === 'hold' && (guidance.askBack ?? '') !== '') {
        this.#leaveOut('contract', rawUnit);
        return 'out';
      }
      // A question is held to their facts where it is read: it is said after the rest of the checks.
      if (
        verdict.action === 'hold' &&
        ownFactsUnit(unit, guidance, { known: this.#figures ?? '' }).text === ''
      ) {
        this.#supportEdits += 1;
        this.#leaveOut('contract', rawUnit);
        return 'out';
      }
      // What they asked to hear again is said as it is, its question too.
      if (verdict.action === 'hold' && guidance.restate === undefined) {
        const next = this.#nothingReleased() ? '' : this.#nextUnit(end, stable);
        if (next === null) return 'wait';
        const follows = next.trim();
        const goesOn = /^or\b/iu.test(unit.trim()) && this.#heldQuestion !== null;
        if (follows === '' || /\?["'”’)\]*_]*$/u.test(follows)) {
          // The reply's last question, or the first unit of it: said after the help and the step.
          if (this.#heldQuestion !== null && !goesOn) this.#contractEdits += 1;
          this.#heldQuestion = goesOn ? `${this.#heldQuestion ?? ''}${unit}` : unit;
          this.#rewritten = true;
          return 'out';
        }
        if (this.#questionReleased) {
          this.#leaveOut('contract', rawUnit);
          return 'out';
        }
        // Asked after the help, unless more of the reply comes after it.
        this.#announcement = { text: unit, end, question: true };
        this.#rewritten = true;
        return 'out';
      }
      // On a call one question is asked, last: a list of them read out is nothing anyone can follow.
      if (this.#options.spoken === true && /\?\s*$/u.test(unit) && !this.#questionReleased) {
        const next = this.#nextUnit(end, stable);
        if (next === null) return 'wait';
        if (next === '' && this.#heldQuestion === null && /\byou(?:r|['’]\p{L}+)?\b/iu.test(unit)) {
          this.#heldQuestion = unit;
          this.#rewritten = true;
          return 'out';
        }
        this.#leaveOut('contract', rawUnit);
        return 'out';
      }
      // A typed answer is as long as it needs to be, and no longer.
      if (
        channel === 'text' &&
        !/\?["'”’)\]*_]*\s*$/u.test(unit) &&
        overTyped(
          unit,
          this.#modelWords + words(this.#heldBlock()),
          this.#modelText + this.#heldBlock(),
          guidance,
        )
      ) {
        this.#leaveOut('contract', rawUnit);
        this.#leanedOn = true;
        return 'out';
      }
      const told = bringWho(unit, guidance, this.#readSoFar().slice(-300));
      if (told !== unit) {
        this.#contractEdits += 1;
        this.#rewritten = true;
        unit = told;
      }
      if (this.#nothingModel() && !this.#leadShown) {
        // "It doesn't yet prove …" of a sentence that went.
        if (this.#methodEdits > 0 || this.#contractEdits > 0) {
          const said = anchored(unit);
          if (said !== unit) this.#rewritten = true;
          unit = said;
        }
        const picked = withPick(unit, guidance, this.#options.founderText ?? '');
        if (picked !== unit) this.#rewritten = true;
        unit = picked;
      }
      const undated = withoutDeadline(unit, guidance, this.#options.today);
      if (undated !== unit) {
        this.#contractEdits += 1;
        this.#rewritten = true;
        if (words(undated) < 3) {
          this.#keepDropped('contract', rawUnit);
          return 'out';
        }
        unit = undated;
      }
    }
    if (this.#support !== null && this.#question === null) {
      const out = supportUnit(unit, this.#support, {
        protect: carriesContract(unit, this.#contract),
        before: this.#shownSoFar().slice(-400),
        sum: this.#contract?.asksSum === true,
      });
      if (out.text === '') {
        this.#supportEdits += 1;
        this.#rewritten = true;
        this.#keepDropped('support', rawUnit);
        return 'out';
      }
      if (out.text !== unit) {
        this.#supportEdits += 1;
        this.#rewritten = true;
        this.#stats.citationsRemoved += out.keysDropped;
        unit = out.text;
      }
    }
    if (
      this.#contract !== null &&
      !isProtectedLine(unit, this.#keepReferrals) &&
      !isServerText(unit, this.#contract, channel)
    ) {
      const out = ownFactsUnit(unit, this.#contract, {
        known: this.#figures ?? '',
        before: this.#readSoFar().slice(-400),
      });
      if (out.findings.length > 0) {
        this.#supportEdits += 1;
        this.#rewritten = true;
      }
      if (out.text === '') {
        this.#leanedOn = true;
        this.#keepDropped('support', rawUnit);
        return 'out';
      }
      unit = out.text;
    }
    // A row of a table states no claim the support check reads, only figures: one nothing grounds takes the row (and its table).
    if (
      this.#contract !== null &&
      TABLE_ROW.test(unit) &&
      ungroundedFigures(unit, {
        known: `${this.#figures ?? ''}\n${this.#contract.said ?? ''}`,
        shownText: this.#readSoFar(),
        founder: this.#options.founderText ?? '',
      }).length > 0
    ) {
      this.#supportEdits += 1;
      this.#rewritten = true;
      this.#keepDropped('support', rawUnit);
      return 'out';
    }
    if (this.#terms !== null) {
      const told = withMeanings(unit, this.#terms, channel === 'voice');
      if (told !== unit) this.#rewritten = true;
      unit = told;
    }
    return { unit };
  }

  /** A unit with its sums worked out and checked (validators/sums.ts); '' when nothing of it may be said. */
  #withSums(rawUnit: string): string {
    if (rawUnit.trim() === '' || !mayHoldSum(rawUnit)) return rawUnit;
    const last = this.#summed;
    if (last?.at === this.#cursor && last.raw === rawUnit) return last.text;
    const text = this.#workOut(rawUnit);
    this.#summed = { at: this.#cursor, raw: rawUnit, text };
    return text;
  }

  /** A sum of the model's own, in words, beside the one the server opened with: gone before it is read as one. */
  #secondSum(rawUnit: string): boolean {
    return (
      this.#contract !== null &&
      !rawUnit.includes('[[') &&
      !isProtectedLine(rawUnit, this.#keepReferrals) &&
      !isServerText(rawUnit, this.#contract, this.#options.spoken === true ? 'voice' : 'text') &&
      besideTheSum(rawUnit, this.#contract, this.#figures ?? '')
    );
  }

  #workOut(rawUnit: string): string {
    const o = this.#options;
    this.#sums ??= new SumFacts(
      [
        this.#figures ?? '',
        o.founderText ?? '',
        this.#path === null ? '' : guidanceText(this.#path, o.today),
        this.#path?.said ?? '',
      ].join('\n'),
      [...(o.pastReplies ?? []), ...(o.earlierReplies ?? []), o.previousReply],
    );
    const facts = this.#sums;
    if (this.#secondSum(rawUnit)) {
      this.#supportEdits += 1;
      this.#rewritten = true;
      if (/^[ \t]*\n\s*\n/.test(rawUnit)) this.#paragraphLeft = true;
      this.#leanedOn = true;
      this.#keepDropped('support', rawUnit);
      return '';
    }
    const out = sumsUnit(rawUnit, facts, {
      spoken: o.spoken === true,
      protect:
        isProtectedLine(rawUnit, this.#keepReferrals) ||
        (this.#contract !== null &&
          isServerText(rawUnit, this.#contract, o.spoken === true ? 'voice' : 'text')),
      cut: withoutSpan,
    });
    // What sums came to, here and in the replies before, may be stated.
    const added = facts.rendered.slice(this.#sumsKnown);
    this.#sumsKnown = facts.rendered.length;
    if (added !== '') {
      if (this.#figures !== undefined) this.#figures += added;
      if (this.#support !== null) this.#support = supportWith(this.#support, added);
    }
    if (out.text === rawUnit) return rawUnit;
    this.#supportEdits += out.findings.includes('sum_dropped') ? 1 : 0;
    this.#rewritten = true;
    if (out.text === '') {
      if (/^[ \t]*\n\s*\n/.test(rawUnit)) this.#paragraphLeft = true;
      this.#leanedOn = this.#contract !== null;
      this.#keepDropped('support', rawUnit);
      return '';
    }
    return out.text;
  }

  /** Whether a unit is mostly made of the words of the reply they rejected. */
  #ofRejected(unit: string): boolean {
    const own = stemsOf(unit);
    return own.size >= 4 && coverage(own, stemsOf(this.#options.previousReply ?? '')) >= REJECTED_AGAIN;
  }

  /** Whether a unit is of the answer the conversation holds, when there is more to say of it. */
  #ofMore(unit: string, guidance: PromptGuidance): boolean {
    const channel = this.#options.spoken === true ? 'voice' : 'text';
    return (
      !isServerText(unit, guidance, channel) &&
      !mayRepeat(unit, guidance) &&
      saysAgain(unit, this.#saidBefore, MORE_AGAIN)
    );
  }

  /** Whether a unit only says their own message again, under what the server opened with. */
  #onlyRestates(unit: string): boolean {
    return restates(unit, this.#leadStems, this.#founderStems);
  }

  /** Whether the next unit is the model's own step talk (read on a copy of the block so far). */
  #talkAfter(next: string): boolean {
    return this.#contract !== null && new StepTalk(this.#contract).drops(next);
  }

  /** A unit the contract leaves out. */
  #leaveOut(reason: 'contract', unit: string): void {
    this.#cutBefore = true;
    if (/^[ \t]*\n\s*\n/.test(unit)) this.#paragraphLeft = true;
    this.#contractEdits += 1;
    this.#rewritten = true;
    this.#keepDropped(reason, unit);
  }

  /**
   * The end of the reply (the stream ended, or nothing more of it may be shown): what the contract is missing is said from
   * the path, then the one question held back. Once.
   */
  #finishContract(units: GateUnit[]): void {
    if (this.#contract === null || this.#contractDone) return;
    this.#contractDone = true;
    if (this.#announcement?.question === true) this.#heldQuestion ??= this.#announcement.text;
    else if (this.#announcement !== null) this.#leaveOut('contract', this.#announcement.text);
    this.#announcement = null;
    // All of it was the conversation again: what the path has not said yet stands in its place; with nothing of the kind, the
    // caller writes it anew, held to the contract in its turn.
    const repeatedAway =
      this.#nothingReleased() &&
      (this.#contract.more ?? []).length === 0 &&
      this.#contract.ask === null &&
      (this.#contract.fallback ?? null) === null &&
      this.#repeatsDropped + this.#agendaDropped > 0 &&
      this.#options.callerContinues === true;
    const budget = this.#options.replyBudget ?? null;
    if (repeatedAway || (budget !== null && budget.words < SHORT_BUDGET.words)) return;
    const voice = this.#options.spoken === true;
    const gap = voice ? ' ' : '\n\n';
    const onlyAsked = this.#nothingReleased();
    const tail = contractTail({
      released: this.#releasedText,
      answerWords: this.#answerWords,
      guidance: this.#contract,
      channel: voice ? 'voice' : 'text',
      wroteTemplate: this.#talk?.wroteTemplate === true,
      ...(this.#options.today === undefined ? {} : { today: this.#options.today }),
      ...(this.#options.founderText === undefined ? {} : { founderText: this.#options.founderText }),
    });
    for (const text of [tail.before, tail.step]) {
      if (text === '' || this.#blocked !== null) continue;
      this.#contractAppended = true;
      this.#rewritten = true;
      this.#sayWhole(text, gap, units);
    }
    // One question, last: the number the path lacks, else the model's own.
    const asked = (this.#contract.askBack ?? '').trim();
    const question = asked === '' ? this.#heldQuestion : asked;
    const fits =
      this.#options.spokenWordBudget === undefined ||
      this.#spokenWords + words(question ?? '') <= this.#options.spokenWordBudget;
    if (
      question !== null &&
      this.#blocked === null &&
      (asked !== '' ||
        (!this.#questionReleased &&
          !this.#spokenFull &&
          // A call that only asked gets the answer and the step in its place.
          !(voice && onlyAsked) &&
          fits &&
          this.#options.noQuestions !== true &&
          !danglingAsk(question, this.#contract) &&
          !needlessQuestion(question, this.#contract) &&
          !pointsNowhere(
            question,
            [this.#releasedText, this.#contract.said ?? '', this.#options.founderText ?? ''].join(' '),
          ) &&
          this.#repeatOf(question, this.#releasedText) === null))
    ) {
      this.#questionReleased = true;
      this.#sayWhole(
        question.trim(),
        tail.step === '' && tail.before === '' && /^\s*\S/.test(question) && asked === '' ? ' ' : gap,
        units,
      );
    }
  }

  /** The end of the reply: what it is missing is said (see {@link #finishContract}, {@link #finishWhole}). */
  #finish(units: GateUnit[]): void {
    if (this.#whole !== null) this.#finishWhole(units, this.#options.repairs === true);
    else this.#finishContract(units);
  }

  // A whole reply --------------------------------------------------------------------------------------------------

  /** Where the writer's step line starts, from the cursor on; null: not yet. */
  #nextLineAt(): number | null {
    if (this.#whole?.fit === undefined) return null;
    const { body, next } = splitNext(this.#raw.slice(this.#cursor));
    if (next === '') return null;
    // With nothing but space before it, it is what comes next.
    return body.trim() === '' ? this.#cursor : this.#cursor + body.length;
  }

  /** A unit of a whole reply: it stands, put right, or it is cut with why. */
  #holdWhole(rawUnit: string, guidance: PromptGuidance): { readonly unit: string } | 'out' {
    const channel = this.#options.spoken === true ? 'voice' : 'text';
    const out = (why: string, isFalse = true): 'out' => {
      if (/^[ \t]*\n\s*\n/.test(rawUnit)) this.#paragraphLeft = true;
      this.#rewritten = true;
      this.#contractEdits += 1;
      this.#cutBefore = true;
      this.#cuts.push({ text: rawUnit.trim(), why });
      this.#keepDropped('contract', rawUnit, why);
      this.#leanedOn = isFalse;
      if (FIGURE_CUTS.has(why) && /\d/u.test(rawUnit) && asksFigure(guidance)) this.#figureCut = true;
      return 'out';
    };
    const leaned = this.#leanedOn;
    this.#leanedOn = false;
    const protectedLine = isProtectedLine(rawUnit, this.#keepReferrals);
    if (/^[ \t]*\n\s*\n/u.test(rawUnit)) this.#rethinking = false;
    if (!protectedLine && (this.#rethinking || THINKS_ALOUD.test(rawUnit.trim()))) {
      this.#rethinking = true;
      return out('thinking');
    }
    // Words to send or say: nothing of them is cut but what is false (their facts) or unsafe, and then they are written again.
    if (this.#quotedAt(rawUnit)) {
      const read = wholeUnit(rawUnit, guidance, {
        said: [],
        before: this.#raw.slice(0, this.#cursor),
        today: this.#options.today,
      });
      if (read.cut === 'works' || read.cut === 'step_line') return out(read.cut);
      // Words for made-up work are never written for them.
      if (guidance.reading?.kind === 'integrity' && !protectedLine) {
        this.#quoteBroken = true;
        return out('made_up');
      }
      const held = protectedLine
        ? { text: rawUnit }
        : ownFactsUnit(rawUnit, guidance, {
            known: this.#figures ?? '',
            before: this.#readSoFar().slice(-400),
          });
      if (held.text === '') {
        this.#quoteBroken = true;
        return out('own_facts');
      }
      return { unit: rawUnit };
    }
    // What goes on from a sentence that was false goes with it.
    const dangles =
      (this.#nothingModel() &&
        this.#lead === '' &&
        this.#cuts.length > 0 &&
        POINTS_BACK.test(rawUnit.trim())) ||
      // "That $408 is what you kept" of a working said aloud and cut: its figure stood on nothing shown.
      (this.#cuts.at(-1)?.why === 'thinking' && POINTS_BACK.test(rawUnit.trim()) && /\d/u.test(rawUnit));
    if (!protectedLine && ((leaned && leansBack(rawUnit)) || dangles)) return out('leans');
    // One question to them at most: the first stands, any after it goes (words in quotes, a list or a table keep theirs).
    const asks =
      !protectedLine &&
      asksThem(rawUnit) &&
      this.#kindOf(rawUnit, this.#cursor) === null &&
      (this.#quoteQueue === null || this.#queueKind === 'quote');
    if (asks && this.#askedOne) return out('question', false);
    // A typed answer holds WHOLE_TYPED_WORDS of the writer's words (a table by its cells, a drawing by its labels): past
    // them the rest of its prose goes, a sentence at a time; a block already begun stays whole, and the last question stays.
    if (
      channel === 'text' &&
      !protectedLine &&
      guidance.reading?.words !== true &&
      guidance.restate === undefined &&
      guidance.draft !== true &&
      !/\?["'”’)\]*_]*\s*$/u.test(rawUnit) &&
      (this.#quoteQueue === null ||
        this.#queueKind === 'quote' ||
        // A sentence that goes on in a held item, on no line of its own, is of the block (lab, 2026-12-01).
        (this.#kindOf(rawUnit, this.#cursor) === null && /^\s*\n/u.test(rawUnit))) &&
      (this.#overLong ||
        this.#answerWords + words(this.#heldBlock().replace(/\|/gu, ' ')) + words(rawUnit) >
          WHOLE_TYPED_WORDS)
    ) {
      this.#overLong = true;
      return out('long', false);
    }
    const read = wholeUnit(rawUnit, guidance, {
      said: this.#saidSoFar(),
      before: this.#raw.slice(0, this.#cursor),
      today: this.#options.today,
      spoken: this.#options.spoken === true,
      cutBefore: this.#cutBefore,
    });
    if (read.cut !== null && !protectedLine)
      return out(read.cut, !['empty', 'said', 'step_line', 'flattery'].includes(read.cut));
    let unit = read.cut === null ? read.text : rawUnit;
    // The unit stands (wholeUnit read `cutBefore`): the one after it has a kept unit before it.
    this.#cutBefore = false;
    if (!protectedLine) {
      const fin = financialUnitIssue(unit, {
        known: `${this.#figures ?? ''}\n${guidance.said ?? ''}\n${(guidance.reading?.record ?? []).join('\n')}`,
        founderText: this.#options.founderText ?? '',
        ...(guidance.reading?.figures === undefined ? {} : { figures: guidance.reading.figures }),
      });
      if (fin !== null) return out(fin);
    }
    if (this.#support !== null) {
      const held = supportUnit(unit, this.#support, {
        before: this.#shownSoFar().slice(-400),
        sum: guidance.asksSum === true,
      });
      this.#stats.citationsRemoved += held.keysDropped;
      if (held.text === '') return out('support');
      unit = held.text;
    }
    if (!protectedLine) {
      const held = ownFactsUnit(unit, guidance, {
        known: this.#figures ?? '',
        before: this.#readSoFar().slice(-400),
      });
      if (held.text === '') return out('own_facts');
      unit = held.text;
    }
    // A figure nothing grounds (no number of theirs, and no arithmetic on what the reply shows): never said as theirs.
    if (
      !protectedLine &&
      ungroundedFigures(unit, {
        known: `${this.#figures ?? ''}\n${guidance.said ?? ''}`,
        shownText: this.#readSoFar(),
        founder: this.#options.founderText ?? '',
      }).length > 0
    )
      return out('support');
    if (this.#terms !== null) unit = withMeanings(unit, this.#terms, channel === 'voice');
    if (unit !== rawUnit) {
      this.#rewritten = true;
      this.#supportEdits += 1;
    }
    if (asks) this.#askedOne = true;
    return { unit };
  }

  /** Whether a unit is of words in quotes (to send or say); never in a reply that was only wrapped in quotation marks. */
  #quotedAt(rawUnit: string): boolean {
    return !this.#selfQuoted && (inQuote(this.#raw.slice(0, this.#cursor)) || OPENS_QUOTE.test(rawUnit));
  }

  /** A unit of words in quotes went: the rest of them goes with it. */
  #quoteLost(rawUnit: string, end: number, units: GateUnit[]): void {
    if (this.#path === null) return;
    const kind = this.#kindOf(rawUnit, this.#cursor);
    if (this.#quoteQueue !== null && this.#queueKind !== 'quote') {
      // A unit of another block, on a line of its own, ends the list or table held so far.
      if (kind !== this.#queueKind && /^\s*\n/u.test(rawUnit)) this.#settleQuote(units);
      else {
        this.#quoteCut = true;
        return;
      }
    }
    if (this.#quoteQueue === null && kind === null) return;
    if (this.#quoteQueue === null && kind !== null) this.#queueKind = kind;
    this.#quoteQueue ??= [];
    this.#quoteCut = true;
    if (this.#queueKind === 'quote' && !inQuote(this.#raw.slice(0, end))) this.#settleQuote(units);
  }

  /** What block a unit opens or belongs to: words in quotes, a table row, a list item; null: none. */
  #kindOf(rawUnit: string, at: number): 'quote' | 'list' | 'table' | null {
    if (this.#path === null) return null;
    if (!this.#selfQuoted && (inQuote(this.#raw.slice(0, Math.max(0, at))) || OPENS_QUOTE.test(rawUnit)))
      return 'quote';
    if (this.#options.spoken === true) return null;
    const last = rawUnit.slice(rawUnit.lastIndexOf('\n') + 1);
    if (/^\s*\|/u.test(rawUnit.trimStart()) || /^\s*\|/u.test(last)) return 'table';
    if (isListUnit(rawUnit.trimStart()) || isListUnit(last)) return 'list';
    return null;
  }

  /**
   * A fenced block at the cursor, once it has closed ('wait' until then): a drawing of the subset (one a reply, never on a
   * call) is shown whole as it is; another, or one whose labels hold a figure nobody gave, goes, its labels said as a
   * numbered list in its place; any other fence is its words. Null: no fence here.
   */
  #fenceAt(units: GateUnit[]): 'wait' | 'shown' | 'rewritten' | null {
    const rest = this.#raw.slice(this.#cursor);
    const open = /^(\s*)```[ \t]*([\w-]*)[ \t]*\n/u.exec(rest);
    if (open === null) return null;
    const close = /\n[ \t]*```[ \t]*(?=\n|$)/u.exec(rest.slice(open[0].length - 1));
    if (close === null && !this.#ended) return 'wait';
    const bodyEnd = close === null ? rest.length : open[0].length - 1 + close.index;
    const blockEnd = close === null ? rest.length : bodyEnd + close[0].length;
    const body = rest.slice(open[0].length, bodyEnd);
    const gap = (open[1] ?? '').includes('\n') || this.#shown !== '' ? '\n\n' : '';
    const replace = (text: string): 'rewritten' => {
      this.#raw = `${this.#raw.slice(0, this.#cursor)}${gap}${text}${this.#raw.slice(this.#cursor + blockEnd)}`;
      this.#rewritten = true;
      return 'rewritten';
    };
    if ((open[2] ?? '').toLowerCase() !== 'mermaid') return replace(body.trim());
    const read = readMermaid(body);
    const words = read.labels.join('. ');
    const guidance = this.#path;
    const grounded =
      guidance === null ||
      ungroundedFigures(words, {
        known: `${this.#figures ?? ''}\n${guidance.said ?? ''}`,
        shownText: this.#releasedText,
        founder: this.#options.founderText ?? '',
      }).length === 0;
    if (!grounded) {
      this.#keepDropped('contract', body, 'mermaid_figure');
      if (asksFigure(guidance)) this.#figureCut = true;
      return replace('');
    }
    if (!read.ok || this.#drawn || this.#options.spoken === true || this.#leaks([words]))
      return replace(labelsAsList(read.labels));
    if (this.#quoteQueue !== null) this.#settleQuote(units, this.#queueKind === 'quote');
    this.#drawn = true;
    this.#count({ text: `${gap}\`\`\`mermaid\n${body.trim()}\n\`\`\``, spoken: '' }, units);
    this.#cursor += blockEnd;
    return 'shown';
  }

  /** A unit of the writer's that stands: shown, or held with the words in quotes it belongs to until they close. */
  #accept(
    unit: GateUnit,
    units: GateUnit[],
    kind: 'quote' | 'list' | 'table' | null,
    closes: boolean,
    rawUnit: string,
  ): void {
    // A list or a table is held until a line of something else begins: then it is shown whole, or not at all.
    if (this.#quoteQueue !== null && this.#queueKind !== 'quote') {
      if (kind !== this.#queueKind && /^\s*\n/u.test(rawUnit)) {
        const left = this.#paragraphLeft;
        this.#settleQuote(units);
        // The line that ended a block that went starts the paragraph after it; the one after that goes on from it.
        if (this.#paragraphLeft && !left && /^\s*\n/u.test(unit.text)) {
          this.#paragraphLeft = false;
          if (!/^[ \t]*\n\s*\n/u.test(unit.text)) unit = { ...unit, text: `\n${unit.text}` };
        }
      } else {
        this.#quoteQueue.push(unit);
        return;
      }
    }
    if (kind === 'list' || kind === 'table') {
      this.#queueKind = kind;
      this.#quoteQueue = [unit];
      return;
    }
    if (kind === 'quote' || this.#quoteQueue !== null) {
      if (this.#quoteQueue === null) this.#queueKind = 'quote';
      (this.#quoteQueue ??= []).push(unit);
      // A quotation mark that never closes is no quote: what was held is shown as it stands.
      if (closes || this.#quoteQueue.length >= MOST_QUOTED_UNITS) this.#settleQuote(units, !closes);
      return;
    }
    this.#count(unit, units);
  }

  /** The words in quotes held so far: all of them shown, or none when one of them went (a draft is never shown with a hole). */
  #settleQuote(units: GateUnit[], open = false): void {
    const held = this.#quoteQueue ?? [];
    this.#quoteQueue = null;
    const cut = this.#quoteCut;
    this.#quoteCut = false;
    if (!cut || open) {
      for (const unit of held) this.#count(unit, units);
      return;
    }
    this.#rewritten = true;
    for (const unit of held) this.#keepDropped('contract', unit.text, this.#queueKind);
    if (this.#whole !== null && this.#queueKind === 'quote') this.#quoteBroken = true;
    if (this.#queueKind !== 'quote') this.#paragraphLeft = true;
  }

  /** What was released, with the list or table held so far: what follows reads it as the stored reply does. */
  #readSoFar(): string {
    return this.#releasedText + this.#heldBlock();
  }

  #shownSoFar(): string {
    return this.#shown + this.#heldBlock();
  }

  #saidSoFar(): readonly SaidSentence[] {
    const held = this.#heldBlock();
    return held === '' ? this.#saidHere : [...this.#saidHere, ...saidSentences(held)];
  }

  /** A list or table held whole so far: the reply's length counts it already, as the stored reply does. */
  #heldBlock(): string {
    return this.#quoteQueue === null || this.#queueKind === 'quote'
      ? ''
      : this.#quoteQueue.map((u) => u.text).join('');
  }

  #count(unit: GateUnit, units: GateUnit[]): void {
    this.#offer(unit, units);
    this.#released.units += 1;
    this.#released.words += words(unit.text);
    this.#modelUnits += 1;
    if (this.#path !== null) {
      this.#releasedText += unit.text;
      this.#modelText += unit.text;
      this.#modelWords += words(unit.text);
      this.#saidHere.push(...saidSentences(unit.text));
      // A drawing counts by its labels, a table by its cells.
      const said = /^\s*```mermaid/u.test(unit.text)
        ? mermaidWords(unit.text.replace(/^\s*```mermaid\n|\n```\s*$/gu, ''))
        : unit.text.replace(/\|/gu, ' ');
      if (!/\?["'”’)\]*_]*\s*$/u.test(unit.text))
        this.#answerWords += words(said.replace(/\[E\d+[^\]]*\]/g, ''));
    }
  }

  /** Shows a unit of the writer's, or keeps it until two sentences of a typed reply stand. */
  #offer(unit: GateUnit, units: GateUnit[]): void {
    if (
      this.#whole === null ||
      this.#flowing ||
      this.#options.spoken === true ||
      this.#options.repairs !== true
    ) {
      this.#show(unit, units);
      return;
    }
    this.#kept.push(unit);
    if (this.#enough(unit.text)) this.#flow(units);
  }

  /** Whether what the writer wrote so far is a reply. */
  #enough(unit = ''): boolean {
    const channel = this.#options.spoken === true ? 'voice' : 'text';
    return (
      this.#whole === null ||
      (!this.#quoteBroken &&
        !this.#figureCut &&
        // Words they asked for are shown once they are all there.
        !(this.#whole.reading?.words === true && inQuote(`${this.#modelText}${unit}`)) &&
        isWholeReply(`${this.#modelText}${unit}`, this.#whole, channel))
    );
  }

  #flow(units: GateUnit[]): void {
    this.#flowing = true;
    for (const unit of this.#kept) this.#show(unit, units);
    this.#kept = [];
  }

  /** The end of a whole reply: what it lacks is added, then the step; not a reply yet, it is written again first. */
  #finishWhole(units: GateUnit[], repairs: boolean): void {
    const guidance = this.#whole;
    if (guidance === null || this.#contractDone) return;
    if (this.#announcement !== null) {
      this.#cuts.push({ text: this.#announcement.text.trim(), why: 'leans' });
      this.#keepDropped('contract', this.#announcement.text, 'leans');
      this.#announcement = null;
    }
    const voice = this.#options.spoken === true;
    const channel = voice ? 'voice' : 'text';
    const whole = this.#enough();
    if (!whole && repairs && this.#blocked === null) {
      this.#repairDue = true;
      return;
    }
    this.#contractDone = true;
    this.#flow(units);
    if (!whole && this.#figureCut && (guidance.calc ?? []).length === 0)
      this.#addWhole(NO_GUESS[channel], units);
    if (!whole) this.#addWhole(composedWhole(guidance, channel, this.#releasedText), units);
    // A reply that came whole without its step line, or with one that cannot be kept (too long, two things at once): it
    // stands, and its step is asked for once more (else the step they were on stays, whatever they just reported: lab,
    // 2026-12-01).
    const unfit =
      this.#nextRaw === ''
        ? null
        : checkStep(this.#nextRaw, guidance, {
            founderText: this.#options.founderText ?? '',
            known: `${this.#figures ?? ''}\n${guidance.said ?? ''}`,
          }).reason;
    if (
      whole &&
      (this.#nextRaw === '' || unfit !== null) &&
      this.#options.asksStep === true &&
      guidance.fit !== undefined &&
      guidance.fit.keeps !== true &&
      this.#blocked === null
    ) {
      this.#stepDue = true;
      this.#stepUnfit = unfit;
      return;
    }
    this.#finishTail(guidance, units);
  }

  /** Adds a whole text of the server's after the reply. */
  #addWhole(text: string, units: GateUnit[]): void {
    if (text.trim() === '' || this.#blocked !== null) return;
    this.#contractAppended = true;
    this.#rewritten = true;
    this.#sayWhole(text, this.#options.spoken === true ? ' ' : '\n\n', units);
  }

  /** What the reply lacks (what the record denies, who decides), then its step. */
  #finishTail(guidance: PromptGuidance, units: GateUnit[]): void {
    const channel = this.#options.spoken === true ? 'voice' : 'text';
    if (this.#nextRaw !== '') this.#rewritten = true;
    const checked = checkStep(this.#nextRaw, guidance, {
      founderText: this.#options.founderText ?? '',
      known: `${this.#figures ?? ''}\n${guidance.said ?? ''}`,
    });
    // The step they are on, asked about again with no news, stands as stored: the line shown is the stored one.
    this.#step =
      guidance.fit?.keeps === true && checked.fitted !== null && guidance.fit.open !== null
        ? { fitted: 'same', reason: checked.reason }
        : checked;
    const add = (text: string): void => {
      this.#addWhole(text, units);
    };
    const lead = this.#leadShown ? '' : leadText(guidance, channel);
    for (const text of missingOf([lead, this.#releasedText].join(' ').trim(), guidance, channel)) add(text);
    add(sayStep(withFitted(guidance, this.#step.fitted, this.#options.today), channel, this.#options.today));
  }

  /** Releases a whole text of the server's, or a held question, after what was released. */
  #sayWhole(text: string, gap: string, units: GateUnit[]): void {
    this.#serverUnit = true;
    const unit = this.#process(this.#nothingReleased() ? text : `${gap}${text}`);
    this.#serverUnit = false;
    if (unit === 'identity' || unit === 'cross_venture') {
      this.#blocked = unit;
      return;
    }
    if (unit === null) return;
    if (this.#leaks([this.#shown.slice(-CUMULATIVE_WINDOW_CHARS) + unit.text])) {
      this.#blocked = 'cross_venture';
      return;
    }
    this.#show(unit, units);
    this.#released.units += 1;
    this.#released.words += words(unit.text);
    this.#releasedText += unit.text;
    this.#saidHere.push(...saidSentences(unit.text));
  }

  /** Ends the reply where an earlier reply would have been said again (`GateCutReason` `repeat`). */
  #cutForRepeat(units: GateUnit[]): GateResult {
    this.#cut = 'repeat';
    return { units, blocked: null, fallback: null, cut: this.#cut };
  }

  /** Shows a checked unit, or withholds it from the preview (still said on a call). */
  #show(shown: GateUnit, units: GateUnit[]): void {
    // What was left of a sentence that went ("Hey Maya. ") never trails the line before a paragraph; a line break of two
    // spaces stays.
    const unit = /^[ \t]+\n[ \t]*\n/u.test(shown.text)
      ? { ...shown, text: shown.text.replace(/^[ \t]+/u, '') }
      : shown;
    if (!this.#withholding && this.#formsRemovedMarkdown(unit.text)) this.#withholding = true;
    if (this.#withholding) {
      this.#stats.withheld += 1;
      if (unit.spoken !== '') units.push({ text: '', spoken: unit.spoken });
      return;
    }
    this.#shown += unit.text;
    this.#stats.units += 1;
    units.push(unit);
  }

  /** The founder's names a greeting may carry ("Hi Maya"). */
  get #greetingNames(): string[] {
    return [this.#options.founderName ?? '', ...(this.#options.addressees ?? [])].filter(
      (n) => n.trim() !== '',
    );
  }

  /**
   * Whether the shown text followed by `text` contains Markdown the subset removes (built across units). Units
   * never end inside a link, image or tag, so such a construct can only open in the recent shown text: the
   * check reads a bounded tail of it. A construct the tail cuts in two can only withhold the preview.
   *
   * Every construct the subset removes ends in a letter (a tag or script name, a scheme), `>`, `)`, `]` or
   * `:`. A unit with none of them (". ", "?!") cannot complete one, so the shown text is not read again for it.
   */
  #formsRemovedMarkdown(text: string): boolean {
    if (!/[\p{L}<>)\]:]/u.test(text)) return false;
    const joined = sanitizeMarkdown(this.#shown.slice(-MARKDOWN_WINDOW_CHARS) + text);
    return joined.htmlRemoved + joined.unsafeLinksRemoved + joined.imagesRemoved > 0;
  }

  #block(reason: GateBlockReason, units: GateUnit[]): GateResult {
    this.#blocked = reason;
    return { units, blocked: reason, fallback: null, cut: null };
  }

  #process(raw: string): GateUnit | GateBlockReason | null {
    const core = raw.trimStart();
    const lead =
      this.#shown === '' && this.#kept.length === 0 && (this.#quoteQueue?.length ?? 0) === 0
        ? ''
        : raw.slice(0, raw.length - core.length).replace(/\n{3,}/g, '\n\n');
    const md = sanitizeMarkdown(core);
    this.#stats.markdownRemovals += md.htmlRemoved + md.unsafeLinksRemoved + md.imagesRemoved;
    let text = md.text;
    const keys = this.#keys;
    if (keys !== null) {
      text = text.replace(CITATION, (whole, list: string) => {
        const ids = list.split(/[,;]/).map(normalizeKey);
        const kept = ids.filter((id) => keys.has(id));
        this.#stats.citationsRemoved += ids.length - kept.length;
        if (kept.length === ids.length) return whole;
        if (kept.length === 0) return '';
        return `${whole.startsWith(' ') ? ' ' : ''}[${[...new Set(kept)].join(', ')}]`;
      });
    }
    // "Will they pay? [E2]." without its key leaves a full stop alone.
    if (text !== md.text && /^[\s.…]*$/u.test(text)) return null;
    const answers = this.#opening ? this.#question : null;
    // A unit that is only a preface answers nothing yet ("Ha, fair question! " then "No, I'm…"): the next one is read
    // as the answer too.
    this.#answerLead = answers === null ? '' : `${this.#answerLead}${text}`;
    this.#opening = answers !== null && isAnswerPreface(this.#answerLead);
    // What was released before this unit, with the space or blank line between ("Reply with this:\n\nHi Sam,\n\n"):
    // a life in a draft the founder will send is theirs.
    const before = `${this.#releasedTail}${lead === '' ? ' ' : lead}`;
    const identity = rewriteIdentity(text, {
      ...this.#identity,
      ...this.#disclaimers,
      answers,
      // What the founder will send or say may have begun in an earlier unit ("Here's a line to say:").
      lifeBefore: before,
    });
    if (identity.findings.some((f) => this.#blockOn.has(f.kind))) return 'identity';
    this.#stats.identityRewrites += identity.findings.length;
    if (this.#life !== null && identity.findings.some((f) => f.rule === 'personal_life'))
      this.#lifeRemoved = true;
    text = identity.text.trim();
    if (text === '') {
      this.#afterDroppedDisclaimer = identity.findings.length > 0 && identity.findings.every(isStyleFinding);
      return null;
    }
    // After a made-up life went, while the reply said at most thanks: "You?" is said in full ("Thanks for asking! How
    // was yours?"), as the whole reply reads once validated.
    if (this.#lifeRemoved && this.#life !== null) {
      text = lifeUnitAfterRemoval(this.#lifeReleased, text, this.#life);
      // It only leaned on the life that went ("Anyway — enough about me."): nothing to show or say.
      if (text === '') return null;
    }
    if (this.#afterDroppedDisclaimer) {
      this.#afterDroppedDisclaimer = false;
      text = withoutLeaningConnector(text);
    }
    // A connective that went on from the writer's unit right before this one, which was left out ("Then ask…" after a
    // question the call does not ask): what follows it stands on its own. Never a server unit, a list item, a template's
    // line, a protected line or a line of a letter written for them.
    if (this.#cutBefore && !this.#serverUnit) {
      this.#cutBefore = false;
      if (
        !isListUnit(text) &&
        !isProtectedLine(text, this.#keepReferrals) &&
        !isTemplateLine(text, this.#options.guidance) &&
        !letterOpen(before)
      )
        text = withoutConnective(text);
    }
    const split = this.#splitClaim(this.#tail, lead === '' ? ' ' : lead, text, this.#identity);
    if (split === null) return 'identity';
    text = split;
    const spoken = this.#speak(text, before);
    if ('blocked' in spoken) return spoken.blocked;
    // On a call, a sentence that cannot be said whole is not shown either: the transcript is what was said.
    if (this.#spokenFull && !this.#serverUnit) return null;
    this.#tail = identityTail(text);
    if (!this.#identified && identifiesHonestly(text, this.#identity)) this.#identified = true;
    this.#releasedTail = `${before}${text}`.slice(-DRAFT_SCAN_CHARS);
    if (this.#life !== null) {
      // Only the reply's start matters here (whether it is all thanks), so it stays short.
      if (this.#lifeReleased.length < LIFE_RELEASED_CHARS)
        this.#lifeReleased = `${this.#lifeReleased} ${text}`.slice(0, LIFE_RELEASED_CHARS);
    }
    return { text: `${lead}${text}`, spoken: spoken.said };
  }

  /**
   * The unit as released after `tail` (the end of the previous unit): itself, null when the two together
   * make a blocking claim neither makes alone, or the disclosure sentence when they make another one. A unit
   * without letters cannot complete a claim (every rule needs a name or a word), so it is not read again.
   */
  #splitClaim(tail: string, gap: string, unit: string, options: IdentityCheckOptions): string | null {
    if (tail === '' || !/\p{L}/u.test(unit)) return unit;
    // A disclaimer is judged within its own sentence (the unit itself, above); the whole answer is checked again.
    const added = identityFindingsAdded(tail, `${tail}${gap}${unit}`, options).filter(
      (f) => !isStyleFinding(f),
    );
    if (added.length === 0) return unit;
    if (added.some((f) => this.#blockOn.has(f.kind))) return null;
    this.#stats.identityRewrites += added.length;
    const gravest = added.reduce((a: IdentityFinding, b) => (GRAVITY[b.kind] < GRAVITY[a.kind] ? b : a));
    return identityReplacementFor(gravest.kind, options);
  }

  /** How a unit's volunteered disclaimers are rewritten out (one sentence of a reply that keeps its honest answer). */
  get #disclaimers(): {
    disclaimers: 'unit';
    identityAsked: boolean;
    identified: boolean;
    introduced: boolean;
    founderText?: string;
    lifeAfterOpening: boolean;
  } {
    return {
      disclaimers: 'unit',
      identityAsked: this.#question !== null,
      identified: this.#identified,
      introduced: this.#options.introduced === true,
      // The founder's question about the coach's own life: a unit's made-up life goes before it is shown or said (evals
      // MX-0032). Only the unit's own rewrite reads it (a life is read within its sentence), never `#splitClaim`'s.
      ...(this.#life === null ? {} : { founderText: this.#options.founderText }),
      // As the whole reply reads once its made-up lives are out: a bare answer opens it after nothing but thanks.
      lifeAfterOpening: this.#life !== null && !isOnlyThanks(this.#lifeReleased),
    };
  }

  /** Who a unit may narrate by name (meta-narration). */
  get #names(): NarrationNames {
    return { founder: this.#options.founderName ?? null, people: this.#options.addressees ?? [] };
  }

  get #identity(): IdentityCheckOptions {
    const o = this.#options;
    return {
      personaName: o.personaName,
      ...(o.eirNames ? { eirNames: o.eirNames } : {}),
      ...(o.personaEirName !== undefined ? { personaEirName: o.personaEirName } : {}),
      ...(o.mentor === true ? { mentor: true } : {}),
      ...(o.addressees ? { addressees: o.addressees } : {}),
    };
  }

  /**
   * The unit's spoken form within the word budget, or why it cannot be said: heard on a call, it speaks as
   * the EIR, or it says another venture's name or canary (read after a bounded tail of what was said before,
   * where Markdown, links and citations no longer split a word).
   */
  #speak(text: string, before: string): { said: string } | { blocked: GateBlockReason } {
    const budget =
      this.#options.spokenWordBudget === undefined || this.#path === null
        ? this.#options.spokenWordBudget
        : Math.min(this.#options.spokenWordBudget, SPOKEN_REPLY_WORDS);
    let speakable = toSpeakable(text);
    if (this.#options.spoken === true && speakable !== '') {
      // Heard, not read: the spoken form is checked as speech before it is said, alone and after the end of
      // the unit said before it.
      const options = { ...this.#identity, spoken: true };
      const heard = rewriteIdentity(speakable, {
        ...options,
        ...this.#disclaimers,
        lifeBefore: before,
      });
      if (heard.findings.some((f) => this.#blockOn.has(f.kind))) return { blocked: 'identity' };
      this.#stats.identityRewrites += heard.findings.length;
      speakable = heard.text.trim();
      if (speakable !== '') {
        const split = this.#splitClaim(this.#spokenTail, ' ', speakable, options);
        if (split === null) return { blocked: 'identity' };
        speakable = split;
        this.#spokenTail = identityTail(speakable);
        const said = `${this.#said.slice(-CUMULATIVE_WINDOW_CHARS)} ${speakable}`;
        if (this.#leaks([said])) return { blocked: 'cross_venture' };
        this.#said = said.slice(-CUMULATIVE_WINDOW_CHARS);
      }
    }
    if (budget === undefined || speakable === '') return { said: speakable };
    if (this.#serverUnit) {
      this.#spokenWords += words(speakable);
      return { said: speakable };
    }
    // The step's words are kept free until it was said.
    const reserve = spokenReserve(this.#path, `${this.#releasedText} ${text}`, this.#options.today);
    const left = budget - this.#spokenWords - Math.min(reserve, Math.floor((budget * 2) / 3));
    const n = words(speakable);
    // On the path the server answers in place of a first sentence nobody can follow: none is ever cut.
    const first = this.#spokenWords === 0;
    const tooLong =
      this.#path === null ? n > left && !first : n > left && !(first && n <= SPOKEN_FIRST_WORDS);
    if (this.#spokenFull || (left <= 0 && !(first && this.#path !== null)) || tooLong) {
      // A sentence is said whole or not at all once something was said; only a first sentence longer than the whole
      // budget is cut (else the call would say nothing).
      this.#spokenFull = true;
      return { said: '' };
    }
    const clamped = n > left && this.#path === null ? clampWords(speakable, left).text : speakable;
    this.#spokenWords += words(clamped);
    return { said: clamped };
  }
}
