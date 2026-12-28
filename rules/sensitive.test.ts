import { beforeAll, expect, test } from 'vitest';
import { loadPersona, type PersonaData } from '../src/persona/index.js';
import { sensitive } from './sensitive.js';

let persona: PersonaData;

beforeAll(async () => {
  ({ data: persona } = await loadPersona('test/fixtures/persona/valid'));
});

// The fixture persona with the given contact fields replaced.
const messages = (
  text: string,
  contact: PersonaData['persona']['contact'] = {},
  fields?: string[],
) => {
  const data = structuredClone(persona);
  Object.assign(data.persona.contact, contact);
  if (fields) data.persona.sensitive_fields = fields;
  return sensitive
    .check(
      {
        language: 'en',
        job: '',
        sections: [],
        links: [],
        bullets: [{ bulletId: 'acme-api', lang: 'en', text, claims: [] }],
      },
      data,
    )
    .map((issue) => issue.message);
};

const found = (field: string) => `${field} appears in bullets.0.text`;

test('an email fails in any case, and the message hides the value', () => {
  expect(messages('Write to Ada@Example.com.')).toEqual([
    found('contact.email'),
  ]);
});

test('a phone is matched on digits only', () => {
  const phone = '+5511912345678';
  expect(messages('Call +55 (11) 91234-5678.', { phone })).toEqual([
    found('contact.phone'),
  ]);
});

test('an address and documents fail', () => {
  expect(messages('At 1 sample street,  Exampleville.')).toEqual([
    found('contact.address'),
  ]);
  expect(
    messages('ID 12345678900.', { documents: '123.456.789-00' }, [
      'contact.documents',
    ]),
  ).toEqual([found('contact.documents')]);
});

test('a path to a group covers its values', () => {
  expect(messages('ada@example.com', {}, ['contact'])).toEqual([
    found('contact'),
  ]);
});

test('a value that is not sensitive passes', () => {
  expect(messages('See https://example.com/ada, Ada Example.')).toEqual([]);
  expect(messages('ada@example.com', {}, [])).toEqual([]);
});

test('an empty sensitive field matches nothing', () => {
  expect(
    messages('Shipped.', { documents: '' }, ['contact.documents']),
  ).toEqual([]);
});
