// Minecraft "§" color and format codes -> styled segments, for a preview of an ore's name.

export interface NameSegment {
  readonly text: string;
  /** "#RRGGBB". */
  readonly color: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly strike: boolean;
  /** Obfuscated (§k). */
  readonly obf: boolean;
}

const COLORS: Readonly<Record<string, string>> = Object.freeze({
  0: '#000000', 1: '#0000AA', 2: '#00AA00', 3: '#00AAAA', 4: '#AA0000', 5: '#AA00AA', 6: '#FFAA00', 7: '#AAAAAA',
  8: '#555555', 9: '#5555FF', a: '#55FF55', b: '#55FFFF', c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
});

type Style = Omit<NameSegment, 'text'>;

/**
 * Splits `s` at its "§x" codes. A color resets the formats; §r resets to `base` (default white);
 * an unknown code is dropped. A trailing lone "§" stays as text.
 */
export function colorSegments(s: string, base?: string): NameSegment[] {
  const out: NameSegment[] = [];
  const reset = (): Style => ({ color: base || '#FFFFFF', bold: false, italic: false, underline: false, strike: false, obf: false });
  let st = reset();
  let buf = '';
  const flush = (): void => {
    if (buf) out.push({ text: buf, ...st });
    buf = '';
  };
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '§' && i + 1 < s.length) {
      const c = (s[i + 1] ?? '').toLowerCase();
      flush();
      const color = Object.prototype.hasOwnProperty.call(COLORS, c) ? COLORS[c] : undefined;
      if (color) st = { ...reset(), color };
      else if (c === 'l') st = { ...st, bold: true };
      else if (c === 'o') st = { ...st, italic: true };
      else if (c === 'n') st = { ...st, underline: true };
      else if (c === 'm') st = { ...st, strike: true };
      else if (c === 'k') st = { ...st, obf: true };
      else if (c === 'r') st = reset();
      i++;
      continue;
    }
    buf += s[i] ?? '';
  }
  flush();
  return out;
}
