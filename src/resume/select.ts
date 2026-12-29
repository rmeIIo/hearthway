import { tokens } from '../../rules/keywords.js';
import type { Experience, PersonaData } from '../persona/schema.js';

const MAX_CANDIDATES = 40;

type Lang = 'pt' | 'en';
type Bullet = Experience['bullets'][number];

export interface Candidate {
  bullet: Bullet;
  experience: Experience;
  lang: Lang;
}

export interface Excluded {
  bulletId: string;
  reason: 'not confirmed' | 'metric PENDING' | `no text in ${Lang}`;
}

export const candidateText = ({ text }: Bullet, lang: Lang) => text[lang] ?? '';

/** Only confirmed facts with a known metric may enter a resume (BR-02, BR-03). */
export function eligibleBullets(data: PersonaData, lang: Lang) {
  const candidates: Candidate[] = [];
  const excluded: Excluded[] = [];
  for (const experience of data.experiences) {
    for (const bullet of experience.bullets) {
      const reason = !bullet.confirmed
        ? 'not confirmed'
        : bullet.metric === 'PENDING'
          ? 'metric PENDING'
          : !candidateText(bullet, lang).trim()
            ? (`no text in ${lang}` as const)
            : null;
      if (reason) excluded.push({ bulletId: bullet.id, reason });
      else candidates.push({ bullet, experience, lang });
    }
  }
  return { candidates, excluded };
}

/** Why a resume cannot be written in `lang`, or null. Nothing is translated. */
export function languageGap(
  { persona, experiences }: PersonaData,
  lang: Lang,
): string | null {
  if (!persona.languages.includes(lang)) {
    return `The persona does not list the language ${lang}`;
  }
  const missing = experiences.filter(({ role }) => !role[lang]?.trim());
  return missing.length
    ? `No role text in ${lang} for: ${missing.map((e) => e.slug).join(', ')}`
    : null;
}

/** Bullets that share tokens with the job come first; ties keep their order. */
export function rankCandidates(candidates: Candidate[], jobText: string) {
  const job = new Set(tokens(jobText));
  const shared = (words: string[]) =>
    new Set(words.filter((word) => job.has(word))).size;
  // ponytail: a tag hit outranks any number of text hits, and only short words
  // are dropped from the text, so "the" or "com" still count. Share the keywords
  // rule's stopwords if the order gets noisy.
  return candidates
    .map((candidate) => ({
      candidate,
      tags: shared(candidate.bullet.tags.flatMap(tokens)),
      text: shared(
        tokens(candidateText(candidate.bullet, candidate.lang)).filter(
          (word) => word.length >= 3,
        ),
      ),
    }))
    .sort((a, b) => b.tags - a.tags || b.text - a.text)
    .slice(0, MAX_CANDIDATES)
    .map(({ candidate }) => candidate);
}
