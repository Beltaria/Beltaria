// Badge colours: the rank colours of the tab list (Minecraft colour codes), presets, and the
// colour arithmetic the badge drawing uses. Colours are '#rrggbb' strings, as a colour input gives them.

/** Minecraft colour codes used by the ranks, as '#rrggbb'. */
export const MC: Readonly<Record<string, string>> = Object.freeze({
  '4': '#aa0000', c: '#ff5555', d: '#ff55ff', '8': '#555555', '3': '#00aaaa',
  '6': '#ffaa00', '5': '#aa00aa', '9': '#5555ff', '2': '#00aa00', '7': '#aaaaaa',
  e: '#ffff55', b: '#55ffff', a: '#55ff55',
});

/** The seven colours of a badge. */
export interface BadgeColours {
  readonly fg: string;
  readonly bg: string;
  readonly bg2: string;
  readonly border: string;
  readonly inner: string;
  readonly shadow: string;
  readonly outline: string;
}

export const COLOUR_KEYS: readonly (keyof BadgeColours)[] = Object.freeze(['bg', 'bg2', 'border', 'inner', 'shadow', 'outline', 'fg']);

const HEX = /^#[0-9a-f]{6}$/i;

export class ColourError extends Error {
  override readonly name = 'ColourError';
}

/** Fails fast unless every colour is '#rrggbb'. */
export function checkColours(c: BadgeColours): void {
  for (const key of COLOUR_KEYS) {
    if (!HEX.test(c[key])) throw new ColourError(`Couleur « ${key} » invalide : #rrggbb attendu (reçu ${JSON.stringify(c[key])})`);
  }
}

/** '#rrggbb' to [r, g, b]. */
export function rgb(hexColour: string): [number, number, number] {
  const at = (i: number) => parseInt(hexColour.slice(i, i + 2), 16);
  return [at(1), at(3), at(5)];
}

/** [r, g, b] (any numbers) to '#rrggbb': rounded, clamped to 0-255, lower case. */
export function hex(c: readonly number[]): string {
  return '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

export function scale(hexColour: string, k: number): string {
  return hex(rgb(hexColour).map((v) => v * k));
}

/** Linear mix: t = 0 gives a, t = 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return hex(x.map((v, i) => v + ((y[i] ?? 0) - v) * t));
}

/** A rank in its colour: bright border, dark background, shadow and inner line in between. */
export function tone(colour: string): BadgeColours {
  return Object.freeze({
    border: colour, bg: scale(colour, 0.2), shadow: scale(colour, 0.38), fg: '#ffffff',
    bg2: scale(colour, 0.1), inner: scale(colour, 0.55), outline: '#000000',
  });
}

const mc = (code: string): string => MC[code] ?? '#000000';

/** Named presets, in the order the legacy page lists them. */
export const PRESETS: ReadonlyMap<string, BadgeColours> = new Map<string, BadgeColours>([
  ['Légendaire (actuel)', Object.freeze({ bg: '#2b0f0f', border: '#952525', shadow: '#491a1a', fg: '#ffffff', bg2: '#140707', inner: '#5a1515', outline: '#000000' })],
  ['Fondateur', tone(mc('4'))], ['Admin', tone(mc('c'))], ['Modo-Joueur', tone(mc('d'))],
  ['Netherite', tone(mc('8'))], ['Ultime', tone(mc('c'))], ['Suprême', tone(mc('3'))],
  ['Empereur', tone(mc('6'))], ['Seigneur', tone(mc('5'))], ['Duc', tone(mc('9'))],
  ['Chevalier', tone(mc('2'))], ['Beltarien', tone(mc('7'))],
  ['Or', tone(mc('e'))], ['Diamant', tone(mc('b'))], ['Émeraude', tone(mc('a'))],
]);
