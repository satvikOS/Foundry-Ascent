import { describe, expect, it } from 'vitest';

import { describeEdges, FLOWCHART_LIMITS, flowchartName, parseFlowchart, toMermaid } from './flowchart.js';

const STAGES = `flowchart TD
  A[Ask ten buyers] --> B{Did anyone pay?}
  B -->|yes| C(Run the pilot)
  B -->|no| A`;

describe('parseFlowchart: the flowchart subset a reply may draw', () => {
  it('reads nodes in their three shapes, plain and labelled edges, in order', () => {
    expect(parseFlowchart(STAGES)).toEqual({
      direction: 'TD',
      nodes: [
        { id: 'A', label: 'Ask ten buyers', shape: 'box' },
        { id: 'B', label: 'Did anyone pay?', shape: 'decision' },
        { id: 'C', label: 'Run the pilot', shape: 'round' },
      ],
      edges: [
        { from: 'A', to: 'B', label: null },
        { from: 'B', to: 'C', label: 'yes' },
        { from: 'B', to: 'A', label: 'no' },
      ],
    });
  });

  it('accepts LR, the graph keyword, TB, chains, bare ids, no spaces round arrows and blank lines', () => {
    const chart = parseFlowchart(
      'graph LR\n\n  idea_1-->|first|Talk_to_buyers --> paid\n\n  paid[Paid pilot]\n',
    );
    expect(chart?.direction).toBe('LR');
    expect(chart?.nodes.map((node) => node.label)).toEqual(['idea_1', 'Talk_to_buyers', 'Paid pilot']);
    expect(chart?.edges).toEqual([
      { from: 'idea_1', to: 'Talk_to_buyers', label: 'first' },
      { from: 'Talk_to_buyers', to: 'paid', label: null },
    ]);
    expect(parseFlowchart('flowchart TB\n  A --> B')?.direction).toBe('TD');
  });

  it('keeps labels in any script and with plain punctuation', () => {
    const chart = parseFlowchart(
      'flowchart TD\n  A[Étape 1: 30% des clients, 2–3 semaines] --> B[顧客インタビュー]\n  B --> C[Founder’s call @ 10am / week]',
    );
    expect(chart?.nodes.map((node) => node.label)).toEqual([
      'Étape 1: 30% des clients, 2–3 semaines',
      '顧客インタビュー',
      'Founder’s call @ 10am / week',
    ]);
  });

  it.each([
    ['no header', 'A --> B'],
    ['another diagram type', 'sequenceDiagram\n  A->>B: hi'],
    ['another direction', 'flowchart BT\n  A --> B'],
    ['a header alone', 'flowchart TD'],
    ['front matter', '---\ntitle: x\n---\nflowchart TD\n  A --> B'],
    ['an init directive', '%%{init: {"securityLevel": "loose"}}%%\nflowchart TD\n  A --> B'],
    ['a comment', 'flowchart TD\n  %% note\n  A --> B'],
    ['a click directive', 'flowchart TD\n  A --> B\n  click A "https://evil.example" "x"'],
    ['a click callback', 'flowchart TD\n  A --> B\n  click A call alert()'],
    ['a style line', 'flowchart TD\n  A --> B\n  style A fill:#f00'],
    ['a classDef', 'flowchart TD\n  A --> B\n  classDef red fill:#f00'],
    ['a class suffix', 'flowchart TD\n  A:::red --> B'],
    ['a linkStyle', 'flowchart TD\n  A --> B\n  linkStyle 0 stroke:red'],
    ['a subgraph', 'flowchart TD\n  subgraph one\n  A --> B\n  end'],
    ['a quoted label', 'flowchart TD\n  A["Quoted"] --> B'],
    ['a single-quoted label', "flowchart TD\n  A['Quoted'] --> B"],
    ['HTML in a label', 'flowchart TD\n  A[<b>bold</b>] --> B'],
    ['an image tag', 'flowchart TD\n  A[<img src=x onerror=alert(1)>] --> B'],
    ['an entity', 'flowchart TD\n  A[Tom #amp; Jerry] --> B'],
    ['an ampersand', 'flowchart TD\n  A[Tom & Jerry] --> B'],
    ['a markdown string', 'flowchart TD\n  A[`**bold**`] --> B'],
    ['a pipe in a label', 'flowchart TD\n  A[a | b] --> B'],
    ['nested brackets', 'flowchart TD\n  A[[Subroutine]] --> B'],
    ['a circle', 'flowchart TD\n  A((Circle)) --> B'],
    ['a stadium', 'flowchart TD\n  A([Stadium]) --> B'],
    ['a hexagon', 'flowchart TD\n  A{{Hex}} --> B'],
    ['a slanted shape', 'flowchart TD\n  A[/Slant/] --> B'],
    ['an asymmetric shape', 'flowchart TD\n  A>Flag] --> B'],
    ['a shape object', 'flowchart TD\n  A@{ shape: rect } --> B'],
    ['an edge id', 'flowchart TD\n  A e1@--> B'],
    ['a dotted edge', 'flowchart TD\n  A -.-> B'],
    ['a thick edge', 'flowchart TD\n  A ==> B'],
    ['an open edge', 'flowchart TD\n  A --- B'],
    ['a long arrow', 'flowchart TD\n  A ---> B'],
    ['a circle-ended edge', 'flowchart TD\n  A --o B'],
    ['text on an edge', 'flowchart TD\n  A -- yes --> B'],
    ['an empty edge label', 'flowchart TD\n  A -->|| B'],
    ['an empty label', 'flowchart TD\n  A[] --> B'],
    ['an arrow in a label', 'flowchart TD\n  A[a --> b] --> B'],
    ['a semicolon', 'flowchart TD\n  A --> B;'],
    ['two statements on a line', 'flowchart TD\n  A --> B; B --> C'],
    ['a fan-out', 'flowchart TD\n  A --> B & C'],
    ['a reserved id', 'flowchart TD\n  A --> end'],
    ['a reserved id in another case', 'flowchart TD\n  A --> Click'],
    ['a dangling arrow', 'flowchart TD\n  A -->'],
    ['an unclosed label', 'flowchart TD\n  A[open --> B'],
    ['a second, different label', 'flowchart TD\n  A[One] --> B\n  A[Two] --> B'],
    ['a direction statement', 'flowchart TD\n  direction LR\n  A --> B'],
    ['accessibility directives', 'flowchart TD\n  accTitle: x\n  A --> B'],
    ['a backslash', 'flowchart TD\n  A[a\\nb] --> B'],
  ])('refuses %s', (_why, source) => {
    expect(parseFlowchart(source)).toBeNull();
  });

  it('refuses charts past its limits', () => {
    const nodes = Array.from(
      { length: FLOWCHART_LIMITS.nodes + 1 },
      (_, i) => `  N${String(i)}[Step ${String(i)}]`,
    );
    expect(parseFlowchart(`flowchart TD\n${nodes.join('\n')}`)).toBeNull();
    expect(
      parseFlowchart(`flowchart TD\n${nodes.slice(0, FLOWCHART_LIMITS.nodes).join('\n')}`),
    ).not.toBeNull();
    const edges = Array.from({ length: FLOWCHART_LIMITS.edges + 1 }, () => '  A --> B');
    expect(parseFlowchart(`flowchart TD\n${edges.join('\n')}`)).toBeNull();
    expect(
      parseFlowchart(`flowchart TD\n  A[${'x'.repeat(FLOWCHART_LIMITS.labelChars + 1)}] --> B`),
    ).toBeNull();
    expect(parseFlowchart(`flowchart TD\n  ${'A'.repeat(FLOWCHART_LIMITS.idChars + 1)} --> B`)).toBeNull();
    expect(parseFlowchart(`flowchart TD\n  A --> B\n${' '.repeat(FLOWCHART_LIMITS.sourceChars)}`)).toBeNull();
  });

  it('lets a bare mention be labelled later, and the same label be repeated', () => {
    const chart = parseFlowchart('flowchart TD\n  A --> B\n  B[Buyers] --> A[Ask]\n  A[Ask] --> C');
    expect(chart?.nodes.map((node) => [node.id, node.label])).toEqual([
      ['A', 'Ask'],
      ['B', 'Buyers'],
      ['C', 'C'],
    ]);
  });

  it('never throws, whatever it is given', () => {
    for (const source of [
      '',
      '\n\n',
      'flowchart',
      'flowchart TD\n  [',
      'flowchart TD\n  A -->|x',
      '\u0000',
    ]) {
      expect(() => parseFlowchart(source)).not.toThrow();
      expect(parseFlowchart(source)).toBeNull();
    }
  });
});

describe('toMermaid: the only text Mermaid reads', () => {
  it('declares each node once, then each edge by id, and parses back to the same chart', () => {
    const chart = parseFlowchart(STAGES);
    if (!chart) throw new Error('the sample must parse');
    const text = toMermaid(chart);
    expect(text).toBe(
      [
        'flowchart TD',
        '  A[Ask ten buyers]',
        '  B{Did anyone pay?}',
        '  C(Run the pilot)',
        '  A --> B',
        '  B -->|yes| C',
        '  B -->|no| A',
      ].join('\n'),
    );
    expect(parseFlowchart(text)).toEqual(chart);
  });

  it('puts a space after every arrow, so an id starting with o or x is never read as an edge end', () => {
    const chart = parseFlowchart('flowchart LR\n  A-->oB\n  A-->xC');
    expect(chart && toMermaid(chart)).toContain('  A --> oB\n  A --> xC');
  });
});

describe('the text alternative', () => {
  it('names the diagram by its steps, and says each connection', () => {
    const chart = parseFlowchart(STAGES);
    if (!chart) throw new Error('the sample must parse');
    expect(flowchartName(chart)).toBe('Flowchart, 3 steps: Ask ten buyers, Did anyone pay?, Run the pilot');
    expect(describeEdges(chart)).toEqual([
      'Ask ten buyers leads to Did anyone pay?',
      'Did anyone pay? leads to Run the pilot (yes)',
      'Did anyone pay? leads to Ask ten buyers (no)',
    ]);
  });

  it('keeps a long name short and says how many more steps there are', () => {
    const lines = Array.from(
      { length: 12 },
      (_, i) => `  S${String(i)}[A fairly long step number ${String(i)}]`,
    );
    const chart = parseFlowchart(`flowchart TD\n${lines.join('\n')}`);
    if (!chart) throw new Error('the sample must parse');
    const name = flowchartName(chart);
    expect(name.startsWith('Flowchart, 12 steps: A fairly long step number 0')).toBe(true);
    expect(name).toMatch(/, and \d+ more$/);
    expect(name.length).toBeLessThan(180);
  });
});
