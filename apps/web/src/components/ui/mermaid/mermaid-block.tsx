import { useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode } from 'react';

import { OverflowRegion } from '../overflow-region';
import { DiagramDrawing } from './drawing';
import { describeEdges, type Flowchart, flowchartName, parseFlowchart } from './flowchart';
import { drawnFlowchart, preloadDiagrams, type RenderedDiagram, renderFlowchart, withIds } from './render';

export interface MermaidBlockProps {
  /** The fenced block's text. */
  source: string;
  /** The fence has not closed yet and the reply is still streaming: show where the diagram will be. */
  writing: boolean;
  /** The block as an ordinary code block: shown when the text is not a flowchart this app draws, or drawing fails. */
  fallback: ReactNode;
}

/** The words that open the label of the stage they are on in the position card (packages/core/src/path/position.ts). */
export const HERE_LABEL = 'You are here';
/** The class that stage's node group carries once drawn: globals.css draws `.fa-diagram .node.fa-here` apart. */
export const HERE_CLASS = 'fa-here';

/** A node's label as words: Mermaid wraps a long label onto rows (tspan.row), with one tspan a word inside each. */
function labelOf(node: Element): string {
  const rows = [...node.querySelectorAll('.label tspan.row')].map((row) => row.textContent);
  const text = rows.length > 0 ? rows.join(' ') : (node.querySelector('.label')?.textContent ?? '');
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The drawn SVG with the stage they are on tagged: each node group whose label opens with {@link HERE_LABEL} gains
 * {@link HERE_CLASS}. The label is the key, never the shape: the card draws the stage as its one round node, but a
 * model's own flowchart may hold round nodes too, and those stay plain steps. Markup with no such node comes back as
 * it was. Read in an inert template, where nothing runs or loads (and it was sanitised already, in render.ts).
 */
export function markHere(svg: string): string {
  const box = document.createElement('template');
  box.innerHTML = svg;
  let tagged = 0;
  for (const node of box.content.querySelectorAll('g.node')) {
    if (labelOf(node).startsWith(HERE_LABEL)) {
      node.classList.add(HERE_CLASS);
      tagged += 1;
    }
  }
  return tagged > 0 ? box.innerHTML : svg;
}

/**
 * A ```mermaid block in a reply (lazy: this module, and Mermaid after it, load only when a reply holds one). The text
 * is checked against the flowchart subset (`parseFlowchart`) first; anything else, or a failure to draw, shows the
 * source as code. While the fence is still open the reply shows "Drawing diagram…" instead of the raw text.
 */
export default function MermaidBlock({ source, writing, fallback }: MermaidBlockProps) {
  const chart = useMemo(() => (writing ? null : parseFlowchart(source)), [source, writing]);

  useEffect(() => {
    if (writing) preloadDiagrams();
  }, [writing]);

  if (writing) return <DiagramDrawing />;
  if (!chart) return <>{fallback}</>;
  return <FlowchartFigure chart={chart} fallback={fallback} />;
}

type Drawing =
  | { readonly state: 'drawing' }
  | { readonly state: 'drawn'; readonly diagram: RenderedDiagram }
  | { readonly state: 'failed' };

function FlowchartFigure({ chart, fallback }: { chart: Flowchart; fallback: ReactNode }) {
  const ids = useId();
  const [drawing, setDrawing] = useState<{ chart: Flowchart; result: Drawing }>(() => {
    const known = drawnFlowchart(chart);
    return { chart, result: known ? { state: 'drawn', diagram: known } : { state: 'drawing' } };
  });

  useEffect(() => {
    let live = true;
    renderFlowchart(chart).then(
      (diagram) => {
        if (live) setDrawing({ chart, result: { state: 'drawn', diagram } });
      },
      () => {
        if (live) setDrawing({ chart, result: { state: 'failed' } });
      },
    );
    return () => {
      live = false;
    };
  }, [chart]);

  const result: Drawing = drawing.chart === chart ? drawing.result : { state: 'drawing' };
  // The stage they are on is tagged here, on the drawn copy: Mermaid measured its label before the tag existed.
  const markup = useMemo(
    () => (result.state === 'drawn' ? { __html: withIds(markHere(result.diagram.svg), ids) } : null),
    [result, ids],
  );

  if (result.state === 'failed') return <>{fallback}</>;
  if (result.state === 'drawing' || !markup) return <DiagramDrawing />;
  const edges = describeEdges(chart);
  return (
    <figure data-slot="diagram" className="my-3 rounded-lg border border-border bg-card">
      <OverflowRegion label="Diagram" className="rounded-lg p-3">
        <div
          role="img"
          aria-label={flowchartName(chart)}
          className="fa-diagram"
          style={{ '--fa-diagram-w': `${String(Math.ceil(result.diagram.width))}px` } as CSSProperties}
          // Sanitised by DOMPurify (SVG profile) and stripped of style, links and scripts in `cleanSvg`.
          dangerouslySetInnerHTML={markup}
        />
      </OverflowRegion>
      {/* The text alternative, read by screen readers only: every step, then every connection. */}
      <p className="sr-only">Steps in the diagram:</p>
      <ol className="sr-only">
        {chart.nodes.map((node) => (
          <li key={node.id}>{node.label}</li>
        ))}
      </ol>
      {edges.length > 0 ? (
        <>
          <p className="sr-only">How they connect:</p>
          <ul className="sr-only">
            {edges.map((edge, index) => (
              <li key={`${String(index)}-${edge}`}>{edge}</li>
            ))}
          </ul>
        </>
      ) : null}
    </figure>
  );
}
