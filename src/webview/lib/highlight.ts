// Line-based syntax highlighting for JSON, XML/HTML and JavaScript.
// Tokenizing one line at a time keeps virtualized viewers fast on large bodies.

export type TokenKind =
  | 'plain'
  | 'key'
  | 'string'
  | 'number'
  | 'boolean'
  | 'null'
  | 'punct'
  | 'tag'
  | 'attr'
  | 'attrValue'
  | 'comment'
  | 'keyword'
  | 'variable'
  | 'variableUnknown';

export interface Token {
  text: string;
  kind: TokenKind;
}

export type Language = 'json' | 'xml' | 'html' | 'javascript' | 'text';

const JSON_TOKEN = /("(?:[^"\\]|\\.)*"?)(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b|([{}[\],:])/g;

export function tokenizeJsonLine(line: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  JSON_TOKEN.lastIndex = 0;
  for (let m = JSON_TOKEN.exec(line); m; m = JSON_TOKEN.exec(line)) {
    if (m.index > last) tokens.push({ text: line.slice(last, m.index), kind: 'plain' });
    if (m[1] !== undefined) {
      if (m[2] !== undefined) {
        tokens.push({ text: m[1], kind: 'key' });
        tokens.push({ text: m[2], kind: 'punct' });
      } else {
        tokens.push({ text: m[1], kind: 'string' });
      }
    } else if (m[3] !== undefined) tokens.push({ text: m[3], kind: 'number' });
    else if (m[4] !== undefined) tokens.push({ text: m[4], kind: 'boolean' });
    else if (m[5] !== undefined) tokens.push({ text: m[5], kind: 'null' });
    else tokens.push({ text: m[0], kind: 'punct' });
    last = m.index + m[0].length;
  }
  if (last < line.length) tokens.push({ text: line.slice(last), kind: 'plain' });
  return tokens;
}

export interface MarkupState {
  mode: 'text' | 'tag' | 'comment' | 'cdata';
  quote?: '"' | "'";
}

export const INITIAL_MARKUP_STATE: MarkupState = { mode: 'text' };

export function tokenizeMarkupLine(line: string, state: MarkupState): { tokens: Token[]; state: MarkupState } {
  const tokens: Token[] = [];
  let mode = state.mode;
  let quote = state.quote;
  let i = 0;
  const push = (text: string, kind: TokenKind) => {
    if (text) tokens.push({ text, kind });
  };
  while (i < line.length) {
    if (mode === 'comment' || mode === 'cdata') {
      const end = line.indexOf(mode === 'comment' ? '-->' : ']]>', i);
      if (end === -1) {
        push(line.slice(i), mode === 'comment' ? 'comment' : 'string');
        i = line.length;
      } else {
        push(line.slice(i, end + 3), mode === 'comment' ? 'comment' : 'string');
        i = end + 3;
        mode = 'text';
      }
      continue;
    }
    if (mode === 'text') {
      const lt = line.indexOf('<', i);
      if (lt === -1) {
        push(line.slice(i), 'plain');
        break;
      }
      push(line.slice(i, lt), 'plain');
      i = lt;
      if (line.startsWith('<!--', i)) {
        mode = 'comment';
        continue;
      }
      if (line.startsWith('<![CDATA[', i)) {
        push('<![CDATA[', 'punct');
        i += 9;
        mode = 'cdata';
        continue;
      }
      const m = /^<[/?!]?[\w:.-]*/.exec(line.slice(i));
      const text = m ? m[0] : '<';
      push(text, 'tag');
      i += text.length;
      mode = 'tag';
      continue;
    }
    // Inside a tag.
    if (quote) {
      const end = line.indexOf(quote, i);
      if (end === -1) {
        push(line.slice(i), 'attrValue');
        i = line.length;
      } else {
        push(line.slice(i, end + 1), 'attrValue');
        i = end + 1;
        quote = undefined;
      }
      continue;
    }
    const rest = line.slice(i);
    const ws = /^\s+/.exec(rest);
    if (ws) {
      push(ws[0], 'plain');
      i += ws[0].length;
      continue;
    }
    const close = /^(\/>|\?>|>)/.exec(rest);
    if (close) {
      push(close[0], 'tag');
      i += close[0].length;
      mode = 'text';
      continue;
    }
    if (rest[0] === '=') {
      push('=', 'punct');
      i += 1;
      continue;
    }
    if (rest[0] === '"' || rest[0] === "'") {
      quote = rest[0];
      push(rest[0], 'attrValue');
      i += 1;
      continue;
    }
    const attr = /^[^\s=>/"']+/.exec(rest);
    const text = attr ? attr[0] : rest[0]!;
    push(text, 'attr');
    i += text.length;
  }
  return { tokens, state: quote ? { mode, quote } : { mode } };
}

const JS_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'of', 'in', 'new', 'typeof',
  'instanceof', 'try', 'catch', 'finally', 'throw', 'break', 'continue', 'switch', 'case', 'default', 'await',
  'async', 'class', 'this', 'undefined',
]);
const JS_TOKEN = /(\/\/.*$)|(\/\*.*?(?:\*\/|$))|("(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d+(?:\.\d+)?\b)|\b(true|false)\b|\b(null)\b|([A-Za-z_$][\w$]*)/g;

export function tokenizeJsLine(line: string): Token[] {
  const tokens: Token[] = [];
  let last = 0;
  JS_TOKEN.lastIndex = 0;
  for (let m = JS_TOKEN.exec(line); m; m = JS_TOKEN.exec(line)) {
    if (m[0] === '') {
      JS_TOKEN.lastIndex++;
      continue;
    }
    if (m.index > last) tokens.push({ text: line.slice(last, m.index), kind: 'plain' });
    let kind: TokenKind = 'plain';
    if (m[1] !== undefined || m[2] !== undefined) kind = 'comment';
    else if (m[3] !== undefined) kind = 'string';
    else if (m[4] !== undefined) kind = 'number';
    else if (m[5] !== undefined) kind = 'boolean';
    else if (m[6] !== undefined) kind = 'null';
    else if (m[7] !== undefined && JS_KEYWORDS.has(m[7])) kind = 'keyword';
    tokens.push({ text: m[0], kind });
    last = m.index + m[0].length;
  }
  if (last < line.length) tokens.push({ text: line.slice(last), kind: 'plain' });
  return tokens;
}

/** Tokenizes a whole text into lines of tokens. */
export function highlightLines(lines: readonly string[], language: Language): Token[][] {
  if (language === 'json') return lines.map(tokenizeJsonLine);
  if (language === 'javascript') return lines.map(tokenizeJsLine);
  if (language === 'xml' || language === 'html') {
    let state = INITIAL_MARKUP_STATE;
    return lines.map((line) => {
      const r = tokenizeMarkupLine(line, state);
      state = r.state;
      return r.tokens;
    });
  }
  return lines.map((line) => [{ text: line, kind: 'plain' as const }]);
}

const VARIABLE = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Splits tokens further so {{variable}} references get their own token kind. */
export function markVariables(tokens: Token[], isKnown: (name: string) => boolean): Token[] {
  const out: Token[] = [];
  for (const token of tokens) {
    if (!token.text.includes('{{')) {
      out.push(token);
      continue;
    }
    let last = 0;
    VARIABLE.lastIndex = 0;
    for (let m = VARIABLE.exec(token.text); m; m = VARIABLE.exec(token.text)) {
      if (m.index > last) out.push({ text: token.text.slice(last, m.index), kind: token.kind });
      out.push({ text: m[0], kind: isKnown(m[1]!.trim()) ? 'variable' : 'variableUnknown' });
      last = m.index + m[0].length;
    }
    if (last < token.text.length) out.push({ text: token.text.slice(last), kind: token.kind });
  }
  return out;
}

/** Names of {{variables}} referenced in a text. */
export function referencedVariables(text: string): string[] {
  const names = new Set<string>();
  VARIABLE.lastIndex = 0;
  for (let m = VARIABLE.exec(text); m; m = VARIABLE.exec(text)) names.add(m[1]!.trim());
  return [...names];
}

export function languageForContentType(contentType: string, kind: string): Language {
  if (kind === 'json' || /json/i.test(contentType)) return 'json';
  if (kind === 'html' || /html/i.test(contentType)) return 'html';
  if (kind === 'xml' || /xml/i.test(contentType)) return 'xml';
  if (/javascript|ecmascript/i.test(contentType)) return 'javascript';
  return 'text';
}
