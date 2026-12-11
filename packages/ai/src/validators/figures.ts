/**
 * Figures in a reply that nobody gave: a price, a percentage, a threshold or a target the coach made up as an example.
 *
 * Live pilot 42124259353: 32 replies carried a figure that appeared nowhere in what the student said or the program's
 * sources ("ask if they'd pay $2 a month", "if fewer than 15 percent keep using it, stop"), and 11 more proposed one as
 * an example ("say, $1 per seat"). Arithmetic on the student's own numbers was fine and stays fine. The doctrine that
 * asked for a kill criterion "in numbers" is gone (Thomas, ADR-0021) and the prompt says to use the founder's numbers,
 * compute openly, or say what to measure; on the way out:
 *
 * - {@link inventedFigures} reads which money and percentage figures of a reply nobody gave (neither the founder's
 *   messages, the notes kept of them, nor the sources shown, nor arithmetic on those numbers): counted on the turn
 *   record (`invented_figure:n`, `proposed_figure:n`), so the lab and production can see the rate;
 * - {@link withoutExampleFigures} leaves out an aside that only offers a made-up figure as an example ("(say, $10 a
 *   month)", "— e.g. 40 percent —", "(even $5–$10)"). The sentence around it stands; nothing else of the reply is touched.
 * - {@link withoutInventedFigures} (coaching v3: pilot v3 still stated 30 made-up figures) says a figure nobody gave by
 *   what it is, where a price is offered or asked and the sentence reads as well without the number: "offer a $10 gift
 *   card" → "offer a gift card", "add a 10 percent discount" → "add a discount", "would you pay $2/month for it" →
 *   "would you pay a monthly price for it", "sell it at $30 per unit" → "sell it at a set price per unit". Any other
 *   made-up figure (an estimate, a fact about the market: "Tutors in Accra usually charge 50 to 100 cedis an hour",
 *   "Kenya has about 50 million people") stays as written and is counted, not removed: the sentence would not read
 *   without it, and the prompt's rule is what keeps it out.
 *
 * When the founder asked for a number ("how much should I charge per session?"), the prompt has Thomas give a reasoned
 * range (conversation-state.ts `asksForNumber`): that range is the answer, so neither scrubber touches it (`asked`); it
 * is still counted. Known numbers are read from digits and from words ("I charge fifty cedis"), so a figure the founder
 * spelled out is theirs when Thomas says it back in digits.
 */

/**
 * Money in any currency, as the lab's live checks read it (ops/lab conversation_lab/live/checks.py `NUMBER`; the cases
 * both must agree on are evals/tests/fixtures/figure_cases.json). Lab run 42238272157: "a local tutor at, say, 50–100
 * cedis an hour" was a made-up local rate that neither the product nor the lab read as a figure (only "$", "€", "£").
 */
const MONEY_SIGN = '[$€£₵₦₹¥₩]';
const MONEY_CODE =
  '(?:USD|EUR|GBP|GHS|GH₵|NGN|KES|KSh|Ksh|ZAR|INR|Rs\\.?|UGX|TZS|RWF|ETB|XOF|XAF|EGP|MAD|CAD|AUD|CFA)';
const MONEY_WORD =
  '(?:dollars?|bucks|euros?|pounds?|quid|pence|cents?|cedis?|pesewas|naira|kobo|shillings?|rand|rupees?|pesos?|reais|yen|yuan|renminbi|dirhams?|riyals?|francs?|birr|kwacha|taka|ringgit|baht|lira|zloty)';
const AMOUNT = '\\d[\\d,]*(?:\\.\\d+)?';
const SCALE = '(?:k|m|bn|million|billion|thousand)';
const RANGE_TO = '\\s?(?:-|–|—|to)\\s?';
/** The figure shapes: a sign or a code first, or a currency word, %, "million" or "billion" after. */
const FIGURE_SOURCE = [
  // "$1,200", "$1.5k", "GHS 80", "₦5,000", "$5–$10".
  `(?:${MONEY_SIGN}|(?<![\\p{L}\\p{N}])${MONEY_CODE}\\s?)\\s?${AMOUNT}(?:\\s?${SCALE}(?![\\p{L}]))?(?:${RANGE_TO}(?:${MONEY_SIGN}\\s?)?${AMOUNT}(?:\\s?${SCALE}(?![\\p{L}]))?)?`,
  // "40%", "15 percent", "10–15%".
  `${AMOUNT}(?:${RANGE_TO}${AMOUNT})?\\s?(?:%|percent|per cent)`,
  // "50–100 cedis", "300 shillings", "2 million dollars".
  `${AMOUNT}(?:${RANGE_TO}${AMOUNT})?(?:\\s?${SCALE})?\\s?(?:${MONEY_WORD}|${MONEY_CODE})(?![\\p{L}])`,
  // A market size or a statistic: "2 million students", "1.5 billion".
  `${AMOUNT}(?:${RANGE_TO}${AMOUNT})?\\s?(?:million|billion)(?![\\p{L}])`,
].join('|');
/** A money or percentage figure ("$1,200", "$1.5k", "40%", "15 percent", "$2/month", "50–100 cedis", "GHS 80"). */
const FIGURE = new RegExp(FIGURE_SOURCE, 'giu');
const PERCENT = /%|percent|per cent/i;

/** Any number in known text ("40 firm orders", "$3.50", "70%"); "6.2 months" is no 6.2 million. */
const NUMBER = /\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|bn|millions?|billions?|thousands?)(?!\p{L}))?/giu;

function valueOf(token: string): number | null {
  const m = /(\d[\d,]*(?:\.\d+)?)(?:\s?(k|m|bn|million|billion|thousand)s?(?!\p{L}))?/iu.exec(token);
  if (m?.[1] === undefined) return null;
  const base = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(base)) return null;
  const unit = (m[2] ?? '').toLowerCase();
  const scale =
    unit === 'k' || unit === 'thousand'
      ? 1e3
      : unit === 'm' || unit === 'million'
        ? 1e6
        : unit === 'bn' || unit === 'billion'
          ? 1e9
          : 1;
  return base * scale;
}

/** The numbers `text` holds, as values. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(NUMBER)) {
    const v = valueOf(m[0]);
    if (v !== null) out.push(v);
  }
  return out;
}

/** Number words and their values (a Map: "constructor" is no number). */
const WORD_UNITS: ReadonlyMap<string, number> = new Map([
  ...'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
    .split(' ')
    .map((w, i) => [w, i] as const),
  ...'twenty thirty forty fifty sixty seventy eighty ninety'
    .split(' ')
    .map((w, i) => [w, (i + 2) * 10] as const),
]);
const WORD_SCALES: ReadonlyMap<string, number> = new Map([
  ['thousand', 1e3],
  ['million', 1e6],
  ['billion', 1e9],
]);

/**
 * The numbers `text` spells out in words ("fifty cedis", "two hundred and fifty", "a thousand", "twenty-five"), as
 * values. A lone "one" or "zero" is left out: "the one I sell" is no figure, and 1 would make every "$1" theirs.
 */
export function spelledNumbersIn(text: string): number[] {
  const out: number[] = [];
  // Punctuation ends a number ("a thousand, twenty-five" is two); a hyphen joins one ("twenty-five").
  const words = text.toLowerCase().match(/[a-z]+|[^a-z\s-]+/g) ?? [];
  let total = 0;
  let current = 0;
  let seen = 0;
  const end = (): void => {
    const value = total + current;
    if (seen > 0 && !(seen === 1 && value <= 1)) out.push(value);
    total = 0;
    current = 0;
    seen = 0;
  };
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] ?? '';
    const next = words[i + 1] ?? '';
    const numeric = (x: string): boolean => WORD_UNITS.has(x) || x === 'hundred' || WORD_SCALES.has(x);
    const unit = WORD_UNITS.get(w);
    const scale = WORD_SCALES.get(w);
    if (unit !== undefined) {
      current += unit;
      seen += 1;
    } else if (w === 'hundred') {
      current = (current === 0 ? 1 : current) * 100;
      seen += 2;
    } else if (scale !== undefined) {
      total += (current === 0 ? 1 : current) * scale;
      current = 0;
      seen += 2;
    } else if (w === 'a' && (next === 'hundred' || WORD_SCALES.has(next))) {
      if (seen > 0) end();
    } else if (w === 'and' && seen > 0 && numeric(next)) {
      // "two hundred and fifty".
    } else if (seen > 0) end();
  }
  if (seen > 0) end();
  return out;
}

/** The numbers known text holds, in digits or in words. */
export function knownNumbersIn(text: string): number[] {
  return [...numbersIn(text), ...spelledNumbersIn(text)];
}

function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 0.011);
}

/**
 * Everyday scalings said in words ("half of", "a third", "per year", "per week"): a money figure that is one of these of a
 * known number is arithmetic on it (never a percentage: too many would match by chance).
 */
const SCALES = [0.5, 0.25, 1 / 3, 2, 4, 12, 52, 1 / 12, 1 / 52];

/**
 * The periods a known number, or a product of two, is carried over when the reply shows it ("20 boxes a day at ₦500,
 * you'd make ₦70,000 a week"; "₦500 a day is ₦3,500 a week"): a review of B1 found Thomas's own arithmetic on the
 * founder's numbers said as "a weekly price". Only numbers shown before the figure in its sentence count, as the lab's
 * checks read them (ops/lab live/checks.py `_operands`): a count times 30 is otherwise a month by chance.
 */
const PERIODS = [4, 7, 12, 30, 52, 365];
/** Minutes per hour for cycle-time rate conversions (`price * 60 / minutes`, `rate * minutes / 60`). */
const TIME_RATIO = 60;

/** Most known numbers combined pairwise (arithmetic on a long pasted table stays bounded). */
const MAX_KNOWN = 40;

/**
 * Whether `value` is one of the known numbers, or arithmetic on two of them (sum, difference, product, quotient,
 * time-rate conversion via 60 minutes/hour, or a quotient as a percentage), within rounding; or, on the known numbers
 * `shown` before it in its sentence, one or a product of two carried over a period ({@link PERIODS}), or a product of three.
 */
function derivable(
  value: number,
  known: readonly number[],
  percent: boolean,
  shown: readonly number[] = [],
): boolean {
  const scaled = (k: number): boolean =>
    close(value, k) ||
    (!percent &&
      (SCALES.some((f) => close(value, k * f)) ||
        close(value, k * TIME_RATIO) ||
        close(value, k / TIME_RATIO)));
  if (known.some(scaled)) return true;
  const nums = known.slice(0, MAX_KNOWN);
  for (let i = 0; i < nums.length; i += 1) {
    for (let j = 0; j < nums.length; j += 1) {
      const a = nums[i] ?? 0;
      const b = nums[j] ?? 0;
      if (i !== j) {
        if (close(value, a + b) || close(value, a - b) || close(value, a * b)) return true;
        if (b !== 0 && (close(value, a / b) || (percent && close(value, (a / b) * 100)))) return true;
        if (
          !percent &&
          b > 0 &&
          b <= 180 &&
          (close(value, (a * TIME_RATIO) / b) || close(value, (a * b) / TIME_RATIO))
        )
          return true;
        if (percent && b !== 0 && close(value, ((a - b) / b) * 100)) return true;
      }
    }
  }
  if (percent) return false;
  const ops = shown.slice(-MAX_SHOWN);
  for (let i = 0; i < ops.length; i += 1) {
    const a = ops[i] ?? 0;
    if (
      PERIODS.some((f) => close(value, a * f)) ||
      close(value, a * TIME_RATIO) ||
      close(value, a / TIME_RATIO)
    )
      return true;
    for (let j = i + 1; j < ops.length; j += 1) {
      const b = ops[j] ?? 0;
      if (PERIODS.some((f) => close(value, a * b * f))) return true;
      if (b > 0 && b <= 180 && (close(value, (a * TIME_RATIO) / b) || close(value, (a * b) / TIME_RATIO)))
        return true;
      if (a > 0 && a <= 180 && (close(value, (b * TIME_RATIO) / a) || close(value, (b * a) / TIME_RATIO)))
        return true;
      for (let k = j + 1; k < ops.length; k += 1) if (close(value, a * b * (ops[k] ?? 0))) return true;
    }
  }
  return false;
}

/**
 * Whether `value` is one of the `known` numbers, or everyday arithmetic on them (the same reading the figures of a reply
 * get): what a cited sentence may state (validators/citation-support.ts).
 */
export function isKnownNumber(value: number, known: readonly number[], percent = false): boolean {
  return derivable(value, known, percent);
}

/** Most numbers shown before a figure that its arithmetic is read on (the latest ones). */
const MAX_SHOWN = 8;

/** The known numbers said before `index` in its sentence of `text` (the arithmetic a figure shows). */
function shownBefore(text: string, index: number, known: readonly number[]): number[] {
  const head = text.slice(0, index);
  const from = Math.max(
    head.lastIndexOf('. '),
    head.lastIndexOf('! '),
    head.lastIndexOf('? '),
    head.lastIndexOf('\n'),
  );
  return numbersIn(head.slice(from + 1)).filter((n) => n !== 0 && known.some((k) => close(n, k)));
}

/**
 * Words before a figure that offer it as an example, a condition or a target ("say", "e.g.", "aim for", "if it's
 * under"), at most 24 characters before it: the lab's `_PROPOSED` (ops/lab live/checks.py), word for word, so both
 * split the same figures. "About", "around", "roughly", "like", "over" and "under" are claims, not proposals.
 */
const PROPOSED_CUE =
  /(?:\b(?:say|e\.g\.|for example|for instance|suppose|imagine|aim for|target(?:ing)?(?: of)?|goal of|threshold of|set (?:a|the|your) (?:bar|threshold|target|cap) (?:at|of)|cap(?:ped)? at|kill (?:it )?(?:if|at|below)|if(?: (?:it'?s|you get|you see|you hit|fewer than|more than|less than|under|over|below|above|at least))?)\b[^.?!\d]{0,24})$/iu;

export interface InventedFigures {
  /** Figures stated as fact that nobody gave. */
  readonly unsourced: readonly string[];
  /** Figures offered as an example, a condition or a target that nobody gave. */
  readonly proposed: readonly string[];
}

/** The money and percentage figures of `answer` that `known` (what the founder said, the sources shown) does not give. */
export function inventedFigures(answer: string, known: string): InventedFigures {
  const knownNumbers = knownNumbersIn(known);
  const unsourced: string[] = [];
  const proposed: string[] = [];
  for (const m of answer.matchAll(FIGURE)) {
    // Every number of the figure: one end of a range nobody gave makes the range made up.
    const values = numbersIn(m[0]);
    if (values.length === 0) continue;
    const percent = PERCENT.test(m[0]);
    const shown = shownBefore(answer, m.index, knownNumbers);
    if (values.every((value) => derivable(value, knownNumbers, percent, shown))) continue;
    const before = answer.slice(Math.max(0, m.index - 40), m.index);
    // Only a percentage is ever a bar the founder sets: a price, a rate or a size is a claim about the market.
    const offered = percent && PROPOSED_CUE.test(before);
    (offered ? proposed : unsourced).push(m[0].trim());
  }
  return { unsourced, proposed };
}

/** An aside that offers an example: "(say, $10 a month)", "— e.g. 40% —", "(even $5–$10)". */
const EXAMPLE_ASIDE =
  /\s?\((?:say|e\.?g\.?|for example|for instance|something like|maybe|like|roughly|around|about|even|just|only)\b[^()\n]{0,120}\)|\s?[—–]\s?(?:say|e\.?g\.?|for example|for instance|something like|maybe)\b[^—–\n]{0,120}[—–]\s?/giu;

/**
 * An example price set off by commas, and the preposition it hangs from: "a local tutor at, say, 50–100 cedis an hour."
 * (lab run 42238272157), "Charge, say, $5 a crate, and…", "A tutor at, for example, GHS 80 a session would…". It ends
 * where its clause does (punctuation, or the verb or conjunction the sentence goes on with).
 */
const COMMA_EXAMPLE = new RegExp(
  String.raw`(?:\s+(at|for|of|around|about|costing|charging))?,\s*(?:say|e\.g\.|for example|for instance),?\s+(${FIGURE_SOURCE})(?:\s?(?:\/\s?|\ban? |\bper |\beach )(\p{L}+))?(,(?=\s+(?:and|or|then|so)\b))?(?=\s*(?:[,.;:!?)]|$)|\s+(?:would|will|could|might|can|is|are|was|and|or|but|so|which|that|to|still)\b)`,
  'giu',
);

/** Most words a clause may have before a removed example and still be a bare verb ("Charge", "Price it at"). */
const BARE_CLAUSE_WORDS = 3;

/**
 * What stands where a comma-set example price was (see {@link COMMA_EXAMPLE}): the price by its role where the clause
 * offers it per unit ("Charge, say, $5 a crate, and see" → "Charge a set price per crate, and see"; "Try a price, for
 * example, 40 cedis a session" → "Try a price per session"), else nothing, and the comma after it goes when what is
 * left before it is a bare verb ("Price it at, say, 200 naira, and see who pays" → "Price it and see who pays"). A review
 * of B1: "Charge, and see who keeps them." read as clipped.
 */
function commaExampleRole(
  before: string,
  preposition: string | undefined,
  unit: string | undefined,
  comma: string | undefined,
): string {
  const clause = before.split(/[.!?\n]\s*/u).pop() ?? '';
  const trailing = comma ?? '';
  if (unit !== undefined && /\bprices?$/iu.test(clause.trimEnd())) return ` per ${unit}${trailing}`;
  if (unit !== undefined && OFFERING.test(clause)) {
    return `${preposition === undefined ? '' : ` ${preposition}`} a set price per ${unit}${trailing}`;
  }
  const words = clause.split(/\s+/u).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return words <= BARE_CLAUSE_WORDS ? '' : trailing;
}

/**
 * `answer` without the asides that only offer a made-up figure as an example (see the module comment): in parentheses
 * or dashes, or a money example set off by commas ({@link COMMA_EXAMPLE}). An aside whose figures the founder or a
 * source gave stays, and so does a percentage offered as a bar.
 */
export function withoutExampleFigures(
  answer: string,
  known: string,
  asked = false,
): { readonly text: string; readonly removed: number } {
  // They asked for a number: the range offered is the answer (see the module comment).
  if (asked) return { text: answer, removed: 0 };
  let removed = 0;
  const withoutCommaExamples = answer.replace(
    COMMA_EXAMPLE,
    (
      aside: string,
      preposition: string | undefined,
      figure: string,
      unit: string | undefined,
      comma: string | undefined,
      at: number,
      all: string,
    ) => {
      if (PERCENT.test(figure)) return aside;
      const invented = inventedFigures(figure, known);
      if (invented.unsourced.length + invented.proposed.length === 0) return aside;
      removed += 1;
      return commaExampleRole(all.slice(0, at), preposition, unit, comma);
    },
  );
  const text = withoutCommaExamples.replace(EXAMPLE_ASIDE, (aside) => {
    if (
      inventedFigures(aside, known).proposed.length + inventedFigures(aside, known).unsourced.length ===
      0
    ) {
      return aside;
    }
    removed += 1;
    // A dash aside joins the words around it ("of that — say $1 — so" → "of that so").
    return /^\s?[—–]/.test(aside) ? ' ' : '';
  });
  return removed === 0
    ? { text: answer, removed: 0 }
    : { text: text.replace(/ {2,}/g, ' ').replace(/ +([,.;:!?])/g, '$1'), removed };
}

/** A money or percentage figure, or a range of two ("$5–$10", "10 to 15 percent", "50–100 cedis"). */
const FIGURE_OR_RANGE = `(?:${FIGURE_SOURCE})`;

/** "a $10 gift card", "an 8% cut": an article, the figure, then the thing it prices. */
const PRICED_THING = new RegExp(
  String.raw`\b([Aa]n?) (${FIGURE_OR_RANGE}) (?!(?:per|a|an|each|for|to|or|and|in|of|on|at|from|off|more|less|or)\b)(?=(\p{L}[\p{L}'’-]*))`,
  'gu',
);

/** A hedge before a price ("around $15 a session"): said by its role, the price needs none ("around a set price"). */
const PRICE_HEDGE = String.raw`(?:around|about|roughly|approximately|something like|maybe|perhaps)\s+`;

/**
 * "$2/month", "$30 per unit", "$10 a session", "50 cedis an hour": a price per period or per item, with a hedge before
 * it, and "price it at" before that ("Price it at 40 cedis per session" is said "Price it per session").
 */
const PRICE_PER = new RegExp(
  String.raw`(\bpric(?:e|ing) (?:it|them|this|that|each one) at\s+)?(${PRICE_HEDGE})?(?<!\b(?:the|that|this|your|their|our|my|its|a|an) )(${FIGURE_OR_RANGE})\s?(?:/\s?|\ban? |\bper |\beach )(month|week|year|day|term|semester|seat|user|session|class|lesson|unit|order|head|person|student|household|customer|family|box|crate|bag|sack|plate|meal|cup|bottle|item|piece|pack|ticket|ride|trip|delivery|kit|test|visit|night|hour|page|copy|kilo|litre|liter|dozen)\b`,
  'giu',
);

const PERIOD: Readonly<Record<string, string>> = {
  day: 'daily',
  month: 'monthly',
  week: 'weekly',
  year: 'yearly',
};

/** Where a verb of offering may stand: a clause's start, after "you", "we", a modal, "try", "then"… (never "they"). */
const OFFER_LEAD = String.raw`(?:^[\s*_"“]*|[:;(—–]\s*|,\s+|\b(?:you|we|i|to|could|would|should|might|can|will|then|and|or|just|first|maybe|perhaps|try|consider|start by)\s+)`;

/**
 * The clause before a figure offers or asks a price: a verb of offering, charging or selling ("Offer a small reward
 * (a…", "Add a…", "Sell it at…", "charge…"), or paying asked of someone ("would you pay…", "willing to pay…", "ask
 * them to pay…"). Only there is a made-up figure said by its role: a figure stated as an estimate or a fact ("Rent alone
 * is likely $1,200 a month", "A 30% margin is healthy", "Most cafés pay $4 a box") would lose its meaning without its
 * number, so it stays as written and is counted (review of coaching v3).
 */
const OFFERING = new RegExp(
  String.raw`(?:${OFFER_LEAD}(?:offer(?:ing)?|add(?:ing)?(?! up)|charg(?:e|ing)|sell(?:ing)?|pric(?:e|ing) (?:it|them|this|that|the \w+)|quot(?:e|ing)|propos(?:e|ing)|ask(?:ing)? for)\b|\b(?:would|will|could|ask \p{L}+ to|willing to|ready to|happy to|want to)\s+(?:(?:you|they|people|customers|parents|\p{L}+s)\s+)?pay\b|\b(?:you|they|we|people)['’]d\s+pay\b)[^.!?\n]*$`,
  'iu',
);

/**
 * Words that make a figure the result of the sentence's arithmetic, never the thing offered ("…, you'd make ₦70,000 a
 * week", "that's 105 cedis a week", "= $480 a term"): such a figure is never said by its role (a review of B1: "you'd
 * make a weekly price").
 */
const RESULT_CUE =
  /(?:\bthat['’]s|\bthat is|\bthat would be|\bthat comes to|\bwhich is|\bwhich comes to|\b(?:you|they|we|i)(?:['’]d|['’]ll| would| will| could| can)? (?:make|earn|clear|bring in|take home|net|gross|end up with)|\bcomes? (?:out )?to|\badds? up to|\bworks? out (?:to|at)|\btotal(?:s|ling|ing)?(?: of)?|\bgives? you|\bin total|=)\s*(?:about|around|roughly|nearly|almost|over|under|just|only)?\s*$/iu;

/** Whether the figure at `index` of `text` is offered or asked as a price ({@link OFFERING}), not a result. */
function offeredAt(text: string, index: number): boolean {
  if (RESULT_CUE.test(text.slice(Math.max(0, index - 40), index))) return false;
  const from = Math.max(0, index - 80);
  const parts = text.slice(from, index).split(/[.!?\n]\s/u);
  // A clause cut by the window does not start where the window does.
  const clause = parts.length === 1 && from > 0 ? `… ${parts[0] ?? ''}` : (parts.pop() ?? '');
  return OFFERING.test(clause);
}

/** The article for a word ("a gift card", "an evening class"). */
function articleFor(word: string, capital: boolean): string {
  const an = /^(?:[aeio]|u(?!n[aeiou]|ni|s[aeiou]|r[aeiou]|tility)|hour|honest)/iu.test(word);
  const article = an ? 'an' : 'a';
  return capital ? `${article.charAt(0).toUpperCase()}${article.slice(1)}` : article;
}

/**
 * `answer` with each figure nobody gave said by what it is where that reads as well (see the module comment): figures
 * the founder or a source gave, arithmetic on theirs, and figures offered as an example, condition or target are left
 * as they are (the last are counted as proposed). `removed` counts the figures taken out.
 */
export function withoutInventedFigures(
  answer: string,
  known: string,
  asked = false,
): { readonly text: string; readonly removed: number } {
  // They asked for a number: the range offered is the answer (see the module comment).
  if (asked) return { text: answer, removed: 0 };
  const invented = new Set(inventedFigures(answer, known).unsourced.map((f) => f.replace(/\s+/g, ' ')));
  if (invented.size === 0) return { text: answer, removed: 0 };
  const madeUp = (figure: string): boolean => {
    for (const m of figure.matchAll(FIGURE)) if (invented.has(m[0].trim().replace(/\s+/g, ' '))) return true;
    return false;
  };
  let removed = 0;
  let text = answer.replace(
    PRICED_THING,
    (whole, article: string, figure: string, next: string, at: number) => {
      if (!madeUp(figure) || !offeredAt(answer, at)) return whole;
      removed += 1;
      return `${articleFor(next, article.startsWith('A'))} `;
    },
  );
  text = text.replace(
    PRICE_PER,
    (
      whole,
      priceAt: string | undefined,
      hedge: string | undefined,
      figure: string,
      per: string,
      at: number,
      all: string,
    ) => {
      const figureAt = at + (priceAt?.length ?? 0) + (hedge?.length ?? 0);
      if (!madeUp(figure) || !offeredAt(all, figureAt)) return whole;
      removed += 1;
      const period = PERIOD[per.toLowerCase()];
      if (priceAt !== undefined) {
        // "Price it at 40 cedis per session" → "Price it per session"; "… $10 a month" → "Price it monthly".
        const verb = priceAt.replace(/\s+at\s+$/iu, '');
        return period === undefined ? `${verb} per ${per}` : `${verb} ${period}`;
      }
      const role = period === undefined ? `a set price per ${per}` : `a ${period} price`;
      // A hedge that opened its sentence leaves its capital to the role.
      return hedge !== undefined && /^\p{Lu}/u.test(hedge) ? `A${role.slice(1)}` : role;
    },
  );
  return removed === 0 ? { text: answer, removed: 0 } : { text, removed };
}

/** Counts this small stand by themselves (the lab's `SMALL_COUNT`): "three of them", "5 people". */
const SMALL_COUNT = 12;
const MONTHS =
  /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*$|\b(?:on|by|until|before|since|from)\s*$/iu;

/**
 * Figures of a unit that nothing grounds, as the lab's `grounded_figures` reads a reply: money and percentages of any size,
 * and counts above a dozen, that are neither given (`known`) nor arithmetic on the numbers the reply has shown so far
 * (`shownText`, those of them that are known) or the founder's message (`founder`). Days, times, years and list numbers are
 * no figures.
 */
export function ungroundedFigures(
  unit: string,
  options: { readonly known: string; readonly shownText: string; readonly founder: string },
): string[] {
  const known = knownNumbersIn(options.known);
  const isKnown = (v: number): boolean => known.some((k) => close(v, k));
  // What the reply showed already passed this check: it grounds what follows.
  const pool = new Set([
    ...numbersIn(options.shownText),
    ...knownNumbersIn(options.founder),
    ...numbersIn(unit).filter(isKnown),
  ]);
  const open: { readonly text: string; readonly values: number[]; readonly percent: boolean }[] = [];
  const taken: [number, number][] = [];
  for (const m of unit.matchAll(FIGURE)) {
    taken.push([m.index, m.index + m[0].length]);
    open.push({ text: m[0].trim(), values: numbersIn(m[0]), percent: PERCENT.test(m[0]) });
  }
  for (const m of unit.matchAll(/(?<![\d.,:/$€£])\d[\d,]*(?:\.\d+)?(?![\d,:/]|\.\d)/gu)) {
    if (taken.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const v = Number(m[0].replace(/,/g, ''));
    if (!Number.isFinite(v) || (Number.isInteger(v) && v <= SMALL_COUNT) || (v >= 1900 && v <= 2100))
      continue;
    const before = unit.slice(Math.max(0, m.index - 12), m.index);
    if (MONTHS.test(before) || /\[E?$/u.test(before) || /^\s*[.)]\s/u.test(unit.slice(m.index + m[0].length)))
      continue;
    open.push({ text: m[0], values: [v], percent: false });
  }
  // Figures may build on each other ("41 of 50 lit up, so 82%"): read until nothing changes.
  let left = open.filter((f) => !f.values.every(isKnown));
  for (let changed = true; changed;) {
    changed = false;
    const ops = [...pool];
    for (const f of left) {
      if (f.values.every((v) => isKnown(v) || derivable(v, ops, f.percent, ops))) {
        for (const v of f.values) pool.add(v);
        changed = true;
      }
    }
    if (changed) left = left.filter((f) => !f.values.every((v) => pool.has(v)));
  }
  return left.map((f) => f.text);
}
