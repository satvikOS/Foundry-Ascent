import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OverflowRegion } from './overflow-region';

const realResizeObserver = window.ResizeObserver;

/** A ResizeObserver that reports at once, so the region measures itself as in a browser (setup.ts's is inert). */
function stubResizeObserver(): void {
  window.ResizeObserver = class {
    constructor(private readonly callback: () => void) {}
    observe() {
      this.callback();
    }
    unobserve() {
      /* nothing observed */
    }
    disconnect() {
      /* nothing to release */
    }
  } as unknown as typeof ResizeObserver;
}

afterEach(() => {
  window.ResizeObserver = realResizeObserver;
});

function stubWidths(scrollWidth: number, clientWidth: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(scrollWidth);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(clientWidth);
}

describe('OverflowRegion', () => {
  it('is a named, focusable region while its content is wider than it (a keyboard can scroll it)', () => {
    stubResizeObserver();
    stubWidths(900, 340);
    render(
      <OverflowRegion label="Table">
        <table />
      </OverflowRegion>,
    );
    const region = screen.getByRole('region', { name: 'Table' });
    expect(region).toHaveAttribute('tabindex', '0');
  });

  it('adds no tab stop and no landmark while its content fits', () => {
    stubResizeObserver();
    stubWidths(340, 340);
    const { container } = render(
      <OverflowRegion label="Table">
        <table />
      </OverflowRegion>,
    );
    expect(screen.queryByRole('region')).toBeNull();
    expect(container.querySelector('[tabindex]')).toBeNull();
  });
});
