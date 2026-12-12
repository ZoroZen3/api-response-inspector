// JSON parsing with precise error locations.

export type JsonParseResult =
  | { ok: true; value: unknown }
  | { ok: false; message: string; position: number | null; line: number | null; column: number | null };

export function positionToLineColumn(text: string, position: number): { line: number; column: number } {
  let line = 1;
  let lastBreak = -1;
  const end = Math.min(position, text.length);
  for (let i = 0; i < end; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastBreak = i;
    }
  }
  return { line, column: end - lastBreak };
}

export function parseJsonWithLocation(text: string): JsonParseResult {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    let position: number | null = null;
    const pos = /at position (\d+)/.exec(message);
    if (pos) position = Number(pos[1]);
    const lc = /\(line (\d+) column (\d+)\)/.exec(message);
    if (lc) {
      return { ok: false, message: cleanMessage(message), position, line: Number(lc[1]), column: Number(lc[2]) };
    }
    if (position === null && /end of (JSON )?input/i.test(message)) position = text.length;
    if (position !== null) {
      const { line, column } = positionToLineColumn(text, position);
      return { ok: false, message: cleanMessage(message), position, line, column };
    }
    return { ok: false, message: cleanMessage(message), position: null, line: null, column: null };
  }
}

function cleanMessage(message: string): string {
  return message.replace(/\s*\(line \d+ column \d+\)/, '').replace(/^JSON\.parse: /, '');
}

/** Pretty-prints JSON text; returns the input unchanged if it does not parse. */
export function prettyJson(text: string, indent = 2): string {
  try {
    return JSON.stringify(JSON.parse(text), null, indent);
  } catch {
    return text;
  }
}
