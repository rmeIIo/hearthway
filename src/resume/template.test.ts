import { expect, test } from 'vitest';
import type { ResumeDraft } from '../../rules/types.js';
import { renderResumeHtml } from './template.js';

const draft: ResumeDraft = {
  language: 'pt',
  job: 'Pessoa desenvolvedora',
  // Out of order on purpose: the template follows SECTION_ORDER.
  sections: ['skills', 'experience', 'header'],
  links: [{ label: 'Site', url: 'https://example.com/?a=1&b="2"' }],
  bullets: [
    {
      bulletId: 'a',
      lang: 'pt',
      text: 'Criação de <script>alert(1)</script> é & não',
      claims: [
        { kind: 'role', value: 'Engenharia' },
        { kind: 'tech', value: 'Node' },
      ],
    },
    {
      bulletId: 'b',
      lang: 'pt',
      text: 'Segundo item',
      claims: [
        { kind: 'role', value: 'Engenharia' },
        { kind: 'tech', value: 'Node' },
      ],
    },
  ],
};

const html = renderResumeHtml(draft, {
  name: 'Ana <Exemplo>',
  email: 'ana@example.com',
  phone: '',
});

test('escapes every interpolated value and declares utf-8', () => {
  expect(html).toContain('<meta charset="utf-8">');
  expect(html).not.toContain('<script');
  expect(html).toContain('Criação de &lt;script&gt;');
  expect(html).toContain('é &amp; não');
  expect(html).toContain('<h1>Ana &lt;Exemplo&gt;</h1>');
  expect(html).toContain('?a=1&amp;b=&quot;2&quot;');
  expect(html).toContain('<p>ana@example.com</p>');
  expect(html).not.toContain('<p></p>');
});

test('is one column with no icons', () => {
  expect(html).not.toMatch(
    /<svg|<i[\s>]|<img|column-count|columns:|grid|flex|float|position:|\p{Emoji_Presentation}/iu,
  );
});

test('orders the sections and groups bullets and skills', () => {
  const at = ['<header>', '>Experiência<', '>Competências<'].map((part) =>
    html.indexOf(part),
  );
  expect(at.every((index) => index >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(html.match(/<h3>Engenharia<\/h3>/g)).toHaveLength(1);
  expect(html).toContain('<p>Node</p>');
});

test('leaves out sections the draft does not list', () => {
  const only = renderResumeHtml(
    { ...draft, language: 'en', sections: ['header', 'experience'] },
    { name: 'Ana' },
  );
  expect(only).toContain('>Experience<');
  expect(only).not.toContain('Skills');
});
