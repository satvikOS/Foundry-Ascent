import { useEffect, useRef, useState, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * A block that scrolls sideways inside itself when it is wider than its column (a table or a diagram in a reply on a
 * phone), so the page never does. While it overflows it is a named region in the tab order, so a keyboard can scroll
 * it (WCAG 2.1.1; axe `scrollable-region-focusable`); while it fits it is a plain block and adds no tab stop.
 */
export function OverflowRegion({
  label,
  className,
  children,
}: {
  /** What the region holds, said when it takes focus ("Table", "Diagram"). */
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const box = ref.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      setOverflows(box.scrollWidth > box.clientWidth + 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    measure();
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div
      ref={ref}
      data-slot="overflow-region"
      className={cn(
        'max-w-full overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        className,
      )}
      {...(overflows ? { role: 'region', 'aria-label': label, tabIndex: 0 } : {})}
    >
      {children}
    </div>
  );
}
