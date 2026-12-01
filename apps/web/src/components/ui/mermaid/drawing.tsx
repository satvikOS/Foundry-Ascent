/**
 * Where a diagram will be while it is still being written or drawn: a quiet "Drawing diagram…" box, never the raw
 * Mermaid text. Small on purpose: it is in the first page load, Mermaid is not.
 */
export function DiagramDrawing() {
  return (
    <div
      data-slot="diagram-drawing"
      className="skeleton-shimmer my-3 flex min-h-24 items-center justify-center rounded-lg border border-border bg-muted text-small text-muted-foreground"
    >
      Drawing diagram…
    </div>
  );
}
