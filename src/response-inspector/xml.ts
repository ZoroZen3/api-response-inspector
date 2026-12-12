// Minimal, dependency-free XML/HTML pretty printer. It re-indents markup
// without altering text content and never throws: unbalanced input is
// indented as far as possible.

type XmlToken =
  | { type: 'open'; text: string; name: string }
  | { type: 'close'; text: string; name: string }
  | { type: 'self'; text: string }
  | { type: 'text'; text: string }
  | { type: 'other'; text: string };

const VOID_HTML = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW_TEXT = new Set(['script', 'style', 'pre', 'textarea']);

function tokenize(src: string): XmlToken[] {
  const tokens: XmlToken[] = [];
  let i = 0;
  while (i < src.length) {
    if (src[i] !== '<') {
      const next = src.indexOf('<', i);
      const end = next === -1 ? src.length : next;
      tokens.push({ type: 'text', text: src.slice(i, end) });
      i = end;
      continue;
    }
    const rest = src.slice(i, i + 9);
    let end: number;
    if (rest.startsWith('<!--')) {
      end = src.indexOf('-->', i + 4);
      end = end === -1 ? src.length : end + 3;
      tokens.push({ type: 'other', text: src.slice(i, end) });
    } else if (rest.startsWith('<![CDATA[')) {
      end = src.indexOf(']]>', i + 9);
      end = end === -1 ? src.length : end + 3;
      tokens.push({ type: 'other', text: src.slice(i, end) });
    } else if (rest.startsWith('<?') || rest.startsWith('<!')) {
      end = src.indexOf('>', i);
      end = end === -1 ? src.length : end + 1;
      tokens.push({ type: 'other', text: src.slice(i, end) });
    } else {
      // Find the closing '>' while respecting quoted attribute values.
      let j = i + 1;
      let quote: string | null = null;
      while (j < src.length) {
        const ch = src[j];
        if (quote) {
          if (ch === quote) quote = null;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === '>') {
          break;
        }
        j++;
      }
      end = Math.min(j + 1, src.length);
      const text = src.slice(i, end);
      const m = /^<\/?\s*([^\s/>]+)/.exec(text);
      const name = (m?.[1] ?? '').toLowerCase();
      if (text.startsWith('</')) tokens.push({ type: 'close', text, name });
      else if (text.endsWith('/>') || VOID_HTML.has(name)) tokens.push({ type: 'self', text });
      else tokens.push({ type: 'open', text, name });
      if (RAW_TEXT.has(name) && !text.startsWith('</') && !text.endsWith('/>')) {
        const closeIdx = src.toLowerCase().indexOf(`</${name}`, end);
        const rawEnd = closeIdx === -1 ? src.length : closeIdx;
        if (rawEnd > end) tokens.push({ type: 'other', text: src.slice(end, rawEnd) });
        end = rawEnd;
      }
    }
    i = end;
  }
  return tokens;
}

export function prettyMarkup(src: string, indentUnit = '  '): string {
  if (src.length > 5 * 1024 * 1024) return src;
  const tokens = tokenize(src);
  const lines: string[] = [];
  let depth = 0;
  const pad = () => indentUnit.repeat(Math.max(0, depth));
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k]!;
    switch (t.type) {
      case 'open': {
        // Keep <tag>short text</tag> on one line.
        const next = tokens[k + 1];
        const after = tokens[k + 2];
        if (next?.type === 'text' && after?.type === 'close' && after.name === t.name && !next.text.includes('\n')) {
          lines.push(pad() + t.text + next.text.trim() + after.text);
          k += 2;
        } else if (next?.type === 'close' && next.name === t.name) {
          lines.push(pad() + t.text + next.text);
          k += 1;
        } else {
          lines.push(pad() + t.text);
          depth++;
        }
        break;
      }
      case 'close':
        depth--;
        lines.push(pad() + t.text);
        break;
      case 'self':
        lines.push(pad() + t.text);
        break;
      case 'text': {
        const trimmed = t.text.trim();
        if (trimmed) lines.push(pad() + trimmed);
        break;
      }
      case 'other': {
        const trimmed = t.text.replace(/^\s*\n|\n\s*$/g, '');
        if (trimmed.trim()) lines.push(pad() + trimmed);
        break;
      }
    }
  }
  return lines.join('\n');
}
