import { describe, expect, it } from 'vitest';

import { HERE_CLASS, markHere } from './mermaid-block';

/*
 * The stage mark is keyed on the label, never the shape: the position card draws the stage they are on as the one
 * round node labelled "You are here: …", but a model's own flowchart may hold round nodes of its own, and those are
 * plain steps.
 */

interface FakeNode {
  readonly id: string;
  /** The label's rows, one tspan.row each, as Mermaid wraps a long label. */
  readonly rows: readonly string[];
  readonly rx?: number;
  readonly classes?: string;
}

/** A node group as Mermaid 12 writes an SVG label: text > tspan.row > one tspan.text-inner-tspan a word. */
function nodeMarkup({ id, rows, rx = 0, classes = 'node default' }: FakeNode): string {
  const rowMarkup = rows
    .map((row, index) => {
      const words = row
        .split(' ')
        .map(
          (word, at) =>
            `<tspan class="text-inner-tspan" font-style="normal" font-weight="normal">${at === 0 ? '' : ' '}${word}</tspan>`,
        )
        .join('');
      return `<tspan class="text-outer-tspan row" x="0" y="${String(index * 1.1 - 0.1)}em" dy="1.1em">${words}</tspan>`;
    })
    .join('');
  const radius = rx > 0 ? ` rx="${String(rx)}" ry="${String(rx)}"` : '';
  return (
    `<g class="${classes}" id="faDiagramIds-flowchart-${id}-0" transform="translate(150, 40)">` +
    `<rect class="basic label-container" x="-70" y="-24" width="140" height="48"${radius}></rect>` +
    `<g class="label" transform="translate(-60, -12)"><g><rect class="background"></rect>` +
    `<text y="-10.1">${rowMarkup}</text></g></g></g>`
  );
}

function diagram(nodes: readonly FakeNode[]): string {
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400" viewBox="0 0 300 400" aria-hidden="true" focusable="false">' +
    '<g class="root"><g class="edgePaths"><path d="M150,64L150,96" class="flowchart-link"></path></g>' +
    `<g class="nodes">${nodes.map(nodeMarkup).join('')}</g></g></svg>`
  );
}

/** A tool-library venture's ladder: the stage they are on is round, and so is a step of the model's own. */
const LADDER: readonly FakeNode[] = [
  { id: 'S1', rows: ['Pin down the idea'] },
  { id: 'S2', rows: ['You are here: Talk to', 'borrowers'], rx: 5 },
  { id: 'S3', rows: ['Run the first lending', 'week'], rx: 5 },
  { id: 'S4', rows: ['Leave the programme'] },
];

function groupsOf(svg: string): Element[] {
  const box = document.createElement('template');
  box.innerHTML = svg;
  return [...box.content.querySelectorAll('g.node')];
}

describe('markHere: the stage they are on is the node that says so', () => {
  it('tags the one node whose label opens "You are here", and no round node with another label', () => {
    const marked = markHere(diagram(LADDER));
    const groups = groupsOf(marked);
    expect(groups.map((group) => group.classList.contains(HERE_CLASS))).toEqual([false, true, false, false]);
    // The tagged group keeps the classes Mermaid gave it, and the rest of the markup is as it was.
    expect(groups[1]?.getAttribute('class')).toBe(`node default ${HERE_CLASS}`);
    expect(groups.map((group) => group.id)).toEqual(
      LADDER.map((node) => `faDiagramIds-flowchart-${node.id}-0`),
    );
    expect(groups.map((group) => group.querySelector('rect.label-container')?.getAttribute('rx'))).toEqual([
      null,
      '5',
      '5',
      null,
    ]);
    expect(groupsOf(marked).map((group) => group.textContent.replace(/\s+/g, ' ').trim())).toEqual([
      'Pin down the idea',
      'You are here: Talk toborrowers',
      'Run the first lendingweek',
      'Leave the programme',
    ]);
  });

  it('reads a label across its rows: a wrap between "You are" and "here" still marks the node', () => {
    const groups = groupsOf(
      markHere(
        diagram([
          { id: 'S1', rows: ['Pin down the idea'] },
          { id: 'S2', rows: ['You are', 'here: Talk to borrowers'], rx: 5 },
        ]),
      ),
    );
    expect(groups.map((group) => group.classList.contains(HERE_CLASS))).toEqual([false, true]);
  });

  it('leaves a diagram alone when no label opens with the words, round nodes and mid-label mentions included', () => {
    const plain = diagram([
      { id: 'A', rows: ['Ask four allotment holders'] },
      { id: 'B', rows: ['Run a one-month share'], rx: 5 },
      { id: 'C', rows: ['Where You are here matters'] },
      { id: 'D', rows: ['you are here: lower case is not the card'] },
    ]);
    expect(markHere(plain)).toBe(plain);
    expect(groupsOf(markHere(plain)).some((group) => group.classList.contains(HERE_CLASS))).toBe(false);
  });

  it('leaves markup without node groups as it is', () => {
    const empty =
      '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><g class="root"></g></svg>';
    expect(markHere(empty)).toBe(empty);
  });
});
