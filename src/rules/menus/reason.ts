// French wording of a YAML reader failure. The reader's own reasons are English; the screen shows
// only the French sentence below, never the raw reason.

const REASONS: readonly (readonly [RegExp, string])[] = [
  [/^Top level is not a Map/, 'le fichier n’est pas un bloc de lignes « clé: valeur »'],
  [/^bad indentation of a mapping entry/, 'une clé est mal indentée'],
  [/^bad indentation of a sequence entry/, 'un élément de liste « - » est mal indenté'],
  [/^tab characters must not be used in indentation/, 'une tabulation sert d’indentation (seuls les espaces sont permis)'],
  [/^unexpected end of the (?:stream|document) within a flow collection/, 'un crochet [ ou une accolade { n’est pas refermé'],
  [/^unexpected end of the (?:stream|document) within a (?:double|single) quoted scalar/, 'un guillemet n’est pas refermé'],
  [/^missed comma between flow collection entries/, 'une virgule manque entre deux éléments entre crochets ou accolades'],
  [/^unidentified alias/, 'un alias YAML (*nom) renvoie à une ancre (&nom) absente'],
  [/^(?:unknown tag|undeclared tag handle)/, 'une étiquette YAML (!nom) est inconnue'],
  [/^end of the stream or a document separator is expected/, 'du texte suit la fin du bloc au mauvais endroit'],
  [/^can not read (?:a block mapping entry|an implicit mapping pair)/, 'une ligne n’est ni une clé « clé: valeur » ni un élément de liste'],
  [/^the stream contains non-printable characters|^null byte is not allowed/, 'le fichier contient des caractères non imprimables'],
];

/** The French sentence for a reader failure, without a final stop; a generic one for unmapped reasons. */
export function yamlReason(message: string): string {
  for (const [re, fr] of REASONS) if (re.test(message)) return fr;
  return 'la syntaxe YAML est incorrecte';
}

/** " (ligne N)" when the line is known, else nothing. */
export const atLine = (line: number | null | undefined): string => (typeof line === 'number' ? ` (ligne ${String(line)})` : '');
