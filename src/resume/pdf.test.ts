import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser } from 'puppeteer-core';
import { expect, it } from 'vitest';
import { createPdfRenderer } from './pdf.js';

const chromium = process.env.HEARTHWAY_CHROMIUM_PATH;

it('has no renderer without an executable path', () => {
  expect(createPdfRenderer({ executablePath: undefined })).toBeNull();
});

it('runs one browser at a time, even after a failed render', async () => {
  let open = 0;
  let peak = 0;
  const renderer = createPdfRenderer({
    executablePath: '/fake/chromium',
    launch: async () => {
      peak = Math.max(peak, ++open);
      return {
        newPage: async () => ({
          setContent: async (html: string) => {
            await sleep(5);
            if (html === 'bad') throw new Error('render failed');
          },
          pdf: async () => new TextEncoder().encode('%PDF'),
        }),
        close: async () => {
          open--;
        },
      } as unknown as Browser;
    },
  })!;

  const results = await Promise.allSettled(
    ['bad', 'a', 'b'].map((html) => renderer.render(html)),
  );

  expect(results.map((r) => r.status)).toEqual([
    'rejected',
    'fulfilled',
    'fulfilled',
  ]);
  expect(peak).toBe(1);
  expect(open).toBe(0);
});

it.skipIf(!chromium)(
  'renders a real PDF (needs HEARTHWAY_CHROMIUM_PATH)',
  async () => {
    const renderer = createPdfRenderer({ executablePath: chromium })!;
    const pdf = await renderer.render(
      '<meta charset="utf-8"><p>Criação é não</p>',
    );
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  },
  30_000,
);
