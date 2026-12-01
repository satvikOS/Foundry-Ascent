/*
 * The one kind of Mermaid diagram a chat reply may draw: a small flowchart. The text comes from a model, so it is
 * read here, by code, before Mermaid sees any of it, and only this subset passes:
 *
 *   flowchart TD            (or LR; `graph` and TB are accepted as their usual synonyms)
 *   A[Ask ten buyers] --> B{Did anyone pay?}
 *   B -->|yes| C(Run the pilot)
 *   B -->|no| A
 *
 * - one statement a line: a node, or a chain of nodes joined by `-->` or `-->|label|`;
 * - node ids are letters, digits and underscores, never one of Mermaid's keywords;
 * - a label sits in [] (box), () (rounded) or {} (decision) and holds words and plain punctuation only: no quotes,
 *   brackets, pipes, HTML, entities, backticks, comments or links (a URL reads as `https:` plus slashes, both of which
 *   stay text, but `click`, `href`, `style` and friends are never statements);
 * - blank lines are ignored (a reply's units are joined with blank lines), anything else fails the whole diagram.
 *
 * What passes is rebuilt into Mermaid text by `toMermaid`, so Mermaid only ever reads text this file wrote.
 * Limits keep a hostile reply from asking the layout engine for a huge graph.
 */

export type FlowDirection = 'TD' | 'LR';
export type FlowShape = 'box' | 'round' | 'decision';

export interface FlowNode {
  readonly id: string;
  readonly label: string;
  readonly shape: FlowShape;
}

export interface FlowEdge {
  readonly from: string;
  readonly to: string;
  readonly label: string | null;
}

export interface Flowchart {
  readonly direction: FlowDirection;
  readonly nodes: readonly FlowNode[];
  readonly edges: readonly FlowEdge[];
}

export const FLOWCHART_LIMITS = {
  sourceChars: 4_000,
  statements: 80,
  nodes: 30,
  edges: 40,
  idChars: 32,
  labelChars: 80,
  edgeLabelChars: 40,
} as const;

/** Words that start a Mermaid statement or end a block: never node ids, whatever their case. */
const RESERVED_IDS = new Set([
  'end',
  'graph',
  'flowchart',
  'subgraph',
  'direction',
  'style',
  'classdef',
  'class',
  'click',
  'linkstyle',
  'default',
  'call',
  'href',
  'callback',
  'interpolate',
  'accTitle'.toLowerCase(),
  'accDescr'.toLowerCase(),
]);

const ID = /^[A-Za-z0-9_]+/;
/**
 * Label text: letters and digits of any script, spaces, and punctuation that means nothing to Mermaid inside a
 * label. Quotes, brackets, braces, parentheses, pipes, angle brackets, `&`, `#`, `;`, backticks and backslashes are
 * all refused.
 */
const LABEL_TEXT = /^[\p{L}\p{M}\p{N} .,:!?/+\-*=$€£¥%@~_’‘…–—·×÷^]+$/u;
const HEADER = /^(?:flowchart|graph)[ \t]+(TD|TB|LR)$/;
const SHAPES: Record<string, { close: string; shape: FlowShape }> = {
  '[': { close: ']', shape: 'box' },
  '(': { close: ')', shape: 'round' },
  '{': { close: '}', shape: 'decision' },
};

function validLabel(text: string, max: number): string | null {
  const label = text.trim().replace(/\s+/g, ' ');
  if (label.length === 0 || label.length > max) return null;
  if (!LABEL_TEXT.test(label)) return null;
  // Sequences Mermaid reads as syntax or as a comment, even inside a label.
  if (/--|==|-\.|\.-|%%|:::/.test(label)) return null;
  // `[/…/]` and `[\…\]` are Mermaid's slanted shapes.
  if (label.startsWith('/') || label.endsWith('/')) return null;
  return label;
}

interface ParsedNode {
  id: string;
  label: string | null;
  shape: FlowShape;
}

/** Reads one node (`A`, `A[Label]`, `A(Label)`, `A{Label}`) at `at`; returns it and where it ended, or null. */
function readNode(line: string, at: number): { node: ParsedNode; end: number } | null {
  const id = ID.exec(line.slice(at))?.[0];
  if (!id || id.length > FLOWCHART_LIMITS.idChars || RESERVED_IDS.has(id.toLowerCase())) return null;
  let end = at + id.length;
  const open = line[end];
  const shape = open ? SHAPES[open] : undefined;
  if (!shape) return { node: { id, label: null, shape: 'box' }, end };
  const close = line.indexOf(shape.close, end + 1);
  if (close < 0) return null;
  const label = validLabel(line.slice(end + 1, close), FLOWCHART_LIMITS.labelChars);
  if (label === null) return null;
  end = close + 1;
  return { node: { id, label, shape: shape.shape }, end };
}

function skipSpaces(line: string, at: number): number {
  let i = at;
  while (line[i] === ' ' || line[i] === '\t') i += 1;
  return i;
}

/**
 * The flowchart in `source` if it is wholly inside the subset (see the file comment), else null. Never throws.
 */
export function parseFlowchart(source: string): Flowchart | null {
  if (source.length > FLOWCHART_LIMITS.sourceChars) return null;
  const lines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const header = HEADER.exec(lines[0] ?? '');
  if (!header) return null;
  const statements = lines.slice(1);
  if (statements.length === 0 || statements.length > FLOWCHART_LIMITS.statements) return null;

  const nodes = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];
  const meet = (node: ParsedNode): boolean => {
    const known = nodes.get(node.id);
    if (!known) {
      nodes.set(node.id, { id: node.id, label: node.label ?? node.id, shape: node.shape });
      return nodes.size <= FLOWCHART_LIMITS.nodes;
    }
    // A node met again keeps what it was first given; a bare later mention is fine, a second label is not
    // (a reader would see one label and the list another).
    if (node.label !== null && (known.label !== node.label || known.shape !== node.shape)) {
      if (known.label !== known.id) return false;
      nodes.set(node.id, { id: node.id, label: node.label, shape: node.shape });
    }
    return true;
  };

  for (const line of statements) {
    const first = readNode(line, 0);
    if (!first || !meet(first.node)) return null;
    let at = skipSpaces(line, first.end);
    let from = first.node.id;
    while (at < line.length) {
      if (!line.startsWith('-->', at)) return null;
      at += 3;
      let label: string | null = null;
      if (line[at] === '|') {
        const close = line.indexOf('|', at + 1);
        if (close < 0) return null;
        label = validLabel(line.slice(at + 1, close), FLOWCHART_LIMITS.edgeLabelChars);
        if (label === null) return null;
        at = close + 1;
      } else if (line[at] !== ' ' && line[at] !== '\t' && !ID.test(line.slice(at))) {
        // `--->`, `-->>`, `-->o` style arrows and anything else after the arrow.
        return null;
      }
      at = skipSpaces(line, at);
      const next = readNode(line, at);
      if (!next || !meet(next.node)) return null;
      edges.push({ from, to: next.node.id, label });
      if (edges.length > FLOWCHART_LIMITS.edges) return null;
      from = next.node.id;
      at = skipSpaces(line, next.end);
    }
  }

  const direction: FlowDirection = header[1] === 'LR' ? 'LR' : 'TD';
  return { direction, nodes: [...nodes.values()], edges };
}

const OPEN: Record<FlowShape, [string, string]> = {
  box: ['[', ']'],
  round: ['(', ')'],
  decision: ['{', '}'],
};

/** Mermaid text for a parsed flowchart: each node declared once, then each edge by id, one statement a line. */
export function toMermaid(chart: Flowchart): string {
  const lines = [`flowchart ${chart.direction}`];
  for (const node of chart.nodes) {
    const [open, close] = OPEN[node.shape];
    lines.push(`  ${node.id}${open}${node.label}${close}`);
  }
  for (const edge of chart.edges) {
    lines.push(`  ${edge.from} -->${edge.label ? `|${edge.label}|` : ''} ${edge.to}`);
  }
  return lines.join('\n');
}

/** The diagram's accessible name: what it is and the first steps, short enough to be heard whole. */
export function flowchartName(chart: Flowchart): string {
  const labels = chart.nodes.map((node) => node.label);
  const shown: string[] = [];
  let length = 0;
  for (const label of labels) {
    if (length + label.length > 120 && shown.length > 0) break;
    shown.push(label);
    length += label.length + 2;
  }
  const rest = labels.length - shown.length;
  const steps = `${String(labels.length)} ${labels.length === 1 ? 'step' : 'steps'}`;
  return `Flowchart, ${steps}: ${shown.join(', ')}${rest > 0 ? `, and ${String(rest)} more` : ''}`;
}

/** Each connection as a sentence for the text alternative ("Did anyone pay? leads to Run the pilot (yes)"). */
export function describeEdges(chart: Flowchart): string[] {
  const label = new Map(chart.nodes.map((node) => [node.id, node.label]));
  return chart.edges.map((edge) => {
    const words = `${label.get(edge.from) ?? edge.from} leads to ${label.get(edge.to) ?? edge.to}`;
    return edge.label ? `${words} (${edge.label})` : words;
  });
}
