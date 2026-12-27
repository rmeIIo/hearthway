const PT = new Set(['de', 'da', 'do', 'para', 'com', 'uma', 'não', 'você']);
const EN = new Set(['the', 'and', 'with', 'for', 'you', 'our', 'will']);
const MIN_HITS = 3;

// ponytail: stopword heuristic, swap for a library if it misses often.
export function detectLang(text: string): 'pt' | 'en' | null {
  let pt = 0;
  let en = 0;
  // NFC keeps "não" and "você" whole when the source sends decomposed accents.
  for (const word of text
    .normalize('NFC')
    .toLowerCase()
    .match(/\p{L}+/gu) ?? []) {
    if (PT.has(word)) pt++;
    if (EN.has(word)) en++;
  }
  if (pt === en || Math.max(pt, en) < MIN_HITS) return null;
  return pt > en ? 'pt' : 'en';
}
