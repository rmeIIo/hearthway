import { readFileSync } from 'node:fs';
import { DEFAULT_SCHEDULE, parseSchedule } from '../scheduler/cron.js';

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export type Config = {
  host: string;
  port: number;
  dataDir: string;
  chromiumPath: string | undefined;
  behindAuthProxy: boolean;
  allowedHosts: string[];
  llm: {
    baseUrl: string;
    apiKey: string;
    model: string;
    dailyCallLimit: number;
  };
  matchThreshold: number;
  matchGapCeiling: number;
  personaAiAssistEnabled: boolean;
  sources: Record<string, boolean>;
  notify: { webhookUrl: string; ntfyUrl: string };
  collectionSchedule: string;
  secrets: string[];
};

const SENSITIVE_KEY = /key|secret|token|password/i;

export function parseSecretsFile(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const eq = line.indexOf('=');
    if (line.startsWith('#') || eq < 1) continue;
    values[line.slice(0, eq).trim()] = line
      .slice(eq + 1)
      .trim()
      .replace(/^(["'])(.*)\1$/, '$2');
  }
  return values;
}

export function isLoopback(host: string): boolean {
  return ['127.0.0.1', '::1', 'localhost'].includes(host.toLowerCase());
}

function readSecretsFile(path: string): Record<string, string> {
  try {
    return parseSecretsFile(readFileSync(path, 'utf8'));
  } catch {
    throw new ConfigError(`Cannot read HEARTHWAY_SECRETS_FILE: ${path}`);
  }
}

// Empty means unset, so `KEY=${KEY:-}` in Compose does not erase a file value.
function withoutEmpty(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((e): e is [string, string] => !!e[1]),
  );
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const file = env.HEARTHWAY_SECRETS_FILE
    ? readSecretsFile(env.HEARTHWAY_SECRETS_FILE)
    : {};
  const vars = { ...withoutEmpty(file), ...withoutEmpty(env) };

  // Error messages cite the variable name only: the value may be a secret.
  const bool = (name: string, fallback: boolean): boolean => {
    const value = vars[name];
    if (value === undefined) return fallback;
    if (value !== 'true' && value !== 'false') {
      throw new ConfigError(`${name} must be true or false`);
    }
    return value === 'true';
  };
  const int = (
    name: string,
    fallback: number,
    min: number,
    max: number,
  ): number => {
    const value = vars[name];
    if (value === undefined) return fallback;
    const n = Number(value);
    if (!/^\d+$/.test(value) || n < min || n > max) {
      throw new ConfigError(
        `${name} must be an integer between ${min} and ${max}`,
      );
    }
    return n;
  };
  const url = (name: string): string => {
    const value = vars[name];
    if (value === undefined) return '';
    if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) {
      throw new ConfigError(`${name} must be a valid http(s) URL`);
    }
    return value;
  };

  const host = vars.HEARTHWAY_HOST ?? '127.0.0.1';
  const behindAuthProxy = bool('HEARTHWAY_BEHIND_AUTH_PROXY', false);
  if (!isLoopback(host) && !behindAuthProxy) {
    throw new ConfigError(
      `Refusing to listen on ${host}: Hearthway has no login. Bind to 127.0.0.1, ` +
        'or set HEARTHWAY_BEHIND_AUTH_PROXY=true only behind an authenticated proxy.',
    );
  }

  const sources: Record<string, boolean> = { linkedin: false };
  for (const name of Object.keys(vars)) {
    const source = /^SOURCE_(.+)_ENABLED$/.exec(name)?.[1];
    if (source) sources[source.toLowerCase()] = bool(name, false);
  }

  const collectionSchedule = vars.COLLECTION_SCHEDULE ?? DEFAULT_SCHEDULE;
  try {
    parseSchedule(collectionSchedule);
  } catch {
    throw new ConfigError('COLLECTION_SCHEDULE is not a valid cron expression');
  }

  const apiKey = vars.LLM_API_KEY ?? '';
  const fileSecrets = Object.entries(file)
    .filter(([name]) => SENSITIVE_KEY.test(name))
    .map(([, value]) => value);

  const notify = {
    webhookUrl: url('NOTIFY_WEBHOOK_URL'),
    ntfyUrl: url('NOTIFY_NTFY_URL'),
  };

  return {
    host,
    port: int('HEARTHWAY_PORT', 3000, 1, 65535),
    behindAuthProxy,
    // Host names only, no port. Separate from the bind flag above.
    allowedHosts: (vars.HEARTHWAY_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean),
    dataDir: vars.HEARTHWAY_DATA_DIR ?? 'data',
    chromiumPath: vars.HEARTHWAY_CHROMIUM_PATH,
    llm: {
      baseUrl: url('LLM_BASE_URL'),
      apiKey,
      model: vars.LLM_MODEL ?? '',
      dailyCallLimit: int(
        'LLM_DAILY_CALL_LIMIT',
        200,
        0,
        Number.MAX_SAFE_INTEGER,
      ),
    },
    matchThreshold: int('MATCH_THRESHOLD', 70, 0, 100),
    matchGapCeiling: int('MATCH_REQUIRED_GAP_CEILING', 70, 0, 100),
    personaAiAssistEnabled: bool('PERSONA_AI_ASSIST_ENABLED', true),
    sources,
    notify,
    collectionSchedule,
    // Notification URLs may carry a token.
    secrets: [
      ...new Set([apiKey, ...fileSecrets, ...Object.values(notify)]),
    ].filter(Boolean),
  };
}
