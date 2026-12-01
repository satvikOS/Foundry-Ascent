import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { Markdown, urlTransform } from './markdown';
import type * as Render from './mermaid/render';

/** The diagram renderer, stood in for: jsdom has no layout for Mermaid to measure (render.test.ts covers it). */
const renderer = vi.hoisted(() => ({
  renderFlowchart: vi.fn(),
  drawnFlowchart: vi.fn(),
  preloadDiagrams: vi.fn(),
}));
vi.mock('./mermaid/render', async (actual) => ({
  ...(await actual<typeof Render>()),
  ...renderer,
}));

const DIAGRAM_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100" aria-hidden="true" focusable="false"><text>drawn</text></svg>';

const FLOW =
  '```mermaid\nflowchart LR\n  A[Ask ten buyers] --> B{Did anyone pay?}\n  B -->|yes| C(Run the pilot)\n```';

describe('Markdown links', () => {
  it('allows only https: and mailto: links (and evidence citations)', () => {
    expect(urlTransform('https://example.org/guide')).toBe('https://example.org/guide');
    expect(urlTransform('mailto:support@example.org')).toBe('mailto:support@example.org');
    expect(urlTransform('evidence:E2')).toBe('evidence:E2');
    for (const unsafe of [
      'http://example.org',
      'javascript:alert(1)',
      'data:text/html,hi',
      '/relative',
      '//x.org',
    ]) {
      expect(urlTransform(unsafe), unsafe).toBe('');
    }
  });

  it('renders unsafe links as plain text and never renders raw HTML', () => {
    render(
      <Markdown>
        {'[safe](https://example.org) [plain](http://example.org) <b>bold</b> [bad](javascript:alert(1))'}
      </Markdown>,
    );
    expect(screen.getByRole('link', { name: /safe/ })).toHaveAttribute('href', 'https://example.org');
    expect(screen.queryByRole('link', { name: /plain/ })).toBeNull();
    expect(screen.getByText('plain')).toBeVisible();
    expect(screen.queryByRole('link', { name: /bad/ })).toBeNull();
    expect(document.querySelector('b')).toBeNull();
  });
});

describe('Markdown diagrams', () => {
  beforeEach(() => {
    renderer.renderFlowchart.mockReset();
    renderer.drawnFlowchart.mockReset();
    renderer.preloadDiagrams.mockReset();
  });

  it('draws a closed ```mermaid flowchart as a named image with its steps and connections as hidden text', async () => {
    renderer.renderFlowchart.mockResolvedValue({ svg: DIAGRAM_SVG, width: 200, height: 100 });
    render(<Markdown>{`Here is the plan.\n\n${FLOW}\n\nThen decide.`}</Markdown>);
    const image = await screen.findByRole('img', {
      name: 'Flowchart, 3 steps: Ask ten buyers, Did anyone pay?, Run the pilot',
    });
    expect(image.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(image).toHaveTextContent('drawn');
    const figure = image.closest('figure');
    if (!figure) throw new Error('the diagram is a figure');
    const [steps, connections] = within(figure).getAllByRole('list');
    if (!steps || !connections) throw new Error('the figure lists its steps and its connections');
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Ask ten buyers', 'Did anyone pay?', 'Run the pilot']);
    expect(
      within(connections)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['Ask ten buyers leads to Did anyone pay?', 'Did anyone pay? leads to Run the pilot (yes)']);
    // The source is not shown as text once the diagram is drawn, and nothing in it takes focus.
    expect(screen.queryByText(/flowchart LR/)).toBeNull();
    expect(figure.querySelectorAll('[tabindex]')).toHaveLength(0);
    expect(renderer.renderFlowchart).toHaveBeenCalledTimes(1);
  });

  it('shows the source as an ordinary code block when it is outside the flowchart subset', async () => {
    render(
      <Markdown>
        {'```mermaid\nflowchart TD\n  A --> B\n  click A "https://evil.example"\n```\n\nAfter.'}
      </Markdown>,
    );
    const code = await screen.findByText(/click A/);
    expect(code.closest('pre')).not.toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    expect(renderer.renderFlowchart).not.toHaveBeenCalled();
  });

  it('shows the source as an ordinary code block when Mermaid cannot draw it', async () => {
    renderer.renderFlowchart.mockRejectedValue(new Error('Parse error'));
    render(<Markdown>{FLOW}</Markdown>);
    const code = await screen.findByText(/flowchart LR/);
    expect(code.closest('pre')).not.toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText('Drawing diagram…')).toBeNull();
  });

  it('shows "Drawing diagram…" while the fence is still open in a streaming reply, then draws it once it closes', async () => {
    renderer.renderFlowchart.mockResolvedValue({ svg: DIAGRAM_SVG, width: 200, height: 100 });
    const open = 'The plan:\n\n```mermaid\nflowchart LR\n  A[Ask ten buyers] --> B{Did';
    const { rerender } = render(<Markdown streaming>{open}</Markdown>);
    expect(await screen.findByText('Drawing diagram…')).toBeVisible();
    expect(screen.queryByText(/flowchart LR/)).toBeNull();
    expect(screen.queryByText(/Ask ten buyers/)).toBeNull();
    expect(renderer.renderFlowchart).not.toHaveBeenCalled();
    expect(renderer.preloadDiagrams).toHaveBeenCalled();

    rerender(<Markdown streaming>{`The plan:\n\n${FLOW}\n\nMore words`}</Markdown>);
    expect(await screen.findByRole('img', { name: /^Flowchart, 3 steps/ })).toBeVisible();
    expect(screen.queryByText('Drawing diagram…')).toBeNull();
  });

  it('tolerates the blank lines a streamed reply puts between its units inside the fence', async () => {
    renderer.renderFlowchart.mockResolvedValue({ svg: DIAGRAM_SVG, width: 200, height: 100 });
    render(<Markdown>{'```mermaid\nflowchart TD\n  A[Ask] --> B[Pay]\n\n  B --> C[Pilot]\n```'}</Markdown>);
    expect(await screen.findByRole('img', { name: 'Flowchart, 3 steps: Ask, Pay, Pilot' })).toBeVisible();
  });

  it('shows an unclosed fence in a finished reply as what was written', () => {
    render(<Markdown>{'```mermaid\nflowchart LR\n  A --> B'}</Markdown>);
    expect(screen.getByText(/flowchart LR/).closest('pre')).not.toBeNull();
    expect(screen.queryByText('Drawing diagram…')).toBeNull();
  });

  it('leaves other code blocks as they were', () => {
    render(<Markdown streaming>{'```ts\nconst x = 1;'}</Markdown>);
    expect(screen.getByText('const x = 1;').closest('pre')).not.toBeNull();
    expect(screen.queryByText('Drawing diagram…')).toBeNull();
  });
});

describe('Markdown tables', () => {
  it('sit in a box of their own that scrolls sideways, with words kept whole', () => {
    render(<Markdown>{'| Stage | Proven |\n| --- | --- |\n| Problem | 12 interviews |'}</Markdown>);
    const table = screen.getByRole('table');
    const box = table.parentElement;
    expect(box).toHaveAttribute('data-slot', 'overflow-region');
    expect(box?.className).toContain('overflow-x-auto');
    expect(table.className).toContain('[overflow-wrap:normal]');
    // jsdom lays nothing out, so nothing overflows: no tab stop is added.
    expect(box).not.toHaveAttribute('tabindex');
  });
});
