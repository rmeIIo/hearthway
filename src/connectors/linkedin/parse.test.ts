import { describe, expect, test } from 'vitest';
import { decodeEntities, stripTags } from '../html.js';
import { canonicalJobUrl, parseSearchPage, splitCards } from './parse.js';

const url = 'https://www.linkedin.com/jobs/view/1';

const card = ({
  title = 'Developer',
  company = 'Acme',
  href = url,
  cardClass = 'base-card base-search-card job-search-card',
} = {}) => `<li>
  <div class="${cardClass}">
    <a data-x="a>b" href="${href}" class="x base-card__full-link y"><span>${title}</span></a>
    <h3 class="base-search-card__title">
      ${title}
    </h3>
    <h4 class="base-search-card__subtitle"><a href="#">${company}</a></h4>
    <span class="job-search-card__location">Lisbon</span>
  </div>
</li>`;

const page = (...cards: string[]) => `<ul>${cards.join('')}</ul>`;

describe('text', () => {
  test('decodes named and numeric references once', () => {
    expect(
      decodeEntities('&amp; &lt; &gt; &quot; &#39; &#x27; &#233; &amp;lt;'),
    ).toBe("& < > \" ' ' é &lt;");
    expect(decodeEntities('&unknown; &#99999999;')).toBe(
      '&unknown; &#99999999;',
    );
  });

  test('strips tags and collapses whitespace', () => {
    expect(stripTags('  <a>Acme\n   &amp;&nbsp; <!----> Co</a> ')).toBe(
      'Acme & Co',
    );
  });
});

describe('canonicalJobUrl', () => {
  test.each([
    [`${url}/?trk=a#b`, url],
    ['/jobs/view/1', url],
    [
      'https://pt.linkedin.com/jobs/view/1',
      'https://pt.linkedin.com/jobs/view/1',
    ],
  ])('%s', (href, expected) => {
    expect(canonicalJobUrl(href)).toBe(expected);
  });

  test.each([
    'https://evil.example.com/jobs/view/1',
    'https://evillinkedin.com/jobs/view/1',
    'http://www.linkedin.com/jobs/view/1',
    'javascript:alert(1)',
    'https://[',
    '',
  ])('rejects %j', (href) => {
    expect(canonicalJobUrl(href)).toBeNull();
  });
});

describe('parseSearchPage', () => {
  test('reads a card', () => {
    expect(parseSearchPage(page(card()))).toEqual({
      jobs: [
        {
          title: 'Developer',
          company: 'Acme',
          location: 'Lisbon',
          apply_url: url,
          description: null,
        },
      ],
      dropped: 0,
    });
  });

  test('accepts the class on the li itself', () => {
    const html = `<li class="base-search-card"><a class="base-card__full-link" href="${url}"></a><h3 class="base-search-card__title">Dev</h3><h4 class="base-search-card__subtitle">Acme</h4></li>`;
    expect(parseSearchPage(html).jobs).toMatchObject([{ location: null }]);
  });

  test('ignores a class that only starts with base-search-card', () => {
    const html = page(card({ cardClass: 'base-search-card__info' }));
    expect(splitCards(html)).toEqual([]);
  });

  test.each([
    ['a foreign host', { href: 'https://evil.example.com/1' }],
    ['a javascript link', { href: 'javascript:alert(1)' }],
    ['a masked title', { title: '***** ***' }],
    ['no title', { title: '' }],
    ['no company', { company: ' ' }],
    ['no link', { href: '' }],
  ])('drops and counts a card with %s', (_name, changes) => {
    expect(parseSearchPage(page(card(changes)))).toEqual({
      jobs: [],
      dropped: 1,
    });
  });

  test('collapses a repeated canonical URL, with the same result twice', () => {
    const html = page(card(), card({ href: `${url}?trk=b&amp;p=2` }));
    const first = parseSearchPage(html);
    expect(first.jobs).toHaveLength(1);
    expect(first.dropped).toBe(0);
    expect(parseSearchPage(html)).toEqual(first);
  });

  test('empty HTML has no jobs', () => {
    expect(parseSearchPage('')).toEqual({ jobs: [], dropped: 0 });
  });

  test.each(['authwall', 'checkpoint/challenge', 'Sign In'])(
    'throws on a page with no cards and %s',
    (marker) => {
      expect(() => parseSearchPage(`<html>${marker}</html>`)).toThrow(
        'LinkedIn returned a block page',
      );
    },
  );

  test('a marker next to cards is not a block', () => {
    expect(parseSearchPage(`Sign in ${page(card())}`).jobs).toHaveLength(1);
  });
});
