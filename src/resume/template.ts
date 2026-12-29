import { SECTION_ORDER } from '../../rules/structure.js';
import type { ResumeDraft } from '../../rules/types.js';

const HEADINGS = {
  pt: { experience: 'Experiência', skills: 'Competências' },
  en: { experience: 'Experience', skills: 'Skills' },
};

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ENTITIES[char]!);

// One block flow and nothing floated or positioned: text extracts in order.
const CSS = `
@page { size: A4; margin: 15mm; }
body { margin: 0; font-family: "DejaVu Sans", "Liberation Sans", sans-serif; font-size: 10.5pt; line-height: 1.4; color: #000; overflow-wrap: anywhere; }
h1 { margin: 0; font-size: 18pt; }
h2 { margin: 14pt 0 4pt; font-size: 12pt; border-bottom: 1px solid #000; break-after: avoid; }
h3 { margin: 8pt 0 2pt; font-size: 10.5pt; break-after: avoid; }
p, ul { margin: 2pt 0; }
ul { padding-left: 14pt; }
li { break-inside: avoid; }
`;

const list = (items: string[]) =>
  `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;

/**
 * `contact` holds the persona values to print, sensitive ones included: the
 * caller reads them at assembly, since a draft never carries them. `name` is
 * the title; every other value gets its own line, in the order given.
 */
export function renderResumeHtml(
  draft: ResumeDraft,
  contact: Record<string, string>,
): string {
  const { language, sections, links, bullets } = draft;
  const { name = '', ...rest } = contact;

  const roles = new Map<string, string[]>();
  const skills = new Set<string>();
  for (const { text, claims } of bullets) {
    let role = '';
    for (const { kind, value } of claims) {
      if (kind === 'role') role = value;
      else skills.add(value);
    }
    roles.set(role, [...(roles.get(role) ?? []), text]);
  }

  // A draft has no summary, projects or education content yet.
  const section = (title: string, body: string) =>
    body && `<section><h2>${title}</h2>${body}</section>`;
  const html: Record<string, string> = {
    header: `<header><h1>${escapeHtml(name)}</h1>${[
      ...Object.values(rest),
      ...links.map(({ label, url }) => `${label}: ${url}`),
    ]
      .filter(Boolean)
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join('')}</header>`,
    experience: section(
      HEADINGS[language].experience,
      [...roles]
        .map(([role, texts]) => `<h3>${escapeHtml(role)}</h3>${list(texts)}`)
        .join(''),
    ),
    skills: section(
      HEADINGS[language].skills,
      skills.size ? `<p>${escapeHtml([...skills].join(', '))}</p>` : '',
    ),
  };

  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(name)}</title>
<style>${CSS}</style>
</head>
<body>
${SECTION_ORDER.filter((id) => sections.includes(id))
  .map((id) => html[id] ?? '')
  .join('\n')}
</body>
</html>
`;
}
