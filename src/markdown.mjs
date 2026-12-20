import MarkdownIt from 'markdown-it';

// Disable HTML block parsing: an HTML iframe (especially the self-closing form)
// must not hide a subsequent Markdown fence from the preservation pass.
const markdownParser = new MarkdownIt('commonmark', { html: false });
// Match quoted attributes without confusing `>` inside a quote with the end of a tag.
const iframe = /<iframe(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*?(?:\/>|>[\s\S]*?<\/iframe\s*>)/gi;

function removeSvg(source) {
  // Tokenize complete tags so quotes and nested SVGs cannot end a removal early.
  const tags = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z][\w:.-]*)(?=[\s/>])(?:[^<>"']|"[^"]*"|'[^']*')*>/g;
  let depth = 0, start = 0, cursor = 0;
  const output = [];
  for (const m of source.matchAll(tags)) {
    if (m[2]?.toLowerCase() !== 'svg') continue;
    const end = m.index + m[0].length;
    if (m[1]) {
      if (depth && !--depth) { output.push(source.slice(cursor, start)); cursor = end; }
    } else if (m[0].endsWith('/>')) {
      if (!depth) { output.push(source.slice(cursor, m.index)); cursor = end; }
    } else {
      if (!depth) start = m.index;
      depth++;
    }
  }
  return output.length ? output.join('') + source.slice(cursor) : source;
}

export function cleanMarkdownBody(markdown, { keepIframes = false, keepSvg = false } = {}) {
  if ((keepIframes || !/<iframe(?=[\s/>])/i.test(markdown)) && (keepSvg || !/<svg(?=[\s/>])/i.test(markdown))) return markdown;
  // Use the parser only for source line ranges. Never reserialize the note or its code.
  const lines = markdown.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
  const tokens = [];
  markdownParser.block.parse(markdown.replace(/\r\n?/g, '\n').replaceAll('\0', '\uFFFD'), markdownParser, {}, tokens);
  const segments = [];
  let cursor = 0;
  let changed = false;
  const prose = (start, end, beforeCode = false) => {
    const before = lines.slice(start, end).join('');
    let after = keepIframes ? before : before.replace(iframe, '');
    if (!keepSvg) after = removeSvg(after);
    if (after !== before && beforeCode && /^[ \t]/.test(lines[end])) {
      // An embed-only list marker needs to stay adjacent to its indented fence.
      after = after.replace(/(^|\n)([ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]*(?:\r\n|\r(?!\n)|\n))(?:[ \t]*(?:\r\n|\r(?!\n)|\n))+$/g, '$1$2');
    }
    changed ||= after !== before;
    segments.push({ text: after, prose: true, afterCode: start > 0, leadingEmbed: start === 0 && before !== after && !/^[ \t]*\r?\n/.test(before) });
  };
  for (const { type, map } of tokens) {
    if ((type !== 'fence' && type !== 'code_block') || !map) continue;
    const [start, end] = map;
    prose(cursor, start, true);
    segments.push({ text: lines.slice(start, end).join(''), prose: false });
    cursor = end;
  }
  prose(cursor, lines.length);
  if (!changed) return markdown;
  return segments.map(({ text, prose, leadingEmbed, afterCode }) => {
    if (!prose) return text;
    if (leadingEmbed) text = text.replace(/^(?:[ \t]*(?:\r\n|\r|\n))+/, '');
    const prefix = afterCode ? '\n' : '';
    return (prefix + text).replace(/(\r\n|\r(?!\n)|\n)([ \t]*(?:\r\n|\r(?!\n)|\n))(?:[ \t]*(?:\r\n|\r(?!\n)|\n))+/g, '$1$2').slice(prefix.length);
  }).join('');
}
