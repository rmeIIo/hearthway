export type Level = 'info' | 'warn' | 'error';
export type Sink = (line: string, level: Level) => void;
export type Logger = Record<
  Level,
  (msg: string, fields?: Record<string, unknown>) => void
>;

const SENSITIVE_KEY = /key|secret|token|password/i;

const stdSink: Sink = (line, level) => {
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
};

export function createLogger({
  secrets,
  sink = stdSink,
}: {
  secrets: string[];
  sink?: Sink;
}): Logger {
  // Longest first, so a secret contained in another leaves no remainder.
  const values = secrets.filter(Boolean).sort((a, b) => b.length - a.length);
  const redact = (key: string, value: unknown): unknown => {
    if (SENSITIVE_KEY.test(key)) return '[redacted]';
    if (typeof value !== 'string') return value;
    return values.reduce((s, v) => s.replaceAll(v, '[redacted]'), value);
  };
  const log =
    (level: Level) =>
    (msg: string, fields: Record<string, unknown> = {}) => {
      const entry = {
        time: new Date().toISOString(),
        level,
        msg,
        ...fields,
      };
      sink(JSON.stringify(entry, redact), level);
    };
  return { info: log('info'), warn: log('warn'), error: log('error') };
}
