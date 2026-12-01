import purify from 'dompurify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { parseFlowchart } from './flowchart';

const mermaid = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }));
vi.mock('mermaid', () => ({ default: mermaid }));

const { cleanSvg, drawnFlowchart, ID_TOKEN, renderFlowchart, withIds } = await import('./render');

/** What Mermaid writes, plus everything a hostile or careless SVG could carry. */
function mermaidSvg(id: string): string {
  return `<svg id="${id}" width="300" height="120" xmlns="http://www.w3.org/2000/svg" class="flowchart" viewBox="0 0 300 120" role="graphics-document document" aria-roledescription="flowchart-v2" style="max-width: 300px">
<style>#${id}{fill:#333}</style>
<script>alert(1)</script>
<g><marker id="${id}_flowchart-v2-pointEnd" class="marker flowchart-v2" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" class="arrowMarkerPath" style="stroke-width: 1"></path></marker>
<g class="root"><g class="edgePaths"><path d="M10,10L100,10" id="${id}-L_A_B_0" class="flowchart-link" style="stroke-dasharray: 0 0 90 4" data-points="W3t9XQ==" marker-end="url(#${id}_flowchart-v2-pointEnd)" onclick="alert(2)"></path></g>
<g class="nodes"><g class="node default" id="${id}-flowchart-A-0" transform="translate(50, 50)"><rect class="basic label-container" style="fill:red" x="-40" y="-20" width="80" height="40"></rect>
<g class="label"><text y="-10.1"><tspan class="text-outer-tspan row">Ask</tspan></text></g></g>
<a href="javascript:alert(3)"><text>link</text></a>
<foreignObject width="10" height="10"><div xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(4)"></div></foreignObject>
<image href="https://tracker.example/pixel.png" width="1" height="1"></image>
<use href="#${id}-flowchart-A-0"></use>
</g></g></g></svg>`;
}

describe('cleanSvg: what reaches the page', () => {
  it('keeps geometry, classes, text and arrowheads; drops style, scripts, links, foreign content and handlers', () => {
    const clean = cleanSvg(purify, mermaidSvg('faDiagramDraw7'), 'faDiagramDraw7');
    if (!clean) throw new Error('the SVG must survive cleaning');
    expect(clean.width).toBe(300);
    expect(clean.height).toBe(120);
    const host = document.createElement('div');
    host.innerHTML = clean.svg;
    const svg = host.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('focusable')).toBe('false');
    expect(svg?.hasAttribute('role')).toBe(false);
    expect(svg?.hasAttribute('aria-roledescription')).toBe(false);
    expect(svg?.hasAttribute('id')).toBe(false);
    for (const tag of ['style', 'script', 'a', 'foreignObject', 'image', 'use', 'img', 'div']) {
      expect(host.getElementsByTagName(tag), tag).toHaveLength(0);
    }
    expect(host.querySelectorAll('[style]')).toHaveLength(0);
    expect(host.querySelectorAll('[onclick], [onerror]')).toHaveLength(0);
    expect(host.querySelectorAll('[data-points]')).toHaveLength(0);
    expect(clean.svg).not.toMatch(/javascript:|alert|tracker\.example/);
    // The arrowhead and the edge that points at it survive, under the per-copy id token.
    const marker = host.querySelector('marker');
    expect(marker?.id).toBe(`${ID_TOKEN}_flowchart-v2-pointEnd`);
    expect(host.querySelector('.flowchart-link')?.getAttribute('marker-end')).toBe(
      `url(#${ID_TOKEN}_flowchart-v2-pointEnd)`,
    );
    expect(host.querySelector('rect.label-container')?.getAttribute('width')).toBe('80');
    expect(host.querySelector('text')?.textContent).toBe('Ask');
  });

  it('refuses markup that is not one SVG with a size', () => {
    expect(cleanSvg(purify, '<div>not a diagram</div>')).toBeNull();
    expect(cleanSvg(purify, '<svg xmlns="http://www.w3.org/2000/svg"></svg>')).toBeNull();
    expect(cleanSvg(purify, '<script>alert(1)</script>')).toBeNull();
  });

  it('gives each shown copy its own ids', () => {
    const clean = cleanSvg(purify, mermaidSvg('faDiagramDraw8'), 'faDiagramDraw8');
    if (!clean) throw new Error('the SVG must survive cleaning');
    const first = withIds(clean.svg, ':r1:');
    const second = withIds(clean.svg, ':r2:');
    expect(first).toContain('id="fa-diagram-r1_flowchart-v2-pointEnd"');
    expect(first).toContain('url(#fa-diagram-r1_flowchart-v2-pointEnd)');
    expect(second).toContain('id="fa-diagram-r2_flowchart-v2-pointEnd"');
    expect(first).not.toContain(ID_TOKEN);
  });
});

describe('renderFlowchart', () => {
  beforeEach(() => {
    mermaid.render.mockReset();
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve() },
    });
  });

  it('configures Mermaid strictly, feeds it only the rebuilt text and returns clean SVG, drawn once', async () => {
    mermaid.render.mockImplementation((id: string) => Promise.resolve({ svg: mermaidSvg(id) }));
    const chart = parseFlowchart('flowchart LR\n  A[Ask] -->|then| B{Paid?}');
    if (!chart) throw new Error('the sample must parse');
    const drawn = await renderFlowchart(chart);
    expect(mermaid.initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        startOnLoad: false,
        securityLevel: 'strict',
        htmlLabels: false,
        suppressErrorRendering: true,
        layout: 'dagre',
        flowchart: expect.objectContaining({ htmlLabels: false, useMaxWidth: false }) as unknown,
      }),
    );
    const [, text, host] = mermaid.render.mock.calls[0] as [string, string, HTMLElement];
    expect(text).toBe('flowchart LR\n  A[Ask]\n  B{Paid?}\n  A -->|then| B');
    expect(host.classList.contains('fa-diagram')).toBe(true);
    // The measuring box is gone once the diagram is drawn.
    expect(document.querySelector('.fa-diagram-measure')).toBeNull();
    expect(drawn.svg).not.toMatch(/<style|style=|<script/);
    expect(drawnFlowchart(chart)).toBe(drawn);
    await renderFlowchart(chart);
    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });

  it('rejects when Mermaid fails, and leaves nothing behind', async () => {
    mermaid.render.mockRejectedValue(new Error('Parse error on line 2'));
    const chart = parseFlowchart('flowchart TD\n  X --> Y');
    if (!chart) throw new Error('the sample must parse');
    await expect(renderFlowchart(chart)).rejects.toThrow('Parse error');
    expect(document.querySelector('.fa-diagram-measure')).toBeNull();
    expect(drawnFlowchart(chart)).toBeUndefined();
  });

  it('rejects when nothing safe is left of what Mermaid wrote', async () => {
    mermaid.render.mockResolvedValue({ svg: '<img src=x onerror=alert(1)>' });
    const chart = parseFlowchart('flowchart TD\n  P --> Q');
    if (!chart) throw new Error('the sample must parse');
    await expect(renderFlowchart(chart)).rejects.toThrow();
  });
});
