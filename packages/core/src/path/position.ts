import { CRITERION_NAMES } from './playbook/phrases.js';
import { type Decision } from './engine.js';
import { type PathTurnInput } from './turn.js';

/**
 * Where the venture stands, as code says it at the top of a "where am I / what should I do" reply
 * (docs/architecture/founder-path.md, "Where am I"): a small table of the stage, what is proven with their evidence and what
 * is still open, and a drawing of the stages with the current one marked; on a call, one sentence of the same. Then what the
 * writer says, in the order of needs over wants: what blocks them now, what they want that comes too early and why, the one
 * step, and what not to do yet.
 */

export interface Position {
  /** The card on a typed reply: the table, then the drawing. */
  readonly text: string;
  /** The same on a call, in one sentence. */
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
/** A cell's words: no pipe, no line break, a few words of the evidence. */
const cell = (text: string, words = 12): string => {
  const said = text
    .replace(/[|\n\r]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const cut = said.split(' ').slice(0, words).join(' ');
  return cut.length < said.length ? `${cut.replace(/[,;:.]+$/u, '')} …` : cut;
};
/** Most rows the card's table has. */
const MOST_ROWS = 5;
/** A label the drawing may hold (the Mermaid subset: no brackets, quotes, pipes or angle brackets). */
const label = (text: string): string =>
  text
    .replace(/["'`<>[\]{}()|]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

/** The card: the stage, what is proven, what is still open, and the stages drawn with the current one marked. */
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
  // Proven is what their record shows: a criterion taken as done with no evidence (a stage they were placed at) is not.
  const shows = state.criteria.filter(
    (c) => c.status !== 'open' && c.evidence !== null && c.evidence.trim() !== '',
  );
  const proven: string[] = shows.map((c) => `${short(c.criterion)}: ${cell(c.evidence ?? '', 8)}`);
  // Facts of their record that no criterion shows yet are what they have too, and first.
  const own = known.filter((k) => k.trim() !== '' && !proven.some((p) => p.includes(k.slice(0, 20))));
  // Whole as they said it, where it is a line ("three friends said they …" lost what they said).
  proven.unshift(...own.map((k) => cell(k, 22)));
  const open = decision.missing.map(short);
  // A row for each thing proven or still open, the stage on the first.
  const rows = Math.min(MOST_ROWS, Math.max(1, proven.length, open.length));
  const table = [
    '| Stage | Proven | Still open |',
    '|---|---|---|',
    ...Array.from({ length: rows }, (_x, r) => {
      const stage = r === 0 ? `${String(at + 1)} of ${String(count)}: ${cell(title, 8)}` : '';
      const has = proven[r] ?? (r === 0 && proven.length === 0 ? 'nothing yet' : '');
      const lacks = open[r] ?? (r === 0 && open.length === 0 ? 'nothing' : '');
      return `| ${stage} | ${cell(has, 22)} | ${cell(lacks, 12)} |`;
    }),
  ].join('\n');
  const nodes = stages.map((s, i) => {
    const words = label(s.title);
    return i === at ? `  S${String(i + 1)}(You are here: ${words})` : `  S${String(i + 1)}[${words}]`;
  });
  const edges = stages.slice(1).map((_s, i) => `  S${String(i + 1)} --> S${String(i + 2)}`);
  const drawing = ['```mermaid', 'flowchart LR', ...nodes, ...edges, '```'].join('\n');
  // Said aloud it is short (a call has some 65 words): what is met is named, never read out of their evidence; what is open
  // is the writer's to say, as what blocks them.
  const met = shows.map((c) => short(c.criterion));
  const shown = met.length === 0 ? '' : `; done so far: ${met.slice(0, 2).join(' and ')}`;
  return {
    text: `${table}\n\n${drawing}`,
    voice: `You are on stage ${String(at + 1)} of ${String(count)}, ${lowerFirst(title)}${shown}.`,
  };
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
