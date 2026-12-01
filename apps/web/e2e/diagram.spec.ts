import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Locator, type Page } from '@playwright/test';

import { enforceProductionCsp, unexpectedViolations } from './support/csp';
import {
  expectNoHorizontalScroll,
  expectNoSeriousA11yViolations,
  FOUNDER_STATE,
  openVenture,
  runToken,
  startConversation,
  test,
  useTheme,
} from './support/fixtures';
import { feedLongAnswers } from './support/long-answer';

/*
 * A structured reply in chat (SPEC C): a Markdown table and a ```mermaid flowchart, written by the (mock) model and
 * streamed through the app's own turn stream. Under the production CSP, with zero violations: while the fence is
 * open the reply shows "Drawing diagram…" (never the raw text); once it closes the flowchart is drawn as a named
 * image with its steps as hidden text, Mermaid fetched only then; it follows the light and dark tokens; the table and
 * the diagram scroll inside themselves on a phone, never the page, and keyboard focus moves through them; axe passes
 * in both themes at both sizes; and the conversation opened again shows the saved reply drawn the same way.
 *
 * Screenshots for review when E2E_SHOTS_DIR is set (never in the repo).
 */

test.use({ storageState: FOUNDER_STATE });

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env.E2E_SHOTS_DIR;

const TABLE = [
  'Where QuietQuad stands:',
  '',
  '| Stage | Proven so far | Still open | What would settle it |',
  '| --- | --- | --- | --- |',
  '| Problem | Twelve student interviews about exam-season seating | Whether librarians feel it too | Two librarian interviews |',
  '| Solution | Hand-counted seat map at the east wing | Repeat use beyond the first week | A second fortnight of counts |',
  '| Customer | None yet | Who signs off the budget | One paid pilot commitment |',
].join('\n');

/** The fence arrives in two units: between them it is open, and the reply must show where the diagram will be. */
const FENCE_OPEN = '```mermaid\nflowchart LR\n  A[Ask two libraries] --> B{Will either pay?}';
const FENCE_CLOSE =
  '  B -->|yes| C(Run the paid pilot)\n  B -->|no| D[Find who holds the budget]\n  D --> A\n```';
const AFTER = 'Start with the library that answered fastest last time.';

const DIAGRAM_NAME =
  'Flowchart, 4 steps: Ask two libraries, Will either pay?, Run the paid pilot, Find who holds the budget';

function shoot(page: Page, name: string): Promise<unknown> {
  if (!SHOTS) return Promise.resolve();
  mkdirSync(SHOTS, { recursive: true });
  return page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false });
}

function shootElement(target: Locator, name: string): Promise<unknown> {
  if (!SHOTS) return Promise.resolve();
  mkdirSync(SHOTS, { recursive: true });
  return target.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** The diagram on screen: drawn from sanitised SVG with no inline style, its arrowheads resolving in the page. */
async function expectDrawnDiagram(answer: Locator): Promise<Locator> {
  const image = answer.getByRole('img', { name: DIAGRAM_NAME });
  await expect(image).toBeVisible({ timeout: 20_000 });
  const svg = await image.evaluate((element) => {
    const root = element.querySelector('svg');
    const link = root?.querySelector('.flowchart-link');
    const marker = /url\(#([^)]+)\)/.exec(link?.getAttribute('marker-end') ?? '')?.[1];
    return {
      hidden: root?.getAttribute('aria-hidden'),
      styleElements: element.querySelectorAll('style').length,
      styled: element.querySelectorAll('[style]').length,
      scripts: element.querySelectorAll('script, foreignObject, a, image, use').length,
      handlers: [...element.querySelectorAll('*')].filter((node) =>
        [...node.attributes].some((attribute) => attribute.name.startsWith('on')),
      ).length,
      // The frame holds the whole drawing, and each label sits inside its node (both went wrong once, silently).
      framed: (() => {
        if (!root) return false;
        const [x = 0, y = 0, w = 0, h = 0] = (root.getAttribute('viewBox') ?? '').split(/\s+/).map(Number);
        const drawing = root.querySelector<SVGGraphicsElement>('g.root')?.getBBox();
        return (
          drawing !== undefined &&
          drawing.x >= x - 1 &&
          drawing.y >= y - 1 &&
          drawing.x + drawing.width <= x + w + 1 &&
          drawing.y + drawing.height <= y + h + 1
        );
      })(),
      labelsInside: [...element.querySelectorAll('.node')].every((node) => {
        const shape = node.querySelector('rect.label-container, polygon')?.getBoundingClientRect();
        const label = node.querySelector('.label text')?.getBoundingClientRect();
        return (
          shape !== undefined &&
          label !== undefined &&
          label.left >= shape.left - 1 &&
          label.right <= shape.right + 1 &&
          label.top >= shape.top - 1 &&
          label.bottom <= shape.bottom + 1
        );
      }),
      nodes: element.querySelectorAll('.node').length,
      edges: element.querySelectorAll('.flowchart-link').length,
      markerFound: marker ? document.getElementById(marker)?.localName : null,
      // A long label wraps onto rows (one tspan each): read them as words.
      texts: [...element.querySelectorAll('.node text')].map((text) =>
        [...text.querySelectorAll('tspan.row')].map((row) => row.textContent.trim()).join(' '),
      ),
    };
  });
  expect(svg).toEqual({
    hidden: 'true',
    styleElements: 0,
    styled: 0,
    scripts: 0,
    handlers: 0,
    framed: true,
    labelsInside: true,
    nodes: 4,
    edges: 4,
    markerFound: 'marker',
    texts: ['Ask two libraries', 'Will either pay?', 'Run the paid pilot', 'Find who holds the budget'],
  });
  // The text alternative: every step, then every connection.
  const figure = answer.locator('figure[data-slot="diagram"]');
  await expect(figure.locator('ol > li')).toHaveText([
    'Ask two libraries',
    'Will either pay?',
    'Run the paid pilot',
    'Find who holds the budget',
  ]);
  await expect(figure.locator('ul > li')).toHaveText([
    'Ask two libraries leads to Will either pay?',
    'Will either pay? leads to Run the paid pilot (yes)',
    'Will either pay? leads to Find who holds the budget (no)',
    'Find who holds the budget leads to Ask two libraries',
  ]);
  return image;
}

/**
 * The diagram's ink, lines and boxes are the theme's tokens, and its labels read at AA on their boxes. Read until they
 * settle: right after a theme switch Chromium can report an SVG's light-dark() colours from before it for a moment
 * (it paints the new ones).
 */
async function expectThemedDiagram(image: Locator, scheme: 'light' | 'dark'): Promise<void> {
  const read = () =>
    image.evaluate((element) => {
      const css = (node: Element | null, property: string) =>
        node ? getComputedStyle(node).getPropertyValue(property) : '';
      // A token as the browser resolves it (light-dark() included), each on an element of its own.
      const token = (name: string) => {
        const probe = document.createElement('div');
        document.body.append(probe);
        probe.style.setProperty('background-color', `var(${name})`);
        const value = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return value;
      };
      return {
        tokens: { ink: token('--foreground'), node: token('--surface-2'), line: token('--muted-foreground') },
        text: css(element.querySelector('.node text'), 'fill'),
        box: css(element.querySelector('.node rect.label-container'), 'fill'),
        link: css(element.querySelector('.flowchart-link'), 'stroke'),
      };
    });
  let colours = await read();
  await expect
    .poll(
      async () => {
        colours = await read();
        return {
          text: colours.text === colours.tokens.ink,
          box: colours.box === colours.tokens.node,
          link: colours.link === colours.tokens.line,
        };
      },
      { message: `${scheme}: the diagram's colours are the theme's tokens`, timeout: 5_000 },
    )
    .toEqual({ text: true, box: true, link: true });
  const ratio = contrast(colours.text, colours.box);
  expect(ratio, `${scheme}: label contrast on its box`).toBeGreaterThanOrEqual(4.5);
}

/**
 * axe on the page as it is now, retried for a few seconds: right after a theme switch on a live page Chromium can report
 * some light-dark() colours from before it for a moment (what it paints is already right). A real violation still
 * fails, once the retries run out.
 */
async function expectAxeClean(page: Page, label: string): Promise<void> {
  await expect(async () => {
    await expectNoSeriousA11yViolations(page, label);
  }).toPass({ timeout: 10_000 });
}

function contrast(a: string, b: string): number {
  const channels = (css: string) => (css.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const luminance = (css: string) => {
    const [r = 0, g = 0, bl = 0] = channels(css).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Tab from just before `region` lands on it, and the next Tab leaves it: the keyboard can reach it and is never kept. */
async function expectTabsThrough(page: Page, region: Locator): Promise<void> {
  await region.evaluate((element) => {
    const before = document.createElement('button');
    before.textContent = 'before';
    before.dataset.testProbe = 'before';
    element.before(before);
    before.focus();
  });
  await page.keyboard.press('Tab');
  await expect(region).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await expect(region).not.toBeFocused();
  const stillInside = await region.evaluate((element) => element.contains(document.activeElement));
  expect(stillInside, 'focus left the region').toBe(false);
  await page.locator('[data-test-probe="before"]').evaluate((element) => {
    element.remove();
  });
}

test.describe('structured replies: a table and a diagram', () => {
  test('stream, draw under the production CSP, follow the theme, fit a phone and pass axe in both themes', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000);
    const violations = await enforceProductionCsp(page);
    // The fence's second half arrives well after its first, so "Drawing diagram…" can be seen.
    await feedLongAnswers(page, { paragraphs: [TABLE, FENCE_OPEN, FENCE_CLOSE, AFTER], unitDelayMs: 1_500 });
    const scripts: { url: string; at: number }[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'script') scripts.push({ url: request.url(), at: Date.now() });
    });
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await openVenture(page);
    await useTheme(page, 'light');
    expect(
      scripts.filter((script) => /mermaid|purify/.test(script.url)),
      'Mermaid is not part of opening the app',
    ).toEqual([]);

    await startConversation(
      page,
      `What decides whether the library pilot is worth paying for? ${runToken()}`,
    );
    const live = page.getByRole('article', { name: 'Current exchange' });
    await expect(live.getByRole('table')).toBeVisible({ timeout: 30_000 });
    // The fence is open: a placeholder, never the Mermaid text.
    await expect(live.getByText('Drawing diagram…')).toBeVisible({ timeout: 15_000 });
    await expect(live.getByText(/flowchart LR|-->/)).toHaveCount(0);
    const fenceOpenedAt = Date.now();
    if (SHOTS) {
      await live.getByText('Drawing diagram…').scrollIntoViewIfNeeded();
      await shoot(page, 'diagram-streaming-light-1440');
    }

    const answer = page.getByRole('article', { name: 'Exchange 1' });
    await expect(answer.getByRole('button', { name: 'Copy answer' })).toBeVisible({ timeout: 30_000 });
    await expect(answer).toContainText(AFTER);
    const image = await expectDrawnDiagram(answer);
    await expect(answer.getByText('Drawing diagram…')).toHaveCount(0);
    const mermaidScripts = scripts.filter((script) => script.url.includes('mermaid.core'));
    expect(mermaidScripts.length, 'Mermaid was fetched for the diagram').toBeGreaterThan(0);
    expect(
      mermaidScripts.every((script) => script.at >= fenceOpenedAt - 2_000),
      'Mermaid was fetched only once a diagram appeared',
    ).toBe(true);

    // Desktop: both fit their column, so neither is a tab stop.
    const table = answer.getByRole('table');
    await expect(table).toBeVisible();
    await expect(answer.locator('[data-slot="overflow-region"][tabindex]')).toHaveCount(0);

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await useTheme(page, scheme);
      await expectThemedDiagram(image, scheme);
      await image.scrollIntoViewIfNeeded();
      await expectAxeClean(page, `table and diagram, 1440×900 ${scheme}`);
      await table.scrollIntoViewIfNeeded();
      await shoot(page, `diagram-table-${scheme}-1440`);
      await shootElement(answer.locator('figure[data-slot="diagram"]'), `diagram-only-${scheme}-1440`);
    }

    // A phone: the table scrolls inside its own box (a named, focusable region), the page never does.
    await page.setViewportSize(PHONE);
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await useTheme(page, scheme);
      await table.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
      });
      const tableRegion = answer.getByRole('region', { name: 'Table', exact: true });
      await expect(tableRegion).toBeVisible();
      await expect(tableRegion).toHaveAttribute('tabindex', '0');
      const widths = await tableRegion.evaluate((element) => ({
        scroll: element.scrollWidth,
        client: element.clientWidth,
        right: element.getBoundingClientRect().right,
      }));
      expect(widths.scroll, 'the wide table scrolls inside its box').toBeGreaterThan(widths.client);
      expect(widths.right, 'the box stays inside the screen').toBeLessThanOrEqual(PHONE.width);
      // Cells keep their words whole (no word broken across lines).
      const broken = await table.evaluate((element) =>
        [...element.querySelectorAll('td, th')].some((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          const words = cell.textContent.split(/\s+/).filter(Boolean);
          return words.length === 1 && range.getClientRects().length > 1;
        }),
      );
      expect(broken, 'a one-word cell broke across lines').toBe(false);
      await expectNoHorizontalScroll(page);
      await expectThemedDiagram(image, scheme);
      const figureBox = await answer.locator('figure[data-slot="diagram"]').boundingBox();
      expect(
        figureBox && figureBox.x + figureBox.width,
        'the diagram stays inside the screen',
      ).toBeLessThanOrEqual(PHONE.width);
      await shoot(page, `diagram-table-${scheme}-390-table`);
      await expectTabsThrough(page, tableRegion);
      await tableRegion.evaluate((element) => {
        element.scrollLeft = 0;
      });
      await expectAxeClean(page, `table and diagram, 390×844 ${scheme}`);
      await image.scrollIntoViewIfNeeded();
      await shoot(page, `diagram-table-${scheme}-390-diagram`);
    }

    // Away to New chat and back: the conversation's saved reply is drawn again, the same way.
    await page.setViewportSize(DESKTOP);
    const conversation = page.url();
    await page.goBack();
    await expect(page).not.toHaveURL(conversation);
    await page.goForward();
    await expect(page).toHaveURL(conversation);
    const stored = page.getByRole('article', { name: 'Exchange 1' });
    await expectDrawnDiagram(stored);
    await expect(stored.getByRole('table')).toBeVisible();

    // Everything above ran under the production CSP: nothing reported but zod's own probe (support/csp.ts).
    expect(
      await unexpectedViolations(page, await violations()),
      'CSP violations under the production policy',
    ).toEqual([]);

    const fetched = scripts
      .filter((script) => script.at >= fenceOpenedAt - 2_000)
      .map((script) => script.url);
    testInfo.annotations.push({ type: 'diagram scripts', description: fetched.join(' ') });
    if (SHOTS) writeFileSync(join(SHOTS, 'diagram-scripts.json'), JSON.stringify(fetched, null, 2));
  });
});
