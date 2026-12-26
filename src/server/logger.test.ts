import { expect, test } from 'vitest';
import { createLogger } from './logger.js';

function capture(secrets: string[]) {
  const lines: string[] = [];
  const logger = createLogger({ secrets, sink: (line) => lines.push(line) });
  return { lines, logger };
}

test('writes one JSON line per call', () => {
  const { lines, logger } = capture([]);
  logger.info('a\nb', { n: 1 });
  logger.warn('c');
  logger.error('d');

  expect(lines).toHaveLength(3);
  expect(lines.join('')).not.toContain('\n');
  expect(JSON.parse(lines[0]!)).toEqual({
    time: expect.any(String),
    level: 'info',
    msg: 'a\nb',
    n: 1,
  });
  expect(lines.map((l) => JSON.parse(l).level)).toEqual([
    'info',
    'warn',
    'error',
  ]);
});

test('redacts fields with a sensitive key, at any depth', () => {
  const { lines, logger } = capture([]);
  logger.info('x', { apiKey: 'a1', nested: { Password: 'b2', TOKEN: 'c3' } });

  expect(JSON.parse(lines[0]!)).toMatchObject({
    apiKey: '[redacted]',
    nested: { Password: '[redacted]', TOKEN: '[redacted]' },
  });
});

test('redacts secret values inside any string', () => {
  const { lines, logger } = capture(['sk-1', 'sk-123', '']);
  logger.error('bad sk-123 and sk-1', { list: ['url?x=sk-123'] });

  expect(JSON.parse(lines[0]!)).toMatchObject({
    msg: 'bad [redacted] and [redacted]',
    list: ['url?x=[redacted]'],
  });
});
