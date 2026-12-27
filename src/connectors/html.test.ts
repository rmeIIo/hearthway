import { expect, test } from 'vitest';
import { MAX_TEXT_CHARS, visibleText } from './html.js';

test('drops scripts, styles and comments, and decodes entities', () => {
  const html = `<style>p { color: red }</style><!-- a > b -->
    <p>Dev &amp; Ops</p><p>Remote</p>
    <SCRIPT type="x">if (a < b) alert("</p>")</SCRIPT ><script>open`;

  expect(visibleText(html)).toBe('Dev & Ops Remote');
});

test('cuts the text at the limit', () => {
  expect(visibleText('a'.repeat(MAX_TEXT_CHARS + 1))).toHaveLength(
    MAX_TEXT_CHARS,
  );
});
