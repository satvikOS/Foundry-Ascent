import type { Page } from '@playwright/test';

import { TENANT } from './fixtures';

/** The API's origin: in this suite the local stand-in for S3 serves presigned GETs from it (cross-origin). */
export const OBJECTS_ORIGIN = new URL(process.env.E2E_API_URL ?? 'http://localhost:8787').origin;

/**
 * The SPA's production Content-Security-Policy (infra/cdk/src/constructs/edge.ts): `script-src 'self'` (no inline
 * script, no eval), exact origins everywhere. As in production, connect-src names exactly one other origin, where
 * the presigned GETs point (the documents bucket there, the API here).
 */
export const PRODUCTION_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${OBJECTS_ORIGIN}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/**
 * Sends `policy` (the production CSP unless given) with every app page this test opens, and with the scripts that
 * run under their own policy (`workerPath`, e.g. pdf.js's worker, as CloudFront sends it), and records every
 * violation the page reports. Returns a reader of what was reported.
 */
export async function enforceProductionCsp(
  page: Page,
  { workerPath, policy = PRODUCTION_CSP }: { workerPath?: RegExp; policy?: string } = {},
): Promise<() => Promise<string[]>> {
  // A page the test fulfils itself has no network address of its own, which Chromium treats as public, and
  // the presigned GETs here go to the API on this machine (local network access). In production a public
  // page reads a public bucket, which needs no such permission.
  await page.context().grantPermissions(['local-network-access']);
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __cspViolations: string[] }).__cspViolations = seen;
    document.addEventListener('securitypolicyviolation', (event) => {
      seen.push(
        `${event.effectiveDirective} ${event.blockedURI} ${new URL(event.sourceFile, location.href).pathname}`,
      );
    });
  });
  await page.route(
    (url) => url.pathname.startsWith(`/${TENANT}/app`) || (workerPath?.test(url.pathname) ?? false),
    async (route) => {
      const worker = workerPath?.test(new URL(route.request().url()).pathname) ?? false;
      if (!worker && route.request().resourceType() !== 'document') return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        response,
        headers: { ...response.headers(), 'content-security-policy': policy },
      });
    },
  );
  return () => page.evaluate(() => (window as unknown as { __cspViolations: string[] }).__cspViolations);
}

/**
 * The reported violations that are not zod's own `Function('')` probe. Zod tries that once to see whether it may
 * compile its parsers, catches the refusal and parses without compiling; the browser still reports it. It is
 * recognised by the probe's code in the chunk that reported it, whatever the bundler named that chunk, so any other
 * report (a new dependency, eval anywhere else, an inline style or script) is returned.
 */
export async function unexpectedViolations(page: Page, reported: readonly string[]): Promise<string[]> {
  const unexpected: string[] = [];
  for (const violation of reported) {
    const source = /^script-src eval (\/assets\/[\w.-]+\.js)$/.exec(violation)?.[1];
    const code = source === undefined ? '' : await (await page.request.get(source)).text();
    if (!(code.includes('jitless') && /Function\((?:``|""|'')\)/.test(code))) unexpected.push(violation);
  }
  return unexpected;
}
