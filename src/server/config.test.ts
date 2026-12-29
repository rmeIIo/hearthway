import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ConfigError,
  isLoopback,
  loadConfig,
  parseSecretsFile,
} from './config.js';

const dir = mkdtempSync(join(tmpdir(), 'hw-config-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('loadConfig', () => {
  it('uses the defaults when nothing is set', () => {
    expect(loadConfig({})).toEqual({
      host: '127.0.0.1',
      port: 3000,
      behindAuthProxy: false,
      allowedHosts: [],
      dataDir: 'data',
      llm: { baseUrl: '', apiKey: '', model: '', dailyCallLimit: 200 },
      matchThreshold: 70,
      matchGapCeiling: 70,
      personaAiAssistEnabled: true,
      sources: { linkedin: false },
      notify: { webhookUrl: '', ntfyUrl: '' },
      collectionSchedule: '0 8,13,18 * * 1-5; 0 12 * * 0,6',
      secrets: [],
      chromiumPath: undefined,
    });
  });

  it('treats the notification URLs as secrets', () => {
    expect(
      loadConfig({
        NOTIFY_WEBHOOK_URL: 'https://hook.test/abc',
        NOTIFY_NTFY_URL: 'https://ntfy.test/topic',
      }).secrets,
    ).toEqual(['https://hook.test/abc', 'https://ntfy.test/topic']);
  });

  it('reads the optional Chromium path', () => {
    expect(
      loadConfig({ HEARTHWAY_CHROMIUM_PATH: '/usr/bin/chromium' }).chromiumPath,
    ).toBe('/usr/bin/chromium');
  });

  it('reads the required gap ceiling', () => {
    expect(
      loadConfig({ MATCH_REQUIRED_GAP_CEILING: '50' }).matchGapCeiling,
    ).toBe(50);
  });

  it('reads the collection schedule', () => {
    expect(
      loadConfig({ COLLECTION_SCHEDULE: '*/5 * * * *' }).collectionSchedule,
    ).toBe('*/5 * * * *');
  });

  it('rejects an invalid schedule without quoting it', () => {
    expect(() => loadConfig({ COLLECTION_SCHEDULE: '99 * * * *' })).toThrow(
      new ConfigError('COLLECTION_SCHEDULE is not a valid cron expression'),
    );
  });

  it('reads the data directory, defaulting to data when empty or unset', () => {
    expect(loadConfig({ HEARTHWAY_DATA_DIR: '/srv/hw' }).dataDir).toBe(
      '/srv/hw',
    );
    expect(loadConfig({ HEARTHWAY_DATA_DIR: '' }).dataDir).toBe('data');
  });

  it('splits the allowed hosts', () => {
    expect(
      loadConfig({ HEARTHWAY_ALLOWED_HOSTS: ' Localhost, hw.example ,' })
        .allowedHosts,
    ).toEqual(['localhost', 'hw.example']);
  });

  it('finds source flags by name', () => {
    expect(loadConfig({ SOURCE_REMOTE_OK_ENABLED: 'true' }).sources).toEqual({
      linkedin: false,
      remote_ok: true,
    });
  });

  it('loads the secrets file and lets real variables override it', () => {
    const path = join(dir, 'secrets.env');
    writeFileSync(path, 'LLM_API_KEY=sk-file\nLLM_MODEL=from-file\n');
    const env = { HEARTHWAY_SECRETS_FILE: path };

    expect(loadConfig(env).llm).toMatchObject({
      apiKey: 'sk-file',
      model: 'from-file',
    });
    const overridden = loadConfig({ ...env, LLM_API_KEY: 'sk-env' });
    expect(overridden.llm.apiKey).toBe('sk-env');
    expect(overridden.secrets).toEqual(['sk-env', 'sk-file']);
    expect(loadConfig({ ...env, LLM_API_KEY: '' }).llm.apiKey).toBe('sk-file');
  });

  it('cites only the path when the secrets file cannot be read', () => {
    const path = join(dir, 'missing.env');
    expect(() => loadConfig({ HEARTHWAY_SECRETS_FILE: path })).toThrow(
      new ConfigError(`Cannot read HEARTHWAY_SECRETS_FILE: ${path}`),
    );
  });

  it.each([
    ['SOURCE_LINKEDIN_ENABLED', 'yes'],
    ['PERSONA_AI_ASSIST_ENABLED', '1'],
    ['HEARTHWAY_BEHIND_AUTH_PROXY', 'TRUE'],
    ['HEARTHWAY_PORT', '0'],
    ['HEARTHWAY_PORT', '99999'],
    ['LLM_DAILY_CALL_LIMIT', '1.5'],
    ['MATCH_THRESHOLD', '101'],
    ['MATCH_THRESHOLD', '-1'],
    ['MATCH_REQUIRED_GAP_CEILING', '101'],
    ['MATCH_REQUIRED_GAP_CEILING', '-1'],
    ['LLM_BASE_URL', 'localhost:11434'],
    ['NOTIFY_WEBHOOK_URL', 'http://'],
    ['NOTIFY_NTFY_URL', 'not-a-url'],
  ])('rejects %s=%s naming the variable, not the value', (name, value) => {
    let error: unknown;
    try {
      loadConfig({ [name]: value });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toMatch(
      new RegExp(`^${name} must be (true or false|an integer|a valid)`),
    );
  });
});

describe('network rule', () => {
  it.each(['127.0.0.1', '::1', 'localhost', 'LOCALHOST'])(
    'accepts %s',
    (host) => {
      expect(isLoopback(host)).toBe(true);
      expect(loadConfig({ HEARTHWAY_HOST: host }).host).toBe(host);
    },
  );

  it.each(['0.0.0.0', '::', '192.168.1.10'])(
    'refuses %s without the proxy flag',
    (host) => {
      expect(() => loadConfig({ HEARTHWAY_HOST: host })).toThrow(
        `Refusing to listen on ${host}`,
      );
      expect(
        loadConfig({
          HEARTHWAY_HOST: host,
          HEARTHWAY_BEHIND_AUTH_PROXY: 'true',
        }).host,
      ).toBe(host);
    },
  );
});

describe('parseSecretsFile', () => {
  it('handles comments, blank lines, quotes, CRLF and = in values', () => {
    const text =
      '# comment\r\n\r\nA="quoted"\r\nB=\'single\'\r\nC=a=b$HOME\r\nnoise\r\n';
    expect(parseSecretsFile(text)).toEqual({
      A: 'quoted',
      B: 'single',
      C: 'a=b$HOME',
    });
  });
});
