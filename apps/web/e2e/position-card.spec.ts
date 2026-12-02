import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, type Locator, type Page } from '@playwright/test';

import { flowchartName, parseFlowchart } from '@foundry/contracts/flowchart';

import { enforceProductionCsp, unexpectedViolations } from './support/csp';
import {
  composer,
  expectNoHorizontalScroll,
  expectNoSeriousA11yViolations,
  expectTabSkips,
  expectTabsThrough,
  expectThemedDiagram,
  FOUNDER_STATE,
  openVenture,
  runToken,
  startConversation,
  test,
  useTheme,
} from './support/fixtures';
import { feedLongAnswers } from './support/long-answer';

/*
 * The position card in chat: asked where they stand and what to do now, the path engine opens the reply with code's own
 * card (packages/core/src/path/position.ts), once in a conversation: the stage as a bold line ("Stage 2 of 7: Talk to
 * customers"), a two-column Markdown table of what is proven and what is still open, then a ```mermaid flowchart of the
 * stages top to bottom with theirs drawn as the round node, "You are here"; the (mock) model writes the rest and the
 * server closes with the step as a "**Next:**" line. Nothing is injected here: the real local API under the offline mock
 * writes every character of the reply, and the stage expected is read from the path API, not pinned. Under the
 * production CSP, with zero violations, the table and the drawing render as a table and a named image; neither is wider
 * than its column on a phone or a desktop (the page never scrolls sideways, the table never scrolls at all, and "You are
 * here" is on screen with the whole ladder without a swipe); the marked stage is drawn apart from the others, keyed on
 * its label (components/ui/mermaid tags the node that says "You are here" `fa-here`; globals.css draws that class), so
 * the second test checks that a round step in a flowchart the model writes itself stays a plain step; both fit both
 * themes and pass axe; the step line stands after the card; and asked the same thing again in the same conversation,
 * the reply carries no second card.
 *
 * Screenshots and the readings behind the observations go to E2E_SHOTS_DIR when it is set (never in the repo).
 */

test.use({ storageState: FOUNDER_STATE });

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env.E2E_SHOTS_DIR;

/** A "next" ask with a "where" in it (the card's gate), and no number in it that could read as a sum instead. */
const ASK = 'Where do we stand right now, and what should I do next?';

/** The head of code's card, as position.ts exports it (CARD_HEAD; turn.ts reads a reply for it to show the card once). */
const CARD_HEAD = '| Proven | Still open |';
/** The drawing's opening, as position.ts writes it: top to bottom, so every stage fits a phone's width. */
const FENCE_OPEN = '```mermaid\nflowchart TD\n';
/** Most words a cell of the table holds (position.ts CELL_WORDS), the cut mark apart. */
const CELL_WORDS = 12;
/** Most rows the table has (position.ts MOST_ROWS). */
const MOST_ROWS = 5;

/** An ask with no "where" in it (no card), for a reply the model draws in itself. */
const MODEL_ASK = 'What decides whether the plot-share is worth a season fee?';
/** The one round step in the model's drawing: a step, not the stage they are on. */
const ROUND_STEP = 'Run a one-month share';
/** A flowchart as a model writes one, with a round node of its own (an allotment plot-share, nothing of the card's). */
const MODEL_DRAWING = [
  '```mermaid',
  'flowchart TD',
  '  A[Ask four allotment holders] --> B{Will anyone share a plot?}',
  `  B -->|yes| C(${ROUND_STEP})`,
  '  B -->|no| D[Join the waiting list]',
  '  D --> A',
  '```',
].join('\n');

/** A label as the drawing may hold it (position.ts `label`: the Mermaid subset, no brackets, quotes or pipes). */
const asLabel = (text: string): string =>
  text
    .replace(/["'`<>[\]{}()|]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

interface Stage {
  readonly stage: string;
  readonly title: string;
  readonly status: 'done' | 'current' | 'ahead';
}

/** Where the path API has the venture now: the stage's index, the count, its title and every stage's title. */
interface Where {
  readonly index: number;
  readonly count: number;
  readonly title: string;
  readonly titles: readonly string[];
}

/** The venture's stage as the path API says it (GET /ventures/:id/path), so the card expected is never pinned. */
async function whereTheyAre(page: Page, venture: string): Promise<Where> {
  const response = await page.request.get(`/api/v1/ventures/${venture}/path`);
  expect(response.status(), 'GET /ventures/:id/path').toBe(200);
  const path = (await response.json()) as { stage: string; stages: Stage[] };
  const current = path.stages.findIndex((stage) => stage.status === 'current');
  const index = current >= 0 ? current : path.stages.findIndex((stage) => stage.stage === path.stage);
  expect(index, 'the path names the stage they are on').toBeGreaterThanOrEqual(0);
  const title = path.stages[index]?.title ?? '';
  expect(title, 'the stage has a title').not.toBe('');
  return { index, count: path.stages.length, title, titles: path.stages.map((stage) => stage.title) };
}

/** The card as position.ts writes it for `where`: the stage line, and the steps as drawn. */
function expectedCard(where: Where): { stageLine: string; stageText: string; steps: string[] } {
  const stageText = `Stage ${String(where.index + 1)} of ${String(where.count)}: ${where.title.replace(/\*/gu, '')}`;
  return {
    stageLine: `**${stageText}**`,
    stageText,
    steps: where.titles.map((title, i) =>
      i === where.index ? `You are here: ${asLabel(title)}` : asLabel(title),
    ),
  };
}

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

interface OverflowReading {
  readonly block: 'table' | 'diagram';
  readonly role: string | null;
  readonly label: string | null;
  readonly tabindex: string | null;
  readonly scroll: number;
  readonly client: number;
  readonly left: number;
  readonly right: number;
}

/**
 * The answer's table and diagram, each in its own box: one wider than its column scrolls inside itself and is a named
 * tab stop; one that fits is a plain block; neither runs past the screen's edge. Read until each box agrees with itself
 * (its width against its role: a ResizeObserver, a frame after the width changes), never until some reading or other.
 */
async function expectScrollInside(answer: Locator, width: number, where: string): Promise<OverflowReading[]> {
  const read = (): Promise<OverflowReading[]> =>
    answer.locator('[data-slot="overflow-region"]').evaluateAll((elements) =>
      elements.map((element, index) => {
        const rect = element.getBoundingClientRect();
        return {
          block: index === 0 ? ('table' as const) : ('diagram' as const),
          role: element.getAttribute('role'),
          label: element.getAttribute('aria-label'),
          tabindex: element.getAttribute('tabindex'),
          scroll: element.scrollWidth,
          client: element.clientWidth,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        };
      }),
    );
  const wider = (region: OverflowReading) => region.scroll > region.client + 1;
  const namedStop = (region: OverflowReading) => region.role === 'region' && region.tabindex === '0';
  let regions: OverflowReading[] = [];
  await expect
    .poll(
      async () => {
        regions = await read();
        return regions.map((region) => ({
          block: region.block,
          settled: wider(region) === namedStop(region),
          inside: region.right <= width,
        }));
      },
      {
        message: `${where}: each block's role agrees with its width (a tab stop only while wider than its column)`,
        timeout: 5_000,
      },
    )
    .toEqual([
      { block: 'table', settled: true, inside: true },
      { block: 'diagram', settled: true, inside: true },
    ]);
  for (const region of regions) {
    expect(
      { role: region.role, label: region.label, tabindex: region.tabindex },
      `${where}: the ${region.block} ${wider(region) ? 'is wider than its column, so it is a named tab stop' : 'fits its column, so it adds no tab stop'}`,
    ).toEqual(
      wider(region)
        ? { role: 'region', label: region.block === 'table' ? 'Table' : 'Diagram', tabindex: '0' }
        : { role: null, label: null, tabindex: null },
    );
  }
  return regions;
}

/** The keyboard passes each block the way its width asks: through a tab stop, over a plain block. */
async function expectKeyboardPasses(
  page: Page,
  answer: Locator,
  regions: readonly OverflowReading[],
): Promise<string[]> {
  const passed: string[] = [];
  for (const [index, region] of regions.entries()) {
    const block = answer.locator('[data-slot="overflow-region"]').nth(index);
    if (region.role === 'region') {
      await expectTabsThrough(page, block);
      passed.push(`${region.block}: tabbed through`);
    } else {
      await expectTabSkips(page, block);
      passed.push(`${region.block}: no tab stop`);
    }
  }
  return passed;
}

interface CellReading {
  readonly text: string;
  /** The cell's box, and the room for words in it (the box less the padding). */
  readonly client: number;
  readonly room: number;
  readonly scroll: number;
  /** The widest word in the cell, measured in the font it is set in. */
  readonly widest: { readonly word: string; readonly width: number };
}

/**
 * No word of any cell can be broken: every word, measured on a canvas in its own computed font once the fonts are
 * loaded, fits the room its cell gives words (the cell's width less its padding, so a bound tighter than the cell's
 * width), and no cell's content runs past the cell. The table keeps words whole and scrolls as a whole instead.
 */
async function expectWordsWhole(table: Locator): Promise<CellReading[]> {
  const cells = await table.evaluate(async (element) => {
    await document.fonts.ready;
    const context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('no canvas to measure words with');
    const hundredths = (value: number) => Math.round(value * 100) / 100;
    return [...element.querySelectorAll('td, th')].map((cell) => {
      const box = getComputedStyle(cell);
      const room = cell.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
      let widest = { word: '', width: 0 };
      const pieces = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let piece = pieces.nextNode(); piece; piece = pieces.nextNode()) {
        const font = getComputedStyle(piece.parentElement ?? cell);
        context.font = `${font.fontStyle} ${font.fontWeight} ${font.fontSize} ${font.fontFamily}`;
        if ('letterSpacing' in context) {
          context.letterSpacing = font.letterSpacing === 'normal' ? '0px' : font.letterSpacing;
        }
        for (const word of (piece.textContent ?? '').split(/\s+/u).filter((part) => part !== '')) {
          const width = context.measureText(word).width;
          if (width > widest.width) widest = { word, width };
        }
      }
      return {
        text: cell.textContent.trim(),
        client: cell.clientWidth,
        room: hundredths(room),
        scroll: cell.scrollWidth,
        widest: { word: widest.word, width: hundredths(widest.width) },
      };
    });
  });
  expect(cells.length, 'cells measured').toBeGreaterThan(0);
  for (const cell of cells) {
    expect(
      cell.widest.width,
      `the widest word of "${cell.text}" ("${cell.widest.word}") fits whole in the ${String(cell.room)}px its ${String(cell.client)}px cell gives words`,
    ).toBeLessThanOrEqual(cell.room + 1);
    expect(cell.scroll, `the cell "${cell.text}" holds its content without overflow`).toBeLessThanOrEqual(
      cell.client + 1,
    );
  }
  return cells;
}

/**
 * The stages drawn: a named image of every stage from sanitised SVG with no inline style, every label inside its box,
 * the current stage's label opening "You are here:" on the one round node, and the same stages as hidden text, in
 * order.
 */
async function expectDrawnStages(
  answer: Locator,
  name: string,
  steps: readonly string[],
): Promise<{ image: Locator; texts: string[] }> {
  const image = answer.getByRole('img', { name, exact: true });
  await expect(image).toBeVisible({ timeout: 20_000 });
  const svg = await image.evaluate((element) => {
    const root = element.querySelector('svg');
    const link = root?.querySelector('.flowchart-link');
    const marker = /url\(#([^)]+)\)/.exec(link?.getAttribute('marker-end') ?? '')?.[1];
    const nodes = [...element.querySelectorAll('.node')];
    const round = (node: Element) =>
      Number(node.querySelector('rect.label-container')?.getAttribute('rx') ?? '0') > 0;
    return {
      hidden: root?.getAttribute('aria-hidden'),
      styleElements: element.querySelectorAll('style').length,
      styled: element.querySelectorAll('[style]').length,
      scripts: element.querySelectorAll('script, foreignObject, a, image, use').length,
      handlers: [...element.querySelectorAll('*')].filter((node) =>
        [...node.attributes].some((attribute) => attribute.name.startsWith('on')),
      ).length,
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
      labelsInside: nodes.every((node) => {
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
      nodes: nodes.length,
      edges: element.querySelectorAll('.flowchart-link').length,
      markerFound: marker ? document.getElementById(marker)?.localName : null,
      // The one round node is the one that says "You are here".
      roundNodes: nodes.filter(round).map((node) => node.textContent.trim().slice(0, 12)),
      // The one node tagged as the stage they are on (mermaid-block.tsx keys the tag on the label) is that node.
      markedNodes: nodes
        .filter((node) => node.classList.contains('fa-here'))
        .map((node) => node.textContent.trim().slice(0, 12)),
      // A long label wraps onto rows (one tspan each): read them as words.
      texts: nodes.map((node) =>
        [...node.querySelectorAll('text tspan.row')].map((row) => row.textContent.trim()).join(' '),
      ),
    };
  });
  const { texts, ...drawn } = svg;
  expect(drawn).toEqual({
    hidden: 'true',
    styleElements: 0,
    styled: 0,
    scripts: 0,
    handlers: 0,
    framed: true,
    labelsInside: true,
    nodes: steps.length,
    edges: steps.length - 1,
    markerFound: 'marker',
    roundNodes: ['You are here'],
    markedNodes: ['You are here'],
  });
  expect(texts, 'every stage, theirs marked').toEqual(steps);
  // The text alternative: every stage, then every connection, the same words as drawn.
  const figure = answer.locator('figure[data-slot="diagram"]');
  await expect(figure.locator('ol > li')).toHaveText([...steps]);
  await expect(figure.locator('ul > li')).toHaveCount(steps.length - 1);
  return { image, texts };
}

interface MarkedReading {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly regionLeft: number;
  readonly regionRight: number;
  readonly regionClient: number;
  readonly drawingWidth: number;
  readonly drawingHeight: number;
  readonly ladderLeft: number;
  readonly ladderRight: number;
}

/** Where the marked stage's box and the whole ladder sit on the screen while the diagram's box is scrolled to its start. */
async function markedStageOnScreen(image: Locator): Promise<MarkedReading | null> {
  return image.evaluate((element) => {
    const region = element.closest('[data-slot="overflow-region"]');
    if (!region) return null;
    region.scrollLeft = 0;
    const node = [...element.querySelectorAll('.node')].find((candidate) =>
      candidate.textContent.includes('You are here'),
    );
    const rect = node?.getBoundingClientRect();
    const box = region.getBoundingClientRect();
    const ladder = element.querySelector('svg')?.getBoundingClientRect();
    return rect && ladder
      ? {
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          regionLeft: Math.round(box.left),
          regionRight: Math.round(box.right),
          regionClient: region.clientWidth,
          drawingWidth: region.scrollWidth,
          drawingHeight: Math.round(ladder.height),
          ladderLeft: Math.round(ladder.left),
          ladderRight: Math.round(ladder.right),
        }
      : null;
  });
}

interface NodeStyle {
  readonly rx: number;
  readonly tagged: boolean;
  readonly stroke: string;
  readonly strokeWidth: string;
  readonly fill: string;
  /** The weight the words are drawn at: Mermaid gives each word its own tspan, and that tspan names a weight. */
  readonly weight: string;
  /** The weight on the label's text element, for the record (a rule there alone never reaches the words). */
  readonly textWeight: string;
}

interface MarkedStyle {
  /** Node groups carrying the stage mark's class, in the whole drawing. */
  readonly taggedCount: number;
  readonly marked: NodeStyle;
  readonly other: NodeStyle;
  readonly primary: string;
  readonly nodeToken: string;
}

/**
 * The marked stage is drawn apart from the others (globals.css, `.fa-here`): the one node tagged is the one that says
 * "You are here", with the primary token as a 2px stroke where the others have the edge token's 1px, a fill of its own
 * and heavier words. Read until it settles after a theme switch, as the diagram's other colours are.
 */
async function expectMarkedStage(image: Locator, scheme: 'light' | 'dark'): Promise<MarkedStyle> {
  const read = (): Promise<MarkedStyle | null> =>
    image.evaluate((element) => {
      const token = (name: string) => {
        const probe = document.createElement('div');
        document.body.append(probe);
        probe.style.setProperty('background-color', `var(${name})`);
        const value = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return value;
      };
      const glyphsOf = (node: Element) => {
        const text = node.querySelector('.label text');
        if (!text) return null;
        const pieces = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
        for (let piece = pieces.nextNode(); piece; piece = pieces.nextNode()) {
          if (piece.textContent?.trim()) return piece.parentElement;
        }
        return text;
      };
      const styleOf = (node: Element | undefined) => {
        const rect = node?.querySelector('rect.label-container');
        const text = node?.querySelector('.label text');
        const glyphs = node ? glyphsOf(node) : null;
        if (!node || !rect || !text || !glyphs) return null;
        return {
          rx: Number(rect.getAttribute('rx') ?? '0'),
          tagged: node.classList.contains('fa-here'),
          stroke: getComputedStyle(rect).stroke,
          strokeWidth: getComputedStyle(rect).strokeWidth,
          fill: getComputedStyle(rect).fill,
          weight: getComputedStyle(glyphs).fontWeight,
          textWeight: getComputedStyle(text).fontWeight,
        };
      };
      const nodes = [...element.querySelectorAll('.node')];
      const marked = styleOf(nodes.find((node) => node.textContent.includes('You are here')));
      const other = styleOf(nodes.find((node) => !node.textContent.includes('You are here')));
      if (!marked || !other) return null;
      return {
        taggedCount: element.querySelectorAll('.fa-here').length,
        marked,
        other,
        primary: token('--primary'),
        nodeToken: token('--surface-2'),
      };
    });
  await expect
    .poll(
      async () => {
        const reading = await read();
        return reading === null
          ? null
          : {
              tagged: reading.marked.tagged && !reading.other.tagged,
              taggedCount: reading.taggedCount,
              round: reading.marked.rx > 0 && !(reading.other.rx > 0),
              strokeIsPrimary: reading.marked.stroke === reading.primary,
              strokeDiffers: reading.marked.stroke !== reading.other.stroke,
              strokeWidths: [reading.marked.strokeWidth, reading.other.strokeWidth],
              fillDiffers: reading.marked.fill !== reading.other.fill,
              otherFillIsNode: reading.other.fill === reading.nodeToken,
              heavierWords: Number(reading.marked.weight) > Number(reading.other.weight),
            };
      },
      { message: `${scheme}: the marked stage is drawn apart from the others`, timeout: 5_000 },
    )
    .toEqual({
      tagged: true,
      taggedCount: 1,
      round: true,
      strokeIsPrimary: true,
      strokeDiffers: true,
      strokeWidths: ['2px', '1px'],
      fillDiffers: true,
      otherFillIsNode: true,
      heavierWords: true,
    });
  // Settled: one more reading is the one the poll accepted.
  const settled = await read();
  if (settled === null) throw new Error('no reading of the marked stage');
  return settled;
}

interface PlainRoundReading {
  readonly taggedCount: number;
  readonly roundLabel: string;
  readonly round: NodeStyle;
  readonly square: NodeStyle;
  readonly nodeToken: string;
}

/**
 * A round node in a flowchart the model wrote itself is a plain step: nothing in the drawing carries the stage mark's
 * class, and the round node has the square node's stroke, width, fill (the node token) and word weight.
 */
async function expectPlainRoundStep(
  image: Locator,
  roundLabel: string,
  scheme: 'light' | 'dark',
): Promise<PlainRoundReading> {
  const read = (): Promise<PlainRoundReading | null> =>
    image.evaluate((element) => {
      const token = (name: string) => {
        const probe = document.createElement('div');
        document.body.append(probe);
        probe.style.setProperty('background-color', `var(${name})`);
        const value = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return value;
      };
      const glyphsOf = (node: Element) => {
        const text = node.querySelector('.label text');
        if (!text) return null;
        const pieces = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
        for (let piece = pieces.nextNode(); piece; piece = pieces.nextNode()) {
          if (piece.textContent?.trim()) return piece.parentElement;
        }
        return text;
      };
      const styleOf = (node: Element | undefined) => {
        const rect = node?.querySelector('rect.label-container');
        const text = node?.querySelector('.label text');
        const glyphs = node ? glyphsOf(node) : null;
        if (!node || !rect || !text || !glyphs) return null;
        return {
          rx: Number(rect.getAttribute('rx') ?? '0'),
          tagged: node.classList.contains('fa-here'),
          stroke: getComputedStyle(rect).stroke,
          strokeWidth: getComputedStyle(rect).strokeWidth,
          fill: getComputedStyle(rect).fill,
          weight: getComputedStyle(glyphs).fontWeight,
          textWeight: getComputedStyle(text).fontWeight,
        };
      };
      const radius = (node: Element) =>
        Number(node.querySelector('rect.label-container')?.getAttribute('rx') ?? '0');
      const nodes = [...element.querySelectorAll('.node')];
      const roundNode = nodes.find((node) => radius(node) > 0);
      const round = styleOf(roundNode);
      const square = styleOf(
        nodes.find((node) => node.querySelector('rect.label-container') !== null && !(radius(node) > 0)),
      );
      if (!roundNode || !round || !square) return null;
      return {
        taggedCount: element.querySelectorAll('.fa-here').length,
        roundLabel: [...roundNode.querySelectorAll('text tspan.row')]
          .map((row) => row.textContent.trim())
          .join(' '),
        round,
        square,
        nodeToken: token('--surface-2'),
      };
    });
  await expect
    .poll(
      async () => {
        const reading = await read();
        return reading === null
          ? null
          : {
              taggedCount: reading.taggedCount,
              roundLabel: reading.roundLabel,
              tagged: [reading.round.tagged, reading.square.tagged],
              strokeSame: reading.round.stroke === reading.square.stroke,
              strokeWidths: [reading.round.strokeWidth, reading.square.strokeWidth],
              fillSame: reading.round.fill === reading.square.fill,
              fillIsNode: reading.round.fill === reading.nodeToken,
              weightSame: reading.round.weight === reading.square.weight,
            };
      },
      { message: `${scheme}: the model's round step is drawn as a plain step`, timeout: 5_000 },
    )
    .toEqual({
      taggedCount: 0,
      roundLabel,
      tagged: [false, false],
      strokeSame: true,
      strokeWidths: ['1px', '1px'],
      fillSame: true,
      fillIsNode: true,
      weightSame: true,
    });
  const settled = await read();
  if (settled === null) throw new Error('no reading of the round step');
  return settled;
}

/** The reply as the API stored it: the card, then the writer, then the step line. */
async function storedReply(page: Page, conversation: string, turn: number): Promise<string> {
  const detail = await page.request.get(`/api/v1/sessions/${conversation}`);
  expect(detail.status(), 'GET /sessions/:id').toBe(200);
  const turns =
    ((await detail.json()) as { turns?: { response?: { answer?: string } | null }[] }).turns ?? [];
  return turns[turn]?.response?.answer ?? '';
}

test.describe('the position card: where they stand, drawn', () => {
  test('a where-am-I ask opens with the stage, the table and the stages drawn, fitting a phone and a desktop in both themes under the production CSP, once', async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    const violations = await enforceProductionCsp(page);
    const scripts: { url: string; at: number }[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'script') scripts.push({ url: request.url(), at: Date.now() });
    });
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    const venture = await openVenture(page);
    await useTheme(page, 'light');
    expect(
      scripts.filter((script) => /mermaid|purify/.test(script.url)),
      'Mermaid is not part of opening the app',
    ).toEqual([]);
    const where = await whereTheyAre(page, venture);
    const card = expectedCard(where);
    testInfo.annotations.push({ type: 'stage (from the path API)', description: card.stageText });

    const sentAt = Date.now();
    const conversation = await startConversation(page, ASK);
    const answer = page.getByRole('article', { name: 'Exchange 1' });
    await expect(answer.getByRole('button', { name: 'Copy answer' })).toBeVisible({ timeout: 60_000 });

    // The reply as the API stored it, before any rendering: the stage line, the table, the drawing, the writer, the
    // step line.
    const reply = await storedReply(page, conversation, 0);
    testInfo.annotations.push({ type: 'reply', description: reply.slice(0, 1_500) });
    expect(
      reply.startsWith(`${card.stageLine}\n\n${CARD_HEAD}\n|---|---|\n| `),
      `the stored reply opens with the stage in bold, then the two-column table; it reads: ${reply.slice(0, 400)}`,
    ).toBe(true);
    expect(reply, 'the stage is a bold line, not a heading').not.toMatch(/^#+ /mu);
    const fenceOpen = reply.indexOf(FENCE_OPEN);
    expect(fenceOpen, 'the drawing is a top-to-bottom flowchart').toBeGreaterThan(reply.indexOf(CARD_HEAD));
    const fenceClose = reply.indexOf('\n```', fenceOpen + FENCE_OPEN.length);
    expect(fenceClose, 'the fence closes').toBeGreaterThan(fenceOpen);
    const source = reply.slice(fenceOpen + '```mermaid\n'.length, fenceClose);
    expect(source).toContain('(You are here: ');
    const chart = parseFlowchart(source);
    expect(chart, 'the drawing is a flowchart the app draws').not.toBeNull();
    if (!chart) throw new Error('no flowchart');
    expect(chart.direction).toBe('TD');
    expect(
      chart.nodes.map((node) => node.label),
      'the stages as written, theirs marked, as the path API has them',
    ).toEqual(card.steps);
    expect(chart.nodes.filter((node) => node.shape === 'round').map((node) => node.label)).toEqual([
      `You are here: ${asLabel(where.title)}`,
    ]);
    const nextAt = reply.lastIndexOf('**Next:**');
    expect(nextAt, 'the step line stands after the card').toBeGreaterThan(fenceClose);
    const prose = reply.slice(fenceClose + '\n```'.length, nextAt).trim();
    expect(prose, "the writer's words between the drawing and the step line").not.toBe('');
    expect(reply, 'the step line closes the reply').toMatch(/\*\*Next:\*\* .+\. Done when .+/u);
    const diagramName = flowchartName(chart);

    // The stage line as rendered: bold text in a paragraph, never a heading, above the table.
    const stageShown = answer.locator('p > strong').filter({ hasText: card.stageText });
    await expect(stageShown).toHaveCount(1);
    await expect(answer.getByRole('heading', { name: /^Stage \d+ of \d+/u })).toHaveCount(0);

    // The table: two columns, one to five rows, the first row never empty, no cell past its words.
    const table = answer.getByRole('table');
    await expect(table).toBeVisible();
    await expect(table.getByRole('columnheader')).toHaveText(['Proven', 'Still open']);
    const rows = table.locator('tbody tr');
    const cells = await rows.evaluateAll((elements) =>
      elements.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent.trim())),
    );
    expect(cells.length, 'rows of the table').toBeGreaterThanOrEqual(1);
    expect(cells.length, 'rows of the table').toBeLessThanOrEqual(MOST_ROWS);
    for (const row of cells) expect(row, 'two cells in every row').toHaveLength(2);
    expect(cells[0]?.[0], 'the first row says what is proven, or "nothing yet"').not.toBe('');
    expect(cells[0]?.[1], 'the first row says what is open, or "nothing"').not.toBe('');
    for (const row of cells) {
      for (const text of row) {
        const words = text.split(/\s+/u).filter((word) => word !== '' && word !== '…');
        expect(words.length, `a cell within its words: "${text}"`).toBeLessThanOrEqual(CELL_WORDS);
        expect(text, 'a cut cell ends on the cut mark, not mid-word').not.toMatch(/\S…$/u);
      }
    }

    // The drawing, fetched only for it.
    const { image, texts } = await expectDrawnStages(answer, diagramName, card.steps);
    const figure = answer.locator('figure[data-slot="diagram"]');
    const mermaidScripts = scripts.filter((script) => script.url.includes('mermaid.core'));
    expect(mermaidScripts.length, 'Mermaid was fetched for the diagram').toBeGreaterThan(0);
    expect(
      mermaidScripts.every((script) => script.at >= sentAt),
      'Mermaid was fetched only once the reply held a diagram',
    ).toBe(true);
    testInfo.annotations.push({ type: 'diagram', description: diagramName });

    // The step line, after the card: a paragraph opening "Next:" in bold.
    const next = answer.locator('p').filter({ hasText: /^Next: /u });
    await expect(next).toHaveCount(1);
    await expect(next.locator('strong')).toHaveText('Next:');
    await expect(next).toBeVisible();
    const order = async () => {
      const [stageBox, tableBox, figureBox, nextBox] = await Promise.all([
        stageShown.boundingBox(),
        table.boundingBox(),
        figure.boundingBox(),
        next.boundingBox(),
      ]);
      if (!stageBox || !tableBox || !figureBox || !nextBox) return null;
      return {
        stageAboveTable: stageBox.y + stageBox.height <= tableBox.y,
        tableAboveDiagram: tableBox.y + tableBox.height <= figureBox.y,
        diagramAboveNext: figureBox.y + figureBox.height <= nextBox.y,
      };
    };
    expect(await order(), 'the stage, the table, the drawing, then the step line').toEqual({
      stageAboveTable: true,
      tableAboveDiagram: true,
      diagramAboveNext: true,
    });

    const readings: Record<string, unknown> = {
      ask: ASK,
      stage: card.stageText,
      reply,
      diagram: diagramName,
      steps: texts,
      table: cells,
      intakeShown: (await page.getByRole('region', { name: 'About you' }).count()) > 0,
    };

    /** "You are here" and the whole ladder are on screen without a sideways scroll of the drawing or the page. */
    const expectLadderOnScreen = async (width: number, label: string) => {
      const marked = await markedStageOnScreen(image);
      readings[`marked-${label}`] = marked;
      expect(
        marked &&
          marked.left >= marked.regionLeft &&
          marked.right <= marked.regionRight &&
          marked.ladderLeft >= marked.regionLeft &&
          marked.ladderRight <= marked.regionRight &&
          marked.drawingWidth <= marked.regionClient + 1 &&
          marked.ladderRight <= width,
        `${label}: "You are here" and the whole ladder are on screen without sideways scroll: ${JSON.stringify(marked)}`,
      ).toBe(true);
      const answerBox = await answer.boundingBox();
      readings[`answer-${label}`] = answerBox && { height: Math.round(answerBox.height) };
    };

    // Desktop, both themes: the page never scrolls sideways; neither block is wider than its column; the marked stage
    // stands apart; the drawing is the theme's.
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await useTheme(page, scheme);
      await table.scrollIntoViewIfNeeded();
      const regions = await expectScrollInside(answer, DESKTOP.width, `1440×900 ${scheme}`);
      readings[`regions-1440-${scheme}`] = regions;
      readings[`keyboard-1440-${scheme}`] = await expectKeyboardPasses(page, answer, regions);
      readings[`words-1440-${scheme}`] = await expectWordsWhole(table);
      await expectNoHorizontalScroll(page);
      await expectThemedDiagram(image, scheme);
      readings[`style-1440-${scheme}`] = await expectMarkedStage(image, scheme);
      await expectLadderOnScreen(DESKTOP.width, `1440-${scheme}`);
      await expectAxeClean(page, `position card, 1440×900 ${scheme}`);
      await table.scrollIntoViewIfNeeded();
      await shoot(page, `card-${scheme}-1440`);
      await shootElement(answer, `card-answer-${scheme}-1440`);
      await shootElement(figure, `card-diagram-${scheme}-1440`);
    }

    // A phone, both themes: the table never scrolls (two columns fit), the drawing shows every stage without a swipe,
    // the page never scrolls sideways.
    await page.setViewportSize(PHONE);
    for (const scheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await useTheme(page, scheme);
      await table.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
      });
      const regions = await expectScrollInside(answer, PHONE.width, `390×844 ${scheme}`);
      readings[`regions-390-${scheme}`] = regions;
      const [tableRegion] = regions;
      expect(
        tableRegion && {
          role: tableRegion.role,
          tabindex: tableRegion.tabindex,
          fits: tableRegion.scroll <= tableRegion.client + 1,
        },
        `390×844 ${scheme}: the two-column table fits a phone, so it never scrolls and is no tab stop: ${JSON.stringify(tableRegion)}`,
      ).toEqual({ role: null, tabindex: null, fits: true });
      // The table's picture before the keyboard pass (Tab moves the page to wherever focus lands).
      await shoot(page, `card-${scheme}-390-table`);
      readings[`keyboard-390-${scheme}`] = await expectKeyboardPasses(page, answer, regions);
      readings[`words-390-${scheme}`] = await expectWordsWhole(table);
      await expectNoHorizontalScroll(page);
      await image.scrollIntoViewIfNeeded();
      await expectThemedDiagram(image, scheme);
      readings[`style-390-${scheme}`] = await expectMarkedStage(image, scheme);
      await expectLadderOnScreen(PHONE.width, `390-${scheme}`);
      const figureBox = await figure.boundingBox();
      expect(
        figureBox && figureBox.x + figureBox.width,
        'the diagram stays inside the screen',
      ).toBeLessThanOrEqual(PHONE.width);
      await shoot(page, `card-${scheme}-390-diagram`);
      await next.scrollIntoViewIfNeeded();
      await expect(next).toBeVisible();
      await shoot(page, `card-${scheme}-390-next`);
      await expectAxeClean(page, `position card, 390×844 ${scheme}`);
      await shootElement(answer, `card-answer-${scheme}-390`);
    }

    // Asked the same thing again in the same conversation: no second card (the stage is said once), the step still.
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await useTheme(page, 'light');
    const box = composer(page);
    await box.fill(ASK);
    await box.press('Enter');
    const second = page.getByRole('article', { name: 'Exchange 2' });
    await expect(second.getByRole('button', { name: 'Copy answer' })).toBeVisible({ timeout: 60_000 });
    const again = await storedReply(page, conversation, 1);
    testInfo.annotations.push({ type: 'second reply', description: again.slice(0, 1_500) });
    readings.secondReply = again;
    expect(again, 'the second reply has no table').not.toContain(CARD_HEAD);
    expect(again, 'the second reply has no drawing').not.toContain('```mermaid');
    expect(again, 'the second reply names no stage line').not.toMatch(/^\*\*Stage \d+ of \d+:/mu);
    expect(again, 'the step line still closes the reply').toContain('**Next:**');
    await expect(second.getByRole('table')).toHaveCount(0);
    await expect(second.locator('figure[data-slot="diagram"]')).toHaveCount(0);
    await expect(second.locator('p').filter({ hasText: /^Next: /u })).toHaveCount(1);
    await second.scrollIntoViewIfNeeded();
    await shoot(page, 'card-second-ask-light-1440');

    // Everything above ran under the production CSP: nothing reported but zod's own probe (support/csp.ts).
    expect(
      await unexpectedViolations(page, await violations()),
      'CSP violations under the production policy',
    ).toEqual([]);

    if (SHOTS) writeFileSync(join(SHOTS, 'position-card.json'), JSON.stringify(readings, null, 2));
  });

  test('a round step in a flowchart the model writes is a plain step: only the label "You are here" marks the stage', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    // The model's own drawing reaches the page through the app's stream (support/long-answer), round node and all.
    await feedLongAnswers(page, { paragraphs: [MODEL_DRAWING], unitDelayMs: 5 });
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await openVenture(page);
    await useTheme(page, 'light');
    const chart = parseFlowchart(MODEL_DRAWING.slice('```mermaid\n'.length, -'\n```'.length));
    if (!chart) throw new Error('the model drawing must be a flowchart the app draws');
    expect(chart.nodes.filter((node) => node.shape === 'round').map((node) => node.label)).toEqual([
      ROUND_STEP,
    ]);

    const conversation = await startConversation(page, `${MODEL_ASK} ${runToken()}`);
    const answer = page.getByRole('article', { name: 'Exchange 1' });
    await expect(answer.getByRole('button', { name: 'Copy answer' })).toBeVisible({ timeout: 60_000 });
    // Not a where-ask: the reply the API stored carries no card and no drawing of code's own.
    const reply = await storedReply(page, conversation, 0);
    testInfo.annotations.push({ type: 'reply', description: reply.slice(0, 600) });
    expect(reply, 'no position card on an ask that is not a where-ask').not.toContain(CARD_HEAD);
    expect(reply, 'no drawing of code’s own').not.toContain('```mermaid');

    const image = answer.getByRole('img', { name: flowchartName(chart), exact: true });
    await expect(image).toBeVisible({ timeout: 20_000 });
    const figure = answer.locator('figure[data-slot="diagram"]');
    await expect(figure.locator('ol > li')).toHaveText(chart.nodes.map((node) => node.label));
    const readings: Record<string, unknown> = { ask: MODEL_ASK, drawing: MODEL_DRAWING };
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await useTheme(page, scheme);
      await image.scrollIntoViewIfNeeded();
      await expectThemedDiagram(image, scheme);
      readings[`round-${scheme}`] = await expectPlainRoundStep(image, ROUND_STEP, scheme);
      await shootElement(figure, `model-round-${scheme}-1440`);
    }
    if (SHOTS) writeFileSync(join(SHOTS, 'model-round.json'), JSON.stringify(readings, null, 2));
  });
});
