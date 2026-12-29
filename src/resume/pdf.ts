import puppeteer from 'puppeteer-core';
import type { Logger } from '../server/logger.js';

export interface PdfRenderer {
  render(html: string): Promise<Buffer>;
}

/**
 * Null when there is no Chromium. Renders run one at a time, so there is never
 * more than one browser in memory.
 */
export function createPdfRenderer({
  executablePath,
  logger,
  launch = (options) => puppeteer.launch(options),
}: {
  executablePath: string | undefined;
  logger?: Logger;
  launch?: typeof puppeteer.launch;
}): PdfRenderer | null {
  if (!executablePath) return null;

  // ponytail: one browser per render, about 1 to 2 s of launch; keep one open
  // with an idle timeout if that hurts.
  async function print(html: string): Promise<Buffer> {
    const startedAt = performance.now();
    const browser = await launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const pdf = await page.pdf({
        format: 'A4',
        printBackground: false,
        preferCSSPageSize: true,
      });
      // Duration only: the HTML holds persona data.
      logger?.info('resume.pdf', {
        duration_ms: Math.round(performance.now() - startedAt),
      });
      return Buffer.from(pdf);
    } finally {
      await browser.close();
    }
  }

  let queue: Promise<unknown> = Promise.resolve();
  return {
    render(html) {
      const result = queue.then(() => print(html));
      // A failed render must not fail the ones waiting behind it.
      queue = result.catch(() => {});
      return result;
    },
  };
}
