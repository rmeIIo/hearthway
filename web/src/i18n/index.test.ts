import { expect, test } from 'vitest';
import { en } from './en';
import { t, type MessageKey } from './index';

test('every key resolves to a non-empty string', () => {
  for (const key of Object.keys(en) as MessageKey[]) {
    expect(t(key).trim(), key).not.toBe('');
  }
});
