import type { Config as PurifyConfig, DOMPurify } from 'dompurify';
import type { Mermaid } from 'mermaid';

import { type Flowchart, toMermaid } from './flowchart';

/*
 * Draws a validated flowchart with Mermaid and returns SVG that is safe to put in the page.
 *
 * - Mermaid and DOMPurify are fetched only here, the first time a diagram is drawn (dynamic imports: neither is in
 *   the first page load).
 * - Mermaid reads only `toMermaid(chart)`, text this app wrote from a chart `parseFlowchart` accepted, with
 *   `securityLevel: 'strict'`, no HTML labels and no error graphic (a failure throws, and the caller shows the source).
 * - Its SVG is sanitised with DOMPurify's SVG profile, and everything that is not geometry is removed: the `<style>`
 *   element, every `style` attribute, links, `foreignObject`, data attributes and Mermaid's own roles. The diagram's
 *   colours and type come from the app's stylesheet (`.fa-diagram` in globals.css, the light/dark tokens), so the shown
 *   SVG needs no inline style at all and follows a theme change without being drawn again.
 * - Mermaid measures label text while it lays the chart out, so it draws into a hidden element that carries the same
 *   `.fa-diagram` class: the text is measured in the font it is shown in.
 */

export interface RenderedDiagram {
  /**
   * Sanitised `<svg>` markup, `aria-hidden` (the figure around it carries the name and the text alternative). Its ids
   * (the arrowheads') start with {@link ID_TOKEN}: `withIds` gives each shown copy its own.
   */
  readonly svg: string;
  /** Its natural size in CSS pixels. */
  readonly width: number;
  readonly height: number;
}

const PURIFY: PurifyConfig = {
  USE_PROFILES: { svg: true },
  FORBID_TAGS: ['style', 'script', 'foreignObject', 'a', 'image', 'use', 'animate', 'set', 'filter'],
  FORBID_ATTR: ['style', 'href', 'xlink:href', 'role', 'aria-roledescription', 'tabindex'],
  ALLOW_DATA_ATTR: false,
};

/** Stands for a shown copy's own id prefix in cached markup (letters only: survives sanitising unchanged). */
export const ID_TOKEN = 'faDiagramIds';

/** The markup with its ids (and the references to them) made unique to one shown copy. */
export function withIds(svg: string, prefix: string): string {
  const safe = prefix.replace(/[^A-Za-z0-9_-]/g, '');
  return svg.replaceAll(ID_TOKEN, `fa-diagram-${safe}`);
}

let mermaidReady: Promise<Mermaid> | null = null;
let purifyReady: Promise<DOMPurify> | null = null;

function loadMermaid(): Promise<Mermaid> {
  mermaidReady ??= import('mermaid').then(({ default: mermaid }) => {
    const fontFamily = getComputedStyle(document.documentElement).getPropertyValue('--ff-ui').trim();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      htmlLabels: false,
      suppressErrorRendering: true,
      look: 'classic',
      // Mermaid 12 lays out with ELK by default, a 1.5 MB chunk; dagre (50 kB) lays out a small flowchart as well.
      layout: 'dagre',
      theme: 'base',
      themeVariables: { fontFamily: fontFamily || 'sans-serif', fontSize: '14px' },
      flowchart: { useMaxWidth: false, padding: 12 },
      maxTextSize: 8_000,
      maxEdges: 100,
    });
    return mermaid;
  });
  mermaidReady.catch(() => {
    mermaidReady = null;
  });
  return mermaidReady;
}

function loadPurify(): Promise<DOMPurify> {
  purifyReady ??= import('dompurify').then(({ default: purify }) => purify);
  purifyReady.catch(() => {
    purifyReady = null;
  });
  return purifyReady;
}

/**
 * The SVG Mermaid wrote, made safe to show: sanitised, stripped of everything but geometry and classes, hidden from
 * assistive technology (the figure names it), never focusable. Null when nothing usable is left.
 */
export function cleanSvg(purify: DOMPurify, svg: string, ids?: string): RenderedDiagram | null {
  const fragment = purify.sanitize(ids ? svg.replaceAll(ids, ID_TOKEN) : svg, {
    ...PURIFY,
    RETURN_DOM_FRAGMENT: true,
  });
  if (fragment === null) return null;
  const root = fragment.firstElementChild;
  if (root?.localName !== 'svg' || fragment.childElementCount !== 1) return null;
  const box = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const width = box[2] ?? Number.NaN;
  const height = box[3] ?? Number.NaN;
  if (!(width > 0 && height > 0)) return null;
  root.removeAttribute('id');
  root.setAttribute('width', String(Math.ceil(width)));
  root.setAttribute('height', String(Math.ceil(height)));
  root.setAttribute('aria-hidden', 'true');
  root.setAttribute('focusable', 'false');
  return { svg: root.outerHTML, width, height };
}

/** Room kept around the drawing inside its frame (Mermaid's own diagram padding). */
const FRAME_PADDING = 8;

/**
 * The clean SVG framed on what it shows, measured as it will be shown: in the measuring box, under the app's diagram
 * styles and nothing else. Mermaid's own frame came out offset from its drawing in the app (seen in Chromium with
 * Mermaid 12's default ELK layout: part of the chart outside the frame; not reproduced outside the app), so the frame is
 * recomputed from the displayed SVG whatever the layout. Where nothing can be measured (no layout), Mermaid's is kept.
 */
function fitted(host: HTMLElement, diagram: RenderedDiagram): RenderedDiagram {
  host.innerHTML = diagram.svg;
  const svg = host.querySelector('svg');
  if (!svg || typeof svg.getBBox !== 'function') return diagram;
  const box = svg.getBBox();
  if (!(box.width > 0 && box.height > 0)) return diagram;
  const width = box.width + FRAME_PADDING * 2;
  const height = box.height + FRAME_PADDING * 2;
  svg.setAttribute('viewBox', [box.x - FRAME_PADDING, box.y - FRAME_PADDING, width, height].join(' '));
  svg.setAttribute('width', String(Math.ceil(width)));
  svg.setAttribute('height', String(Math.ceil(height)));
  return { svg: svg.outerHTML, width, height };
}

const drawn = new Map<string, RenderedDiagram>();
const DRAWN_KEPT = 50;
let sequence = 0;

/** A diagram already drawn for this chart in this page (a streamed reply and its stored copy draw once). */
export function drawnFlowchart(chart: Flowchart): RenderedDiagram | undefined {
  return drawn.get(toMermaid(chart));
}

/** Fetches Mermaid and DOMPurify ahead of a diagram that is still being written. */
export function preloadDiagrams(): void {
  void loadMermaid().catch(() => undefined);
  void loadPurify().catch(() => undefined);
}

/** Draws the chart (see the file comment). Rejects when Mermaid fails or leaves nothing safe to show. */
export async function renderFlowchart(chart: Flowchart): Promise<RenderedDiagram> {
  const text = toMermaid(chart);
  const known = drawn.get(text);
  if (known) return known;
  const [mermaid, purify] = await Promise.all([loadMermaid(), loadPurify()]);
  // Labels are measured in the app's font: wait for it, or the boxes are sized for the fallback font.
  await document.fonts.ready.catch(() => undefined);
  const host = document.createElement('div');
  host.className = 'fa-diagram fa-diagram-measure';
  host.setAttribute('aria-hidden', 'true');
  document.body.append(host);
  try {
    sequence += 1;
    const id = `faDiagramDraw${String(sequence)}`;
    const { svg } = await mermaid.render(id, text, host);
    const cleaned = cleanSvg(purify, svg, id);
    if (!cleaned) throw new Error('The diagram could not be drawn safely.');
    const clean = fitted(host, cleaned);
    if (drawn.size >= DRAWN_KEPT) {
      const oldest = drawn.keys().next().value;
      if (oldest !== undefined) drawn.delete(oldest);
    }
    drawn.set(text, clean);
    return clean;
  } finally {
    host.remove();
  }
}
