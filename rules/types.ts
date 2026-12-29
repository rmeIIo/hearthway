import type { PersonaData } from '../src/persona/index.js';

export interface Claim {
  kind: 'role' | 'tech';
  value: string;
}

export interface DraftBullet {
  bulletId: string;
  lang: 'pt' | 'en';
  text: string;
  claims: Claim[];
}

export interface ResumeDraft {
  language: 'pt' | 'en';
  job: string;
  sections: string[];
  links: { label: string; url: string }[];
  bullets: DraftBullet[];
}

export interface Issue {
  rule: string;
  bulletId?: string;
  /** Names the field path, never the value: errors must not leak data. */
  message: string;
  /** Absent means fact: only style issues can be accepted by the person. */
  kind?: 'style' | 'fact';
}

export interface Rule {
  id: string;
  check(draft: ResumeDraft, persona: PersonaData): Issue[];
}
