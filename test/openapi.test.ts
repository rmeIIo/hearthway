import { validate } from '@readme/openapi-parser';
import { expect, test } from 'vitest';
import { openApiSpec } from '../src/server/openapi.js';

// A new route goes here and in src/server/openapi.ts.
const ROUTES = [
  'GET /health',
  'GET /api/openapi.json',
  'GET /api/llm/status',
  'GET /api/llm/privacy',
  'POST /api/llm/privacy',
  'GET /api/persona',
  'PUT /api/persona',
  'GET /api/persona/example',
  'POST /api/persona/draft',
  'GET /api/search-profiles',
  'POST /api/search-profiles',
  'PATCH /api/search-profiles/{id}',
  'GET /api/funnel',
  'POST /api/funnel/jobs/{id}/stage',
  'GET /api/jobs',
  'GET /api/jobs/{id}',
  'POST /api/jobs/manual',
  'POST /api/jobs/manual/extract',
  'GET /api/runs',
  'GET /api/resumes/{id}/pdf',
  'POST /api/resumes/{id}/pdf',
];

// What is served, not the object in memory.
const served = () => JSON.parse(JSON.stringify(openApiSpec));

test('the spec is valid OpenAPI 3.1', async () => {
  expect(openApiSpec.openapi).toBe('3.1.0');
  expect(await validate(served())).toMatchObject({ valid: true });
});

test('the spec documents exactly the known routes', () => {
  const documented = Object.entries(openApiSpec.paths).flatMap(
    ([path, operations]) =>
      Object.keys(operations).map(
        (method) => `${method.toUpperCase()} ${path}`,
      ),
  );

  expect(documented.sort()).toEqual([...ROUTES].sort());
});

test('every $ref points to an existing component', () => {
  const text = JSON.stringify(openApiSpec);
  const refs = [...text.matchAll(/"\$ref":"([^"]*)"/g)].map(([, ref]) => ref);
  const known = Object.keys(openApiSpec.components.schemas).map(
    (name) => `#/components/schemas/${name}`,
  );

  expect(refs.length).toBeGreaterThan(0);
  expect(refs.filter((ref) => !known.includes(ref!))).toEqual([]);
});
