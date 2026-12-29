import type { Experience } from '../../../src/persona/schema';

type Bullet = Experience['bullets'][number];
type ByLang = { pt: string; en: string };

export interface BulletDraft {
  id: string;
  tags: string;
  text: ByLang;
  metric: { pending: boolean; value: string };
  origin: Bullet['origin'];
  confirmed: boolean;
  /** The id skills evidence still uses, while the typed one can't take it. */
  evidenceId?: string;
}

export interface ExperienceDraft {
  /** Not saved yet, so the slug may still follow the company and start. */
  isNew?: boolean;
  slug: string;
  company: string;
  role: ByLang;
  start: string;
  end: string;
  present: boolean;
  bullets: BulletDraft[];
}

export const toList = (text: string) =>
  text
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const fromByLang = ({ pt = '', en = '' }: Partial<ByLang>): ByLang => ({
  pt,
  en,
});

// The schema only counts keys, so an empty language must not be sent.
const toByLang = (map: ByLang): Partial<ByLang> =>
  Object.fromEntries(Object.entries(map).filter(([, text]) => text.trim()));

export const fromExperience = ({
  slug,
  company,
  role,
  period,
  bullets,
}: Omit<Experience, 'schema_version'>): ExperienceDraft => ({
  slug,
  company,
  role: fromByLang(role),
  start: period.start,
  end: period.end === 'present' ? '' : period.end,
  present: period.end === 'present',
  bullets: bullets.map((b) => ({
    ...b,
    tags: b.tags.join(', '),
    text: fromByLang(b.text),
    metric:
      b.metric === 'PENDING'
        ? { pending: true, value: '' }
        : { pending: false, value: String(b.metric) },
  })),
});

/** The request shape: the server sets schema_version and validates the rest. */
export const toExperience = ({
  slug,
  company,
  role,
  start,
  end,
  present,
  bullets,
}: ExperienceDraft) => ({
  slug,
  company,
  role: toByLang(role),
  period: { start, end: present ? 'present' : end },
  bullets: bullets.map((b) => ({
    ...b,
    // Draft only: undefined is left out of the JSON.
    evidenceId: undefined,
    tags: toList(b.tags),
    text: toByLang(b.text),
    // null is reported by the server; Number('') would save a 0.
    metric: b.metric.pending
      ? 'PENDING'
      : b.metric.value.trim()
        ? Number(b.metric.value)
        : null,
  })),
});

const slugPart = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

export const slugify = (company: string, start: string) =>
  [slugPart(company) || 'experience', slugPart(start)]
    .filter(Boolean)
    .join('-');

/** An empty bullet for the experience `slug`, with an id no other bullet has. */
export function newBullet(
  experiences: ExperienceDraft[],
  slug: string,
): BulletDraft {
  const used = new Set(
    experiences.flatMap((e) => e.bullets.flatMap((b) => [b.id, b.evidenceId])),
  );
  let n = 1;
  while (used.has(`${slug}-${n}`)) n++;
  return {
    id: `${slug}-${n}`,
    tags: '',
    text: { pt: '', en: '' },
    metric: { pending: true, value: '' },
    origin: 'user',
    confirmed: false,
  };
}

/** Points skill evidence at a bullet's new id; an empty `to` removes it. */
export const renameBulletIn = <T extends { evidence: string[] }>(
  skills: T[],
  from: string,
  to: string,
): T[] =>
  skills.map((skill) => ({
    ...skill,
    evidence: skill.evidence.flatMap((id) =>
      id !== from ? [id] : to ? [to] : [],
    ),
  }));

/**
 * Moves skill evidence to typed bullet ids. An id that is empty or taken (as
 * happens halfway through typing) waits, so it never takes another's evidence.
 */
export function settleEvidence<T extends { evidence: string[] }>(
  experiences: ExperienceDraft[],
  skills: T[],
) {
  const next = experiences.map((e) => ({
    ...e,
    bullets: e.bullets.map((b) => ({ ...b })),
  }));
  const bullets = next.flatMap((e) => e.bullets);
  let evidence = skills;
  for (const bullet of bullets) {
    const { id, evidenceId } = bullet;
    if (evidenceId === undefined || !id) continue;
    const taken = bullets.some(
      (other) =>
        other !== bullet && (other.id === id || other.evidenceId === id),
    );
    if (taken) continue;
    evidence = renameBulletIn(evidence, evidenceId, id);
    delete bullet.evidenceId;
  }
  return { experiences: next, skills: evidence };
}
