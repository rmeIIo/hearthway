import { expect, test } from 'vitest';
import type { PersonaDraft } from '../../../src/persona/draft';
import { mergeDraft } from './assist';
import type { Draft } from './PersonaPage';

const empty: Draft = {
  name: '',
  headline: '',
  contact: { email: '', phone: '', address: '', documents: '' },
  sensitive: [],
  links: [],
  languages: [],
  role: '',
  targetLevel: '',
  location: '',
  remote: 'any',
  level: '',
  blocklist: '',
  allowlist: '',
  weights: {
    required_skills: '40',
    desired_skills: '20',
    seniority: '20',
    domain: '10',
    location: '10',
  },
  skills: [],
  experiences: [],
};

const draft: PersonaDraft = {
  contact: { email: 'new@example.com', phone: '123' },
  experiences: [
    {
      slug: 'acme-2020-01',
      company: 'Acme',
      role: { en: 'Developer' },
      period: { start: '2020-01', end: 'present' },
      bullets: [
        {
          id: 'acme-2020-01-1',
          tags: ['ops'],
          text: { en: 'Cut costs.' },
          metric: 'PENDING',
          origin: 'ai',
          confirmed: false,
        },
      ],
    },
  ],
  skills: [{ name: 'SQL', level: 4, evidence: ['acme-2020-01-1'] }],
};

test('fills only the empty contact fields', () => {
  const form = {
    ...empty,
    contact: { ...empty.contact, email: 'me@example.com' },
  };

  expect(mergeDraft(form, draft).contact).toEqual({
    email: 'me@example.com',
    phone: '123',
    address: '',
    documents: '',
  });
});

test('appends experiences as unconfirmed AI items with a pending metric', () => {
  const [experience] = mergeDraft(empty, draft).experiences;

  expect(experience).toMatchObject({
    isNew: true,
    slug: 'acme-2020-01',
    present: true,
    bullets: [
      {
        origin: 'ai',
        confirmed: false,
        metric: { pending: true, value: '' },
      },
    ],
  });
});

test('ignores a skill the form already has', () => {
  const form = {
    ...empty,
    skills: [{ name: 'sql ', level: '2', evidence: [] }],
  };

  expect(mergeDraft(form, draft).skills).toEqual(form.skills);
});

test('suffixes colliding ids and slugs and repoints the evidence', () => {
  const once = mergeDraft(empty, draft);
  // A second draft, without saving: same slug and ids, one new skill.
  const twice = mergeDraft(once, {
    ...draft,
    skills: [{ name: 'Go', level: 3, evidence: ['acme-2020-01-1'] }],
  });

  expect(twice.experiences.map((e) => e.slug)).toEqual([
    'acme-2020-01',
    'acme-2020-01-2',
  ]);
  expect(twice.experiences.flatMap((e) => e.bullets.map((b) => b.id))).toEqual([
    'acme-2020-01-1',
    'acme-2020-01-1-2',
  ]);
  expect(twice.skills.map((s) => s.evidence)).toEqual([
    ['acme-2020-01-1'],
    ['acme-2020-01-1-2'],
  ]);
});
