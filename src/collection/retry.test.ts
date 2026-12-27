import { expect, test } from 'vitest';
import { withRetry } from './retry.js';

const recorder = () => {
  const waits: number[] = [];
  const sleep = async (ms: number) => {
    waits.push(ms);
  };
  return { waits, sleep };
};

test('succeeds on the second attempt', async () => {
  const { waits, sleep } = recorder();
  let calls = 0;
  const fn = async () => {
    if (++calls === 1) throw new Error('once');
    return 'ok';
  };

  await expect(withRetry(fn, { sleep })).resolves.toBe('ok');
  expect(calls).toBe(2);
  expect(waits).toEqual([1000]);
});

test('throws the last error after the third attempt', async () => {
  const { waits, sleep } = recorder();
  let calls = 0;
  const fn = async () => {
    throw new Error(`fail ${++calls}`);
  };

  await expect(withRetry(fn, { sleep })).rejects.toThrow('fail 3');
  expect(calls).toBe(3);
  expect(waits).toEqual([1000, 2000]);
});

test('rethrows a non-retryable error at once', async () => {
  const { waits, sleep } = recorder();
  let calls = 0;
  const fn = async () => {
    throw new Error(`fail ${++calls}`);
  };

  await expect(
    withRetry(fn, { sleep, retryable: () => false }),
  ).rejects.toThrow('fail 1');
  expect(calls).toBe(1);
  expect(waits).toEqual([]);
});
