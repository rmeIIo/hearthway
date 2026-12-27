export const LEVELS = [
  'intern',
  'junior',
  'mid',
  'senior',
  'staff',
  'principal',
  'lead',
] as const;

export type Level = (typeof LEVELS)[number];

const ALIASES = new Map<string, Level>([
  ...LEVELS.map((level) => [level, level] as const),
  ['internship', 'intern'],
  ['estagiario', 'intern'],
  ['jr', 'junior'],
  ['pleno', 'mid'],
  ['sr', 'senior'],
]);

export const normalizeText = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export const levelOf = (token: string): Level | undefined =>
  ALIASES.get(normalizeText(token));
