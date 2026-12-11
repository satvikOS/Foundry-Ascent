/**
 * Deterministic financial arithmetic and economic-grounding validation.
 *
 * All pattern scans run strictly in linear time (O(n)) over short bounded clauses with no ambiguous
 * backtracking, so streaming (`SentenceGate`) and final validation (`validateCoachResponse`) remain
 * non-blocking across arbitrarily long text.
 */

export interface ArithmeticFix {
  readonly kind: 'cycle_hourly' | 'total_hourly' | 'quantity_price' | 'difference';
  readonly claimed: number;
  readonly expected: number;
  readonly rawClaimed: string;
  readonly replacement: string;
}

export interface ProseArithmeticResult {
  readonly text: string;
  readonly fixes: readonly ArithmeticFix[];
}

export type FinancialIssueReason =
  'unsupported_profitability' | 'unsupported_affordability' | 'premature_single_cause' | 'false_action_claim';

export interface FinancialCheckContext {
  /** Known founder facts, retrieved documents, and summary records. */
  readonly known?: string;
  /** Current founder message. */
  readonly founderText?: string;
  /** Structured calculated figures already resolved on the turn. */
  readonly figures?: readonly { readonly value: number; readonly unit: string }[];
}

const HEDGE_RE =
  /(?:^|[\s,(])(?:about|roughly|around|approximately|approx\.?|nearly|almost|close to|just under|just over|slightly under|slightly over|up to|at least|~)\s*$/iu;

const NUM_TOK = '([0-9]{1,6}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)';
const UNIT_NOUN = '(?:[a-z]{2,18}(?:-[a-z]{2,15})?)';
const EQUALS_VERB =
  '(?:translates? to|works? out to|comes? out to|comes? to|equals?|makes?|is|pays?|yields?|gives?|gets?|totals?|averages?|=)';
const PER_HOUR_UNIT =
  '(?:per (?:paid |total |labor |productive )?hour|an hour|/(?:\\s*(?:paid |labor )?h(?:ou)?r))';
const NON_TIME_UNIT_NOUN =
  '(?!(?:minute|min|second|sec|hour|hr|day|week|month|year)s?\\b)(?:[a-z]{2,18}(?:-[a-z]{2,15})?)';

/** `$5.30 per seam in 15 minutes translates to $22 per hour` or `$5.30 in 15 minutes is $22/hr` */
const CYCLE_PRICE_FIRST_RE = new RegExp(
  String.raw`\$${NUM_TOK}\s+(?:(?:per|for an?|a|for each|each)\s+${UNIT_NOUN}\s+)?(?:(?:that|which)\s+)?(?:takes?|taking|in|over|at)\s+([0-9]{1,3}(?:\.[0-9]+)?)\s*(?:minutes?|mins?)\b([^\n.!?;]{0,45}?\b${EQUALS_VERB}\s+(?:(?:about|roughly|around|approximately|approx\.?|nearly|almost|close to|just under|just over|~\s*)\s*)?)\$${NUM_TOK}(\s*${PER_HOUR_UNIT})\b`,
  'giu',
);

/** `15 minutes at $5.30 per seam works out to $22 per hour` */
const CYCLE_MINS_FIRST_RE = new RegExp(
  String.raw`\b([0-9]{1,3}(?:\.[0-9]+)?)\s*(?:minutes?|mins?)\s+(?:for an?\s+${UNIT_NOUN}\s+(?:at|for)|(?:for\s+${UNIT_NOUN}\s+(?:at|for))|for|at|per)\s+\$${NUM_TOK}\b([^\n.!?;]{0,45}?\b${EQUALS_VERB}\s+(?:(?:about|roughly|around|approximately|approx\.?|nearly|almost|close to|just under|just over|~\s*)\s*)?)\$${NUM_TOK}(\s*${PER_HOUR_UNIT})\b`,
  'giu',
);

/** `$118 across 10 paid hours is $12.50 per hour` */
const TOTAL_PER_HOUR_RE = new RegExp(
  String.raw`\$${NUM_TOK}\s+(?:over|across|for|in|divided by|\/)\s+([0-9]{1,4}(?:\.[0-9]+)?)\s*(?:paid |total |labor |worked )?hours?\b([^\n.!?;]{0,45}?\b${EQUALS_VERB}\s+(?:(?:about|roughly|around|approximately|approx\.?|nearly|almost|close to|just under|just over|~\s*)\s*)?)\$${NUM_TOK}(\s*${PER_HOUR_UNIT})\b`,
  'giu',
);

/** `9 seams at $6 is $56` (excludes time nouns like `15 minutes at $5.30`) */
const QTY_TIMES_PRICE_RE = new RegExp(
  String.raw`\b([0-9]{1,5})\s+${NON_TIME_UNIT_NOUN}\s+(?:at|@|x|×)\s+\$${NUM_TOK}(?:\s+(?:each|a piece|apiece|per ${UNIT_NOUN}))?([^\n.!?;]{0,30}?(?:=|is|equals?|comes? to|totals?|brings? in)\s+(?:(?:about|roughly|around|approximately|approx\.?|nearly|almost|close to|just under|just over|~\s*)\s*)?)\$${NUM_TOK}\b`,
  'giu',
);

/** `$16 minus $11.80 is $5` */
const EXPLICIT_DIFF_RE = new RegExp(
  String.raw`\$${NUM_TOK}\s+(?:minus|-|−|less)\s+\$${NUM_TOK}([^\n.!?;]{0,35}?\b(?:=|is|leaves?|equals?|comes? to|is a gap of)\s+(?:(?:about|roughly|around|approximately|approx\.?|nearly|almost|close to|just under|just over|~\s*)\s*)?)\$${NUM_TOK}\b`,
  'giu',
);

function parseNumber(raw: string): number {
  return Number.parseFloat(raw.replace(/,/gu, ''));
}

function formatDollarAmount(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  const whole = Math.abs(rounded - Math.round(rounded)) < 1e-6;
  return whole
    ? Math.round(rounded).toLocaleString('en-US')
    : rounded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function shouldRepair(claimed: number, exact: number, leadBridge: string): boolean {
  if (!Number.isFinite(claimed) || !Number.isFinite(exact) || exact < 0) return false;
  const diff = Math.abs(claimed - exact);
  const tol = Math.max(0.02, Math.abs(exact) * 0.015);
  if (diff <= tol) return false;
  const hedged = HEDGE_RE.test(leadBridge);
  if (hedged) {
    // Allow close rounding like "just under $12" for $11.80 (~1.7%), catch wild misses (>12%).
    return exact === 0 ? diff > 0.5 : diff / Math.abs(exact) > 0.12;
  }
  return true;
}

/**
 * Verifies and deterministically repairs unambiguous natural-language financial arithmetic
 * in prose (e.g., `$5.30 per seam in 15 minutes translates to $22 per hour` -> `$21.20`).
 */
export function verifyProseArithmetic(source: string): ProseArithmeticResult {
  if (!/\d/.test(source) || !source.includes('$')) return { text: source, fixes: [] };
  const fixes: ArithmeticFix[] = [];
  let text = source;

  // 1. Cycle price + minutes -> hourly rate
  text = text.replace(
    CYCLE_PRICE_FIRST_RE,
    (full, pRaw: string, mRaw: string, bridge: string, cRaw: string, tail: string) => {
      const price = parseNumber(pRaw);
      const mins = parseNumber(mRaw);
      const claimed = parseNumber(cRaw);
      if (!(price > 0 && mins > 0 && mins <= 180)) return full;
      const exact = price * (60 / mins);
      if (!shouldRepair(claimed, exact, bridge)) return full;
      const replacement = formatDollarAmount(exact);
      fixes.push({
        kind: 'cycle_hourly',
        claimed,
        expected: Math.round(exact * 100) / 100,
        rawClaimed: cRaw,
        replacement,
      });
      return `$${pRaw}${full.slice(`$${pRaw}`.length, full.length - `$${cRaw}${tail}`.length)}$${replacement}${tail}`;
    },
  );

  // 2. Minutes first + price -> hourly rate
  text = text.replace(
    CYCLE_MINS_FIRST_RE,
    (full, mRaw: string, pRaw: string, bridge: string, cRaw: string, tail: string) => {
      const mins = parseNumber(mRaw);
      const price = parseNumber(pRaw);
      const claimed = parseNumber(cRaw);
      if (!(price > 0 && mins > 0 && mins <= 180)) return full;
      const exact = price * (60 / mins);
      if (!shouldRepair(claimed, exact, bridge)) return full;
      const replacement = formatDollarAmount(exact);
      fixes.push({
        kind: 'cycle_hourly',
        claimed,
        expected: Math.round(exact * 100) / 100,
        rawClaimed: cRaw,
        replacement,
      });
      return `${full.slice(0, full.length - `$${cRaw}${tail}`.length)}$${replacement}${tail}`;
    },
  );

  // 3. Total ÷ hours -> hourly rate
  text = text.replace(
    TOTAL_PER_HOUR_RE,
    (full, totRaw: string, hrsRaw: string, bridge: string, cRaw: string, tail: string) => {
      const total = parseNumber(totRaw);
      const hours = parseNumber(hrsRaw);
      const claimed = parseNumber(cRaw);
      if (!(total >= 0 && hours > 0)) return full;
      const exact = total / hours;
      if (!shouldRepair(claimed, exact, bridge)) return full;
      const replacement = formatDollarAmount(exact);
      fixes.push({
        kind: 'total_hourly',
        claimed,
        expected: Math.round(exact * 100) / 100,
        rawClaimed: cRaw,
        replacement,
      });
      return `${full.slice(0, full.length - `$${cRaw}${tail}`.length)}$${replacement}${tail}`;
    },
  );

  // 4. Quantity × price -> subtotal
  text = text.replace(
    QTY_TIMES_PRICE_RE,
    (full, qRaw: string, pRaw: string, bridge: string, cRaw: string) => {
      const qty = parseNumber(qRaw);
      const price = parseNumber(pRaw);
      const claimed = parseNumber(cRaw);
      if (!(qty > 0 && price >= 0)) return full;
      const exact = qty * price;
      if (!shouldRepair(claimed, exact, bridge)) return full;
      const replacement = formatDollarAmount(exact);
      fixes.push({
        kind: 'quantity_price',
        claimed,
        expected: Math.round(exact * 100) / 100,
        rawClaimed: cRaw,
        replacement,
      });
      return `${full.slice(0, full.length - `$${cRaw}`.length)}$${replacement}`;
    },
  );

  // 5. Explicit subtraction -> difference
  text = text.replace(EXPLICIT_DIFF_RE, (full, aRaw: string, bRaw: string, bridge: string, cRaw: string) => {
    const a = parseNumber(aRaw);
    const b = parseNumber(bRaw);
    const claimed = parseNumber(cRaw);
    const exact = a - b;
    if (!(exact >= 0)) return full;
    if (!shouldRepair(claimed, exact, bridge)) return full;
    const replacement = formatDollarAmount(exact);
    fixes.push({
      kind: 'difference',
      claimed,
      expected: Math.round(exact * 100) / 100,
      rawClaimed: cRaw,
      replacement,
    });
    return `${full.slice(0, full.length - `$${cRaw}`.length)}$${replacement}`;
  });

  return { text, fixes };
}

// Economic & Commercial Grounding Guards ---------------------------------------------------------------------------

const UNSUPPORTED_PROFIT_CLAIM =
  /\b(?:you(?:'re| are)|we(?:'re| are)|(?:the |your )?(?:business|venture|company|shop|service|model|pop-?up) is|[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}\s+is|it(?:'s| is))\s+(?:currently\s+|actually\s+|already\s+|still\s+)?(?:not losing money|aren't losing money|making a profit|turning a profit|profitable|in the black|breaking even)\b/iu;

const CONDITIONAL_OR_NEGATIVE_PROFIT =
  /\b(?:if|whether|unless|until|once|assuming|suppose|would|could|might|not yet|aren't yet|is not yet|doesn't mean|does not mean|doesn't prove|does not prove|doesn't establish|before calling|doesn't tell us|does not tell us|far from|not enough to|alone)\b|\?$/iu;

const SHORTFALL_OR_UNCOVERED =
  /\b(?:target|before other costs|before supplies|before non-labor|under \$|shortfall|supplies|materials?|overhead|fixed costs?|rent|commission)\b/iu;

const VERIFIED_NET_POSITIVE = /\bnet (?:profit|margin|income)\s*(?:is|of|=|:)\s*\+?\s*\$[1-9]/iu;

const UNSUPPORTED_AFFORDABILITY_CLAIM =
  /\b(?:students|customers|buyers|shoppers|clients|people|they)\s+(?:(?:can|will|would)(?:\s+(?:still|easily|happily|gladly|definitely|readily))?|(?:definitely|easily|happily|gladly|readily))\s+(?:afford|absorb|accept|tolerate|pay)\s+(?:higher prices|a price increase|the price increase|the increase|an? \$?\d+(?:[.,]\d+)?\s+(?:increase|hike|bump)|paying more|more|\$\d+)\b|\b(?:students|customers|buyers|shoppers|clients|people|they)\s+(?:won't|will not|don't|do not)\s+(?:mind|care about|push back on|balk at)\s+(?:paying\s+)?(?:more|higher prices|an? \$?\d+(?:[.,]\d+)?\s+(?:increase|hike|bump))\b/iu;

const CONDITIONAL_OR_TEST_CLAUSE =
  /\b(?:test|check|see|find out|measure|watch|learn|tell|know|whether|if|unless|might|could|assumption|hypothesis|assume|guessing|unknown|unproven|risk|waitlist)\b|\?$/iu;

const PREMATURE_SINGLE_CAUSE =
  /\b(?:the (?:real |only |true |actual )?(?:gap|problem|issue|bottleneck) is\s+(?:just\s+|only\s+|purely\s+)?(?:volume|demand|price|pricing|speed|time|mix)\s*,\s*not\s+(?:price|pricing|volume|demand|speed|time|mix)|(?:volume|demand|price|pricing|speed|time|mix)\s+is\s+(?:just\s+|only\s+|purely\s+)?(?:the\s+(?:only|real|main|true|actual)\s+)?(?:gap|problem|issue|bottleneck)\s*,\s*not\s+(?:price|pricing|volume|demand|speed|time|mix)|(?:volume|price|pricing|demand)\s+is(?:n't| not)\s+the\s+(?:real\s+)?(?:problem|issue)|it(?:'s| is)\s+(?:just|only|purely)\s+a\s+(?:volume|demand|pricing)\s+(?:problem|issue))\b/iu;

const SINGLE_CAUSE_HEDGE =
  /\b(?:might|could|may|unless|if|whether|suggests?|hypothesis|one possibility|not necessarily)\b|\?$/iu;

const PAID_PROOF_AT_NEW_PRICE =
  /\b(?:already paid|paid at \$|booked at \$|orders? at the (?:new|higher) price)\b/iu;

const FALSE_ACTION_CLAIM =
  /(?:^|[.!?;:\n—–-]\s*)(?:(?:also|yes|sure|okay|alright|and|so|plus|actually|good news|done)[,;:\s]+)?(?:I|I['’]ve|I have|I just|we|we['’]ve|we have|we just)\s+(?:(?:just|already|now|personally)\s+)?(?:(?:emailed|e-mailed|messaged|texted|called|phoned|contacted)\s+(?:the|your|an?)\s+[a-z][a-z\s-]{1,40}|(?:booked|scheduled|reserved|secured)\s+(?:the|your|an?)\s+[a-z0-9][a-z0-9\s-]{1,45}|sent\s+(?:out\s+)?(?:the|your|an?)\s+(?:email|message|invite|invoice|form|application|request)\b|updated\s+(?:your|the)\s+(?:roadmap|calendar|schedule|account|record|database|CRM|sheet)\b|added\s+(?:that|it|this|a\s+step|the\s+task)\s+to\s+your\s+(?:roadmap|calendar|schedule)\b)/iu;

/**
 * Checks whether a single sentence unit makes an economically ungrounded or unexecuted action claim:
 * - claiming the founder is "not losing money" / "profitable" without full cost & labor coverage;
 * - asserting customers "can still afford" / "won't mind" higher prices without payment evidence;
 * - declaring a single root cause ("the gap is volume, not price") without eliminating competing drivers;
 * - falsely claiming the assistant performed unexecuted external outreach, bookings, or roadmap writes.
 */
export function financialUnitIssue(
  unit: string,
  context: FinancialCheckContext = {},
): FinancialIssueReason | null {
  const trimmed = unit.trim();
  if (trimmed === '') return null;
  const known = `${context.known ?? ''}\n${context.founderText ?? ''}`;

  if (UNSUPPORTED_PROFIT_CLAIM.test(trimmed) && !CONDITIONAL_OR_NEGATIVE_PROFIT.test(trimmed)) {
    const hasNegativeFigure = (context.figures ?? []).some((f) => f.unit === '$' && f.value < 0);
    const hasCostOrTargetGap =
      SHORTFALL_OR_UNCOVERED.test(known) ||
      /\$\d+(?:\.\d+)?\s*(?:per|an)\s*hour\b[^.!?]{0,40}\b(?:target|against)\b/iu.test(known) ||
      !VERIFIED_NET_POSITIVE.test(known);
    if (hasNegativeFigure || hasCostOrTargetGap) return 'unsupported_profitability';
  }

  if (
    UNSUPPORTED_AFFORDABILITY_CLAIM.test(trimmed) &&
    !CONDITIONAL_OR_TEST_CLAUSE.test(trimmed) &&
    !PAID_PROOF_AT_NEW_PRICE.test(known)
  ) {
    return 'unsupported_affordability';
  }

  if (PREMATURE_SINGLE_CAUSE.test(trimmed) && !SINGLE_CAUSE_HEDGE.test(trimmed)) {
    return 'premature_single_cause';
  }

  if (FALSE_ACTION_CLAIM.test(trimmed)) {
    return 'false_action_claim';
  }

  return null;
}
