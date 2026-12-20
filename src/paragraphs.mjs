// Repairs paragraph boundaries only for schema-backed article extraction.
const compact = text => text.replace(/\s+/gu, '');
const asParagraphs = (parts, doc) => parts.map(text => {
  const element = doc.createElement('p');
  element.textContent = text;
  return element.outerHTML;
}).join('\n');

function articleBody(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 10) return '';
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = articleBody(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  if (typeof value.articleBody === 'string' && value.articleBody.trim()) return value.articleBody;
  return articleBody(value['@graph'], depth + 1);
}

function paragraphRun(root, expected, min = 1) {
  const texts = Array.from(root.querySelectorAll('p'))
    .filter(p => !p.closest('nav, footer, aside, template, [hidden], [aria-hidden="true"]'))
    .map(p => p.textContent.trim()).filter(Boolean);
  const keys = texts.map(compact);
  for (let start = 0; start < keys.length; start++) {
    let offset = 0;
    for (let i = start; i < keys.length && expected.startsWith(keys[i], offset); i++) {
      offset += keys[i].length;
      if (offset === expected.length && i - start + 1 >= min) return texts.slice(start, i + 1);
    }
  }
  return [];
}

export function restoreArticleParagraphs(doc, result) {
  const structured = articleBody(result.schemaOrgData);
  if (!structured) return result.content;

  // Defuddle already sanitizes HTML-valued schema data. Keep its output for that case.
  if (/<\/?(?:p|br|div|section|article|ul|ol)\b[^>]*>/i.test(structured)) return result.content;
  const expected = compact(structured);
  const parsed = doc.createElement('div');
  parsed.innerHTML = result.content;
  const extracted = compact(parsed.textContent);
  // The text-only repair is for the schema fallback, not a richer HTML extraction.
  if (Array.from(parsed.querySelectorAll('*')).some(node => !['P','BR'].includes(node.tagName) || node.attributes.length)) return result.content;
  // A stale or abbreviated articleBody must never override a different extraction.
  if (extracted !== expected) return result.content;
  const current = paragraphRun(parsed, expected);
  if (current.length > 1) return result.content;
  const roots = doc.querySelectorAll('article, [itemprop="articleBody"], [role="article"], main, .article, #articleBody, #articleView');
  let fromDom = [];
  for (const root of roots) {
    fromDom = paragraphRun(root, expected, 2);
    if (fromDom.length) break;
  }
  if (!fromDom.length) fromDom = paragraphRun(doc, expected, 2);
  if (fromDom.length) {
    return asParagraphs(fromDom, doc);
  }
  // No verified paragraph run in the article DOM. Only reformat schema text that
  // Defuddle actually chose; don't replace a different successfully extracted body.
  const lines = structured.split(/\r\n|\r|\n/u).map(line => line.trim()).filter(Boolean);
  return lines.length > 1 ? asParagraphs(lines, doc) : result.content;
}
