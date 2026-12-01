import { describe, expect, it } from 'vitest';

import { labelsAsList, readMermaid } from './mermaid.js';

/** The drawings a reply may hold, for an invented kiln studio. */
describe('a drawing of the subset', () => {
  it('a flowchart of labelled nodes and arrows, chained or labelled, is one', () => {
    const body =
      'flowchart LR\n  A[Ask 10 potters] --> B{3 pay?}\n  B -->|yes| C(Rent the kiln)\n  B -->|no| D[Change the price]';
    expect(readMermaid(body)).toEqual({
      ok: true,
      labels: ['Ask 10 potters', '3 pay?', 'Rent the kiln', 'Change the price', 'yes', 'no'],
    });
    expect(readMermaid('flowchart TD\nA[One] --> B[Two] --> C[Three]').ok).toBe(true);
    // The web's synonyms are drawings too: the gate reads them by the web's own parser.
    expect(readMermaid('graph TB\nA[One] --> B[Two]').ok).toBe(true);
  });

  it.each([
    ['another kind of diagram', 'sequenceDiagram\nA->>B: hi'],
    ['a direction we do not draw', 'flowchart BT\nA[One] --> B[Two]'],
    ['a label in quotation marks', 'flowchart TD\nA["One"] --> B[Two]'],
    ['HTML in a label', 'flowchart TD\nA[<b>One</b>] --> B[Two]'],
    ['a link', 'flowchart TD\nA[see https://x.example] --> B[Two]'],
    ['a style line', 'flowchart TD\nA[One] --> B[Two]\nstyle A fill:#f00'],
    ['a click', 'flowchart TD\nA[One]\nclick A call x()'],
    ['a statement ended by a semicolon', 'flowchart TD\nA[One] --> B[Two];'],
  ])('%s is none', (_why, body) => {
    expect(readMermaid(body).ok).toBe(false);
  });

  it('a block that is none keeps its words as a numbered list', () => {
    const read = readMermaid('flowchart TD\nA[Ask 10 potters] --> B[Rent the kiln]\nstyle A fill:#f00');
    expect(read.ok).toBe(false);
    expect(labelsAsList(read.labels)).toBe('1. Ask 10 potters\n2. Rent the kiln');
  });
});
