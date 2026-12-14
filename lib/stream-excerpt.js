// Shortens long entries in the /links/ stream so essay-length write-ups don't
// swamp one-liners. Short bodies pass through untouched. Long ones keep their
// leading paragraphs and blockquotes, in order, until the excerpt reaches
// minWords, so a short opener like a spoiler warning isn't all a reader sees.
// Templates show "continue reading" when the result differs from the input.
const TEXT_BLOCK = /<p\b[^>]*>[\s\S]*?<\/p>|<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/g;

function countWords(html) {
  return html
    .replace(/<[^>]*>/g, " ")
    .split(/\s+/)
    .filter(Boolean).length;
}

export function streamExcerpt(html, maxWords = 100, minWords = 50) {
  if (countWords(html) <= maxWords) return html;

  const excerpt = [];
  let excerptWords = 0;
  for (const [block] of html.matchAll(TEXT_BLOCK)) {
    excerpt.push(block);
    excerptWords += countWords(block);
    if (excerptWords >= minWords) break;
  }

  return excerpt.length ? excerpt.join("\n") : html;
}
