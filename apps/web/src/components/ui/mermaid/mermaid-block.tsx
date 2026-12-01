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
  const markup = useMemo(
    () => (result.state === 'drawn' ? { __html: withIds(result.diagram.svg, ids) } : null),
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
