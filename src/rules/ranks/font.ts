// The badge font: 9 rows per letter, one string per row ('#' = pixel). Copied as is from the legacy
// rank generator; the parity test compares it with the page's own table.

/** Rows of the font at its native size. */
export const GLYPH_ROWS = 9;

const TABLE: Readonly<Record<string, readonly string[]>> = {
  "A": [".###.","#...#","#...#","#...#","#####","#...#","#...#","#...#","#...#"],
  "B": ["####.","#...#","#...#","#...#","####.","#...#","#...#","#...#","####."],
  "C": [".###.","#...#","#....","#....","#....","#....","#....","#...#",".###."],
  "D": ["####.","#...#","#...#","#...#","#...#","#...#","#...#","#...#","####."],
  "E": ["#####","#....","#....","#....","####.","#....","#....","#....","#####"],
  "F": ["#####","#....","#....","#....","####.","#....","#....","#....","#...."],
  "G": [".###.","#...#","#....","#....","#.###","#...#","#...#","#...#",".###."],
  "H": ["#...#","#...#","#...#","#...#","#####","#...#","#...#","#...#","#...#"],
  "I": ["###",".#.",".#.",".#.",".#.",".#.",".#.",".#.","###"],
  "J": ["....#","....#","....#","....#","....#","....#","#...#","#...#",".###."],
  "K": ["#...#","#...#","#..#.","#.#..","##...","#.#..","#..#.","#...#","#...#"],
  "L": ["#....","#....","#....","#....","#....","#....","#....","#....","#####"],
  "M": ["#...#","##.##","#.#.#","#.#.#","#...#","#...#","#...#","#...#","#...#"],
  "N": ["#...#","##..#","##..#","#.#.#","#.#.#","#..##","#..##","#...#","#...#"],
  "O": [".###.","#...#","#...#","#...#","#...#","#...#","#...#","#...#",".###."],
  "P": ["####.","#...#","#...#","#...#","####.","#....","#....","#....","#...."],
  "Q": [".###.","#...#","#...#","#...#","#...#","#...#","#.#.#","#..#.",".##.#"],
  "R": ["####.","#...#","#...#","#...#","####.","#.#..","#..#.","#...#","#...#"],
  "S": [".###.","#...#","#....","#....",".###.","....#","....#","#...#",".###."],
  "T": ["#####","..#..","..#..","..#..","..#..","..#..","..#..","..#..","..#.."],
  "U": ["#...#","#...#","#...#","#...#","#...#","#...#","#...#","#...#",".###."],
  "V": ["#...#","#...#","#...#","#...#","#...#","#...#",".#.#.",".#.#.","..#.."],
  "W": ["#...#","#...#","#...#","#...#","#...#","#.#.#","#.#.#","##.##","#...#"],
  "X": ["#...#","#...#",".#.#.",".#.#.","..#..",".#.#.",".#.#.","#...#","#...#"],
  "Y": ["#...#","#...#",".#.#.",".#.#.","..#..","..#..","..#..","..#..","..#.."],
  "Z": ["#####","....#","...#.","...#.","..#..",".#...",".#...","#....","#####"],
  "0": [".###.","#...#","#..##","#.#.#","#.#.#","##..#","#...#","#...#",".###."],
  "1": [".#.","##.",".#.",".#.",".#.",".#.",".#.",".#.","###"],
  "2": [".###.","#...#","....#","....#","...#.","..#..",".#...","#....","#####"],
  "3": [".###.","#...#","....#","....#","..##.","....#","....#","#...#",".###."],
  "4": ["...#.","..##.",".#.#.","#..#.","#..#.","#####","...#.","...#.","...#."],
  "5": ["#####","#....","#....","####.","....#","....#","....#","#...#",".###."],
  "6": [".###.","#....","#....","####.","#...#","#...#","#...#","#...#",".###."],
  "7": ["#####","....#","...#.","...#.","..#..","..#..","..#..","..#..","..#.."],
  "8": [".###.","#...#","#...#","#...#",".###.","#...#","#...#","#...#",".###."],
  "9": [".###.","#...#","#...#","#...#",".####","....#","....#","....#",".###."],
  "-": ["...","...","...","...","###","...","...","...","..."],
  "+": [".....",".....","..#..","..#..","#####","..#..","..#..",".....","....."],
  "!": ["#","#","#","#","#","#","#",".","#"],
  "?": [".###.","#...#","....#","...#.","..#..","..#..","..#..",".....","..#.."],
  ".": [".",".",".",".",".",".",".",".","#"],
  ":": [".",".","#",".",".",".","#",".","."],
  "[": ["##","#.","#.","#.","#.","#.","#.","#.","##"],
  "]": ["##",".#",".#",".#",".#",".#",".#",".#","##"],
  "'": ["#","#",".",".",".",".",".",".","."],
  "*": [".....","#.#.#",".###.","#####",".###.","#.#.#",".....",".....","....."],
  " ": ["...","...","...","...","...","...","...","...","..."]
};

/** Letter rows by character. A Map, so no inherited key ('constructor'...) ever reads as a letter. */
export const GLYPHS: ReadonlyMap<string, readonly string[]> = new Map(
  Object.entries(TABLE).map(([c, rows]) => [c, Object.freeze([...rows])] as const),
);

/** The text as the font draws it: decomposed, marks removed, upper case, characters the font lacks dropped. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .split('')
    .filter((c) => GLYPHS.has(c))
    .join('');
}

/**
 * One letter at another height. Not a plain stretch: the letter is read as three parts (rows 0-3,
 * the middle bar on row 4, rows 5-8), each part keeping its first and last rows; inner rows are
 * repeated or dropped evenly.
 */
export function resizeGlyph(glyph: readonly string[], rows: number): readonly string[] {
  if (rows === GLYPH_ROWS) return glyph;
  const pick = (from: readonly string[], n: number): string[] => {
    if (n <= 0) return [];
    if (n === 1) return [from[0] ?? ''];
    return Array.from({ length: n }, (_, i) => from[Math.round((i * (from.length - 1)) / (n - 1))] ?? '');
  };
  const top = Math.floor((rows - 1) / 2);
  return pick(glyph.slice(0, 4), top).concat([glyph[4] ?? ''], pick(glyph.slice(5), rows - 1 - top));
}

/** Pixel grid of the letters, mask[y][x]. Wide letters double each column; bold then widens each pixel by one to the right. */
export type Mask = readonly (readonly boolean[])[];

export function textMask(glyphs: readonly (readonly string[])[], weight: number, spacing: number, rows: number, wide: number): boolean[][] {
  const shaped = glyphs.map((g) => resizeGlyph(g, rows));
  const widths = shaped.map((g) => (g[0] ?? '').length * wide + (weight - 1));
  const width = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, shaped.length - 1);
  const mask = Array.from({ length: rows }, () => new Array<boolean>(Math.max(width, 0)).fill(false));
  let x = 0;
  shaped.forEach((glyph, i) => {
    for (let row = 0; row < rows; row++) {
      const line = glyph[row] ?? '';
      const out = mask[row];
      if (!out) continue;
      for (let col = 0; col < line.length; col++) {
        if (line[col] !== '#') continue;
        for (let w = 0; w < wide + weight - 1; w++) out[x + col * wide + w] = true;
      }
    }
    x += (widths[i] ?? 0) + spacing;
  });
  return mask;
}

/** The mask grown by one pixel all around: the outline of the letters. */
export function dilate(mask: Mask): boolean[][] {
  const h = mask.length;
  const w = h ? (mask[0]?.length ?? 0) : 0;
  const out = Array.from({ length: h + 2 }, () => new Array<boolean>(w + 2).fill(false));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y]?.[x]) continue;
      for (let dy = 0; dy <= 2; dy++) {
        const row = out[y + dy];
        if (row) for (let dx = 0; dx <= 2; dx++) row[x + dx] = true;
      }
    }
  }
  return out;
}
