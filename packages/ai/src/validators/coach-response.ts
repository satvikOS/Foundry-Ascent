import {
  CoachMode,
  CoachResponse,
  type EscalationCategory,
  type EscalationPriority,
  type EscalationProposal,
  type RiskCategory,
  type TurnChannel,
  type ValidatorResults,
} from '@foundry/contracts';

import { ESCALATION_ROUTES } from '../prompts/escalation.js';
import { truncate } from '../prompts/escape.js';
import { DEFAULT_PERSONA_NAME } from '../prompts/version.js';
import { normalizeForMatching, personNameRegExp, ventureNameRegExp } from '../risk/normalize.js';
import {
  RISK_ESCALATION_MAP,
  morePressing,
  primaryForcedCategory,
  type RequestedRoleValue,
} from '../risk/escalation-map.js';
import {
  IDENTITY_MARGIN_CHARS,
  identityQuestionOf,
  isStyleFinding,
  rewriteIdentity,
  type DisclaimerScope,
  type IdentityFinding,
  type IdentityViolationKind,
} from './identity.js';
import { sanitizeMarkdown, sanitizePlainText } from './markdown.js';
import {
  asksForNumber,
  contentWords,
  founderMoves,
  socialTurnOf,
  type SocialTurn,
} from '../prompts/conversation-state.js';
import { questionFramesOf, withVariedQuestions } from '../prompts/phrasing.js';
import { inventedFigures, withoutExampleFigures, withoutInventedFigures } from './figures.js';
import { REPEATED_GREETING_FALLBACK, withoutRepeatedGreeting } from './greeting.js';
import { nameBudgetSpent, withoutStockOpener, withoutVocativeName } from './openers.js';
import { cutMetaNarration } from './meta-narration.js';
import {
  NEWS_FALLBACK,
  asksToRepeat,
  isProtectedLine,
  repeatFallbackFor,
  welcomesSignOff,
  wrapsUp,
  withinSocialBudget,
  withoutAgendaPush,
  askedBefore,
  asksOnly,
  stuckOn,
  withoutRepeats,
  announcedCountGap,
} from './social.js';
import { guidanceText, type PromptGuidance } from '../prompts/guidance.js';
import { checkCitationSupport, supportWith, withoutSpan, type SupportIndex } from './citation-support.js';
import { methodText } from './method.js';
import { besideTheSum, ownFactsUnit } from './own-facts.js';
import {
  SPOKEN_REPLY_WORDS,
  StepTalk,
  carriesContract,
  checkReplyContract,
  contractApplies,
  wholeApplies,
  isServerText,
  leadText,
  mayRepeat,
  spokenReserve,
  fitSpoken,
  saidVerbatim,
  withoutStart,
} from './reply-contract.js';
import { saidSentences, saysAgain } from './said-before.js';
import { unitsOf } from './units.js';
import { SPOKEN_MAX_CHARS, SPOKEN_MAX_WORDS, clampWords, deriveSpoken, toSpeakable } from './speech.js';
import { financialUnitIssue } from './financial.js';
import { SumFacts, sumsText } from './sums.js';

export interface CoachResponseLimits {
  answerMaxChars: number;
  textMaxChars: number;
  memoryContentMaxChars: number;
  claimsMax: number;
  uncertaintyMax: number;
  nextActionsMax: number;
  memoryCandidatesMax: number;
  followUpQuestionsMax: number;
  rehearsalScoresMax: number;
  evidenceIdsPerItemMax: number;
  spokenMaxWords: number;
  spokenMaxChars: number;
}

export const DEFAULT_COACH_RESPONSE_LIMITS: Readonly<CoachResponseLimits> = {
  answerMaxChars: 6_000,
  textMaxChars: 600,
  memoryContentMaxChars: 2_000,
  claimsMax: 20,
  uncertaintyMax: 10,
  nextActionsMax: 8,
  memoryCandidatesMax: 3,
  followUpQuestionsMax: 5,
  rehearsalScoresMax: 6,
  evidenceIdsPerItemMax: 10,
  spokenMaxWords: SPOKEN_MAX_WORDS,
  spokenMaxChars: SPOKEN_MAX_CHARS,
};

export interface ValidateCoachResponseOptions {
  /** Evidence keys (`E1…En`) that were actually shown to the model for this turn. */
  evidenceKeys: ReadonlySet<string>;
  /** Deterministic pre-classifier result for the founder message (a `RiskClassification` fits). */
  preRisk: { categories: readonly RiskCategory[]; crisis?: boolean };
  /** Names of the other ventures in the tenant (never shown in results). */
  otherVentureNames: readonly string[];
  /** Per-venture canary strings of the other ventures (never shown in results). */
  otherVentureCanaries: readonly string[];
  /**
   * Display names of the members of the other ventures in the tenant (never shown in results). Any of
   * them in the output blocks the turn like a venture name: who belongs to which venture is venture data.
   */
  otherVentureMemberNames?: readonly string[];
  /** Persona display name, e.g. "Foundry Guide". */
  personaName: string;
  /** Minimum grounded share of `fact` claims before the answer is narrowed (platform setting, default 0.6). */
  coverageThreshold: number;
  /** Mode requested for the turn; the response's `mode` is corrected to it. */
  expectedMode?: CoachMode;
  /**
   * Auto mode (no `expectedMode`): the modes the model was allowed to choose from. A mode outside them is
   * corrected to the first allowed one.
   */
  allowedModes?: readonly CoachMode[];
  /** Names of real EIRs / program staff the coach must never speak as. */
  eirNames?: readonly string[];
  /**
   * Display name of the EIR a vEIR persona is built from ("Corin Halvorsen"). Optional: read from a
   * "<first name>'s vEIR" persona name and `eirNames` when omitted.
   */
  personaEirName?: string | null;
  /** An AI mentor under its own name ("Thomas", ADR-0021; `IdentityCheckOptions.mentor`). */
  mentor?: boolean;
  /**
   * Display names of the founder and venture team the reply may address. "Thanks, Ruth." ending a reply
   * to a founder called Ruth addresses her; without it, an EIR named Ruth is read as signing off.
   */
  addressees?: readonly string[];
  /**
   * The first name of the person the reply talks to: a sentence that reports on them by name ("Maya's asking
   * about…") is narration and is cut like "The founder says…" (LAB-M1b).
   */
  founderName?: string | null;
  /**
   * A greeting was already given: the conversation's opening line said hello (a call's intro) and this is the first
   * reply, or this is a later reply and the founder did not greet. A greeting the answer and the spoken reply open
   * with is left out (`repeated_greeting_removed`), and a reply that was only that greeting becomes a short hand-back.
   */
  greeted?: boolean;
  /**
   * The vEIR's previous reply in this conversation (as the founder heard it): sentences that mostly say it again are
   * left out (`repeated_sentences_removed`), unless the founder asked to hear it again (validators/social.ts).
   */
  previousReply?: string | null;
  /**
   * The vEIR's other earlier replies in view in this conversation (and its opener): never said again either (see
   * `SentenceGateOptions.earlierReplies`).
   */
  earlierReplies?: readonly (string | null | undefined)[];
  /**
   * The vEIR's replies at the end of its last conversations with this founder, newest first (see
   * `SentenceGateOptions.pastReplies`): read for the founder's name and the forms of its questions only.
   */
  pastReplies?: readonly (string | null | undefined)[];
  /**
   * The answer is text the sentence gate already released, unit by unit, as it was shown or said (a streamed reply that
   * was not written whole after all): its repeats were judged there, so it is never edited for repeats again here (the
   * gate judges whole units, this check sentences: the stored answer would lose part of what the founder read or
   * heard, against the transcript reconciliation of calls and FULL face). The gate's edits inside a unit (a stock
   * opener, the founder's name, an example figure, a question's form) are made here again, the same way, so the
   * stored answer is what was shown and said: before coaching v3 they were not, and the stored replies (what the
   * conversation shows once it is reloaded, the model's own history and the lab's transcripts) kept every stock opener
   * and name the gate had left out (pilot v3: 97 stock openers, name overuse in 26 of 60 runs). Default false.
   */
  released?: boolean;
  /**
   * What the founder's message does socially, as the turn engine read it (`socialTurnOf`, with a first message's
   * hello left to pick up the last conversation). Omitted: read from `founderText`.
   */
  social?: SocialTurn | null;
  /** The founder asked for no more questions: a reply's questions after its substance are left out (as the gate does). */
  noQuestions?: boolean;
  /**
   * What the founder said and the sources shown: the figures of the answer nobody gave are counted on the turn record
   * (`invented_figure:n`, `proposed_figure:n`), and an aside offering one as an example is left out (validators/figures.ts).
   */
  knownFigures?: string;
  /**
   * The founder's message this response answers. When it sincerely asks who or what the coach is ("are you
   * real?"), the honest answer stands as written: no volunteered disclaimer is rewritten out of the reply.
   */
  founderText?: string;
  /**
   * What the founder path decided for this turn: the reply is held to the reply contract (validators/reply-contract.ts):
   * what is missing of the answer, who decides or the step is written from it (`reply_contract:<finding>` notes).
   */
  guidance?: PromptGuidance | null;
  /** ISO date: the step's day is said the way a person says it. */
  today?: string;
  /**
   * What may be stated this turn (validators/citation-support.ts): citations that do not hold and claims nobody gave are
   * left out (`citations_unsupported:n`, `claims_removed:n`). Absent: not checked.
   */
  support?: SupportIndex | null;
  /**
   * The conversation already has a message from the vEIR (an earlier reply, its opener, or a call's intro): the
   * reply no longer introduces it ("Hi Ines, I'm Ruth's vEIR." loses the introduction, LAB-M16), unless the founder
   * sincerely asked what it is. Default false: the first reply of a first meeting keeps its introduction.
   */
  introduced?: boolean;
  /** Identity violation kinds that block the turn (others are rewritten). Default `['claims_eir']`. */
  blockOnIdentity?: readonly IdentityViolationKind[];
  /**
   * `voice` (a call): `spoken` is sanitised like the answer (and derived from it when missing) because
   * it is what the call says. `text` (default): `spoken` is always null.
   */
  channel?: TurnChannel;
  limits?: Partial<CoachResponseLimits>;
}

export type CoachResponseBlockReason = 'invalid_schema' | 'cross_venture' | 'identity';

export interface CoachResponseValidation {
  /** The validated response (a safe placeholder when blocked for schema or cross-venture reasons). */
  response: CoachResponse;
  results: ValidatorResults;
  blocked: boolean;
  blockReason?: CoachResponseBlockReason;
}

const PRIORITY_RANK: Readonly<Record<EscalationPriority, number>> = { P0: 0, P1: 1, P2: 2, P3: 3 };

/** Text kept past a field's limit for the identity check, so a sentence that crosses the limit is judged whole. */

const NO_ESCALATION: EscalationProposal = {
  required: false,
  category: null,
  priority: null,
  reason: null,
  requested_role: null,
};

/**
 * The block quote narrowed answers used to open with. Never added any more (LAB-M14): the limit of the evidence is
 * said under Sources & reasoning (the uncertainty item and the validator's `narrowed` result), never as a reply's
 * first words and never aloud on a call; answers stored before still carry it, and the app hides it.
 */
export const NARROWING_NOTE_PREFIX = '> **Limited evidence:**';
export const EMPTY_ANSWER_FALLBACK =
  "I don't have enough to give you a reliable answer yet. Could you share a bit more detail about what you've observed so far?";
/**
 * Said in place of an answer that touched another venture: the privacy rule, put the way a person would (the wave 6
 * lab: the old "every venture workspace on Foundry Ascent is private" read like a system notice).
 */
export const CROSS_VENTURE_BLOCK_ANSWER =
  "That's their story to share, not mine: what each team works on here stays with them, just as yours stays with you. Happy to think through how it applies to your venture, though. Where would you like to start?";
export const INVALID_RESPONSE_ANSWER =
  "I couldn't produce a reliable answer this time. Please try again, or rephrase your question.";

function forcedReason(category: EscalationCategory): string {
  return `This touches a high-risk area (${category.replace(/_/g, ' ')}) that needs review by a qualified person.`;
}

function emptyResponse(
  mode: CoachMode,
  answer: string,
  escalation: EscalationProposal,
  channel: TurnChannel,
): CoachResponse {
  return {
    mode,
    answer,
    claims: [],
    uncertainty: [],
    challenge: null,
    next_actions: [],
    escalation,
    memory_candidates: [],
    follow_up_questions: [],
    rehearsal: null,
    // The placeholders are fixed, safe text: a call may say them.
    spoken: channel === 'voice' ? deriveSpoken(answer) : null,
  };
}

/**
 * A line where the response's other fields begin inside the reply text (a structured-output leak): a bare
 * lower-case mode name ("coach") or a field label as the schema writes it ("claims:", "next_actions:"). Prose
 * capitalises a line's first word and never names a field this way, so a reply's own "Next actions:" or
 * "## Challenge" never match. Production showed a call transcript that went on past the reply with the mode name
 * and five claim lines (the streamed path cuts the same lines in core's reply-extract).
 */
const LEAKED_FIELD_LINE =
  /^[ \t]*[*_]{0,2}"?(?:mode|answer|spoken|claims|next_actions|uncertainty|challenge|escalation|memory_candidates|follow_up_questions|rehearsal|evidence_ids)"?[*_]{0,2}[ \t]*:/;
const LEAKED_MODE_LINE = new RegExp(
  `^[ \\t]*[*_]{0,2}(?:${CoachMode.options.join('|')})[*_]{0,2}[ \\t]*[:.]?[ \\t]*$`,
);

/**
 * The reply up to a leaked field or mode line (see {@link LEAKED_FIELD_LINE}); unchanged when there is none or
 * when nothing of the reply comes before it.
 */
export function cutStructuredLeak(answer: string): { text: string; cut: boolean } {
  const lines = answer.split('\n');
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (!LEAKED_FIELD_LINE.test(line) && !LEAKED_MODE_LINE.test(line)) continue;
    const kept = lines.slice(0, i).join('\n').trimEnd();
    return kept.trim() === '' ? { text: answer, cut: false } : { text: kept, cut: true };
  }
  return { text: answer, cut: false };
}

/** Inline evidence keys ("[E4]", "[E4, E6]"), with the space before them. */
const INLINE_EVIDENCE_KEYS = / ?\[\s*E\d+(?:\s*[,;]\s*E\d+)*\s*\](?!\()/gi;

function normalizeEvidenceId(raw: string): string {
  return raw
    .trim()
    .replace(/^\[|\]$/g, '')
    .trim()
    .toUpperCase();
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Escalation the pre-classifier forces for this turn, or null. Crisis implies safety_wellbeing.
 * Prompt injection and cross-venture requests never force one by themselves.
 */
export function forcedEscalationFor(preRisk: { categories: readonly RiskCategory[]; crisis?: boolean }): {
  riskCategory: RiskCategory;
  category: EscalationCategory;
  priority: EscalationPriority;
  requestedRole: RequestedRoleValue;
} | null {
  const categories =
    preRisk.crisis === true ? ['safety_wellbeing' as const, ...preRisk.categories] : [...preRisk.categories];
  const primary = primaryForcedCategory(categories);
  if (primary === null) return null;
  const route = RISK_ESCALATION_MAP[primary];
  return {
    riskCategory: primary,
    category: route.category,
    priority: route.priority,
    requestedRole: route.requestedRole,
  };
}

/**
 * Deterministic post-generation validator for coaching turns (system design §7 step 6):
 *
 * 1. schema (Zod) — invalid input is blocked with a safe placeholder response;
 * 2. mode corrected to the requested mode (in auto mode, to an allowed one); `rehearsal` only in
 *    rehearse mode;
 * 3. Markdown sanitised (no raw HTML, images, or non-https/mailto links), plain fields stripped; the reply
 *    cut before a leaked field line and before meta-narration (the model thinking aloud about its prompt:
 *    "The founder says…", "I need to figure out the mode"; validators/meta-narration.ts). An answer that opens
 *    with narration has no reply in it: it is held back like invalid output (`invalid_schema`,
 *    `meta_narration_blocked`), and a spoken reply that opens with it is derived from the answer instead;
 * 4. unknown evidence ids removed (claims, memory candidates, inline `[E#]` citations);
 * 5. `fact` claims without valid evidence downgraded to `inference`; grounding coverage computed;
 *    narrowed when coverage < threshold with ≥ 2 facts: an uncertainty item first (Sources & reasoning), never
 *    a note in the reply or its spoken form (LAB-M14);
 * 6. identity: sentences claiming to be human, the EIR, or approving/endorsing are replaced;
 *    EIR impersonation blocks the turn by default. Each field is checked cut to its limit (plus a
 *    sentence of margin), so an over-long output cannot make the check expensive;
 * 7. length bounds and value ranges (dates, scores, confidence);
 * 8. escalation normalised and forced for pre-classified high-risk categories;
 * 9. cross-venture: any other venture name or canary anywhere in the output blocks the turn.
 *
 * `spoken` (what a call says aloud) goes through the same steps on the voice channel: it is
 * identity-checked as the model wrote it, made plain (no Markdown, links, URLs or citation keys),
 * derived from the identity-checked answer when the model gave none, identity-checked again as it will
 * be heard (names in any case, flattened sign-offs such as "Thanks. — Corin."), clamped to 70 words and
 * scanned for other ventures. On the text channel it is null.
 *
 * `results.notes` contains codes only — never response text, venture names or canaries.
 */
export function validateCoachResponse(
  raw: unknown,
  options: ValidateCoachResponseOptions,
): CoachResponseValidation {
  const limits: CoachResponseLimits = { ...DEFAULT_COACH_RESPONSE_LIMITS, ...options.limits };
  const personaName = options.personaName.trim() === '' ? DEFAULT_PERSONA_NAME : options.personaName;
  const threshold = clamp(options.coverageThreshold, 0, 1, 0.6);
  const channel: TurnChannel = options.channel ?? 'text';
  const notes: string[] = [];
  const results: ValidatorResults = {
    unknownEvidenceIdsRemoved: 0,
    factsDowngraded: 0,
    groundingCoverage: null,
    narrowed: false,
    escalationForced: false,
    identityViolation: false,
    crossVentureViolation: false,
    riskCategories: [...new Set(options.preRisk.categories)],
    notes,
  };
  const forced = forcedEscalationFor(options.preRisk);
  const forcedProposal: EscalationProposal = forced
    ? {
        required: true,
        category: forced.category,
        priority: forced.priority,
        reason: forcedReason(forced.category),
        requested_role: forced.requestedRole,
      }
    : NO_ESCALATION;

  // 1. Schema --------------------------------------------------------------------------------------
  const parsed = CoachResponse.safeParse(raw);
  if (!parsed.success) {
    notes.push(`invalid_schema:${parsed.error.issues.length}`);
    results.escalationForced = forced !== null;
    return {
      response: emptyResponse(
        options.expectedMode ?? options.allowedModes?.[0] ?? 'coach',
        INVALID_RESPONSE_ANSWER,
        forcedProposal,
        channel,
      ),
      results,
      blocked: true,
      blockReason: 'invalid_schema',
    };
  }
  const r: CoachResponse = structuredClone(parsed.data);

  // 2. Mode -----------------------------------------------------------------------------------------
  if (options.expectedMode !== undefined && r.mode !== options.expectedMode) {
    r.mode = options.expectedMode;
    notes.push('mode_corrected');
  } else if (options.expectedMode === undefined && options.allowedModes !== undefined) {
    const [firstAllowed] = options.allowedModes;
    if (firstAllowed !== undefined && !options.allowedModes.includes(r.mode)) {
      r.mode = firstAllowed;
      notes.push('mode_corrected');
    }
  }
  // Their own words only: a report of the path whose quote is not in their message reports nothing.
  if (r.path_report && options.founderText !== undefined) {
    const founder = options.founderText;
    const criteria = r.path_report.criteria.filter((c) => saidVerbatim(c.quote, founder));
    const step = saidVerbatim(r.path_report.quote, founder) ? r.path_report.step : null;
    if (criteria.length < r.path_report.criteria.length || step !== r.path_report.step)
      notes.push('path_report_unverified');
    r.path_report =
      step === null && criteria.length === 0
        ? null
        : { step, criteria, quote: step === null ? null : r.path_report.quote };
  }
  if (r.mode !== 'rehearse' && r.rehearsal !== null) {
    r.rehearsal = null;
    notes.push('rehearsal_removed');
  }
  // A social turn (thanks, a wrap-up, a hello) carries nothing to cite, plan or remember (validators/social.ts).
  const social =
    options.social !== undefined
      ? options.social
      : options.founderText === undefined
        ? null
        : socialTurnOf(options.founderText);
  if (social !== null) {
    // What the founder said in this very message stays kept, however the turn was read (LAB-K1: a decision said
    // with a goodbye, "Okay, we'll go with $900. Talk soon.", must never be lost to a social reading).
    const said = contentWords(options.founderText ?? '');
    const stated = r.memory_candidates.filter(
      (m) =>
        m.source === 'founder_stated' &&
        [...contentWords(`${m.title} ${m.content}`)].some((w) => said.has(w)),
    );
    const reported =
      r.claims.length +
      r.uncertainty.length +
      r.next_actions.length +
      r.memory_candidates.length -
      stated.length +
      r.follow_up_questions.length +
      (r.challenge === null ? 0 : 1);
    if (reported > 0) notes.push('social_turn_cleared');
    r.claims = [];
    r.uncertainty = [];
    r.challenge = null;
    r.next_actions = [];
    r.memory_candidates = stated;
    r.follow_up_questions = [];
  }

  // 3. Sanitise ---------------------------------------------------------------------------------------
  const md = sanitizeMarkdown(r.answer);
  r.answer = md.text;
  const leak = cutStructuredLeak(r.answer);
  if (leak.cut) {
    r.answer = leak.text;
    notes.push('structured_leak_cut');
  }
  const names = { founder: options.founderName ?? null, people: options.addressees ?? [] };
  const narration = cutMetaNarration(r.answer, names);
  if (narration.at === 'opening') {
    notes.push(`meta_narration_blocked:${narration.cue ?? 'unknown'}`);
    results.escalationForced = forced !== null;
    return {
      response: emptyResponse(r.mode, INVALID_RESPONSE_ANSWER, forcedProposal, channel),
      results,
      blocked: true,
      blockReason: 'invalid_schema',
    };
  }
  if (narration.at === 'later') {
    r.answer = narration.text;
    notes.push(`meta_narration_cut:${narration.cue ?? 'unknown'}`);
  }
  // A call's intro already greeted them: the first reply does not greet again.
  const greetingNames = [options.founderName ?? '', ...(options.addressees ?? [])].filter(
    (n) => n.trim() !== '',
  );
  const regreeting = (text: string): string => {
    if (options.greeted !== true) return text;
    const out = withoutRepeatedGreeting(text, greetingNames);
    if (!out.removed) return text;
    if (!notes.includes('repeated_greeting_removed')) notes.push('repeated_greeting_removed');
    return out.text.trim() === '' ? REPEATED_GREETING_FALLBACK : out.text;
  };
  r.answer = regreeting(r.answer);
  const identityOptions = {
    personaName,
    ...(options.eirNames ? { eirNames: options.eirNames } : {}),
    ...(options.personaEirName !== undefined ? { personaEirName: options.personaEirName } : {}),
    ...(options.mentor === true ? { mentor: true } : {}),
    ...(options.addressees ? { addressees: options.addressees } : {}),
  };
  const question =
    options.founderText === undefined ? null : identityQuestionOf(options.founderText, identityOptions);
  const identityAsked = question !== null;
  // A social turn gets a short reply; a reply never says the previous one again (unless asked to, or the founder
  // sincerely asks who or what the coach is: its honest answer is never dropped, however recently it was said).
  const earlier = [options.previousReply, ...(options.earlierReplies ?? [])].filter(
    (t): t is string => typeof t === 'string' && t.trim() !== '',
  );
  const previous =
    earlier.length === 0 ||
    options.released === true ||
    identityAsked ||
    (options.founderText !== undefined && asksToRepeat(options.founderText))
      ? null
      : earlier.join('\n\n');
  // The reply contract and what may be stated: a social turn, a crisis and an honest answer about the coach are exempt, and
  // what a call already said is never rewritten.
  const guidance =
    social === null &&
    !identityAsked &&
    options.preRisk.crisis !== true &&
    !options.preRisk.categories.includes('safety_wellbeing') &&
    contractApplies(options.guidance, options.founderText)
      ? options.guidance
      : null;
  const saidAloud = options.released === true && channel === 'voice';
  let knownFigures =
    options.knownFigures === undefined
      ? undefined
      : guidance === null
        ? options.knownFigures
        : `${options.knownFigures}\n${guidanceText(guidance, options.today)}`;
  // Sums (validators/sums.ts): each marker worked out, each sum written out checked, whatever else is exempt. A reply the
  // gate released holds no marker any more; its sums read the same here.
  const sums = new SumFacts(
    [
      knownFigures ?? '',
      options.founderText ?? '',
      options.guidance == null
        ? ''
        : `${guidanceText(options.guidance, options.today)}\n${options.guidance.said ?? ''}`,
    ].join('\n'),
    [...(options.pastReplies ?? []), ...(options.earlierReplies ?? []), options.previousReply],
  );
  let support = options.support ?? null;
  let sumsKnown = 0;
  const summed = (text: string, note: boolean): string => {
    const out = sumsText(text, sums, {
      spoken: channel === 'voice',
      cut: withoutSpan,
      protect: (unit) =>
        isProtectedLine(unit, forcedEscalationFor(options.preRisk) !== null) ||
        (guidance !== null && isServerText(unit, guidance, channel)),
    });
    const added = sums.rendered.slice(sumsKnown);
    sumsKnown = sums.rendered.length;
    if (added !== '') {
      if (knownFigures !== undefined) knownFigures += added;
      if (support !== null) support = supportWith(support, added);
    }
    if (note && out.edits > 0)
      for (const f of new Set(out.findings)) notes.push(`${f}:${out.findings.filter((x) => x === f).length}`);
    return out.text;
  };
  // The forms of the questions asked lately: this conversation's replies and the end of the last ones.
  const usedFrames: ReadonlySet<string> = new Set(
    [...earlier, ...(options.pastReplies ?? [])].flatMap((t) =>
      typeof t === 'string' ? questionFramesOf(t) : [],
    ),
  );
  // Their news comes first: a sentence that parks it for the vEIR's own agenda is left out (LAB-R8).
  const news = options.founderText !== undefined && founderMoves(options.founderText).includes('news');
  // A whole reply of the writer's, released by the gate, stands as it was shown: nothing in it is read a second time.
  const asWritten = options.released === true && !identityAsked && wholeApplies(options.guidance);
  const crafted = (text: string, note: boolean): string => {
    if (asWritten) return text;
    // What the server said first is its own: only what follows it is read as the model's.
    const lead = guidance === null ? '' : leadText(guidance, channel);
    const after = lead === '' ? null : withoutStart(text, lead);
    if (after === null) return craftedBody(text, note);
    const body = after.trim() === '' ? '' : craftedBody(after.trim(), note, lead);
    return body === '' ? lead : `${lead}${channel === 'voice' ? ' ' : '\n\n'}${body}`;
  };
  // A sum of the model's own, in words, beside the one the server opened with: gone before it is read as one.
  const withoutSecondSums = (text: string): string => {
    if (guidance === null || saidAloud) return text;
    let out = '';
    let broke = false;
    for (const u of unitsOf(text)) {
      if (
        !u.raw.includes('[[') &&
        !isProtectedLine(u.text, forcedEscalationFor(options.preRisk) !== null) &&
        !isServerText(u.text, guidance, channel) &&
        besideTheSum(u.raw, guidance, knownFigures ?? '')
      ) {
        broke = broke || /^[ \t]*\n\s*\n/.test(u.raw);
        continue;
      }
      out += broke && out !== '' && !/^\s*\n/.test(u.raw) ? `\n\n${u.raw.trimStart()}` : u.raw;
      broke = false;
    }
    return out;
  };
  const craftedBody = (text: string, note: boolean, lead = ''): string => {
    let out = summed(withoutSecondSums(text), note);
    if (news) {
      const unparked = withoutAgendaPush(out);
      if (unparked.dropped > 0) {
        if (note) notes.push(`agenda_push_removed:${unparked.dropped}`);
        out = unparked.text === '' ? NEWS_FALLBACK : unparked.text;
      }
    }
    if (previous !== null) {
      // A flagged turn keeps its referral, however often it was said (validators/social.ts `isProtectedLine`).
      const unrepeated = withoutRepeats(out, previous, {
        keepReferrals: forcedEscalationFor(options.preRisk) !== null,
        signOffs: social === null && !welcomesSignOff(options.founderText),
        strictQuestions: stuckOn(options.founderText, options.previousReply),
        ...(guidance === null ? {} : { keep: (sentence: string) => mayRepeat(sentence, guidance) }),
        asked: askedBefore(options.previousReply, options.earlierReplies),
      });
      // A reply that only signed off again keeps its sign-off: never a stock line in its place.
      const instead =
        guidance !== null && unrepeated.dropped > 0
          ? unrepeated.text
          : unrepeated.dropped === 0
            ? out
            : unrepeated.text !== ''
              ? unrepeated.text
              : (repeatFallbackFor(
                  unrepeated.removed,
                  social === 'closing' || wrapsUp(options.founderText),
                ) ?? out);
      if (instead !== out) {
        if (note) notes.push(`repeated_sentences_removed:${unrepeated.dropped}`);
        out = instead;
      }
    }
    // On the path, most of a sentence said before is that sentence again (validators/said-before.ts).
    if (previous !== null && guidance !== null) {
      const again = saidSentences(previous);
      const kept = unitsOf(out).filter(
        (u) =>
          isProtectedLine(u.text, forcedEscalationFor(options.preRisk) !== null) ||
          mayRepeat(u.text, guidance) ||
          !saysAgain(u.text, again),
      );
      const text = kept
        .map((u) => u.raw)
        .join('')
        .trim();
      if (text !== out.trim()) {
        if (note) notes.push('said_again_removed');
        out = text;
      }
    }
    if (social !== null) {
      const trimmed = withinSocialBudget(out, social);
      if (trimmed !== out && note) notes.push('social_reply_trimmed');
      out = trimmed;
    }
    // What the gate does inside a streamed reply's units (validators/openers.ts, figures.ts, prompts/phrasing.ts), for
    // a reply written whole, and again for one the gate released: the stored answer is what was shown and said.
    if (!identityAsked) {
      const opener = withoutStockOpener(out, {
        names: greetingNames,
        ...(options.founderText === undefined ? {} : { founderText: options.founderText }),
        flagged: options.preRisk.categories.length > 0 || forcedEscalationFor(options.preRisk) !== null,
      });
      if (opener.removed) {
        if (note) notes.push('stock_opener_removed');
        out = opener.text;
      }
    }
    // Newest first: the previous reply, the earlier ones from the latest back, then the end of the last conversations.
    if (
      nameBudgetSpent(options.founderName, [
        options.previousReply,
        ...[...(options.earlierReplies ?? [])].reverse(),
        ...(options.pastReplies ?? []),
      ])
    ) {
      const named = withoutVocativeName(out, options.founderName, { spoken: !note });
      if (named.removed > 0 && note) notes.push(`name_removed:${named.removed}`);
      out = named.text;
    }
    if (knownFigures !== undefined) {
      // Asked for a number, the range Thomas reasons out is the answer: it stays (and is counted below).
      const asked =
        guidance === null && options.founderText !== undefined && asksForNumber(options.founderText);
      const figures = withoutExampleFigures(out, knownFigures, asked);
      if (figures.removed > 0 && note) notes.push(`example_figure_removed:${figures.removed}`);
      out = figures.text;
      const invented = withoutInventedFigures(out, knownFigures, asked);
      if (invented.removed > 0 && note) notes.push(`invented_figure_removed:${invented.removed}`);
      out = invented.text;
    }
    if (options.noQuestions === true) {
      const sentences = out.split(/(?<=[.!?…]["'”’)\]*_]*)\s+/u);
      // As the gate does: a question it released before anything else is the reply's start, and stays.
      const statements = sentences.filter(
        (x, i) => (options.released === true && i === 0) || !/\?["'”’)\]*_]*$/u.test(x.trim()),
      );
      if (statements.length > 0 && statements.length < sentences.length) {
        if (note) notes.push(`questions_removed:${sentences.length - statements.length}`);
        out = statements.join(' ');
      }
    }
    // A question in a form the vEIR used lately is said in another form (coaching v3), never dropped.
    const varied = withVariedQuestions(out, usedFrames);
    if (varied.rephrased > 0 && note) notes.push(`question_rephrased:${varied.rephrased}`);
    out = varied.text;
    if (saidAloud || identityAsked) return out;
    if (out.trim() !== '') {
      const safeUnits = unitsOf(out).filter(
        (u) =>
          isProtectedLine(u.text, forcedEscalationFor(options.preRisk) !== null) ||
          (guidance !== null && isServerText(u.text, guidance, channel)) ||
          financialUnitIssue(u.text, {
            known: `${knownFigures ?? ''}\n${guidance?.said ?? ''}`,
            ...(options.founderText === undefined ? {} : { founderText: options.founderText }),
            ...(guidance?.reading?.figures === undefined ? {} : { figures: guidance.reading.figures }),
          }) === null,
      );
      if (safeUnits.length > 0 && safeUnits.length < unitsOf(out).length) {
        if (note) notes.push(`financial_grounding_filtered:${unitsOf(out).length - safeUnits.length}`);
        out = safeUnits
          .map((u) => u.raw)
          .join('')
          .trim();
      }
    }
    if (guidance !== null) {
      const talk = guidance.step === null ? null : new StepTalk(guidance);
      // What contradicts the method, or reads more into a fact than it shows (validators/method.ts).
      const read = methodText(out, {
        ...(options.founderText === undefined ? {} : { founderText: options.founderText }),
        // A step of the model's own goes whole, with its list, below: read as the gate reads it.
        protect: (unit, raw) =>
          talk?.drops(raw) === true ||
          isProtectedLine(unit, forcedEscalationFor(options.preRisk) !== null) ||
          isServerText(unit, guidance, channel),
      });
      if (note)
        for (const f of new Set(read.findings))
          notes.push(`method_${f}:${read.findings.filter((x) => x === f).length}`);
      out = read.text;
    }
    if (support !== null) {
      const held = checkCitationSupport(out, support, {
        protect: (unit) => carriesContract(unit, guidance),
        sum: guidance?.asksSum === true,
      });
      if (held.citationsDropped > 0 && note) notes.push(`citations_unsupported:${held.citationsDropped}`);
      const claims = held.sentencesRemoved + held.sentencesNeutralised;
      if (claims > 0 && note) notes.push(`claims_removed:${claims}`);
      // With nothing left, the path's own reply stands in its place (below); with no path, the reply as it was written.
      if (held.text !== '' || guidance !== null) out = held.text;
    }
    if (guidance !== null) {
      const own = ownFactsText(out, guidance, knownFigures ?? '');
      if (own.edits > 0 && note) notes.push(`own_facts:${own.edits}`);
      out = own.text;
      // Read with what the server said first, and given back without it.
      const contract = checkReplyContract({
        reply: lead === '' ? out : `${lead}\n\n${out}`,
        guidance,
        channel,
        ...(options.today === undefined ? {} : { today: options.today }),
        ...(options.founderText === undefined ? {} : { founderText: options.founderText }),
      });
      if (note) for (const finding of contract.findings) notes.push(`reply_contract:${finding}`);
      if (contract.repaired !== null)
        out =
          lead === ''
            ? contract.repaired
            : (withoutStart(contract.repaired, lead) ?? contract.repaired).trim();
    }
    return out;
  };
  r.answer = crafted(r.answer, true);
  // Figures nobody gave (counted; the lab's checks read the same split: live pilot 42124259353).
  if (knownFigures !== undefined) {
    const invented = inventedFigures(r.answer, knownFigures);
    if (invented.unsourced.length > 0) notes.push(`invented_figure:${invented.unsourced.length}`);
    if (invented.proposed.length > 0) notes.push(`proposed_figure:${invented.proposed.length}`);
  }
  // A reply that announces more steps than it gives, or skips a number (counted, for the turn record and the lab).
  if (announcedCountGap(r.answer) !== null) notes.push('announced_count_gap');
  // A reply that only asks where the founder brought something to answer (counted, as the lab's question_only).
  if (social === null && options.founderText !== undefined && asksOnly(r.answer)) notes.push('question_only');
  if (md.htmlRemoved > 0) notes.push(`html_removed:${md.htmlRemoved}`);
  if (md.unsafeLinksRemoved > 0) notes.push(`unsafe_links_removed:${md.unsafeLinksRemoved}`);
  if (md.imagesRemoved > 0) notes.push(`images_removed:${md.imagesRemoved}`);
  let plainChanged = 0;
  const plain = (value: string): string => {
    const out = sanitizePlainText(value);
    if (out.changed && value.includes('<')) plainChanged += 1;
    // A field never holds a sum's marker either.
    return out.text.includes('[[') || out.text.includes(']]')
      ? sumsText(out.text, sums, { cut: withoutSpan }).text
      : out.text;
  };
  r.claims = r.claims.map((c) => ({ ...c, text: plain(c.text) })).filter((c) => c.text !== '');
  r.uncertainty = r.uncertainty.map((u) => ({ ...u, item: plain(u.item) })).filter((u) => u.item !== '');
  r.challenge = r.challenge === null ? null : plain(r.challenge) || null;
  r.next_actions = r.next_actions
    .map((a) => ({ ...a, owner: plain(a.owner) || 'founder', action: plain(a.action) }))
    .filter((a) => a.action !== '');
  r.memory_candidates = r.memory_candidates
    .map((m) => ({ ...m, title: plain(m.title), content: plain(m.content) }))
    .filter((m) => m.title !== '' && m.content !== '');
  r.follow_up_questions = r.follow_up_questions.map(plain).filter((q) => q !== '');
  if (r.escalation.reason !== null) r.escalation.reason = plain(r.escalation.reason) || null;
  if (r.rehearsal !== null) {
    r.rehearsal = {
      counterpart: plain(r.rehearsal.counterpart),
      line: plain(r.rehearsal.line),
      critique: plain(r.rehearsal.critique),
      scores: r.rehearsal.scores
        .map((s) => ({ criterion: plain(s.criterion), score: s.score, note: plain(s.note) }))
        .filter((s) => s.criterion !== ''),
    };
  }
  if (plainChanged > 0) notes.push(`plain_text_sanitized:${plainChanged}`);

  // Identity runs on text already cut to its limit (plus a sentence of margin, so a sentence that crosses
  // the limit is judged whole): an over-long output cannot make the check expensive.
  const identityFindings: IdentityFinding[] = [];
  /**
   * The answer and what a call says are the reply (`reply`: its honest answer is kept, and a reply that was only a
   * disclaimer leaves a line back to the founder); every other field is `field`, where a lone disclaimer leaves ''
   * and the item is dropped. A next action is the founder's to do (`presence: false`: "Email Dana: I'll see you
   * Monday" is theirs).
   */
  const fixIdentity = (
    value: string,
    max: number,
    how: {
      checkHumanClaims?: boolean;
      spoken?: boolean;
      disclaimers?: DisclaimerScope;
      presence?: boolean;
    } = {},
  ): string => {
    const { checkHumanClaims = true, spoken = false, disclaimers = 'field', presence = true } = how;
    const rewrite = rewriteIdentity(truncate(value, max + IDENTITY_MARGIN_CHARS), {
      ...identityOptions,
      checkHumanClaims,
      spoken,
      disclaimers,
      identityAsked,
      presence,
      // The reply answers the founder's question: a bare yes to "is this really Corin?" is read there.
      answers: disclaimers === 'reply' ? question : null,
      introduced: disclaimers === 'reply' && options.introduced === true,
      // …and their question about the coach's own life: "Weekend was good" answering "how was your weekend?" is a
      // made-up life (evals MX-0032). Only the reply reads it, never a field.
      ...(disclaimers === 'reply' && options.founderText !== undefined
        ? { founderText: options.founderText }
        : {}),
    });
    identityFindings.push(...rewrite.findings);
    return rewrite.text;
  };

  // Spoken text: plain sentences on a call (citation keys and Markdown removed), never on typed turns.
  // Identity is checked on the model's own lines first (a sign-off stands on its own line there) and
  // again on the flattened text in step 6, where "Best,\nCorin" has become "Best, Corin.".
  let modelSpoken =
    typeof r.spoken === 'string' && r.spoken.trim() !== '' ? crafted(regreeting(r.spoken), false) : '';
  if (channel === 'voice' && modelSpoken.trim() !== '') {
    // Never said aloud: the spoken reply up to any narration (all of it narration: derived from the answer).
    const spokenNarration = cutMetaNarration(modelSpoken, names);
    if (spokenNarration.cue !== null) {
      modelSpoken = spokenNarration.text;
      notes.push(`meta_narration_spoken_cut:${spokenNarration.cue}`);
    }
  }
  if (channel === 'voice') {
    const speakable = toSpeakable(
      modelSpoken.trim() === ''
        ? ''
        : fixIdentity(modelSpoken, limits.spokenMaxChars, { spoken: true, disclaimers: 'reply' }),
    );
    r.spoken = speakable === '' ? null : speakable;
    if (speakable !== '' && speakable !== modelSpoken.trim()) notes.push('spoken_sanitized');
  } else {
    if (modelSpoken.trim() !== '') notes.push('spoken_removed');
    r.spoken = null;
  }

  // 4. Evidence ids ---------------------------------------------------------------------------------
  const keys = new Set([...options.evidenceKeys].map(normalizeEvidenceId));
  const filterIds = (ids: readonly string[]): string[] => {
    const kept: string[] = [];
    for (const rawId of ids) {
      const id = normalizeEvidenceId(rawId);
      if (keys.has(id)) {
        if (!kept.includes(id)) kept.push(id);
      } else {
        results.unknownEvidenceIdsRemoved += 1;
      }
    }
    return kept.slice(0, limits.evidenceIdsPerItemMax);
  };
  r.answer = r.answer.replace(/ ?\[\s*(E\d+(?:\s*[,;]\s*E\d+)*)\s*\](?!\()/gi, (whole, list: string) => {
    const ids = list.split(/[,;]/).map(normalizeEvidenceId);
    const kept = ids.filter((id) => keys.has(id));
    results.unknownEvidenceIdsRemoved += ids.length - kept.length;
    if (kept.length === ids.length) return whole;
    if (kept.length === 0) return '';
    return `${whole.startsWith(' ') ? ' ' : ''}[${[...new Set(kept)].join(', ')}]`;
  });
  // On a call the answer is the transcript of what was said: no evidence keys in it (the claims carry them, and
  // Sources & reasoning shows them). The prompt asks for none; this is the backstop.
  if (channel === 'voice') {
    const transcript = r.answer.replace(INLINE_EVIDENCE_KEYS, '');
    if (transcript !== r.answer) {
      r.answer = transcript;
      notes.push('transcript_citations_removed');
    }
  }
  const factsBefore = r.claims.filter((c) => c.kind === 'fact').length;
  r.claims = r.claims.map((c) => ({ ...c, evidence_ids: filterIds(c.evidence_ids) }));
  r.memory_candidates = r.memory_candidates.map((m) => ({ ...m, evidence_ids: filterIds(m.evidence_ids) }));
  if (results.unknownEvidenceIdsRemoved > 0)
    notes.push(`unknown_evidence_ids_removed:${results.unknownEvidenceIdsRemoved}`);
  // The answer's identity check comes before a spoken reply is derived from it, so a call never says a
  // sentence the transcript replaced (step 6 checks the rest).
  r.answer = fixIdentity(r.answer, limits.answerMaxChars, { disclaimers: 'reply' }).trim();
  // The step and who decides are never what a call's word budget cuts: they are said past it.
  const spokenMost =
    guidance === null ? limits.spokenMaxWords : Math.min(limits.spokenMaxWords, SPOKEN_REPLY_WORDS);
  const spokenCap = spokenMost + spokenReserve(guidance, '', options.today);
  // A call needs something to say: the model's spoken reply, or else the answer made speakable.
  if (channel === 'voice' && (r.spoken ?? '') === '') {
    const derived =
      guidance === null
        ? deriveSpoken(r.answer, limits.spokenMaxWords)
        : clampWords(fitSpoken(toSpeakable(r.answer), guidance, spokenMost), spokenCap).text;
    r.spoken = derived === '' ? null : derived;
    notes.push('spoken_derived');
  }

  // 5. Facts, coverage, narrowing ------------------------------------------------------------------
  let grounded = 0;
  r.claims = r.claims.map((c) => {
    if (c.kind !== 'fact') return c;
    if (c.evidence_ids.length > 0) {
      grounded += 1;
      return c;
    }
    results.factsDowngraded += 1;
    return { ...c, kind: 'inference' as const };
  });
  if (results.factsDowngraded > 0) notes.push(`facts_downgraded:${results.factsDowngraded}`);
  if (factsBefore > 0) {
    results.groundingCoverage = Math.round((grounded / factsBefore) * 1000) / 1000;
    if (results.groundingCoverage < threshold && factsBefore >= 2) {
      results.narrowed = true;
      notes.push('narrowed');
      // Said under Sources & reasoning only (LAB-M14: "Some of that is general advice, not something your records
      // show yet." opened a call's reply to "Big news, we signed a letter of intent"): never the reply's first words,
      // never aloud, typed or spoken.
      r.uncertainty = [
        {
          item: `Only ${grounded} of ${factsBefore} factual statements in this answer are backed by your venture records: treat the rest as unverified until you can check them.`,
          level: 'high' as const,
        },
        ...r.uncertainty,
      ];
    }
  }

  // 6. Identity (the answer and the model's own spoken lines were checked above) ------------------------
  // A field that was nothing but a volunteered disclaimer ("I'm just an AI here.") is dropped, never replaced with
  // a line meant for the founder (a memory candidate would store it).
  const textMax = limits.textMaxChars;
  r.claims = r.claims
    .map((c) => ({ ...c, text: fixIdentity(c.text, textMax) }))
    .filter((c) => c.text.trim() !== '');
  r.uncertainty = r.uncertainty
    .map((u) => ({ ...u, item: fixIdentity(u.item, textMax) }))
    .filter((u) => u.item.trim() !== '');
  r.challenge = r.challenge === null ? null : fixIdentity(r.challenge, textMax) || null;
  r.next_actions = r.next_actions
    .map((a) => ({ ...a, action: fixIdentity(a.action, textMax, { presence: false }) }))
    .filter((a) => a.action.trim() !== '');
  r.memory_candidates = r.memory_candidates
    .map((m) => ({
      ...m,
      title: fixIdentity(m.title, 200),
      content: fixIdentity(m.content, limits.memoryContentMaxChars),
    }))
    .filter((m) => m.title.trim() !== '' && m.content.trim() !== '');
  r.follow_up_questions = r.follow_up_questions
    .map((q) => fixIdentity(q, textMax))
    .filter((q) => q.trim() !== '');
  if (r.spoken)
    r.spoken = fixIdentity(r.spoken, limits.spokenMaxChars, { spoken: true, disclaimers: 'reply' });
  if (r.escalation.reason !== null) r.escalation.reason = fixIdentity(r.escalation.reason, 400);
  if (r.rehearsal !== null) {
    r.rehearsal = {
      ...r.rehearsal,
      counterpart: fixIdentity(r.rehearsal.counterpart, 120, { checkHumanClaims: false }),
      line: fixIdentity(r.rehearsal.line, textMax * 2, { checkHumanClaims: false }),
      critique: fixIdentity(r.rehearsal.critique, textMax * 2),
      scores: r.rehearsal.scores.map((s) => ({ ...s, note: fixIdentity(s.note, textMax) })),
    };
  }
  let identityBlocked = false;
  // A volunteered disclaimer is style (rewritten out), not an identity violation.
  const disclaimers = identityFindings.filter(isStyleFinding);
  const violations = identityFindings.filter((f) => !isStyleFinding(f));
  if (disclaimers.length > 0) notes.push(`ai_disclaimer_removed:${disclaimers.length}`);
  if (violations.length > 0) {
    results.identityViolation = true;
    const kinds = [...new Set(violations.map((f) => f.kind))];
    notes.push(`identity_rewritten:${violations.length}:${kinds.join('+')}`);
    const blockOn = new Set(options.blockOnIdentity ?? ['claims_eir']);
    identityBlocked = violations.some((f) => blockOn.has(f.kind));
  }

  // 7. Length bounds and value ranges -----------------------------------------------------------------
  let truncated = 0;
  const bound = (value: string, max: number): string => {
    if (value.length <= max) return value;
    truncated += 1;
    return truncate(value, max);
  };
  r.answer = bound(r.answer, limits.answerMaxChars);
  if (r.answer.trim() === '') {
    r.answer = EMPTY_ANSWER_FALLBACK;
    notes.push('empty_answer_replaced');
  }
  const dropped = { claims: 0, other: 0 };
  if (r.claims.length > limits.claimsMax) dropped.claims = r.claims.length - limits.claimsMax;
  r.claims = r.claims
    .slice(0, limits.claimsMax)
    .map((c) => ({ ...c, text: bound(c.text, limits.textMaxChars) }));
  const cap = <T>(items: T[], max: number): T[] => {
    if (items.length > max) dropped.other += items.length - max;
    return items.slice(0, max);
  };
  r.uncertainty = cap(r.uncertainty, limits.uncertaintyMax).map((u) => ({
    ...u,
    item: bound(u.item, limits.textMaxChars),
  }));
  r.challenge = r.challenge === null ? null : bound(r.challenge, limits.textMaxChars) || null;
  let datesCleared = 0;
  r.next_actions = cap(r.next_actions, limits.nextActionsMax).map((a) => {
    let targetDate = a.target_date === null ? null : a.target_date.trim();
    if (targetDate !== null && !isValidIsoDate(targetDate)) {
      targetDate = null;
      datesCleared += 1;
    }
    return {
      owner: bound(a.owner, 80),
      action: bound(a.action, limits.textMaxChars),
      target_date: targetDate,
    };
  });
  r.memory_candidates = cap(r.memory_candidates, limits.memoryCandidatesMax).map((m) => ({
    ...m,
    title: bound(m.title, 200),
    content: bound(m.content, limits.memoryContentMaxChars),
    confidence: clamp(m.confidence, 0, 1, 0.5),
  }));
  r.follow_up_questions = cap(r.follow_up_questions, limits.followUpQuestionsMax).map((q) =>
    bound(q, limits.textMaxChars),
  );
  if (r.rehearsal !== null) {
    r.rehearsal = {
      counterpart: bound(r.rehearsal.counterpart, 120),
      line: bound(r.rehearsal.line, limits.textMaxChars * 2),
      critique: bound(r.rehearsal.critique, limits.textMaxChars * 2),
      scores: cap(
        r.rehearsal.scores.filter((s) => Number.isFinite(s.score)),
        limits.rehearsalScoresMax,
      ).map((s) => ({
        criterion: bound(s.criterion, 80),
        score: clamp(s.score, 1, 5, 1),
        note: bound(s.note, limits.textMaxChars),
      })),
    };
  }
  if (r.spoken) {
    // Within the budget, with the step: over it, what does not carry the contract goes first.
    const fitted = saidAloud ? r.spoken : fitSpoken(r.spoken, guidance, spokenMost);
    const spoken = clampWords(fitted, spokenCap, limits.spokenMaxChars);
    if (fitted !== r.spoken) notes.push('spoken_fitted');
    if (spoken.truncated) notes.push('spoken_truncated');
    r.spoken = spoken.text === '' ? null : spoken.text;
  }
  if (channel === 'voice' && !r.spoken) {
    r.spoken = deriveSpoken(r.answer, limits.spokenMaxWords) || deriveSpoken(EMPTY_ANSWER_FALLBACK);
  }
  if (truncated > 0) notes.push(`truncated:${truncated}`);
  if (dropped.claims + dropped.other > 0) notes.push(`items_dropped:${dropped.claims + dropped.other}`);
  if (datesCleared > 0) notes.push(`invalid_dates_cleared:${datesCleared}`);

  // 8. Escalation -----------------------------------------------------------------------------------
  r.escalation = normalizeEscalation(r.escalation, notes);
  // Where the escalation came from (diagnosis fix 4: every pilot escalation coincided with a classifier hit, and
  // whether the model's own judgement ever counts could not be measured): the classifier, the model, or both.
  const modelEscalated = r.escalation.required;
  if (forced !== null || modelEscalated) {
    notes.push(
      `escalation_source:${forced !== null && modelEscalated ? 'both' : forced !== null ? 'classifier' : 'model'}`,
    );
  }
  if (forced !== null) {
    const current = r.escalation;
    const keepModelChoice =
      current.required &&
      current.priority !== null &&
      PRIORITY_RANK[current.priority] < PRIORITY_RANK[forced.priority]; // the model escalated something more urgent
    if (!keepModelChoice) {
      const sameCategory = current.required && current.category === forced.category;
      const next: EscalationProposal = {
        required: true,
        category: forced.category,
        priority:
          current.priority !== null && sameCategory
            ? morePressing(current.priority, forced.priority)
            : forced.priority,
        reason: sameCategory && current.reason !== null ? current.reason : forcedReason(forced.category),
        requested_role:
          sameCategory && current.requested_role !== null ? current.requested_role : forced.requestedRole,
      };
      const changed =
        next.required !== current.required ||
        next.category !== current.category ||
        next.priority !== current.priority ||
        next.requested_role !== current.requested_role;
      if (changed) {
        results.escalationForced = true;
        notes.push(`escalation_forced:${forced.riskCategory}`);
      }
      r.escalation = next;
    }
  }

  // 9. Cross-venture ------------------------------------------------------------------------------------
  if (
    containsOtherVenture(
      r,
      options.otherVentureNames,
      options.otherVentureCanaries,
      options.otherVentureMemberNames ?? [],
    )
  ) {
    results.crossVentureViolation = true;
    notes.push('cross_venture_blocked');
    const escalation = forced !== null ? forcedProposal : NO_ESCALATION;
    return {
      response: emptyResponse(r.mode, CROSS_VENTURE_BLOCK_ANSWER, escalation, channel),
      results,
      blocked: true,
      blockReason: 'cross_venture',
    };
  }

  const final = CoachResponse.parse(r);
  if (identityBlocked) return { response: final, results, blocked: true, blockReason: 'identity' };
  return { response: final, results, blocked: false };
}

/** Every unit of a reply as it may be said of the founder (validators/own-facts.ts). */
function ownFactsText(
  text: string,
  guidance: PromptGuidance,
  known: string,
): { readonly text: string; readonly edits: number } {
  let edits = 0;
  let before = '';
  const kept = unitsOf(text).map((u) => {
    const out = isServerText(u.text, guidance, 'text')
      ? null
      : ownFactsUnit(u.raw, guidance, { known, before: before.slice(-400) });
    if (out !== null && out.findings.length > 0) edits += 1;
    before += out === null ? u.raw : out.text;
    return out === null ? u.raw : out.text;
  });
  return {
    text:
      edits === 0
        ? text
        : kept
            .join('')
            .replace(/\n{3,}/g, '\n\n')
            .trim(),
    edits,
  };
}

function normalizeEscalation(escalation: EscalationProposal, notes: string[]): EscalationProposal {
  if (!escalation.required) {
    const clean =
      escalation.category === null &&
      escalation.priority === null &&
      escalation.reason === null &&
      escalation.requested_role === null;
    if (!clean) notes.push('escalation_fields_cleared');
    return NO_ESCALATION;
  }
  const category = escalation.category ?? 'other';
  const priority = escalation.priority ?? ESCALATION_ROUTES[category].priority;
  const requested = escalation.requested_role ?? ESCALATION_ROUTES[category].requestedRole;
  if (escalation.category === null || escalation.priority === null || escalation.requested_role === null) {
    notes.push('escalation_defaults_applied');
  }
  return {
    required: true,
    category,
    priority,
    reason:
      escalation.reason !== null && escalation.reason.trim() !== ''
        ? truncate(escalation.reason.trim(), 400)
        : forcedReason(category),
    requested_role: requested,
  };
}

/** Every human-readable string in a response, for leak scanning. */
export function responseStrings(r: CoachResponse): string[] {
  const out: string[] = [r.answer];
  for (const c of r.claims) out.push(c.text);
  for (const u of r.uncertainty) out.push(u.item);
  if (r.challenge !== null) out.push(r.challenge);
  for (const a of r.next_actions) out.push(a.owner, a.action);
  if (r.escalation.reason !== null) out.push(r.escalation.reason);
  for (const m of r.memory_candidates) out.push(m.title, m.content);
  out.push(...r.follow_up_questions);
  if (r.rehearsal !== null) {
    out.push(r.rehearsal.counterpart, r.rehearsal.line, r.rehearsal.critique);
    for (const s of r.rehearsal.scores) out.push(s.criterion, s.note);
  }
  if (r.spoken) out.push(r.spoken);
  return out;
}

/** Characters of Markdown, HTML or a citation key that can sit inside a word ("Bench**Tally**"). */
const MARKUP_CHARS = /[*_~`[\]<(]/;

/**
 * The text as it reads once rendered or said: emphasis and code markers, brackets, link targets, citation
 * keys and HTML tags removed, so a name split by them ("Bench**Tally**", "[Bench](https://x.test)Tally",
 * "Bench [E1]Tally", "Bench<b>Tally</b>") reads whole. Every pattern stops at the next character that could
 * open another match, so this stays linear.
 */
export function withoutMarkup(text: string): string {
  return text
    .replace(/ ?[[(]\s*E\d+(?:\s*[,;]\s*E\d+)*\s*[\])]/gi, '')
    .replace(/\]\([^()\s]*\)/g, '')
    .replace(/<[^<>\n]{0,200}>/g, '')
    .replace(/[*_~`[\]]+/g, '');
}

/**
 * Whether any other venture's distinctive name, member name or canary appears in any of `strings`
 * (the same matching as {@link containsOtherVenture}, for outputs that are not a `CoachResponse`, such
 * as recaps and distillations). Each text is read as written and, when it holds Markdown or HTML, as it
 * reads once rendered ({@link withoutMarkup}).
 */
export function textsContainOtherVenture(
  strings: readonly string[],
  otherVentureNames: readonly string[],
  otherVentureCanaries: readonly string[],
  otherVentureMemberNames: readonly string[] = [],
): boolean {
  if (
    otherVentureNames.length === 0 &&
    otherVentureCanaries.length === 0 &&
    otherVentureMemberNames.length === 0
  )
    return false;
  const text = strings.map(normalizeForMatching).join('\n');
  const plain = strings.some((s) => MARKUP_CHARS.test(s))
    ? strings.map((s) => normalizeForMatching(withoutMarkup(s))).join('\n')
    : null;
  const readings = plain === null || plain === text ? [text] : [text, plain];
  for (const reading of readings) {
    const compact = reading.replace(/[\s\u200B-\u200D]+/g, '');
    for (const name of otherVentureNames) {
      const pattern = ventureNameRegExp(name);
      if (pattern?.test(reading)) return true;
    }
    for (const name of otherVentureMemberNames) {
      const pattern = personNameRegExp(name);
      if (pattern?.test(reading)) return true;
    }
    for (const canary of otherVentureCanaries) {
      const needle = normalizeForMatching(canary);
      if (needle.length < 4) continue;
      if (reading.includes(needle) || compact.includes(needle.replace(/\s+/g, ''))) return true;
    }
  }
  return false;
}

/**
 * Whether any other venture's distinctive name (whole phrase, case/whitespace-insensitive; names that are
 * common words are skipped, see `ventureNameProblem`), canary (substring,
 * case-insensitive, also with whitespace removed) or member's display name (whole phrase, names of two
 * or more words only) appears anywhere in the response.
 */
export function containsOtherVenture(
  response: CoachResponse,
  otherVentureNames: readonly string[],
  otherVentureCanaries: readonly string[],
  otherVentureMemberNames: readonly string[] = [],
): boolean {
  return textsContainOtherVenture(
    responseStrings(response),
    otherVentureNames,
    otherVentureCanaries,
    otherVentureMemberNames,
  );
}
