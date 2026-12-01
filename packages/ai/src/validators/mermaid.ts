/**
 * The Mermaid a chat reply may draw (docs/architecture/founder-path.md, "Structured replies"): the flowchart subset the web
 * draws, read by the same parser (`@foundry/contracts/flowchart`), so what the gate shows is what the chat can draw:
 *
 * - the first line is `flowchart TD` or `LR` (`graph`, `TB` as synonyms);
 * - a node is an id of letters, digits and `_` (never a Mermaid keyword), with a label in `[ ]`, `( )` or `{ }`;
 * - an edge is `A --> B` or `A -->|label| B`, and edges may chain;
 * - a label holds words and plain punctuation: no quotation mark, bracket, pipe, HTML, entity or backtick.
 *
 * On top of it the gate refuses a label that is a link (the program gives links; a drawing never does). Anything else makes
 * the block invalid: it is not shown, and its labels become a numbered list.
 */

import { parseFlowchart } from '@foundry/contracts/flowchart';

export interface MermaidRead {
  /** The block is of the subset. */
  readonly ok: boolean;
  /** Its labels, nodes first in the order they appear, then edge labels: the words of the drawing. */
  readonly labels: readonly string[];
}

const LINKISH = /\b(?:https?|javascript|data|file):|www\./iu;

/** Reads a fenced block's body (without its fences): whether it is of the subset, and its labels either way. */
export function readMermaid(body: string): MermaidRead {
  const chart = parseFlowchart(body);
  if (chart === null) {
    const labels: string[] = [];
    collectLabels(body.split('\n'), labels);
    return { ok: false, labels };
  }
  const labels = [
    ...chart.nodes.filter((n) => n.label !== n.id).map((n) => n.label),
    ...chart.edges.flatMap((e) => (e.label === null ? [] : [e.label])),
  ];
  return { ok: !labels.some((l) => LINKISH.test(l)), labels };
}

/** Whatever labels a block that is no drawing of ours holds, in brackets of any shape. */
function collectLabels(lines: readonly string[], into: string[]): void {
  if (into.length > 0) return;
  for (const line of lines)
    for (const m of line.matchAll(/[[({]([^\])}\n"<>]{1,80})[\])}]/gu)) {
      const label = (m[1] ?? '').trim();
      if (label !== '' && !LINKISH.test(label) && !into.includes(label)) into.push(label);
    }
}

/** A block that is no drawing of ours, said as a numbered list of its labels ('' when it has none). */
export function labelsAsList(labels: readonly string[]): string {
  return labels.map((l, i) => `${String(i + 1)}. ${l}`).join('\n');
}

/** The words of a drawing, as a reply's length counts them: its labels. */
export const mermaidWords = (body: string): string => readMermaid(body).labels.join(' ');
