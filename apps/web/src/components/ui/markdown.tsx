import { ExternalLink } from 'lucide-react';
import { createContext, lazy, memo, Suspense, useContext, useMemo, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components, type ExtraProps } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import { cn } from '@/lib/utils';

import { DiagramDrawing } from './mermaid/drawing';
import { OverflowRegion } from './overflow-region';

/*
 * Safe Markdown for model answers, memory content and documents:
 *   - raw HTML is never rendered (`skipHtml`), only Markdown + GFM (tables, task lists, strikethrough);
 *   - links pass react-markdown's protocol allow-list and then must be https: or mailto: (no
 *     javascript:/data:/http:/relative links; those render as plain text);
 *   - images are NOT loaded (a model could be steered into emitting tracking/exfiltration URLs) —
 *     they render as their alt text;
 *   - links open in a new tab with rel="noopener noreferrer nofollow" and an external-link icon;
 *   - evidence citations like [E3] can be rendered as custom chips via `renderCitation`;
 *   - a ```mermaid block that is a small flowchart is drawn as a diagram (`mermaid/`, loaded only when a block
 *     appears); anything else in one shows as code, and while its fence is still open in a streaming reply it shows
 *     "Drawing diagram…";
 *   - tables and diagrams wider than the column scroll sideways inside themselves, never the page.
 */

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

const CITATION = /\[(E\d{1,3})\]/g;
const CITATION_SCHEME = 'evidence:';

/** remark plugin: turns "[E1]" text into link nodes with an `evidence:E1` URL. */
function remarkCitations() {
  const visit = (node: MdNode): void => {
    if (!node.children) return;
    const next: MdNode[] = [];
    for (const child of node.children) {
      if (child.type === 'text' && child.value && CITATION.test(child.value)) {
        CITATION.lastIndex = 0;
        let last = 0;
        for (const match of child.value.matchAll(CITATION)) {
          const index = match.index;
          if (index > last) next.push({ type: 'text', value: child.value.slice(last, index) });
          next.push({
            type: 'link',
            url: `${CITATION_SCHEME}${match[1] ?? ''}`,
            children: [{ type: 'text', value: match[1] ?? '' }],
          });
          last = index + match[0].length;
        }
        if (last < child.value.length) next.push({ type: 'text', value: child.value.slice(last) });
      } else {
        if (child.type !== 'link' && child.type !== 'code' && child.type !== 'inlineCode') visit(child);
        next.push(child);
      }
    }
    node.children = next;
  };
  return (tree: MdNode) => {
    visit(tree);
  };
}

/** Links that may be followed from model or user content: https and mailto only (no http, no relative). */
const SAFE_LINK = /^(?:https:\/\/|mailto:)/i;

/** Keeps citation links, allows only https:/mailto: URLs; anything else renders as plain text. */
export function urlTransform(url: string): string {
  if (url.startsWith(CITATION_SCHEME)) return url;
  const allowed = defaultUrlTransform(url);
  return SAFE_LINK.test(allowed) ? allowed : '';
}

/** The diagram module (and, through it, Mermaid): fetched the first time a reply holds a ```mermaid block. */
const MermaidBlock = lazy(() => import('./mermaid/mermaid-block'));

/** The text being rendered and whether more of it is still arriving: how a code block knows its fence is open. */
const MarkdownSource = createContext<{ text: string; streaming: boolean }>({ text: '', streaming: false });

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { className?: unknown };
  children?: HastNode[];
}

function hastText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(hastText).join('');
}

/** A fenced block's source ends with its closing fence (``` or ~~~ on a line of its own). */
const CLOSING_FENCE = /\n[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*$/;

/** `pre` for a ```mermaid block: the diagram, its placeholder while the fence is open, or the code. */
function Pre({ children, node }: { children?: ReactNode } & ExtraProps) {
  const source = useContext(MarkdownSource);
  const plain = (
    <pre className="my-3 overflow-x-auto rounded-lg border border-border bg-muted p-3 leading-relaxed">
      {children}
    </pre>
  );
  const code = (node?.children as HastNode[] | undefined)?.find((child) => child.tagName === 'code');
  const classes = code?.properties?.className;
  if (!code || !Array.isArray(classes) || !classes.includes('language-mermaid')) return plain;
  const start = node?.position?.start.offset;
  const end = node?.position?.end.offset;
  const closed =
    start !== undefined && end !== undefined && CLOSING_FENCE.test(source.text.slice(start, end));
  // An unclosed fence in a finished reply is not a diagram: show what was written.
  if (!closed && !source.streaming) return plain;
  return (
    <Suspense fallback={<DiagramDrawing />}>
      <MermaidBlock source={hastText(code)} writing={!closed} fallback={plain} />
    </Suspense>
  );
}

interface MarkdownProps {
  children: string;
  className?: string;
  /** Render an evidence key (e.g. "E2") as an interactive chip. Without it, keys render as plain text. */
  renderCitation?: (key: string) => ReactNode;
  /** Smaller type for side panels. */
  size?: 'default' | 'sm';
  /** More text is still arriving (a reply being streamed): an open ```mermaid fence shows "Drawing diagram…". */
  streaming?: boolean;
}

function buildComponents(renderCitation: MarkdownProps['renderCitation']): Components {
  return {
    a: ({ href, children }) => {
      if (href?.startsWith(CITATION_SCHEME)) {
        const key = href.slice(CITATION_SCHEME.length);
        return renderCitation ? <>{renderCitation(key)}</> : <span className="font-medium">[{key}]</span>;
      }
      if (!href) return <span>{children}</span>;
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="inline-flex items-baseline gap-0.5 font-medium text-foreground underline decoration-border-strong underline-offset-[3px] hover:decoration-foreground"
        >
          {children}
          <ExternalLink aria-hidden className="size-3 shrink-0 self-center opacity-70" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      );
    },
    img: ({ alt }) => (
      <span className="rounded-sm border border-dashed border-border px-1 text-muted-foreground">
        [image{alt ? `: ${alt}` : ''}]
      </span>
    ),
    h1: ({ children }) => (
      <h3 className="mt-5 mb-2 text-base font-medium tracking-tight first:mt-0">{children}</h3>
    ),
    h2: ({ children }) => (
      <h4 className="mt-5 mb-2 text-body font-medium tracking-tight first:mt-0">{children}</h4>
    ),
    h3: ({ children }) => <h5 className="mt-4 mb-1.5 text-sm font-medium first:mt-0">{children}</h5>,
    h4: ({ children }) => <h6 className="mt-4 mb-1.5 text-sm font-medium first:mt-0">{children}</h6>,
    h5: ({ children }) => <p className="mt-3 mb-1 font-medium first:mt-0">{children}</p>,
    h6: ({ children }) => <p className="mt-3 mb-1 font-medium first:mt-0">{children}</p>,
    p: ({ children }) => <p className="my-2.5 first:mt-0 last:mb-0">{children}</p>,
    ul: ({ children, className }) => (
      <ul
        className={cn(
          'my-2.5 list-disc space-y-1 pl-5 marker:text-subtle-foreground',
          className?.includes('contains-task-list') && 'list-none pl-1',
        )}
      >
        {children}
      </ul>
    ),
    ol: ({ children }) => (
      <ol className="my-2.5 list-decimal space-y-1 pl-5 marker:text-subtle-foreground">{children}</ol>
    ),
    li: ({ children }) => <li className="pl-1 [&>input]:mr-2 [&>input]:align-middle">{children}</li>,
    blockquote: ({ children }) => (
      <blockquote className="my-3 border-l-2 border-border-strong pl-3 text-muted-foreground">
        {children}
      </blockquote>
    ),
    hr: () => <hr className="my-4 border-border" />,
    code: ({ children, className }) => {
      const block = (className ?? '').includes('language-');
      return block ? (
        <code className="font-mono text-small">{children}</code>
      ) : (
        <code className="rounded-sm border border-border bg-muted px-1 py-px font-mono text-[0.85em]">
          {children}
        </code>
      );
    },
    pre: Pre,
    // Words never break mid-word inside a cell, and a cell is never squeezed below a readable measure: a table wider
    // than the column scrolls inside its own box.
    table: ({ children }) => (
      <OverflowRegion label="Table" className="my-3 rounded-lg border border-border">
        <table className="w-full border-collapse text-left text-small [overflow-wrap:normal]">
          {children}
        </table>
      </OverflowRegion>
    ),
    thead: ({ children }) => <thead className="bg-muted">{children}</thead>,
    th: ({ children }) => (
      <th className="min-w-[8.5rem] border-b border-border px-3 py-2 align-bottom font-medium">{children}</th>
    ),
    td: ({ children }) => (
      <td className="min-w-[8.5rem] border-b border-border px-3 py-2 align-top [tr:last-child>&]:border-b-0">
        {children}
      </td>
    ),
    input: ({ checked, type }) =>
      type === 'checkbox' ? (
        <input
          type="checkbox"
          checked={Boolean(checked)}
          disabled
          readOnly
          className="size-3.5 accent-current"
        />
      ) : null,
  };
}

const defaultComponents = buildComponents(undefined);

function MarkdownImpl({
  children,
  className,
  renderCitation,
  size = 'default',
  streaming = false,
}: MarkdownProps) {
  const source = useMemo(() => ({ text: children, streaming }), [children, streaming]);
  return (
    <div
      data-slot="markdown"
      className={cn(
        'max-w-none text-foreground [overflow-wrap:anywhere]',
        size === 'default' ? 'text-body leading-7' : 'text-sm leading-6',
        className,
      )}
    >
      <MarkdownSource.Provider value={source}>
        <ReactMarkdown
          skipHtml
          remarkPlugins={[remarkGfm, remarkCitations]}
          urlTransform={urlTransform}
          components={renderCitation ? buildComponents(renderCitation) : defaultComponents}
        >
          {children}
        </ReactMarkdown>
      </MarkdownSource.Provider>
    </div>
  );
}

export const Markdown = memo(MarkdownImpl);
