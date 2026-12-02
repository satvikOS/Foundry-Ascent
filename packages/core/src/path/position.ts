import { CRITERION_NAMES, STAGE_DOING } from './playbook/phrases.js';
import { type Decision } from './engine.js';
import { type CriterionState } from './state.js';
import { listed } from './tell.js';
import { type PathTurnInput } from './turn.js';

/**
 * Where the venture stands, as code says it at the top of a "where am I / what should I do" reply
 * (docs/architecture/founder-path.md, "Where am I"): a small table of the stage, what is proven with their evidence and what
 * is still open, and a drawing of the stages with the current one marked; on a call, a sentence or two of the same, said
 * the way a mentor says it. Then what the writer says, in the order of needs over wants: what blocks them now, what they
 * want that comes too early and why, the one step, and what not to do yet.
 */

export interface Position {
  /** The card on a typed reply: the table, then the drawing. */
  readonly text: string;
  /** The same on a call, in one or two spoken sentences. */
  readonly voice: string;
}

export interface Diagnosis {
  /** The open criterion with the thinnest evidence, said plainly. */
  readonly blocking: string;
  /** What they want to do that the record says comes too early, and why; null: nothing of it in what they said. */
  readonly premature: string | null;
  /** What is not for now. */
  readonly notYet: string | null;
}

const lowerFirst = (s: string): string => (s === '' ? s : `${s.charAt(0).toLowerCase()}${s.slice(1)}`);
const nameOf = (c: { readonly id: string; readonly title: string }): string =>
  CRITERION_NAMES[c.id] ?? lowerFirst(c.title.replace(/[.\s]+$/u, ''));
/**
 * A word a cut cell never ends on: an article, a preposition, a conjunction ("pays; the …"), in either case ("pays. The
 * …"), however many stand together ("most of the …").
 */
const DANGLING =
  /(?:\s+(?:the|an?|and|or|of|to|in|on|at|for|with|by|but|so|that|which|who|from|as|if|per|nor|than)[,;:.]*)+$/iu;
/** A cell's words: no pipe, no line break, a few words of the evidence, "…" where it is cut. */
const cell = (text: string, words = 12): string => {
  const said = text
    .replace(/[|\n\r]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const parts = said.split(' ');
  if (parts.length <= words) return said;
  const cut = parts.slice(0, words).join(' ');
  const kept = cut
    .replace(/[,;:.]+$/u, '')
    .replace(DANGLING, '')
    .replace(/[,;:.]+$/u, '');
  return `${kept === '' ? cut : kept} …`;
};
/** Most words a cell of the card's table holds: two columns fit a phone at that. */
const CELL_WORDS = 12;
/** Most rows the card's table has. */
const MOST_ROWS = 5;
/** The head of the card's table, what a reply is read for to show the card once (turn.ts imports it). */
export const CARD_HEAD = '| Proven | Still open |';
/** Most words the card has on a call: a sentence or two, with the step still to come. */
const MOST_SPOKEN_WORDS = 40;
/** A count as it is said ("three"); past twelve, the digits. */
const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
];
const numberWord = (n: number): string => NUMBER_WORDS[n] ?? String(n);
/**
 * A criterion as a person says it on a call, where its name reads as a label ("the user and the payer by name" was spoken
 * verbatim: lab, 2026-12-01).
 */
const SPOKEN_NAMES: Readonly<Record<string, string>> = {
  'idea-who-pays': 'who the user is and who pays',
  'idea-biggest-risk': 'what is most likely to sink it',
};
const words = (text: string): number => text.split(/\s+/u).filter((w) => w !== '').length;
/** A label the drawing may hold (the Mermaid subset: no brackets, quotes, pipes or angle brackets). */
const label = (text: string): string =>
  text
    .replace(/["'`<>[\]{}()|]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

/**
 * The card: the stage as a bold line, a two-column table of what is proven and what is still open, and the stages drawn
 * top to bottom with the current one marked (three columns scrolled on a phone and cut cells mid-word; a left-to-right
 * drawing showed two of seven stages there: lab, 2026-12-01).
 */
export function positionCard(
  input: PathTurnInput,
  decision: Decision,
  known: readonly string[] = [],
): Position {
  const { state } = decision;
  const stages = input.playbook.stages;
  const at = state.stageIndex;
  const count = Math.max(decision.stageCount, stages.length);
  const title = stages[at]?.title ?? decision.stageTitle;
  const short = (c: { readonly id: string; readonly title: string }): string =>
    nameOf(c).replace(/\s*\([^)]*\)/gu, '');
  const order = stages.map((s) => s.stage);
  const stageOf = (c: CriterionState): number => order.indexOf(c.criterion.stage);
  // Proven is what their record shows: a criterion met, or one a record claims for their stage or the next (one record
  // is one row, and claims nothing further on: an experiment claimed "customers who come back" at discovery). A
  // criterion taken as done with no evidence (a stage they were placed at) is not. The current stage's proofs first.
  const claimed = new Set<string>();
  const shows = state.criteria
    .filter((c) => c.evidence !== null && c.evidence.trim() !== '')
    .filter((c) => {
      if (c.status === 'met') return true;
      if (c.status !== 'claimed' || stageOf(c) > at + 1) return false;
      const record = (c.evidence ?? '').trim().toLowerCase();
      if (claimed.has(record)) return false;
      claimed.add(record);
      return true;
    })
    .sort((a, b) => stageOf(b) - stageOf(a));
  // A criterion with its evidence after a colon, within one cell's words.
  const provenCell = (c: CriterionState): string => {
    const name = short(c.criterion);
    return `${name}: ${cell(c.evidence ?? '', Math.max(3, CELL_WORDS - words(name)))}`;
  };
  const proven: string[] = shows.map(provenCell);
  // Facts of their record that no criterion shows yet are what they have too, and first.
  // One record told twice (the second a shorter telling of the first) is one row: the longest telling stays.
  const sameStart = (a: string, b: string): boolean => a.slice(0, 20) === b.slice(0, 20);
  const own = known
    .filter((k) => k.trim() !== '' && !proven.some((p) => p.includes(k.slice(0, 20))))
    .filter(
      (k, i, all) =>
        !all.some(
          (x, j) => j !== i && sameStart(x, k) && (x.length > k.length || (x.length === k.length && j < i)),
        ),
    );
  proven.unshift(...own.map((k) => cell(k, CELL_WORDS)));
  const open = decision.missing.map(short);
  // A row for each thing proven or still open; "nothing yet" / "nothing" on the first when a column is empty.
  const rows = Math.min(MOST_ROWS, Math.max(1, proven.length, open.length));
  const table = [
    CARD_HEAD,
    '|---|---|',
    ...Array.from({ length: rows }, (_x, r) => {
      const has = proven[r] ?? (r === 0 && proven.length === 0 ? 'nothing yet' : '');
      const lacks = open[r] ?? (r === 0 && open.length === 0 ? 'nothing' : '');
      return `| ${cell(has, CELL_WORDS)} | ${cell(lacks, CELL_WORDS)} |`;
    }),
  ].join('\n');
  const stageLine = `**Stage ${String(at + 1)} of ${String(count)}: ${title.replace(/\*/gu, '')}**`;
  const nodes = stages.map((s, i) => {
    const words = label(s.title);
    return i === at ? `  S${String(i + 1)}(You are here: ${words})` : `  S${String(i + 1)}[${words}]`;
  });
  const edges = stages.slice(1).map((_s, i) => `  S${String(i + 1)} --> S${String(i + 2)}`);
  const drawing = ['```mermaid', 'flowchart TD', ...nodes, ...edges, '```'].join('\n');
  // Said aloud it is a sentence or two, as a mentor says it (a call has some 65 words): the stage and what they do there,
  // then what is shown, named and never read out of their evidence, and what is still open, which the writer takes up as
  // what blocks them. Two of each at most, and fewer when the names run long.
  const spoken = (c: { readonly id: string; readonly title: string }): string =>
    SPOKEN_NAMES[c.id] ?? short(c);
  const met = shows.map((c) => spoken(c.criterion));
  const still = decision.missing.map(spoken);
  const where = `You are on stage ${numberWord(at + 1)} of ${numberWord(count)}, ${STAGE_DOING[state.stage]}.`;
  const said = (shown: number, open: number): string => {
    const has = shown === 0 ? '' : `You have shown ${listed(met.slice(0, shown))}`;
    const lacks = open === 0 ? '' : `what is still open is ${listed(still.slice(0, open))}`;
    const rest =
      has !== '' && lacks !== ''
        ? `${has}, and ${lacks}.`
        : has !== ''
          ? `${has}.`
          : lacks !== ''
            ? `${lacks.charAt(0).toUpperCase()}${lacks.slice(1)}.`
            : '';
    return rest === '' ? where : `${where} ${rest}`;
  };
  const fewer: readonly (readonly [number, number])[] = [
    [2, 2],
    [2, 1],
    [1, 1],
    [1, 0],
    [0, 1],
    [0, 0],
  ];
  const voice =
    fewer
      .map(([shown, open]) => said(Math.min(shown, met.length), Math.min(open, still.length)))
      .find((v) => words(v) <= MOST_SPOKEN_WORDS) ?? where;
  return { text: `${stageLine}\n\n${table}\n\n${drawing}`, voice };
}

const BUILDS =
  /\b(?:build(?:ing)?|code|coding|app|website|platform|develop(?:ing)?|prototype|launch(?:ing)?|mvp)\b/iu;
const RAISES = /\b(?:rais(?:e|ing)|investors?|funding|fundraising|vc|angels?|pitch deck|seed round)\b/iu;
const GROWS = /\b(?:ads|advertis\w*|marketing campaign|hire|hiring|scale|scaling|expand\w*)\b/iu;
/** Stages before which nobody has paid: building, raising and growing come after a customer does. */
const BEFORE_PAYING: ReadonlySet<string> = new Set(['idea', 'discovery', 'validation']);

/** What the writer says first, then what comes too early, by what they said and where the record has them. */
export function diagnosisOf(input: PathTurnInput, decision: Decision): Diagnosis {
  const { state } = decision;
  const thin = state.criteria
    .filter((c) => c.status !== 'met')
    .sort((a, b) => (a.evidence ?? '').length - (b.evidence ?? '').length)[0];
  const first = decision.missing[0] ?? thin?.criterion ?? null;
  const evidence =
    thin !== undefined && first !== null && thin.criterion.id === first.id ? thin.evidence : null;
  const blocking =
    first === null
      ? `nothing open on stage ${String(state.stageIndex + 1)}: the next stage's goal`
      : `${nameOf(first)}: ${evidence === null || evidence.trim() === '' ? 'nothing shown yet' : cell(evidence)}`;
  const early = BEFORE_PAYING.has(state.stage);
  const said = input.message;
  const premature = !early
    ? null
    : RAISES.test(said)
      ? 'raising money before a customer pays: an investor asks for the paying customer first'
      : BUILDS.test(said)
        ? 'building before anyone has paid for it: what they pay for decides what to build'
        : GROWS.test(said)
          ? 'spending on growth before the first customers stay'
          : null;
  const next = input.playbook.stages[state.stageIndex + 1];
  return {
    blocking,
    premature,
    notYet:
      premature !== null
        ? (premature.split(':')[0] ?? null)
        : next === undefined
          ? null
          : lowerFirst(next.title),
  };
}
